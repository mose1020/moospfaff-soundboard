const board = document.querySelector('#board');
const volume = document.querySelector('#volume');
const pads = [];
const LOOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20.5 2.5v5h-5"/></svg>';

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function createPad({ label, url }) {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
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
    button.classList.remove('playing');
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

  audio.addEventListener('playing', () => {
    button.classList.add('playing');
    showProgress();
  });
  audio.addEventListener('pause', reset);
  audio.addEventListener('ended', () => {
    reset();
    audio.currentTime = 0; // Gleich zurückspulen, dann startet er beim nächsten Mal ohne Verzögerung
  });
  audio.addEventListener('error', markBroken);

  const start = () => audio.play().catch((error) => {
    if (error.name === 'NotSupportedError') markBroken();
  });
  const pad = {
    audio,
    // Erneutes Antippen startet den Ton von vorne. Läuft er in der Schleife, stoppt Antippen ihn.
    play() {
      if (audio.loop && !audio.paused) return pad.stop();
      if (audio.currentTime) audio.currentTime = 0;
      start();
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
  };
  button.addEventListener('click', pad.play);
  loopButton.addEventListener('click', pad.toggleLoop);
  setLoop(false);
  pads.push(pad);
  return tile;
}

function showMessage(text) {
  board.replaceChildren(element('p', { className: 'message' }, text));
}

const stopAll = () => pads.forEach((pad) => pad.stop());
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
    board.replaceChildren(...groups.map(({ name, sounds }) => element('section', {},
      ...(name ? [element('h2', {}, name)] : []),
      element('div', { className: 'grid' }, ...sounds.map(createPad)),
    )));
  }
} catch (error) {
  console.error(error);
  showMessage('Die Töne konnten nicht geladen werden. Läuft der Server noch?');
}
