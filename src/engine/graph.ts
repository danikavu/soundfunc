import { bendCurve, compile, euclid, FUNCTIONS, CONSTANTS } from './expr';

export { euclid };

export interface StepCtx {
  /** step index within the pattern */
  n: number;
  /** progress through the pattern, 0 → 1 */
  x: number;
  /** time in beats since the pattern started */
  t: number;
  /** loop count (0 on first pass) — lets patterns evolve */
  k: number;
  /** pattern length in steps */
  steps: number;
  /** current chord of the song's harmony, as a scale degree */
  h: number;
  /** bar number since the song started (4 beats per bar) */
  bar: number;
  /** scale degrees per octave (7 for major, 5 for pentatonic…) */
  L: number;
  /** beats since the song started (loop k included) */
  beat: number;
  /** note phase: 0 → 1 across the note that is sounding (0 at a step's start) — for per-note bends */
  np: number;
  /** beats since the note that is sounding started (0 at a step's start) — a note's own clock, in time */
  nb?: number;
  /** the song's sliders, by name */
  vars: Record<string, number>;
}

export type NodeData = Record<string, string | number | boolean>;

export interface GNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: NodeData;
}

export interface GEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
}

export interface PortDef {
  id: string;
  label: string;
  /** value when nothing is connected */
  fallback?: number | ((ctx: StepCtx, data: NodeData) => number);
}

export type ParamDef =
  | { key: string; label: string; kind: 'number'; min?: number; max?: number; step?: number }
  | { key: string; label: string; kind: 'select'; options: { value: string; label: string }[] }
  | { key: string; label: string; kind: 'formula' }
  | { key: string; label: string; kind: 'text'; placeholder?: string }
  /** breakpoints with bendable segments, edited by drawing */
  | { key: string; label: string; kind: 'curve' };

export type Category = 'source' | 'math' | 'wave' | 'series' | 'rhythm' | 'form' | 'output';

export interface NodeDef {
  type: string;
  label: string;
  category: Category;
  hint: string;
  defaults: NodeData;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  /** Build an evaluator. Throw to report a configuration error. */
  /** `sliders` = names of the song's sliders, usable as variables in formulas */
  build: (data: NodeData, sliders: readonly string[]) => (ins: number[], ctx: StepCtx) => number[];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : Number(v) || d);

const WAVES: Record<string, (p: number) => number> = {
  sine: FUNCTIONS.sine.fn,
  triangle: FUNCTIONS.tri.fn,
  saw: FUNCTIONS.saw.fn,
  square: FUNCTIONS.sqr.fn,
};

const MATH_OPS: Record<string, { label: string; fn: (a: number, b: number) => number }> = {
  add: { label: 'a + b', fn: (a, b) => a + b },
  sub: { label: 'a − b', fn: (a, b) => a - b },
  mul: { label: 'a × b', fn: (a, b) => a * b },
  div: { label: 'a ÷ b', fn: (a, b) => (b === 0 ? 0 : a / b) },
  mod: { label: 'a mod b', fn: FUNCTIONS.mod.fn },
  pow: { label: 'a ^ b', fn: Math.pow },
  min: { label: 'min', fn: Math.min },
  max: { label: 'max', fn: Math.max },
  mix: { label: 'average', fn: (a, b) => (a + b) / 2 },
};

/** the operator symbols match the formula language, so explode/collapse can map them 1:1 */
export const COMPARE_OPS: Record<string, { label: string; fn: (a: number, b: number) => number }> = {
  '<': { label: 'a < b', fn: (a, b) => +(a < b) },
  '<=': { label: 'a ≤ b', fn: (a, b) => +(a <= b) },
  '>': { label: 'a > b', fn: (a, b) => +(a > b) },
  '>=': { label: 'a ≥ b', fn: (a, b) => +(a >= b) },
  '==': { label: 'a = b', fn: (a, b) => +(a === b) },
  '!=': { label: 'a ≠ b', fn: (a, b) => +(a !== b) },
  '&&': { label: 'a and b', fn: (a, b) => (a && b ? 1 : 0) },
  '||': { label: 'a or b', fn: (a, b) => (a || b ? 1 : 0) },
};

