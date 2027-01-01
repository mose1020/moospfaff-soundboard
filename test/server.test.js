import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSoundboard, labelFor } from '../server.js';

let dir, server, base;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'soundboard-'));
  const sounds = path.join(dir, 'sounds');
  await mkdir(path.join(sounds, 'Fasnacht & Co'), { recursive: true });
  await writeFile(path.join(dir, 'geheim.mp3'), 'geheim');
  await writeFile(path.join(sounds, '10_Ende.mp3'), 'ende');
  await writeFile(path.join(sounds, '2_Anfang.mp3'), '0123456789');
  await writeFile(path.join(sounds, 'notiz.txt'), 'kein Ton');
  await writeFile(path.join(sounds, 'Fasnacht & Co', 'Größe #1.wav'), 'wav');
  for (const file of ['1_Tiefer/1_Grund.mp3', '1_Tiefer/2_Moos.mp3', '2_Höher/1_Grund.mp3']) {
    await mkdir(path.dirname(path.join(sounds, 'Geist', file)), { recursive: true });
    await writeFile(path.join(sounds, 'Geist', file), file);
  }
  await writeFile(path.join(sounds, 'Lied.mp3'), Buffer.alloc(1_000_001));
  await symlink(path.join(dir, 'geheim.mp3'), path.join(sounds, 'Fasnacht & Co', 'link.mp3'));
  server = createSoundboard({ soundsDir: sounds });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true });
});

// fetch() kürzt "../" selbst heraus, deshalb hier der rohe Abruf.
const rawStatus = (rawPath) => new Promise((resolve, reject) => {
  const { port } = server.address();
  request({ host: '127.0.0.1', port, path: rawPath }, (res) => { res.resume(); resolve(res.statusCode); })
    .on('error', reject).end();
});

test('Namen werden aus dem Dateinamen gebildet', () => {
  assert.equal(labelFor('01_Tor_Hymne.mp3'), 'Tor Hymne');
  assert.equal(labelFor('99 Luftballons.mp3'), 'Luftballons');
  assert.equal(labelFor('112.mp3'), '112');
});

test('Liste ist sortiert, gruppiert und enthält nur Töne', async () => {
  const groups = await (await fetch(`${base}/api/sounds`)).json();
  assert.deepEqual(groups.map((g) => g.name), ['', 'Fasnacht & Co', 'Geist']);
  assert.deepEqual(groups[0].sounds.map((s) => s.label), ['Anfang', 'Ende', 'Lied']);
  assert.deepEqual(groups[0].sounds.map((s) => s.long), [false, false, true]);
});

test('Unterordner einer Kategorie sind Fassungen desselben Tons', async () => {
  const groups = await (await fetch(`${base}/api/sounds`)).json();
  assert.deepEqual(groups[1].variants, []);
  const { variants, sounds } = groups[2];
  assert.deepEqual(variants, ['Tiefer', 'Höher']);
  assert.deepEqual(sounds.map((s) => s.label), ['Grund', 'Moos']);
  const texts = (sound) => Promise.all(sound.urls.map(async (url) => (await fetch(base + url)).text()));
  assert.deepEqual(await texts(sounds[0]), ['1_Tiefer/1_Grund.mp3', '2_Höher/1_Grund.mp3']);
  assert.deepEqual(await texts(sounds[1]), ['1_Tiefer/2_Moos.mp3', '1_Tiefer/2_Moos.mp3'], 'fehlt eine Fassung, springt die andere ein');
});

test('Umlaute und Sonderzeichen im Namen funktionieren', async () => {
  const groups = await (await fetch(`${base}/api/sounds`)).json();
  const sound = groups[1].sounds.find((s) => s.label === 'Größe #1');
  const response = await fetch(base + sound.urls[0]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  assert.equal(await response.text(), 'wav');
});

test('Teilabrufe', async () => {
  const get = (range) => fetch(`${base}/sounds/2_Anfang.mp3`, { headers: { range } });
  const part = await get('bytes=2-4');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  assert.equal(await (await get('bytes=7-')).text(), '789');
  assert.equal(await (await get('bytes=-2')).text(), '89');
  assert.equal((await get('bytes=50-')).status, 416);
});

test('Unveränderte Dateien werden nicht noch einmal übertragen', async () => {
  const url = `${base}/sounds/2_Anfang.mp3`;
  const etag = (await fetch(url)).headers.get('etag');
  const again = await fetch(url, { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  const part = (ifRange) => fetch(url, { headers: { range: 'bytes=2-4', 'if-range': ifRange } });
  assert.equal((await part(etag)).status, 206);
  assert.equal((await part('"alt"')).status, 200, 'geänderte Datei kommt ganz');
  await writeFile(path.join(dir, 'sounds', '2_Anfang.mp3'), '01234567890');
  assert.equal((await fetch(url, { headers: { 'if-none-match': etag } })).status, 200);
  await writeFile(path.join(dir, 'sounds', '2_Anfang.mp3'), '0123456789');
});

test('Nichts außerhalb der freigegebenen Ordner ist erreichbar', async () => {
  assert.equal(await rawStatus('/sounds/../geheim.mp3'), 404);
  assert.equal(await rawStatus('/sounds/..%2fgeheim.mp3'), 404);
  assert.equal(await rawStatus('/../server.js'), 404);
  assert.equal(await rawStatus('/sounds/Fasnacht%20&%20Co/link.mp3'), 404);
  assert.equal(await rawStatus('/sounds/notiz.txt'), 404);
  assert.equal(await rawStatus('/%E0%A4%A'), 400);
});

test('Startseite wird ausgeliefert, Schreiben ist nicht erlaubt', async () => {
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Moospfaff Soundboard/);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
});
