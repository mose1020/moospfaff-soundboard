// Regler für eine Kategorie. Solange alles auf Normal steht, laufen die Töne unverändert am Mischer vorbei.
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

  let roomLength;
  return {
    input,
    apply(settings, glide = 0.02) {
      const set = (param, value) => (glide ? param.setTargetAtTime(value, context.currentTime, glide) : (param.value = value));
      if (settings.reverb && settings.room !== roomLength) {
        roomLength = settings.room;
        reverb.buffer = createRoom(context, roomLength);
      }
      if (tempo) {
        const active = settings.tempo !== 100;
        set(tempo.parameters.get('ratio'), 100 / settings.tempo);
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
      oscillators.forEach((oscillator) => oscillator.stop());
      input.disconnect();
      echoAgain.disconnect();
      limiter.disconnect();
    },
  };
}

export function createMixer({ name, sounds, preview, element, storage }) {
  const key = `mixer:${name}`;
  const canChangeTempo = 'audioWorklet' in (globalThis.BaseAudioContext?.prototype ?? {}) && isSecureContext;
  let settings = cleanSettings(storage(() => JSON.parse(localStorage.getItem(key))));
  let context, chain, sources, withTempo = false;
  const isNormal = () => Object.keys(NORMAL).every((id) => settings[id] === NORMAL[id]);

  const disconnect = () => {
    sources?.forEach((source) => source.disconnect());
    chain?.close();
    chain = undefined;
  };
  // Einmal angeschlossene Töne brauchen den Mischer auch dann, wenn wieder alles auf Normal steht.
  const needsChain = () => context && !chain && (sources || !isNormal());
  const connect = () => {
    disconnect();
    sources ??= sounds.map((audio) => context.createMediaElementSource(audio));
    chain = createChain(context, { withTempo });
    chain.apply(settings, 0);
    sources.forEach((source) => source.connect(chain.input));
  };
  const apply = () => {
    // Die Geschwindigkeit ändert Tonhöhe und Tempo zusammen, der Mischer nimmt den Anteil vom Tempo wieder aus der Tonhöhe.
    const rate = 2 ** (settings.pitch / 12) * (withTempo ? settings.tempo / 100 : 1);
    for (const audio of sounds) {
      audio.preservesPitch = false;
      audio.webkitPreservesPitch = false;
      audio.defaultPlaybackRate = rate; // Gilt auch nach dem Wechsel zwischen „Tiefer“ und „Höher“
      audio.playbackRate = rate;
    }
    if (needsChain()) connect();
    else chain?.apply(settings);
  };
  const open = () => {
    if (context) return;
    context = new AudioContext({ latencyHint: 'interactive' });
    if (!canChangeTempo) return;
    context.audioWorklet.addModule('/tempo-worklet.js').then(() => {
      withTempo = true;
      if (chain) connect();
      apply();
    }, console.error);
  };
  // Browser erlauben den Ton erst nach einem Antippen, deshalb wird hier jedes Mal geweckt.
  const prepare = () => {
    if (!context && isNormal()) return;
    open();
    if (needsChain()) connect();
    if (context.state !== 'running') context.resume();
  };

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
    prepare();
    apply();
    refresh();
    storage(() => localStorage.setItem(key, JSON.stringify(settings)));
  };
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', !panel.hidden);
    open();
  });
  toggle.setAttribute('aria-expanded', false);
  listen.addEventListener('click', preview);
  reset.addEventListener('click', () => {
    settings = { ...NORMAL };
    update();
  });
  if (!isNormal()) open();
  apply();
  refresh();

  return {
    toggle,
    panel,
    prepare,
    silence: disconnect, // „Alles stoppen“ beendet auch Hall und Echo sofort, der nächste Ton schließt wieder an
  };
}
