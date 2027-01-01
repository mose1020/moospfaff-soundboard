// Regler für eine Kategorie, gemeinsam für alle Töne oder für jeden einzeln.
// Solange alles auf Normal steht, gibt der Mischer die Töne unverändert weiter.
import { loadFile, MemoryPlayer } from './players.js';

const number = (value) => String(Math.abs(value)).replace('.', ',');
const percent = (value) => `${value} %`;
const seconds = (value) => `${number(value)} s`;
const signed = (unit) => (value) => (value ? `${value > 0 ? '+' : '−'}${number(value)}${unit}` : 'normal');

const GROUPS = {
  Stimme: {
    volume: { label: 'Lautstärke', min: 0, max: 200, step: 5, normal: 100, show: percent },
    pitch: { label: 'Tonhöhe', min: -6, max: 6, step: 0.5, normal: 0, show: signed('') }, // Halbtöne
    tempo: { label: 'Tempo', min: 60, max: 150, step: 5, normal: 100, show: percent },
    double: { label: 'Doppelstimme', min: 0, max: 100, step: 5, normal: 0, show: percent },
    tremble: { label: 'Zittern', min: 0, max: 100, step: 5, normal: 0, show: percent },
  },
  Raum: {
    reverb: { label: 'Mehr Hall', min: 0, max: 100, step: 5, normal: 0, show: percent },
    room: { label: 'Länge vom Hall', min: 0.5, max: 6, step: 0.5, normal: 2.5, show: seconds },
    echo: { label: 'Echo', min: 0, max: 100, step: 5, normal: 0, show: percent },
    gap: { label: 'Abstand vom Echo', min: 0.1, max: 1, step: 0.05, normal: 0.4, show: seconds },
  },
  Klang: {
    bass: { label: 'Bass', min: -12, max: 12, step: 1, normal: 0, show: signed('') }, // dB
    clarity: { label: 'Klarheit', min: -12, max: 12, step: 1, normal: 0, show: signed('') }, // dB
  },
};
const CONTROLS = Object.assign({}, ...Object.values(GROUPS));
export const NORMAL = Object.fromEntries(Object.entries(CONTROLS).map(([key, { normal }]) => [key, normal]));

// Gespeicherte Werte können alt oder beschädigt sein, deshalb wird jeder einzeln geprüft.
export function cleanSettings(saved) {
  return Object.fromEntries(Object.entries(CONTROLS).map(([key, { min, max, normal }]) => {
    const value = saved?.[key];
    return [key, Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : normal];
  }));
}

// Ein dunkler Raum: Rauschen, das in der gewünschten Zeit ausklingt
function createRoom(context, length) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(2, Math.round(rate * (length + 0.1)), rate);
  const start = Math.round(rate * 0.02);
  const smooth = 1 - Math.exp((-2 * Math.PI * 2600) / rate);
  const decay = 10 ** (-3 / (rate * length));
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = start, low = 0, level = 1; i < data.length; i++, level *= decay) {
      low += smooth * (Math.random() * 2 - 1 - low);
      data[i] = low * level;
    }
  }
  return buffer;
}

// Bis 0,8 bleibt alles unverändert, darüber wird es sanft begrenzt statt zu knacken.
const HEADROOM = 8;
const LIMIT_CURVE = Float32Array.from({ length: 16385 }, (_, i) => {
  const x = (i / 8192 - 1) * HEADROOM;
  const over = Math.abs(x) - 0.8;
  return over > 0 ? Math.sign(x) * (0.8 + 0.18 * Math.tanh(over / 0.18)) : x;
});

const WORKLET_DELAY = 0.035; // Sekunden
const SOFT = 0.012; // So lange blendet „Alles stoppen“ aus, damit es nicht knackt

// Der gemeinsame Ausgang aller Töne
export function createOutput(context) {
  const output = new GainNode(context, { gain: 1 / HEADROOM });
  output.connect(new WaveShaperNode(context, { curve: LIMIT_CURVE })).connect(context.destination);
  return output;
}

