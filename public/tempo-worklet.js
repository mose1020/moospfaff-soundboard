// Ändert die Tonhöhe, ohne das Tempo zu ändern. Zusammen mit der Abspielgeschwindigkeit ergibt das den Tempo-Regler.
// Der Lesezeiger läuft schneller oder langsamer als der Schreibzeiger. Wird der Abstand zu klein oder zu groß,
// springt er um ganze Schwingungen der Stimme und blendet weich über, damit man den Sprung nicht hört.
const SIZE = 16384;
const MASK = SIZE - 1;

class TempoProcessor extends AudioWorkletProcessor {
  static parameterDescriptors = [{ name: 'ratio', defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: 'k-rate' }];

  constructor() {
    super();
    const ms = sampleRate / 1000;
    this.rings = [new Float32Array(SIZE), new Float32Array(SIZE)];
    this.window = Math.round(12 * ms); // So viel Ton wird für die passende Sprungstelle verglichen
    this.jump = [Math.round(5 * ms), Math.round(28 * ms)];
    this.fade = Math.round(9 * ms);
    this.near = this.window + Math.round(10 * ms);
    this.far = this.near + Math.round(32 * ms);
    this.write = 0;
    this.delay = (this.near + this.far) / 2;
    this.fading = 0;
    this.oldDelay = 0;
    this.silent = SIZE;
  }

  read(ring, delay) {
    const position = this.write - delay;
    const i = Math.floor(position);
    const t = position - i;
    const a = ring[(i - 1) & MASK], b = ring[i & MASK], c = ring[(i + 1) & MASK], d = ring[(i + 2) & MASK];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }

  // Sucht die Sprungweite, bei der der Ton davor und danach am besten zusammenpasst
  bestJump(direction) {
    const ring = this.rings[0];
    const from = Math.floor(this.write - this.delay);
    const score = (shift, step) => {
      let product = 0, energy = 1e-9;
      for (let i = 0; i < this.window; i += step) {
        const other = ring[(from + i - direction * shift) & MASK];
        product += ring[(from + i) & MASK] * other;
        energy += other * other;
      }
      return product / Math.sqrt(energy);
    };
    let best = this.jump[0], top = -Infinity;
    const search = (start, end, by, step) => {
      for (let shift = start; shift <= end; shift += by) {
        const value = score(shift, step);
        if (value > top) { top = value; best = shift; }
      }
    };
    search(this.jump[0], this.jump[1], 6, 6);
    top = -Infinity;
    search(Math.max(this.jump[0], best - 6), best + 6, 1, 3);
    return direction * best;
  }

  process([input], [output], { ratio: [ratio] }) {
    const frames = output[0].length;
    // Ist der ganze Speicher still, gibt es nichts zu rechnen. Das spart Akku, denn jeder Ton hat seinen eigenen Prozessor.
    this.silent = input.some((channel) => channel.some((value) => value !== 0)) ? 0 : this.silent + frames;
    if (this.silent > SIZE + frames) return true;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < 2; c++) this.rings[c][this.write & MASK] = (input[c] ?? input[0])?.[i] ?? 0;
      if (!this.fading && (this.delay < this.near || this.delay > this.far)) {
        this.oldDelay = this.delay;
        this.delay += this.bestJump(this.delay < this.near ? 1 : -1);
        this.fading = this.fade;
      }
      const k = this.fading / this.fade;
      for (let c = 0; c < output.length; c++) {
        const ring = this.rings[c];
        output[c][i] = this.read(ring, this.delay) * (1 - k) + (k ? this.read(ring, this.oldDelay) * k : 0);
      }
      if (this.fading) {
        this.fading--;
        this.oldDelay += 1 - ratio;
      }
      this.delay += 1 - ratio;
      this.write++;
    }
    return true;
  }
}

registerProcessor('tempo', TempoProcessor);
