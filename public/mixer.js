// Regler für eine Kategorie. Solange alles auf Normal steht, gibt der Mischer die Töne unverändert weiter.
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

export function createChain(context, { withTempo }) {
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

  const limiter = new WaveShaperNode(context, { curve: LIMIT_CURVE });
  volume.connect(gain(1 / HEADROOM)).connect(limiter).connect(context.destination);

  let roomLength, roomTimer;
  const setRoom = (length) => {
    roomLength = length;
    reverb.buffer = createRoom(context, length);
  };
  return {
    input,
    apply(settings, glide = 0.02) {
      const set = (param, value) => (glide ? param.setTargetAtTime(value, context.currentTime, glide) : (param.value = value));
      clearTimeout(roomTimer);
      if (settings.reverb && settings.room !== roomLength) {
        // Einen neuen Raum zu berechnen dauert etwas, deshalb nicht bei jedem Zwischenschritt des Reglers
        if (roomLength && glide) roomTimer = setTimeout(setRoom, 150, settings.room);
        else setRoom(settings.room);
      }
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
      const now = context.currentTime;
      volume.gain.cancelScheduledValues(now);
      volume.gain.setValueAtTime(volume.gain.value, now);
      volume.gain.linearRampToValueAtTime(0, now + SOFT);
      setTimeout(() => {
        oscillators.forEach((oscillator) => oscillator.stop());
        input.disconnect();
        echoAgain.disconnect();
        limiter.disconnect();
      }, 100);
    },
  };
}

export function createMixer({ name, preview, element, storage }) {
  const key = `mixer:${name}`;
  const context = new AudioContext({ latencyHint: 'interactive' });
  const canChangeTempo = Boolean(context.audioWorklet); // Fehlt ohne https, außer auf dem eigenen Rechner
  const players = [];
  const buffers = new Map();
  let settings = cleanSettings(storage(() => JSON.parse(localStorage.getItem(key))));
  let chain, withTempo = false;
  const isNormal = () => Object.keys(NORMAL).every((id) => settings[id] === NORMAL[id]);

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
  // „Alles stoppen“ baut den Mischer neu auf, damit auch Hall und Echo sofort enden.
  const connect = () => {
    const old = chain;
    chain = createChain(context, { withTempo });
    chain.apply(settings, 0);
    players.forEach((player) => player.output.connect(chain.input));
    if (!old) return;
    // Was noch ausklingt, soll im neuen Mischer keinen Hall mehr auslösen
    chain.input.gain.setValueAtTime(0, context.currentTime);
    chain.input.gain.setValueAtTime(1, context.currentTime + SOFT);
    old.close();
    setTimeout(() => players.forEach((player) => player.output.disconnect(old.input)), 100);
  };
  const apply = () => {
    // Die Geschwindigkeit ändert Tonhöhe und Tempo zusammen, der Mischer nimmt den Anteil vom Tempo wieder aus der Tonhöhe.
    const rate = 2 ** (settings.pitch / 12) * (withTempo ? settings.tempo / 100 : 1);
    players.forEach((player) => player.setRate(rate, context.currentTime));
    chain.apply(settings);
  };
  const createPlayer = () => {
    const player = new MemoryPlayer(context, decode);
    players.push(player);
    player.output.connect(chain.input);
    apply();
    return player;
  };
  connect();
  context.audioWorklet?.addModule('/tempo-worklet.js').then(() => {
    withTempo = true;
    connect();
    apply();
  }, console.error);

  const toggle = element('button', { type: 'button', className: 'mixer-toggle' });
  const listen = element('button', { type: 'button', className: 'mixer-listen' }, 'Anhören');
  const reset = element('button', { type: 'button' }, 'Alles auf normal');
  const rows = [];
  const createRow = ([id, { label, min, max, step, show }]) => {
    const value = element('output');
    const input = element('input', { type: 'range', min, max, step });
    input.addEventListener('input', () => {
      settings[id] = input.valueAsNumber;
      update();
    });
    rows.push(() => {
      input.value = settings[id];
      value.textContent = show(settings[id]);
      input.setAttribute('aria-valuetext', value.textContent);
    });
    return element('label', { hidden: id === 'tempo' && !canChangeTempo }, element('span', {}, label), value, input);
  };
  const panel = element('div', { className: 'mixer', hidden: true },
    ...Object.entries(GROUPS).map(([title, controls]) => element('fieldset', {},
      element('legend', {}, title), ...Object.entries(controls).map(createRow))),
    element('div', { className: 'mixer-actions' }, listen, reset));

  const refresh = () => {
    rows.forEach((row) => row());
    toggle.textContent = isNormal() ? 'Regler' : 'Regler •';
    toggle.ariaLabel = `Regler für „${name}“${isNormal() ? '' : ', verändert'}`;
    reset.disabled = isNormal();
  };
  const update = () => {
    apply();
    refresh();
    storage(() => localStorage.setItem(key, JSON.stringify(settings)));
  };
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', !panel.hidden);
  });
  toggle.setAttribute('aria-expanded', false);
  listen.addEventListener('click', preview);
  reset.addEventListener('click', () => {
    settings = { ...NORMAL };
    update();
  });
  refresh();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) context.resume();
    else if (players.every((player) => player.paused)) context.suspend(); // Spart Akku
  });

  return {
    toggle,
    panel,
    createPlayer,
    silence: connect,
  };
}
