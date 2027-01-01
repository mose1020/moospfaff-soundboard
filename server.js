import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const AUDIO_TYPES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};
const PAGE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const byName = (a, b) => a.localeCompare(b, 'de', { numeric: true });
const isAudio = (name) => !name.startsWith('.') && path.extname(name).toLowerCase() in AUDIO_TYPES;

// "01_Tor-Hymne.mp3" -> "Tor-Hymne": Die Zahl vorne dient nur zum Sortieren.
export function labelFor(fileName) {
  const base = path.basename(fileName, path.extname(fileName));
  return base.replace(/^\d+[\s_.-]+(?=\S)/, '').replaceAll('_', ' ').trim() || base;
}

const isFolder = (entry) => entry.isDirectory() && !entry.name.startsWith('.');
const LONG = 1_000_000; // Bytes, darüber ist es eher ein ganzes Lied als ein kurzer Ton

async function readFolder(soundsDir, ...folders) {
  const dir = path.join(soundsDir, ...folders);
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => byName(a.name, b.name));
  const sounds = await Promise.all(entries.filter((e) => e.isFile() && isAudio(e.name)).map(async ({ name }) => ({
    label: labelFor(name),
    url: ['/sounds', ...[...folders, name].map(encodeURIComponent)].join('/'),
    long: (await stat(path.join(dir, name))).size > LONG,
  })));
  return { sounds, folders: entries.filter(isFolder).map((e) => e.name) };
}

// Unterordner einer Kategorie sind Fassungen derselben Töne, etwa tiefer und höher.
// Gleich benannte Töne teilen sich einen Knopf, "urls" hat dann eine Adresse je Fassung.
async function readVariants(soundsDir, category, folders) {
  const variants = [];
  for (const folder of folders) {
    const { sounds } = await readFolder(soundsDir, category, folder);
    if (sounds.length) variants.push({ name: labelFor(folder), sounds });
  }
  const labels = [...new Set(variants.flatMap(({ sounds }) => sounds.map((s) => s.label)))];
  const sounds = labels.map((label) => {
    const found = variants.map((variant) => variant.sounds.find((s) => s.label === label));
    const fallback = found.find(Boolean); // Fehlt ein Ton in einer Fassung, springt eine andere ein
    return { label, urls: found.map((s) => (s ?? fallback).url), long: fallback.long };
  });
  return { names: variants.map((v) => v.name), sounds };
}

// Dateien direkt in sounds/ stehen in der Gruppe "", jeder Unterordner ist eine eigene Gruppe.
export async function listSounds(soundsDir) {
  const root = await readFolder(soundsDir);
  const groups = [];
  for (const folder of ['', ...root.folders]) {
    const { sounds, folders } = folder ? await readFolder(soundsDir, folder) : { sounds: root.sounds, folders: [] };
    const variants = await readVariants(soundsDir, folder, folders);
    const group = {
      name: folder && labelFor(folder),
      variants: variants.names,
      sounds: [...sounds.map(({ label, url, long }) => ({ label, urls: [url], long })), ...variants.sounds],
    };
    if (group.sounds.length) groups.push(group);
  }
  return groups;
}

// Liefert den echten Pfad nur, wenn er innerhalb von baseDir liegt.
async function resolveInside(baseDir, relative) {
  if (relative.includes('\0')) return null;
  try {
    const base = await realpath(baseDir);
    const file = await realpath(path.join(base, relative));
    if (!file.startsWith(base + path.sep)) return null;
    const info = await stat(file);
    return info.isFile() ? { file, size: info.size, etag: `"${info.size}-${Math.round(info.mtimeMs)}"` } : null;
  } catch {
    return null;
  }
}

// Safari spielt Ton nur ab, wenn der Server Teilabrufe (Range) beherrscht.
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : 'invalid';
}

function sendFile(req, res, { file, size, etag }, type) {
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache', // Der Browser behält die Datei und fragt nur nach, ob sie sich geändert hat
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers).end();
    return;
  }
  const sameFile = [undefined, etag].includes(req.headers['if-range']);
  const range = sameFile ? parseRange(req.headers.range, size) : null;
  if (range === 'invalid') {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    headers['Content-Length'] = range.end - range.start + 1;
  } else {
    headers['Content-Length'] = size;
  }
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD' || size === 0) {
    res.end();
    return;
  }
  // Abgebrochene Abrufe sind normal, etwa wenn ein Ton neu gestartet wird.
  if (res.destroyed) return;
  pipeline(createReadStream(file, range ?? {}), res, () => {});
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
}

export function createSoundboard({
  soundsDir = path.join(ROOT, 'sounds'),
  publicDir = path.join(ROOT, 'public'),
} = {}) {
  return createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Nicht erlaubt');

      let pathname;
      try {
        pathname = decodeURIComponent(req.url.split('?')[0]);
      } catch {
        return sendText(res, 400, 'Ungültige Adresse');
      }

      if (pathname === '/api/sounds') {
        const body = JSON.stringify(await listSounds(soundsDir));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }

      const isSound = pathname.startsWith('/sounds/');
      const relative = isSound ? pathname.slice('/sounds/'.length) : pathname === '/' ? 'index.html' : pathname.slice(1);
      const type = (isSound ? AUDIO_TYPES : PAGE_TYPES)[path.extname(relative).toLowerCase()];
      const found = type && (await resolveInside(isSound ? soundsDir : publicDir, relative));
      return found ? sendFile(req, res, found, type) : sendText(res, 404, 'Nicht gefunden');
    } catch (error) {
      console.error(error);
      if (!res.headersSent) sendText(res, 500, 'Serverfehler');
      else res.destroy();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8095);
  const host = process.env.HOST ?? '127.0.0.1';
  createSoundboard().listen(port, host, () => {
    console.log(`Soundboard läuft: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
  // Als erster Prozess in einem Container beendet sich Node nicht von selbst.
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit());
}