const UNARY = ['sin', 'cos', 'tan', 'abs', 'floor', 'round', 'ceil', 'fract', 'sqrt', 'exp', 'log', 'sign', 'tanh'];

const SERIES: Record<string, { label: string; fn: (n: number, p: number) => number }> = {
  fib: { label: 'Fibonacci', fn: (n) => FUNCTIONS.fib.fn(n) },
  prime: { label: 'Primes', fn: (n) => FUNCTIONS.prime.fn(n) },
  collatz: { label: 'Collatz steps', fn: (n) => FUNCTIONS.collatz.fn(n + 1) },
  logistic: { label: 'Logistic map (p = r)', fn: (n, p) => FUNCTIONS.logistic.fn(p || 3.7, n) },
  pi: { label: 'Digits of π', fn: (n) => FUNCTIONS.pidigit.fn(n) },
  phi: { label: 'Golden angle', fn: (n) => FUNCTIONS.fract.fn(n * CONSTANTS.phi) },
  random: { label: 'Random (p = seed)', fn: (n, p) => FUNCTIONS.rand.fn(n, p) },
  thue: { label: 'Thue–Morse', fn: (n) => FUNCTIONS.thue.fn(n) },
  triangular: { label: 'Triangular', fn: (n) => (n * (n + 1)) / 2 },
  recaman: { label: 'Recamán', fn: (n) => FUNCTIONS.recaman.fn(n) },
  lorenz: { label: 'Lorenz attractor', fn: (n) => FUNCTIONS.lorenz.fn(n) },
  sierpinski: { label: 'Sierpiński (p = row)', fn: (n, p) => ((Math.floor(n) & Math.floor(p || 7)) === 0 ? 1 : 0) },
};

/**
 * Drum-machine notation, one character per step (spaces and | are ignored):
 *   X accent · x hit · o ghost · 1–9 velocity in ninths · . - _ rest
 */
export function parsePattern(src: string): number[] {
  const out: number[] = [];
  for (const ch of src) {
    if (ch === ' ' || ch === '|') continue;
    if (ch === 'X') out.push(1);
    else if (ch === 'x') out.push(0.75);
    else if (ch === 'o' || ch === 'O') out.push(0.35);
    else if (ch >= '1' && ch <= '9') out.push(Number(ch) / 9);
    else out.push(0);
  }
  return out;
}

/** section lengths in beats */
export function sectionLengths(d: NodeData): number[] {
  const mult = d.unit === 'bars' ? 4 : 1;
  return parseList(String(d.lengths ?? '')).filter((v) => v > 0).map((v) => v * mult);
}

/** "0 3 5 7" or "0, 3, -2.5" → numbers */
export function parseList(src: string): number[] {
  return src
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter((v) => Number.isFinite(v));
}


export const ctxVars = ['n', 'x', 't', 'k', 'steps', 'h', 'bar', 'L', 'beat', 'np', 'nb'] as const;

