import { createMixer } from './mixer.js';
import { createFilePlayer } from './players.js';

const MIXER_FOR = ['Geist']; // Diese Kategorien bekommen Regler
const board = document.querySelector('#board');
const volume = document.querySelector('#volume');
const pads = [];
const mixers = [];
const LOOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20.5 2.5v5h-5"/></svg>';

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function createPad({ label, urls, long }, createPlayer = createFilePlayer) {
  let url = urls.at(-1);
  const audio = createPlayer({ label, long });
  audio.select(url);
  audio.volume = volume.value / 100;

  const button = element('button', { type: 'button', className: 'pad' }, label);
  if (pads.length < 9) button.append(element('kbd', { ariaHidden: 'true' }, String(pads.length + 1)));
  const loopButton = element('button', { type: 'button', className: 'loop', ariaLabel: `Dauerschleife für „${label}“`, innerHTML: `${LOOP_ICON}<span></span>` });
  const tile = element('div', { className: 'tile' }, button, loopButton);

  let frame; // In der Schleife kommt "playing" bei jeder Runde, es soll aber nur eine Anzeige laufen
  const showProgress = () => {
    cancelAnimationFrame(frame);
    button.style.setProperty('--progress', audio.duration ? audio.currentTime / audio.duration : 0);
    if (!audio.paused) frame = requestAnimationFrame(showProgress);
  };
  const setLoop = (on) => {
    audio.loop = on;
    loopButton.classList.toggle('active', on);
    loopButton.setAttribute('aria-pressed', on);
    loopButton.querySelector('span').textContent = on ? 'Schleife an' : 'Schleife aus';
  };
  const reset = () => {
    button.classList.remove('playing', 'loading');
    button.style.setProperty('--progress', 0);
  };
  const markBroken = () => {
    if (button.classList.contains('broken')) return;
    reset();
    setLoop(false);
    loopButton.disabled = true;
    button.classList.add('broken');
    button.append(element('small', {}, 'Lässt sich nicht abspielen'));
  };

  audio.addEventListener('waiting', () => button.classList.add('loading'));
  audio.addEventListener('playing', () => {
    button.classList.remove('loading');
    button.classList.add('playing');
    showProgress();
  });
  audio.addEventListener('pause', () => {
    reset();
    load();
  });
  audio.addEventListener('ended', () => {
    reset();
    audio.currentTime = 0; // Gleich zurückspulen, dann startet er beim nächsten Mal ohne Verzögerung
  });
  audio.addEventListener('error', markBroken);

  // Wechselt die Fassung erst, wenn der Ton nicht mehr läuft. So bricht der Schalter nie etwas ab.
  const load = () => {
    if (audio.paused) audio.select(url);
  };
  const pad = {
    audio,
    // Erneutes Antippen startet den Ton von vorne. Ein Lied und eine Schleife stoppt es.
    play() {
      if ((audio.loop || long) && !audio.paused) pad.stop();
      else pad.restart();
    },
    restart() {
      pad.onuse?.();
      audio.select(url);
      if (audio.currentTime) audio.currentTime = 0;
      audio.play().catch((error) => {
        if (error.name === 'NotSupportedError') markBroken();
      });
    },
    // Schaltet nur um, damit ein Verklicken nie etwas startet oder abbricht.
    // Ein laufender Ton geht in die Schleife über oder spielt nach dem Ausschalten noch zu Ende.
    toggleLoop() {
      setLoop(!audio.loop);
    },
    stop() {
      audio.pause();
      audio.currentTime = 0;
    },
    useVariant(index) {
      url = urls[index] ?? urls[0];
      load();
    },
    // Erst die eingestellte Fassung aller Töne laden, danach die übrigen
    keepCurrent: () => audio.keep(url),
    keepOthers: () => urls.filter((other) => other !== url).forEach((other) => audio.keep(other)),
  };
  button.addEventListener('click', pad.play);
  loopButton.addEventListener('click', pad.toggleLoop);
  setLoop(false);
  pads.push(pad);
  return { pad, tile };
}