// Ein Weg durch den Mischer. Er rechnet nur, solange er wach ist, denn Hall kostet auf dem Handy viel Leistung.
// Fertig berechnete Räume liegen in "rooms", damit sich mehrere Wege sie teilen.
export function createChain(context, { withTempo, output, rooms = new Map() }) {
  const gain = (value) => new GainNode(context, { gain: value });
  const input = gain(1);
  const bass = new BiquadFilterNode(context, { type: 'lowshelf', frequency: 180 });
  const clarity = new BiquadFilterNode(context, { type: 'highshelf', frequency: 1800 });
  const trembling = gain(1);
  const voice = gain(1);
  const volume = gain(1);

  const direct = gain(1);
  input.connect(direct).connect(bass);
  let tempo, shifted;
  if (withTempo) {
    tempo = new AudioWorkletNode(context, 'tempo', { outputChannelCount: [2] });
    shifted = gain(0);
    input.connect(tempo).connect(shifted).connect(bass);
  }
  bass.connect(clarity).connect(trembling).connect(voice).connect(volume);

  const oscillators = [];
  const swing = (frequency, target) => {
    const oscillator = new OscillatorNode(context, { frequency });
    const depth = gain(0);
    oscillator.connect(depth).connect(target);
    oscillator.start();
    oscillators.push(oscillator);
    return depth.gain;
  };
  const trembleDepth = swing(5.5, trembling.gain);

  // Zwei leicht schwankende Kopien der Stimme, links und rechts
  const doubles = [[0.021, 0.7, -0.7], [0.034, 0.9, 0.7]].map(([delayTime, frequency, pan]) => {
    const delay = new DelayNode(context, { delayTime, maxDelayTime: 0.1 });
    const level = gain(0);
    swing(frequency, delay.delayTime).value = 0.005;
    trembling.connect(delay).connect(level).connect(new StereoPannerNode(context, { pan })).connect(voice);
    return level.gain;
  });

  const reverb = new ConvolverNode(context);
  const reverbLevel = gain(0);
  voice.connect(reverb).connect(reverbLevel).connect(volume);
  const echo = new DelayNode(context, { maxDelayTime: 1.5 });
  const echoAgain = gain(0.45);
  const echoLevel = gain(0);
  voice.connect(echo).connect(echoLevel).connect(volume);
  echo.connect(echoAgain).connect(echo);


  let roomLength, roomTimer, sleepTimer, tail;
  let awake = false;
  const setRoom = (length) => {
    roomLength = length;
    if (!rooms.has(length)) rooms.set(length, createRoom(context, length));
    reverb.buffer = rooms.get(length);
  };
  const sleep = () => {
    volume.disconnect();
    awake = false;
  };
  return {
    input,
    get awake() { return awake; },
    wake() {
      clearTimeout(sleepTimer);
      if (!awake) volume.connect(output);
      awake = true;
    },
    // Schläft erst ein, wenn Hall und Echo ausgeklungen sind
    rest() {
      clearTimeout(sleepTimer);
      sleepTimer = setTimeout(sleep, tail * 1000);
    },
    apply(settings, glide = 0.02) {
      const set = (param, value) => (glide ? param.setTargetAtTime(value, context.currentTime, glide) : (param.value = value));
      clearTimeout(roomTimer);
      if (settings.reverb && settings.room !== roomLength) {
        // Einen neuen Raum zu berechnen dauert etwas. Das soll weder einen Ton aufhalten noch bei jedem Zwischenschritt des Reglers passieren.
        roomTimer = setTimeout(setRoom, roomLength && glide ? 150 : 0, settings.room);
      }
      tail = 0.5 + Math.max(settings.reverb && settings.room, settings.gap * 9);
      if (tempo) {
        const active = settings.tempo !== 100;
        // Was gerade im Speicher des Worklets steckt, hat noch das alte Tempo
        tempo.parameters.get('ratio').setValueAtTime(100 / settings.tempo, context.currentTime + (glide ? WORKLET_DELAY : 0));
        set(direct.gain, active ? 0 : 1);
        set(shifted.gain, active ? 1 : 0);
      }
      set(bass.gain, settings.bass);
      set(clarity.gain, settings.clarity);
      set(trembling.gain, 1 - settings.tremble / 250);
      set(trembleDepth, settings.tremble / 250);
      doubles.forEach((level) => set(level, (settings.double / 100) * 0.65));
      set(reverbLevel.gain, (settings.reverb / 100) * 1.3);
      set(echoLevel.gain, (settings.echo / 100) * 0.8);
      set(echo.delayTime, settings.gap);
      set(volume.gain, settings.volume / 100);
    },
    close() {
      clearTimeout(roomTimer);
      clearTimeout(sleepTimer);
      const now = context.currentTime;
      volume.gain.cancelScheduledValues(now);
      volume.gain.setValueAtTime(volume.gain.value, now);
      volume.gain.linearRampToValueAtTime(0, now + SOFT);
      setTimeout(() => {
        oscillators.forEach((oscillator) => oscillator.stop());
        input.disconnect();
        echoAgain.disconnect();
        volume.disconnect();
      }, 100);
    },
  };
}