export const NODE_DEFS: Record<string, NodeDef> = {
  step: {
    type: 'step',
    label: 'Time',
    category: 'source',
    hint: 'The clock: step n, progress x (0→1), beats t, loop k, plus the current chord h and bar',
    defaults: {},
    inputs: [],
    outputs: [
      { id: 'n', label: 'n step' },
      { id: 'x', label: 'x 0→1' },
      { id: 't', label: 't beats' },
      { id: 'k', label: 'k loop' },
      { id: 'h', label: 'h chord' },
      { id: 'bar', label: 'bar' },
      { id: 'np', label: 'np note' },
      { id: 'nb', label: 'nb note beats' },
    ],
    params: [],
    build: () => (_i, c) => [c.n, c.x, c.t, c.k, c.h, c.bar, c.np ?? 0, c.nb ?? 0],
  },
  number: {
    type: 'number',
    label: 'Number',
    category: 'source',
    hint: 'A constant you can tweak',
    defaults: { value: 1, min: -12, max: 12 },
    inputs: [],
    outputs: [{ id: 'out', label: 'value' }],
    params: [{ key: 'value', label: 'value', kind: 'number', step: 0.01 }],
    build: (d) => {
      const v = num(d.value);
      return () => [v];
    },
  },
  expr: {
    type: 'expr',
    label: 'Formula',
    category: 'math',
    hint: 'Write any expression. Use a, b, c inputs and n, x, t, k, h (chord), bar, L',
    defaults: { formula: 'sin(x * tau) * 4' },
    inputs: [
      { id: 'a', label: 'a', fallback: 0 },
      { id: 'b', label: 'b', fallback: 0 },
      { id: 'c', label: 'c', fallback: 0 },
    ],
    outputs: [{ id: 'out', label: 'out' }],
    params: [{ key: 'formula', label: 'f =', kind: 'formula' }],
    build: (d, sliders) => {
      const fn = compile(String(d.formula ?? '0'), ['a', 'b', 'c', ...ctxVars, ...sliders]).fn;
      const scope: Record<string, number> = {};
      return (ins, c) => {
        for (const s of sliders) scope[s] = c.vars[s] ?? 0;
        scope.beat = c.beat;
        scope.np = c.np ?? 0;
        scope.nb = c.nb ?? 0;
        scope.a = ins[0];
        scope.b = ins[1];
        scope.c = ins[2];
        scope.n = c.n;
        scope.x = c.x;
        scope.t = c.t;
        scope.k = c.k;
        scope.steps = c.steps;
        scope.h = c.h;
        scope.bar = c.bar;
        scope.L = c.L;
        return [fn(scope)];
      };
    },
  },
  math: {
    type: 'math',
    label: 'Math',
    category: 'math',
    hint: 'Combine two values',
    defaults: { op: 'add', b: 1 },
    inputs: [
      { id: 'a', label: 'a', fallback: 0 },
      { id: 'b', label: 'b', fallback: (_c, d) => num(d.b, 1) },
    ],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'op', label: 'op', kind: 'select', options: Object.entries(MATH_OPS).map(([value, o]) => ({ value, label: o.label })) },
      { key: 'b', label: 'b (if unlinked)', kind: 'number', step: 0.1 },
    ],
    build: (d) => {
      const f = (MATH_OPS[String(d.op)] ?? MATH_OPS.add).fn;
      return (ins) => [f(ins[0], ins[1])];
    },
  },
  func: {
    type: 'func',
    label: 'Function',
    category: 'math',
    hint: 'Apply a one-argument function',
    defaults: { fn: 'abs' },
    inputs: [{ id: 'x', label: 'x', fallback: (c) => c.x }],
    outputs: [{ id: 'out', label: 'out' }],
    params: [{ key: 'fn', label: 'fn', kind: 'select', options: UNARY.map((u) => ({ value: u, label: u })) }],
    build: (d) => {
      const f = (FUNCTIONS[String(d.fn)] ?? FUNCTIONS.abs).fn;
      return (ins) => [f(ins[0])];
    },
  },
  map: {
    type: 'map',
    label: 'Range',
    category: 'math',
    hint: 'Remap a value from one range to another',
    defaults: { inMin: -1, inMax: 1, outMin: 0, outMax: 7, clamp: true },
    inputs: [{ id: 'v', label: 'value', fallback: 0 }],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'inMin', label: 'in min', kind: 'number', step: 0.1 },
      { key: 'inMax', label: 'in max', kind: 'number', step: 0.1 },
      { key: 'outMin', label: 'out min', kind: 'number', step: 0.1 },
      { key: 'outMax', label: 'out max', kind: 'number', step: 0.1 },
    ],
    build: (d) => {
      const a = num(d.inMin), b = num(d.inMax, 1), c = num(d.outMin), e = num(d.outMax, 1);
      const clamp = d.clamp !== false;
      return (ins) => {
        let u = b === a ? 0 : (ins[0] - a) / (b - a);
        if (clamp) u = Math.min(1, Math.max(0, u));
        return [c + (e - c) * u];
      };
    },
  },
  wave: {
    type: 'wave',
    label: 'Wave',
    category: 'wave',
    hint: 'A periodic wave: cycles per pattern, amplitude, offset',
    defaults: { shape: 'sine', cycles: 1, amp: 4, offset: 0 },
    inputs: [{ id: 'p', label: 'phase', fallback: (c) => c.x }],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'shape', label: 'shape', kind: 'select', options: Object.keys(WAVES).map((w) => ({ value: w, label: w })) },
      { key: 'cycles', label: 'cycles', kind: 'number', step: 0.25 },
      { key: 'amp', label: 'amp', kind: 'number', step: 0.5 },
      { key: 'offset', label: 'offset', kind: 'number', step: 0.5 },
    ],
    build: (d) => {
      const w = WAVES[String(d.shape)] ?? WAVES.sine;
      const cy = num(d.cycles, 1), amp = num(d.amp, 1), off = num(d.offset);
      return (ins) => [off + amp * w(ins[0] * cy)];
    },
  },
  series: {
    type: 'series',
    label: 'Sequence',
    category: 'series',
    hint: 'Famous number sequences, chaos and randomness',
    defaults: { kind: 'fib', p: 0, modulo: 7 },
    inputs: [{ id: 'n', label: 'n', fallback: (c) => c.n }],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'kind', label: 'sequence', kind: 'select', options: Object.entries(SERIES).map(([value, s]) => ({ value, label: s.label })) },
      { key: 'p', label: 'p', kind: 'number', step: 0.01 },
      { key: 'modulo', label: 'mod (0 = off)', kind: 'number', step: 1 },
    ],
    build: (d) => {
      const s = (SERIES[String(d.kind)] ?? SERIES.fib).fn;
      const p = num(d.p), m = num(d.modulo);
      return (ins) => {
        const v = s(ins[0], p);
        return [m > 0 ? FUNCTIONS.mod.fn(v, m) : v];
      };
    },
  },
  euclid: {
    type: 'euclid',
    label: 'Euclid Rhythm',
    category: 'rhythm',
    hint: 'Spread pulses evenly over steps — outputs 1 on hits, 0 on rests',
    defaults: { pulses: 5, length: 8, rotate: 0 },
    inputs: [{ id: 'n', label: 'n', fallback: (c) => c.n }],
    outputs: [{ id: 'out', label: 'gate' }],
    params: [
      { key: 'pulses', label: 'pulses', kind: 'number', step: 1, min: 0 },
      { key: 'length', label: 'length', kind: 'number', step: 1, min: 1 },
      { key: 'rotate', label: 'rotate', kind: 'number', step: 1 },
    ],
    build: (d) => {
      const p = num(d.pulses, 3), l = num(d.length, 8), r = num(d.rotate);
      return (ins) => [euclid(ins[0], p, l, r)];
    },
  },
  pattern: {
    type: 'pattern',
    label: 'Pattern',
    category: 'rhythm',
    hint: 'Type a beat: X accent, x hit, o ghost, . rest — outputs velocity',
    defaults: { pattern: 'X...x...X..x..o.', rotate: 0 },
    inputs: [{ id: 'n', label: 'n', fallback: (c) => c.n }],
    outputs: [{ id: 'out', label: 'velocity' }],
    params: [
      { key: 'pattern', label: 'beat', kind: 'text', placeholder: 'X..o x...' },
      { key: 'rotate', label: 'rotate', kind: 'number', step: 1 },
    ],
    build: (d) => {
      const pat = parsePattern(String(d.pattern ?? ''));
      const r = num(d.rotate);
      return (ins) => [pat.length ? pat[FUNCTIONS.mod.fn(Math.floor(ins[0]) + r, pat.length)] : 0];
    },
  },
  curve: {
    type: 'curve',
    label: 'Curve',
    category: 'wave',
    hint: 'Breakpoints joined by bendable segments — automation, envelopes, swells, ducks',
    defaults: { points: '0:0:0 1:1:0', repeats: 1, lo: 0, hi: 1 },
    inputs: [{ id: 'p', label: 'phase', fallback: (c) => c.x }],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'points', label: 'curve', kind: 'curve' },
      { key: 'repeats', label: 'repeats', kind: 'number', step: 1, min: 1 },
      { key: 'lo', label: 'bottom', kind: 'number', step: 0.5 },
      { key: 'hi', label: 'top', kind: 'number', step: 0.5 },
    ],
    build: (d) => {
      const pts = parseCurve(String(d.points ?? ''));
      const rep = curveRepeats(d), lo = num(d.lo), hi = num(d.hi, 1);
      return (ins) => {
        const u = ins[0] * rep;
        return [lo + (hi - lo) * evalCurve(pts, u - Math.floor(u))];
      };
    },
  },
  list: {
    type: 'list',
    label: 'Steps',
    category: 'series',
    hint: 'A list of values played in order — basslines, chords, riffs',
    defaults: { values: '0 0 3 5', every: 4 },
    inputs: [{ id: 'n', label: 'n', fallback: (c) => c.n }],
    outputs: [{ id: 'out', label: 'value' }],
    params: [
      { key: 'values', label: 'values', kind: 'text', placeholder: '0 3 5 7' },
      { key: 'every', label: 'hold steps', kind: 'number', step: 1, min: 1 },
    ],
    build: (d) => {
      const vals = parseList(String(d.values ?? ''));
      const every = Math.max(1, num(d.every, 1));
      return (ins) => [vals.length ? vals[FUNCTIONS.mod.fn(Math.floor(ins[0] / every), vals.length)] : 0];
    },
  },
  chance: {
    type: 'chance',
    label: 'Chance',
    category: 'rhythm',
    hint: 'Deterministic coin flip: 1 with probability p',
    defaults: { p: 0.7, seed: 1 },
    inputs: [{ id: 'n', label: 'n', fallback: (c) => c.n + c.k * c.steps }],
    outputs: [{ id: 'out', label: 'gate' }],
    params: [
      { key: 'p', label: 'probability', kind: 'number', step: 0.05, min: 0, max: 1 },
      { key: 'seed', label: 'seed', kind: 'number', step: 1 },
    ],
    build: (d) => {
      const p = num(d.p, 0.5), seed = num(d.seed);
      return (ins) => [FUNCTIONS.rand.fn(ins[0], seed) < p ? 1 : 0];
    },
  },
  compare: {
    type: 'compare',
    label: 'Compare',
    category: 'math',
    hint: '1 when the comparison holds, otherwise 0 — <, ≤, >, ≥, =, ≠, and, or',
    defaults: { op: '<', b: 0 },
    inputs: [
      { id: 'a', label: 'a', fallback: 0 },
      { id: 'b', label: 'b', fallback: (_c, d) => num(d.b, 0) },
    ],
    outputs: [{ id: 'out', label: '1 / 0' }],
    params: [
      { key: 'op', label: 'is', kind: 'select', options: Object.entries(COMPARE_OPS).map(([value, o]) => ({ value, label: o.label })) },
      { key: 'b', label: 'b (if unlinked)', kind: 'number', step: 0.1 },
    ],
    build: (d) => {
      const f = (COMPARE_OPS[String(d.op)] ?? COMPARE_OPS['<']).fn;
      return (ins) => [f(ins[0], ins[1])];
    },
  },
  switch: {
    type: 'switch',
    label: 'If / else',
    category: 'form',
    hint: 'cond ? then : else — any non-zero condition picks “then”',
    defaults: { then: 1, else: 0 },
    inputs: [
      { id: 'cond', label: 'if', fallback: 0 },
      { id: 'then', label: 'then', fallback: (_c, d) => num(d.then, 1) },
      { id: 'else', label: 'else', fallback: (_c, d) => num(d.else, 0) },
    ],
    outputs: [{ id: 'out', label: 'out' }],
    params: [
      { key: 'then', label: 'then (if unlinked)', kind: 'number', step: 0.1 },
      { key: 'else', label: 'else (if unlinked)', kind: 'number', step: 0.1 },
    ],
    build: () => (ins) => [ins[0] ? ins[1] : ins[2]],
  },
  sections: {
    type: 'sections',
    label: 'Sections',
    category: 'form',
    hint: 'A piecewise function over time: play A, then B, then C… for the lengths you give. Loops over the song.',
    defaults: { lengths: '4 4 4 4', unit: 'beats' },
    inputs: [
      { id: 'A', label: 'A', fallback: 0 },
      { id: 'B', label: 'B', fallback: 0 },
      { id: 'C', label: 'C', fallback: 0 },
      { id: 'D', label: 'D', fallback: 0 },
    ],
    outputs: [
      { id: 'out', label: 'value' },
      { id: 'section', label: 'section 0…' },
      { id: 'local', label: 'local 0→1' },
    ],
    params: [
      { key: 'lengths', label: 'lengths', kind: 'text', placeholder: '4 4 8' },
      { key: 'unit', label: 'in', kind: 'select', options: [{ value: 'beats', label: 'beats' }, { value: 'bars', label: 'bars' }] },
    ],
    build: (d) => {
      const lens = sectionLengths(d);
      const total = lens.reduce((a, b) => a + b, 0);
      return (ins, c) => {
        if (!total) return [ins[0], 0, 0];
        let pos = FUNCTIONS.mod.fn(c.beat, total);
        for (let i = 0; i < lens.length; i++) {
          if (pos < lens[i] || i === lens.length - 1) return [ins[i % 4], i, Math.min(1, pos / lens[i])];
          pos -= lens[i];
        }
        return [ins[0], 0, 0];
      };
    },
  },
  output: {
    type: 'output',
    label: 'Note Out',
    category: 'output',
    hint: 'What you hear. Each step it turns these inputs into a note — or a rest, or a chord. Hover an input to see what it does.',
    defaults: {},
    inputs: [
      { id: 'pitch', label: 'pitch', fallback: 0 },
      { id: 'velocity', label: 'velocity', fallback: 0.8 },
      { id: 'length', label: 'length', fallback: 1 },
      { id: 'shift', label: 'shift', fallback: 0 },
      { id: 'ratchet', label: 'ratchet', fallback: 1 },
      { id: 'chord', label: 'chord', fallback: 1 },
      { id: 'stack', label: 'stack', fallback: 2 },
      { id: 'inversion', label: 'inversion', fallback: 0 },
      { id: 'strum', label: 'strum', fallback: 0 },
      // per-note expression, read continuously while each note sounds (MPE's three dimensions)
      { id: 'bend', label: 'bend', fallback: 0 },
      { id: 'pressure', label: 'pressure', fallback: 1 },
      { id: 'slide', label: 'slide', fallback: 0.5 },
    ],
    outputs: [],
    params: [],
    build: () => (ins) => ins,
  },
};

