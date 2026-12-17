/**
 * Wiggle: a glide channel plays its notes as notes — each held for its own length, at its own
 * velocity, rests kept — and the pitch dances inside each one: a vibrato, a zigzag trill, a scoop,
 * a drift. Its depth can swell in or die away over the note. `mix` gives every note its own shape
 * and direction, so a line of notes comes alive instead of repeating one gesture.
 */
import { magnetize } from './music';

export type WiggleShape = 'mix' | 'sine' | 'zigzag' | 'saw' | 'square' | 'drift' | 'nodes';
export const WIGGLE_SHAPES: { value: WiggleShape; label: string; hint: string }[] = [
  { value: 'nodes', label: 'Nodes', hint: 'your own math: whatever is wired to Note Out’s bend (np, nb: the note’s own clock)' },
  { value: 'mix', label: 'Mix', hint: 'every note its own shape and direction' },
  { value: 'sine', label: 'Sine', hint: 'a vibrato' },
  { value: 'zigzag', label: 'Zigzag', hint: 'straight lines up and down: a sharp trill' },
  { value: 'saw', label: 'Saw', hint: 'scoops: a rise, then back' },
  { value: 'square', label: 'Square', hint: 'a jump between two pitches' },
  { value: 'drift', label: 'Drift', hint: 'a smooth random wander' },
];

/** what Rate counts in: cycles a beat (free time), a grid step (locked to the channel's grid) or a note (stretched to fit each one) */
export type WiggleUnit = 'beat' | 'step' | 'note';
export const WIGGLE_UNITS: { value: WiggleUnit; label: string; hint: string }[] = [
  { value: 'beat', label: '/beat', hint: 'cycles a beat: the same speed on every note, free of the grid' },
  { value: 'step', label: '/step', hint: 'cycles a grid step: locked to the channel’s grid (1/16, 1/8…), stretch included' },
  { value: 'note', label: '/note', hint: 'cycles a note: each note holds the same number of cycles, a long note slower' },
];

export interface Wiggle {
  shape: WiggleShape;
  /** semitones either side of the note */
  depth: number;
  /** cycles per `per` */
  rate: number;
  /** what Rate counts in (beats when left out) */
  per?: WiggleUnit;
  /** −1 … 1: the depth dies away over the note (−) or swells in (+); 0 = even */
  swell: number;
}

export const WIGGLE_DEFAULT: Wiggle = { shape: 'mix', depth: 1, rate: 4, per: 'beat', swell: 0 };

/** a whole number into 0 … 1, the same every time: a note's own dice */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** smooth noise in −1 … 1 along p, its own for each seed */
function drift(p: number, seed: number): number {
  const i = Math.floor(p), f = p - i;
  const a = hash(seed * 7919 + i) * 2 - 1, b = hash(seed * 7919 + i + 1) * 2 - 1;
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

type Built = Exclude<WiggleShape, 'mix' | 'nodes'>;
const SHAPES: Built[] = ['sine', 'zigzag', 'saw', 'square', 'drift'];

/** the shape at phase p (cycles), −1 … 1, starting from the note itself (0) */
function wave(shape: Built, p: number, seed: number): number {
  const f = p - Math.floor(p);
  switch (shape) {
    case 'sine':
      return Math.sin(2 * Math.PI * p);
    case 'zigzag':
      // a triangle starting at 0: up to 1, down to −1, back
      return f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4;
    case 'saw': {
      // from the note, a rise to the top, a drop to the bottom, a rise again
      const g = p + 0.5 - Math.floor(p + 0.5);
      return 2 * g - 1;
    }
    case 'square':
      return f < 0.5 ? 1 : -1;
    case 'drift':
      return drift(p, seed) - drift(0, seed);
  }
}

/**
 * How far from its note the pitch sits, in semitones, `beats` into a note `len` beats long, on a grid
 * of `stepBeats`. `seed` names the note (its step and loop), so Mix gives it the same shape every pass.
 */
export function wiggleAt(w: Wiggle, beats: number, len: number, seed: number, stepBeats = 0.25): number {
  if (!(w.depth > 0) || w.shape === 'nodes') return 0;
  const r = hash(seed);
  const shape = w.shape === 'mix' ? SHAPES[Math.floor(r * SHAPES.length) % SHAPES.length] : w.shape;
  // mix: some notes dip first, some rise; some move faster
  const dir = w.shape === 'mix' && hash(seed + 101) < 0.5 ? -1 : 1;
  const rate = w.shape === 'mix' ? w.rate * [1, 1, 0.5, 1.5, 2][Math.floor(hash(seed + 202) * 5)] : w.rate;
  // the phase, in cycles, counted in the chosen unit
  const per = w.per ?? 'beat';
  const along = per === 'note' ? (len > 0 ? beats / len : 0) : per === 'step' ? beats / Math.max(1e-6, stepBeats) : beats;
  const p = Math.max(0, along) * rate;
  const at = len > 0 ? Math.min(1, Math.max(0, beats / len)) : 0;
  const s = Math.max(-1, Math.min(1, w.swell));
  // swell: + grows in from nothing, − starts full and dies away
  const env = s >= 0 ? 1 - s + s * at : 1 + s * at;
  return dir * w.depth * env * wave(shape, p, seed);
}

/** the danced pitch under the channel's pitch lock: snapped to the scale's notes (a trill), drawn to them, or free */
export function lockWiggle(midi: number, lock: 'snap' | 'magnet' | 'free', root: number, scale: number[], pull: number): number {
  if (lock === 'free') return midi;
  if (lock === 'magnet') return magnetize(midi, root, scale, pull);
  // the nearest note of the scale
  const m = Math.round(midi);
  for (let d = 0; d < 12; d++) {
    for (const c of d ? [m - d, m + d] : [m]) {
      const pc = (((c - root) % 12) + 12) % 12;
      if (scale.includes(pc)) return c;
    }
  }
  return m;
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

/**
 * The wiggle as a formula for Note Out's bend: the same dance, written out to edit freely — it reads
 * np (0 → 1 across the note) and nb (beats into the note). `stepBeats`: the channel's step (stretch included).
 */
export function wiggleFormula(w: Wiggle, stepBeats: number): string {
  const per = w.per ?? 'beat';
  const R = fmt(w.rate);
  const P = per === 'note' ? `np * ${R}` : per === 'step' ? `nb / ${fmt(stepBeats)} * ${R}` : `nb * ${R}`;
  const waves: Record<Built, string> = {
    sine: `sin(tau * ${P})`,
    // the built-in shapes start on the note and go up first
    zigzag: `-tri(${P})`,
    saw: `saw(${P} + 0.5)`,
    square: `sqr(${P})`,
    drift: `2 * (noise(${P}, 7) - noise(0, 7))`,
  };
  const s = Math.max(-1, Math.min(1, w.swell));
  const env = Math.abs(s) < 0.005 ? '' : s > 0 ? ` * (${fmt(1 - s)} + ${fmt(s)} * np)` : ` * (1 - ${fmt(-s)} * np)`;
  const D = fmt(w.depth);
  if (w.shape === 'mix' || w.shape === 'nodes') {
    // each note its own shape and direction: rolled from when the note started (t − nb)
    const id = 'round((t - nb) * 64)';
    const list = (['sine', 'zigzag', 'saw', 'square'] as Built[]).map((k) => waves[k]).join(', ');
    return `${D} * (rand(${id}, 8) < 0.5 ? -1 : 1) * pick(floor(rand(${id}, 7) * 4), ${list})${env}`;
  }
  return `${D} * ${waves[w.shape]}${env}`;
}
