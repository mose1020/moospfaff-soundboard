// Alle kurzen Töne werden einmal geladen und bleiben im Speicher. So starten sie auch bei langsamer Verbindung sofort.
const files = new Map();
const waiting = [];
let active = 0;

function next() {
  while (active < 2 && waiting.length) { // Wenige auf einmal, damit ein eiliger Ton schnell drankommt
    active++;
    waiting.shift().run().finally(() => {
      active--;
      next();
    });
  }
}

// Mit "urgent" rückt eine Datei in der Warteschlange nach vorne, etwa weil man den Knopf schon gedrückt hat.
export function loadFile(url, urgent = false) {
  if (!files.has(url)) {
    files.set(url, new Promise((resolve, reject) => {
      const run = async () => {
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Status ${response.status}`);
          resolve(await response.blob());
        } catch (error) {
          files.delete(url); // Beim nächsten Mal neu versuchen
          reject(error);
        }
      };
      waiting.push({ url, run });
    }));
  }
  if (urgent) {
    const index = waiting.findIndex((entry) => entry.url === url);
    if (index > 0) waiting.unshift(...waiting.splice(index, 1));
  }
  next();
  return files.get(url);
}

// Normaler Ton: ein <audio>-Element, das seine Datei aus dem Speicher bekommt, sobald sie da ist.
export function createFilePlayer({ long }) {
  const audio = new Audio();
  audio.preload = 'none'; // Ein ganzes Lied lädt erst beim Abspielen, sonst bremst es die kurzen Töne aus
  const inMemory = new Map();
  let used;
  audio.select = (url) => {
    audio.url = url;
    const address = inMemory.get(url) ?? url;
    if (address === used) return;
    used = address;
    audio.src = address;
  };
  audio.keep = async (url) => {
    if (long) return;
    try {
      inMemory.set(url, URL.createObjectURL(await loadFile(url)));
    } catch {
      // Dann lädt das Element die Datei selbst und meldet, falls sie kaputt ist
    }
    if (url !== audio.url || !audio.paused) return;
    if (inMemory.has(url)) audio.select(url);
    audio.preload = 'auto'; // Erst nach select(), sonst beginnt ein zweiter Abruf, der die Datei aus dem Zwischenspeicher wirft
  };
  return audio;
}

// Ton für den Mischer: lässt sich wie ein <audio>-Element bedienen, spielt aber direkt aus dem Speicher.
export class MemoryPlayer extends EventTarget {
  paused = true;
  url;
  #context; #output; #decode; #buffer; #node; #fade; #loop = false; #rate = 1; #position = 0; #since = 0;

  constructor(context, decode) {
    super();
    this.#context = context;
    this.#decode = decode;
    this.#output = new GainNode(context);
  }

  get output() { return this.#output; }
  get duration() { return this.#buffer?.duration ?? NaN; }
  get volume() { return this.#output.gain.value; }
  set volume(value) { this.#output.gain.value = value; }
  get loop() { return this.#loop; }
  set loop(value) {
    this.#settle();
    this.#loop = value;
    if (this.#node) this.#node.loop = value;
  }
  get currentTime() {
    const time = this.#node ? this.#position + (this.#context.currentTime - this.#since) * this.#rate : this.#position;
    return this.#buffer ? (this.#loop ? time % this.duration : Math.min(time, this.duration)) : 0;
  }
  set currentTime(_zero) {
    if (!this.#node) this.#position = 0; // play() beginnt ohnehin immer von vorne
  }
  setRate(rate, at) {
    this.#settle();
    this.#rate = rate;
    this.#node?.playbackRate.setValueAtTime(rate, at);
  }

  select(url) {
    if (url === this.url) return;
    this.url = url;
    this.#buffer = undefined;
    queueMicrotask(() => { if (url === this.url) this.keep(url); }); // Beim Aufbau der Seite wird oft gleich noch umgeschaltet
  }
  async keep(url, urgent) {
    try {
      const buffer = await this.#decode(url, urgent);
      if (url !== this.url || this.#buffer) return;
      this.#buffer = buffer;
      if (!this.paused) this.#start();
    } catch (error) {
      console.error(error);
      if (url === this.url) this.dispatchEvent(new Event('error'));
    }
  }

  async play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
    this.#context.resume(); // Muss direkt beim Antippen passieren, sonst bleibt es auf dem iPhone stumm
    if (this.#buffer) this.#start();
    else {
      this.dispatchEvent(new Event('waiting'));
      this.keep(this.url, true); // Startet, sobald die Datei da ist
    }
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.#end();
    this.#position = 0;
    this.dispatchEvent(new Event('pause'));
  }

  #settle() {
    this.#position = this.currentTime;
    this.#since = this.#context.currentTime;
  }
  #start() {
    this.#end();
    const node = new AudioBufferSourceNode(this.#context, { buffer: this.#buffer, loop: this.#loop, playbackRate: this.#rate });
    this.#fade = new GainNode(this.#context);
    node.connect(this.#fade).connect(this.#output);
    node.onended = () => {
      if (node !== this.#node) return;
      this.#node = undefined;
      this.#position = 0;
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
      this.dispatchEvent(new Event('ended'));
    };
    this.#node = node;
    this.#position = 0;
    this.#since = this.#context.currentTime;
    node.start();
    // Erst melden, wenn wirklich etwas zu hören ist: Der Browser gibt den Ton nach dem ersten Antippen frei.
    this.#context.resume().then(() => {
      if (node === this.#node) this.dispatchEvent(new Event('playing'));
    });
  }
  // In ein paar Millisekunden ausblenden, sonst knackt es
  #end() {
    if (!this.#node) return;
    const now = this.#context.currentTime;
    this.#fade.gain.setValueAtTime(1, now);
    this.#fade.gain.linearRampToValueAtTime(0, now + 0.008);
    this.#node.stop(now + 0.01);
    this.#node = undefined;
  }
}