/**
 * Every node whose value flows into `nodeId` — through input `handle` only, when given —
 * walking back along the wires. The node itself is not included (unless a loop leads back to it).
 */
export function upstreamOf(graph: Graph, nodeId: string, handle?: string): Set<string> {
  const set = new Set<string>();
  const stack = graph.edges.filter((e) => e.target === nodeId && (handle === undefined || e.targetHandle === handle)).map((e) => e.source);
  while (stack.length) {
    const id = stack.pop()!;
    if (set.has(id)) continue;
    set.add(id);
    for (const e of graph.edges) if (e.target === id) stack.push(e.source);
  }
  return set;
}

/** The Note Out inputs locked against Mutate (stored on the Note Out node) */
export function lockedInputs(node: GNode | undefined): string[] {
  const v = node?.data.lockedInputs;
  return typeof v === 'string' && v ? v.split(',') : [];
}

/** Nodes held by a locked Note Out input: everything wired, however deep, into one of them */
export function inputLockedNodes(graph: Graph): Set<string> {
  const out = graph.nodes.find((n) => n.type === 'output');
  const set = new Set<string>();
  if (!out) return set;
  for (const h of lockedInputs(out)) for (const id of upstreamOf(graph, out.id, h)) set.add(id);
  return set;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  source: 'Sources',
  math: 'Math',
  wave: 'Waves',
  series: 'Sequences',
  rhythm: 'Rhythm',
  form: 'Form',
  output: 'Output',
};