// Schalter neben dem Namen der Kategorie, etwa „Tiefer | Höher“. Am Anfang gilt die letzte Fassung.
function createSwitch(name, variants, groupPads) {
  const key = `variant:${name}`;
  const saved = variants.indexOf(storage(() => localStorage.getItem(key)));
  const use = (index) => groupPads.forEach((pad) => pad.useVariant(index));
  const options = variants.map((variant, index) => {
    const input = element('input', { type: 'radio', name: key, checked: index === (saved < 0 ? variants.length - 1 : saved) });
    input.addEventListener('change', () => {
      use(index);
      storage(() => localStorage.setItem(key, variant));
    });
    return element('label', {}, input, element('span', {}, variant));
  });
  if (saved >= 0) use(saved);
  return element('div', { className: 'switch', role: 'radiogroup', ariaLabel: `Fassung für „${name}“` }, ...options);
}

function createSection({ name, variants, sounds }) {
  let latest;
  const mixer = MIXER_FOR.includes(name) && createMixer({
    name,
    labels: sounds.map(({ label }) => label),
    // „Anhören“ spielt den gewählten Ton, bei „Alle“ den zuletzt benutzten
    preview: (label) => (label === null ? latest : created[sounds.findIndex((sound) => sound.label === label)].pad).restart(),
    element,
    storage,
  });
  const created = sounds.map((sound) => createPad(sound, mixer?.createPlayer));
  const heading = element('div', { className: 'heading' });
  if (name) heading.append(element('h2', {}, name));
  if (variants.length > 1) heading.append(createSwitch(name, variants, created.map(({ pad }) => pad)));
  const nodes = [heading];
  if (mixer) {
    latest = created[0].pad;
    created.forEach(({ pad }) => { pad.onuse = () => { latest = pad; }; });
    mixers.push(mixer);
    heading.append(mixer.toggle);
    nodes.push(mixer.panel);
  }
  return element('section', {}, ...nodes, element('div', { className: 'grid' }, ...created.map(({ tile }) => tile)));
}

function showMessage(text) {
  board.replaceChildren(element('p', { className: 'message' }, text));
}

const stopAll = () => {
  pads.forEach((pad) => pad.stop());
  mixers.forEach((mixer) => mixer.silence());
};
document.querySelector('#stop').addEventListener('click', stopAll);

function storage(action) {
  try { return action(); } catch { return null; } // Im privaten Modus teils gesperrt
}
volume.value = storage(() => localStorage.getItem('volume')) ?? 100;
volume.addEventListener('input', () => {
  pads.forEach(({ audio }) => { audio.volume = volume.value / 100; });
  storage(() => localStorage.setItem('volume', volume.value));
});

// Auf iPhones ändern nur die Tasten am Gerät die Lautstärke, der Regler hätte keine Wirkung.
const probe = new Audio();
probe.volume = 0.5;
volume.closest('label').hidden = probe.volume !== 0.5;

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === 'Escape') return stopAll();
  // Mit Umschalt liefert event.key "!" statt "1", deshalb zählt die Taste selbst
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
  const pad = digit && pads[digit - 1];
  if (pad) event.shiftKey ? pad.toggleLoop() : pad.play();
});

try {
  const response = await fetch('/api/sounds');
  if (!response.ok) throw new Error(`Status ${response.status}`);
  const groups = await response.json();
  if (!groups.length) {
    showMessage('Noch keine Töne da. Lege Tondateien in den Ordner „sounds“ und lade die Seite neu.');
  } else {
    board.replaceChildren(...groups.map(createSection));
    pads.forEach((pad) => pad.keepCurrent());
    pads.forEach((pad) => pad.keepOthers());
  }
} catch (error) {
  console.error(error);
  showMessage('Die Töne konnten nicht geladen werden. Läuft der Server noch?');
}