export function createMixer({ name, labels, preview, element, storage }) {
  const key = `mixer:${name}`;
  const ownKey = `${key}:einzeln`;
  const context = new AudioContext({ latencyHint: 'interactive' });
  const canChangeTempo = Boolean(context.audioWorklet); // Fehlt ohne https, außer auf dem eigenen Rechner
  const output = createOutput(context);
  const rooms = new Map();
  const buffers = new Map();
  let withTempo = false;

  const saved = (from) => storage(() => JSON.parse(localStorage.getItem(from)));
  let common = cleanSettings(saved(key));
  const own = new Map(Object.entries(saved(ownKey) ?? {})
    .filter(([label]) => labels.includes(label))
    .map(([label, settings]) => [label, cleanSettings(settings)]));
  let selected = null; // Der Ton, für den die Regler gerade gelten, oder null für alle
  const settingsOf = (label) => own.get(label) ?? common;
  const isNormal = (settings) => Object.keys(NORMAL).every((id) => settings[id] === NORMAL[id]);

  // Ein stumm geschaltetes iPhone soll die Töne trotzdem abspielen, so wie alle anderen
  if (navigator.audioSession) navigator.audioSession.type = 'playback';

  const decode = (url, urgent) => {
    const file = loadFile(url, urgent);
    if (!buffers.has(url)) {
      buffers.set(url, file.then((blob) => blob.arrayBuffer()).then((data) => context.decodeAudioData(data)));
      buffers.get(url).catch(() => buffers.delete(url));
    }
    return buffers.get(url);
  };
  // Alle Töne gehen gemeinsam durch den Mischer. Nur wer eigene Einstellungen hat, bekommt einen eigenen Weg.
  const createFor = (settings) => {
    const chain = createChain(context, { withTempo, output, rooms });
    chain.apply(settings, 0);
    return chain;
  };
  let commonChain = createFor(common);
  const ownChains = new Map([...own].map(([label, settings]) => [label, createFor(settings)]));
  const channels = new Map();
  const isPlaying = (chain) => [...channels.values()].some(({ player, route }) => !player.paused && route?.chain === chain);

  // Schließt den Ton an den Weg an, der für ihn gilt. Läuft er gerade, wird weich übergeblendet.
  const connect = (channel) => {
    const { player, label, route: old } = channel;
    const chain = ownChains.get(label) ?? commonChain;
    chain.wake();
    if (old?.chain === chain) return;
    const send = new GainNode(context);
    player.output.connect(send).connect(chain.input);
    channel.route = { chain, send };
    if (!old) return;
    const now = context.currentTime;
    fade(send, 0, 1, now);
    fade(old.send, 1, 0, now);
    release(player, old);
  };
  const fade = ({ gain }, from, to, now) => {
    gain.setValueAtTime(from, now);
    gain.linearRampToValueAtTime(to, now + 0.02);
  };
  const release = (player, { chain, send }) => {
    if (!isPlaying(chain)) chain.rest();
    setTimeout(() => {
      player.output.disconnect(send);
      send.disconnect();
    }, 100);
  };
  // Nach einer Änderung an den Wegen: Laufende Töne wechseln sofort, die anderen beim nächsten Abspielen.
  const reroute = (channel) => {
    if (!channel.player.paused) return connect(channel);
    const old = channel.route;
    channel.route = undefined;
    if (old) release(channel.player, old);
  };
  const setRate = ({ player, label }) => {
    const { pitch, tempo } = settingsOf(label);
    // Die Geschwindigkeit ändert Tonhöhe und Tempo zusammen, der Mischer nimmt den Anteil vom Tempo wieder aus der Tonhöhe.
    player.setRate(2 ** (pitch / 12) * (withTempo ? tempo / 100 : 1), context.currentTime);
  };
  const createPlayer = ({ label }) => {
    const player = new MemoryPlayer(context, decode);
    const channel = { label, player };
    channels.set(label, channel);
    setRate(channel);
    player.addEventListener('play', () => connect(channel));
    player.addEventListener('pause', () => {
      if (channel.route && !isPlaying(channel.route.chain)) channel.route.chain.rest();
    });
    return player;
  };
  const rebuild = (needed) => {
    const replace = (chain, settings) => {
      if (!needed(chain)) return chain;
      chain.close();
      return createFor(settings);
    };
    commonChain = replace(commonChain, common);
    ownChains.forEach((chain, label) => ownChains.set(label, replace(chain, own.get(label))));
    channels.forEach(reroute);
  };
  context.audioWorklet?.addModule('/tempo-worklet.js').then(() => {
    withTempo = true;
    rebuild(() => true);
    channels.forEach(setRate);
  }, console.error);

  const toggle = element('button', { type: 'button', className: 'mixer-toggle' });
  const listen = element('button', { type: 'button', className: 'mixer-listen' }, 'Anhören');
  const reset = element('button', { type: 'button' });
  const hint = element('p');
  const rows = [];

  const createChoice = (label) => {
    const text = element('span');
    const input = element('input', { type: 'radio', name: key, checked: label === selected });
    input.addEventListener('change', () => {
      selected = label;
      refresh();
    });
    rows.push(() => {
      text.textContent = `${label ?? 'Alle'}${own.has(label) ? ' •' : ''}`;
      input.ariaLabel = `${label ?? 'Alle'}${own.has(label) ? ', eigene Einstellung' : ''}`;
    });
    return element('label', {}, input, text);
  };
  const createRow = ([id, { label, min, max, step, show }]) => {
    const value = element('output');
    const input = element('input', { type: 'range', min, max, step });
    input.addEventListener('input', () => {
      if (selected !== null && !own.has(selected)) {
        own.set(selected, { ...common });
        ownChains.set(selected, createFor(common));
        reroute(channels.get(selected));
      }
      settingsOf(selected)[id] = input.valueAsNumber;
      update();
    });
    rows.push(() => {
      input.value = settingsOf(selected)[id];
      value.textContent = show(settingsOf(selected)[id]);
      input.setAttribute('aria-valuetext', value.textContent);
    });
    return element('label', { hidden: id === 'tempo' && !canChangeTempo }, element('span', {}, label), value, input);
  };
  const choices = element('div', { className: 'choices', role: 'radiogroup', ariaLabel: 'Regler gelten für' },
    ...[null, ...labels].map(createChoice));
  const panel = element('div', { className: 'mixer', hidden: true },
    element('div', { className: 'mixer-target' }, choices, hint),
    ...Object.entries(GROUPS).map(([title, controls]) => element('fieldset', {},
      element('legend', {}, title), ...Object.entries(controls).map(createRow))),
    element('div', { className: 'mixer-actions' }, listen, reset));

  const refresh = () => {
    rows.forEach((row) => row());
    const changed = own.size > 0 || !isNormal(common);
    toggle.textContent = changed ? 'Regler •' : 'Regler';
    toggle.ariaLabel = `Regler für „${name}“${changed ? ', verändert' : ''}`;
    if (selected === null) {
      hint.textContent = own.size ? 'Gilt für alle Töne ohne eigene Einstellung. Die mit Punkt haben eine eigene.' : 'Gilt für alle Töne.';
      reset.textContent = 'Auf normal';
      reset.disabled = isNormal(common);
    } else {
      hint.textContent = own.has(selected) ? `Eigene Einstellung für „${selected}“, automatisch gespeichert.`
        : `„${selected}“ klingt wie bei „Alle“ eingestellt. Wenn du etwas änderst, gilt es nur für diesen Ton.`;
      reset.textContent = 'Wieder wie „Alle“';
      reset.disabled = !own.has(selected);
    }
  };
  const update = () => {
    (ownChains.get(selected) ?? commonChain).apply(settingsOf(selected));
    channels.forEach(setRate);
    refresh();
    storage(() => {
      localStorage.setItem(key, JSON.stringify(common));
      localStorage.setItem(ownKey, JSON.stringify(Object.fromEntries(own)));
    });
  };
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', !panel.hidden);
  });
  toggle.setAttribute('aria-expanded', false);
  listen.addEventListener('click', () => preview(selected));
  reset.addEventListener('click', () => {
    if (selected === null) common = { ...NORMAL };
    else {
      const old = ownChains.get(selected);
      own.delete(selected);
      ownChains.delete(selected);
      reroute(channels.get(selected));
      setTimeout(old.close, 100); // Erst wenn der Ton übergeblendet ist
    }
    update();
  });
  refresh();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) context.resume();
    else if ([...channels.values()].every(({ player }) => player.paused)) context.suspend(); // Spart Akku
  });

  return {
    toggle,
    panel,
    createPlayer,
    // „Alles stoppen“ baut die Wege neu auf, auf denen noch etwas klingt, damit auch Hall und Echo sofort enden.
    silence: () => rebuild((chain) => chain.awake),
  };
}