// ---------- evaluation ----------

export interface StepOutput {
  pitch: number;
  velocity: number;
  length: number;
  shift: number;
  ratchet: number;
  chord: number;
  stack: number;
  inversion: number;
  strum: number;
  /** semitones added to the note while it sounds */
  bend: number;
  /** 0 → 1: how hard the note is held while it sounds */
  pressure: number;
  /** 0 → 1: MPE's timbre axis (CC74) */
  slide: number;
}

export interface GraphProgram {
  /** evaluate one step; also fills `trace` if provided */
  run: (ctx: StepCtx, trace?: Map<string, number[]>) => StepOutput | null;
  errors: Map<string, string>;
  /** which per-note expression inputs of Note Out are wired (only those are sampled inside notes) */
  expression: { bend: boolean; pressure: boolean; slide: boolean };
}

export function compileGraph(graph: Graph, sliders: readonly string[] = []): GraphProgram {
  const errors = new Map<string, string>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, GEdge[]>();
  for (const e of graph.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    const list = incoming.get(e.target) ?? [];
    list.push(e);
    incoming.set(e.target, list);
  }

  // topological order with cycle detection
  const order: GNode[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (n: GNode) => {
    const s = state.get(n.id);
    if (s === 2) return;
    if (s === 1) {
      errors.set(n.id, 'Cycle detected');
      return;
    }
    state.set(n.id, 1);
    for (const e of incoming.get(n.id) ?? []) visit(byId.get(e.source)!);
    state.set(n.id, 2);
    order.push(n);
  };
  graph.nodes.forEach(visit);

  interface Step {
    node: GNode;
    def: NodeDef;
    eval: (ins: number[], ctx: StepCtx) => number[];
    sources: ({ node: string; idx: number } | null)[];
  }
  const steps: Step[] = [];
  for (const node of order) {
    const def = NODE_DEFS[node.type];
    if (!def) continue;
    let ev: Step['eval'];
    try {
      ev = def.build(node.data, sliders);
    } catch (e) {
      errors.set(node.id, e instanceof Error ? e.message : String(e));
      ev = () => def.outputs.map(() => 0);
    }
    const sources = def.inputs.map((inp) => {
      const e = (incoming.get(node.id) ?? []).find((x) => x.targetHandle === inp.id);
      if (!e) return null;
      const src = byId.get(e.source)!;
      const sdef = NODE_DEFS[src.type];
      const idx = sdef ? Math.max(0, sdef.outputs.findIndex((o) => o.id === e.sourceHandle)) : 0;
      return { node: e.source, idx };
    });
    steps.push({ node, def, eval: ev, sources });
  }

  const outputNode = steps.find((s) => s.def.type === 'output');
  const wiredIn = (port: string) => !!outputNode && (incoming.get(outputNode.node.id) ?? []).some((e) => e.targetHandle === port);

  // run thousands of times a render: everything that can be worked out once is, here — each source as the
  // index of its step (steps come in order, so it has always run first), each unwired input's default
  const at = new Map(steps.map((s, i) => [s.node.id, i]));
  const plan = steps.map((s, j) => ({
    s,
    // what each input reads: [step index, output] when wired, else its default — a number or a function of the clock
    // −1: unwired, the default; −2: wired to what gives nothing this run (a cycle, an unknown node) → 0
    srcStep: s.sources.map((src) => (!src ? -1 : (at.get(src.node) ?? j) < j ? at.get(src.node)! : -2)),
    srcIdx: s.sources.map((src) => src?.idx ?? 0),
    fixed: s.def.inputs.map((inp) => (typeof inp.fallback === 'function' ? 0 : inp.fallback ?? 0)),
    computed: s.def.inputs.map((inp) => (typeof inp.fallback === 'function' ? inp.fallback : null)),
    ins: new Array<number>(s.def.inputs.length).fill(0),
    zeros: s.def.outputs.map(() => 0),
    output: s.def.type === 'output',
  }));
  const values: number[][] = new Array(steps.length);
  const outAt = outputNode ? steps.indexOf(outputNode) : -1;

  return {
    errors,
    expression: { bend: wiredIn('bend'), pressure: wiredIn('pressure'), slide: wiredIn('slide') },
    run(ctx, trace) {
      for (let j = 0; j < plan.length; j++) {
        const p = plan[j];
        // a node's inputs are read into its own array (eval reads them before returning, never keeps them)
        const ins = p.ins;
        for (let i = 0; i < ins.length; i++) {
          const from = p.srcStep[i];
          if (from >= 0) ins[i] = values[from][p.srcIdx[i]] ?? 0;
          else if (from === -2) ins[i] = 0;
          else {
            const fb = p.computed[i];
            ins[i] = fb ? fb(ctx, p.s.node.data) : p.fixed[i];
          }
        }
        let out: number[];
        try {
          out = p.s.eval(ins, ctx);
          for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i])) out = out.map((v) => (Number.isFinite(v) ? v : 0));
        } catch {
          out = p.zeros;
        }
        values[j] = out;
        if (trace) {
          // output node traces its inputs; others trace their first output
          const v = p.output ? ins[0] : out[0];
          let arr = trace.get(p.s.node.id);
          if (!arr) trace.set(p.s.node.id, (arr = []));
          arr.push(v);
        }
      }
      if (outAt < 0) return null;
      const o = values[outAt];
      return { pitch: o[0], velocity: o[1], length: o[2], shift: o[3], ratchet: o[4], chord: o[5], stack: o[6], inversion: o[7], strum: o[8], bend: o[9], pressure: o[10], slide: o[11] };
    },
  };
}

