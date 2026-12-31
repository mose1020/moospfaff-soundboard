// Hinweis auf neue Versionen. Nur im Windows-Programm aktiv, auf der normalen Website passiert hier nichts.
const { desktop } = window;

if (desktop) {
  const notice = document.querySelector('#update');
  const text = notice.querySelector('span');
  const action = notice.querySelector('button');
  const later = document.querySelector('#update-later');
  const check = document.querySelector('#update-check');
  let manual = false;

  const show = (message, label, onClick) => {
    text.textContent = message;
    action.textContent = label ?? '';
    action.hidden = !label;
    action.onclick = onClick ?? null;
    notice.hidden = false;
  };
  const failed = (message) => (ok) => { if (!ok) show(message); };
  const download = () => {
    show('Die neue Version wird geladen …');
    desktop.download().then(failed('Das Laden hat nicht geklappt. Bitte später noch einmal versuchen.'));
  };

  desktop.onUpdate(({ state, version, percent }) => {
    if (state === 'available') show(`Neue Version ${version} ist da.`, 'Jetzt laden', download);
    else if (state === 'progress') show(`Die neue Version wird geladen … ${percent} %`);
    else if (state === 'ready') show(`Version ${version} ist bereit. Das Programm startet dafür kurz neu.`, 'Jetzt installieren', () => desktop.install());
    else if (state === 'none' && manual) show('Du hast schon die neueste Version.');
  });

  later.addEventListener('click', () => { notice.hidden = true; });
  check.addEventListener('click', () => {
    manual = true;
    show('Suche nach einer neuen Version …');
    desktop.check().then(failed('Die Suche hat nicht geklappt. Ist dieser PC mit dem Internet verbunden?'));
  });

  document.querySelector('#version').textContent = `Version ${await desktop.version()}`;
  document.querySelector('#app-info').hidden = false;
  desktop.check(); // Beim Start still suchen, ohne Internet erscheint nichts
}
