// Windows-Programm: startet den Soundboard-Server im Hintergrund und zeigt ihn in einem eigenen Fenster.
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from 'electron';
import updater from 'electron-updater';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSoundboard } from '../server.js';

const { autoUpdater } = updater;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 18095; // Fester Port, damit sich die Seite die Lautstärke merken kann
const smokeTest = process.argv.find((arg) => arg.startsWith('--smoke-test='))?.slice('--smoke-test='.length);
const updateTest = process.argv.includes('--update-test');

let window;

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = createSoundboard();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

function setUpUpdates() {
  autoUpdater.autoDownload = false; // Erst laden, wenn man es auf der Seite anklickt
  autoUpdater.autoInstallOnAppQuit = false;
  const send = (state, data = {}) => window?.webContents.send('update', { state, ...data });
  autoUpdater.on('update-available', ({ version }) => send('available', { version }));
  autoUpdater.on('update-not-available', () => send('none'));
  autoUpdater.on('download-progress', ({ percent }) => send('progress', { percent: Math.round(percent) }));
  autoUpdater.on('update-downloaded', ({ version }) => send('ready', { version }));

  // Ohne Internet schlägt die Suche fehl. Das ist normal und darf den Betrieb nicht stören.
  const attempt = (action) => async () => {
    try {
      await action();
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };
  ipcMain.handle('update:check', attempt(() => autoUpdater.checkForUpdates()));
  ipcMain.handle('update:download', attempt(() => autoUpdater.downloadUpdate()));
  ipcMain.handle('update:install', attempt(() => autoUpdater.quitAndInstall(true, true)));
  ipcMain.handle('version', () => app.getVersion());
}

// Für den automatischen Bau: prüft, ob das fertige Programm lädt und einen Ton abspielt.
async function runSmokeTest(file) {
  const result = await window.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < 100 && !document.querySelector('.pad'); i++) await wait(100);
    // Bei Kategorien mit Schalter kommt jeder Ton einmal je Fassung dran
    const rounds = [...document.querySelectorAll('section')].flatMap((section) => {
      const options = [...section.querySelectorAll('.switch input')];
      return (options.length ? options : [null]).map((option) => ({ option, pads: [...section.querySelectorAll('.pad')] }));
    });
    const pads = rounds.flatMap(({ option, pads }) => pads.map((pad) => ({ option, pad })));
    const played = [];
    for (const { option, pad } of pads) {
      option?.click();
      pad.click();
      for (let i = 0; i < 50 && !pad.classList.contains('playing'); i++) await wait(50);
      if (pad.classList.contains('playing')) played.push(pad.firstChild.textContent);
      document.querySelector('#stop').click();
      await wait(50);
    }
    const banner = document.querySelector('.banner');
    return { title: document.title, version: await window.desktop.version(), info: !document.querySelector("#app-info").hidden, pads: pads.length, played: played.length,
      broken: document.querySelectorAll('.broken').length, picture: banner.complete && banner.naturalWidth > 0 };
  })()`, true);
  result.ok = result.pads > 0 && result.played === result.pads && result.broken === 0 && result.picture && result.info && result.version === app.getVersion();
  await writeFile(`${file}.png`, (await window.webContents.capturePage()).toPNG());
  await writeFile(`${file}.json`, JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
}

// Für den automatischen Bau: klickt sich durch eine Aktualisierung, wie man es von Hand tun würde.
async function runUpdateTest() {
  await window.webContents.executeJavaScript(`(async () => {
    const button = document.querySelector('#update button');
    for (const label of ['Jetzt laden', 'Jetzt installieren']) {
      while (button.hidden || button.textContent !== label) await new Promise((resolve) => setTimeout(resolve, 200));
      button.click();
    }
  })()`, true);
}

async function start() {
  await app.whenReady();
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'dark'; // Blendet nicht im dunklen Saal
  setUpUpdates();
  const port = await listen(PORT).catch(() => listen(0));
  const url = `http://127.0.0.1:${port}`;

  window = new BrowserWindow({
    width: 1100,
    height: 860,
    minWidth: 360,
    minHeight: 480,
    backgroundColor: '#16181d',
    title: 'Moospfaff Soundboard',
    webPreferences: {
      preload: path.join(HERE, 'preload.cjs'),
      backgroundThrottling: false, // Töne laufen auch weiter, wenn das Fenster verdeckt ist
    },
  });
  // Links zu den Quellen öffnen im normalen Browser, das Fenster selbst bleibt beim Soundboard.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) shell.openExternal(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('closed', () => { window = undefined; });
  await window.loadURL(url);
  if (smokeTest) await runSmokeTest(smokeTest);
  if (updateTest) await runUpdateTest();
}

app.on('window-all-closed', () => app.quit());
app.on('second-instance', () => {
  if (window?.isMinimized()) window.restore();
  window?.focus();
});

if (app.requestSingleInstanceLock()) {
  start().catch((error) => {
    console.error(error);
    app.exit(1);
  });
} else {
  app.quit();
}