// ---------- curves: breakpoints and bends ----------

/** one breakpoint: where (0 → 1 across a repeat), how high (0 → 1 between bottom and top), and the bend of the segment that follows */
export interface CurvePoint {
  x: number;
  y: number;
  b: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** "0:0:0 0.5:1:0.4 1:0:0" → points, sorted by x */
export function parseCurve(src: string): CurvePoint[] {
  const pts = src
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((tok) => {
      const [x, y, b] = tok.split(':').map(Number);
      return { x: clamp01(Number.isFinite(x) ? x : 0), y: clamp01(Number.isFinite(y) ? y : 0), b: Math.max(-1, Math.min(1, Number.isFinite(b) ? b : 0)) };
    })
    .sort((a, c) => a.x - c.x);
  return pts.length ? pts : [{ x: 0, y: 0, b: 0 }, { x: 1, y: 1, b: 0 }];
}

export const formatCurve = (pts: CurvePoint[]) => [...pts].sort((a, c) => a.x - c.x).map((p) => `${r4(p.x)}:${r4(p.y)}:${r4(p.b)}`).join(' ');

export const curveRepeats = (d: NodeData) => Math.max(1, Math.round(num(d.repeats, 1)));

/** the curve's height (0 → 1) at u ∈ [0, 1): flat before the first point and after the last */
export function evalCurve(pts: CurvePoint[], u: number): number {
  if (!pts.length) return 0;
  if (u < pts[0].x) return pts[0].y;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1];
    if (u < c.x) {
      const dx = c.x - a.x;
      return dx <= 0 ? c.y : a.y + (c.y - a.y) * bendCurve((u - a.x) / dx, a.b);
    }
  }
  return pts[pts.length - 1].y;
}
