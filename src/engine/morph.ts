/**
 * Morph: Mutate that changes a formula's *shape*, not just its numbers. Where the ordinary mutation
 * edits in place (a number nudged, sin ↔ cos), Morph works on the formula's tree:
 *
 * - grow: a new term joins a part of it (+, −, or as a modulation × (1 + …))
 * - wrap: a part goes inside a function (fold, wrap, quant, a wave, a sequence…)
 * - replace: a part is swapped for a freshly built term
 * - retime: a time variable becomes another, or speeds up, or drifts with the loop (k)
 * - escape a pick: the list's index is driven by math, or the list becomes a curve through its range
 * - split: two ideas take turns (every m steps, or halfway through the loop)
 * - shrink: a part collapses, so formulas don't grow forever
 *
 * The dial sets how many of these at once and how wild the terms are; at the far end a formula can be
 * reborn around a whole new idea. Every result is checked: it must compile, give finite numbers and
 * stay within reach of the original's range.
 */
import { compile, parse, type Ast, type BinOp, type Scope } from './expr';
import { toSource } from './symbolic';

type Rng = () => number;
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

const num = (v: number): Ast => (v < 0 ? { k: 'neg', a: { k: 'num', v: -v } } : { k: 'num', v });
const vr = (name: string): Ast => ({ k: 'var', name });
const call = (fn: string, ...args: Ast[]): Ast => ({ k: 'call', fn, args });
const bin = (op: BinOp, a: Ast, b: Ast): Ast => ({ k: 'bin', op, a, b });
const TAU: Ast = { k: 'const', name: 'tau' };

// ---------- the tree: count, find and replace by preorder index ----------

function kids(a: Ast): Ast[] {
  switch (a.k) {
    case 'neg':
    case 'not':
      return [a.a];
    case 'bin':
      return [a.a, a.b];
    case 'cond':
      return [a.c, a.a, a.b];
    case 'call':
      return a.args;
    default:
      return [];
  }
}

function withKids(a: Ast, ks: Ast[]): Ast {
  switch (a.k) {
    case 'neg':
    case 'not':
      return { ...a, a: ks[0] };
    case 'bin':
      return { ...a, a: ks[0], b: ks[1] };
    case 'cond':
      return { ...a, c: ks[0], a: ks[1], b: ks[2] };
    case 'call':
      return { ...a, args: ks };
    default:
      return a;
  }
}

export function sizeOf(a: Ast): number {
  return 1 + kids(a).reduce((s, k) => s + sizeOf(k), 0);
}

/** every node, preorder, with its depth */
function nodesOf(a: Ast, depth = 0, out: { a: Ast; depth: number }[] = []) {
  out.push({ a, depth });
  for (const k of kids(a)) nodesOf(k, depth + 1, out);
  return out;
}

function replaceAt(a: Ast, i: number, f: (x: Ast) => Ast): Ast {
  let at = 0;
  const walk = (x: Ast): Ast => {
    if (at++ === i) return f(x);
    const ks = kids(x);
    if (!ks.length) return x;
    const next = ks.map(walk);
    return next.every((k, j) => k === ks[j]) ? x : withKids(x, next);
  };
  return walk(a);
}

function varsIn(a: Ast, out = new Set<string>()): Set<string> {
  if (a.k === 'var') out.add(a.name);
  for (const k of kids(a)) varsIn(k, out);
  return out;
}

/** a packed literal (hex mask, seq digits): its meaning is its digits — not a target */
const packed = (a: Ast) => a.k === 'num' && !!a.raw;
/** a part that moves (reads a variable): a constant is no place to grow, wrap or split */
const varies = (a: Ast) => varsIn(a).size > 0;

// ---------- new terms ----------

interface Ctx {
  rng: Rng;
  chaos: number;
  /** the size of a typical move in the formula's own units (degrees for pitch, ~0.3 for a level) */
  amp: number;
  /** time variables to build with: the formula's own first */
  time: string[];
  /** the formula already reads a step count / the loop: n-based terms make sense */
  stepped: boolean;
}

const FREQS = [0.25, 0.5, 1, 1, 2, 2, 3, 4];
const FREQS_WILD = [0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 7, 8];
const STEP_PERIODS = [2, 3, 4, 5, 6, 7, 8, 12, 16];

/** a level for a new term: about the formula's own move, whole numbers when it moves by whole numbers */
function level(c: Ctx, scale = 1): number {
  const v = c.amp * scale * (0.5 + c.rng() * (0.6 + c.chaos * 1.4));
  return c.amp >= 1 ? Math.max(1, Math.round(v)) : round(Math.max(0.05, v), 2);
}

/** a phase, 0 → 1 over the loop (or over m steps) */
function phaseOf(c: Ctx): Ast {
  const v = pick(c.rng, c.time);
  const f = pick(c.rng, c.chaos > 0.6 ? FREQS_WILD : FREQS);
  if (v === 'x') return f === 1 ? vr('x') : bin('*', vr('x'), num(f));
  if (v === 't') return bin('/', vr('t'), num(pick(c.rng, [1, 2, 4, 8])));
  if (v === 'k') return bin('/', vr('k'), num(pick(c.rng, [2, 3, 4, 8])));
  if (v === 'bar') return bin('/', vr('bar'), num(pick(c.rng, [2, 4])));
  return bin('/', vr(v), num(pick(c.rng, STEP_PERIODS)));
}

const WAVES = ['sine', 'tri', 'saw', 'sqr'];

/** a fresh idea, about `amp` big */
function term(c: Ctx, depth = 1): Ast {
  const { rng, chaos } = c;
  const A = level(c);
  const idx = () => vr(c.stepped || !c.time.includes('x') ? 'n' : pick(rng, ['n', 'n', 'k']));
  const builders: (() => Ast)[] = [
    // a wave over the loop
    () => bin('*', num(A), call(pick(rng, WAVES), phaseOf(c))),
    () => bin('*', num(A), call('sin', bin('*', TAU, phaseOf(c)))),
    // a rhythm accent
    () => bin('*', num(A), call('every', idx(), num(pick(rng, STEP_PERIODS)), ...(rng() < 0.4 ? [num(Math.floor(rng() * 4))] : []))),
    // drift from loop to loop
    () => bin('*', bin('%', vr('k'), num(pick(rng, [2, 3, 4]))), num(c.amp >= 1 ? pick(rng, [1, 2, -1, 3]) : round(c.amp * 0.5))),
    // a smooth wander
    () => call('floor', bin('*', num(A + 1), call('noise', bin('*', idx(), num(pick(rng, [0.1, 0.2, 0.3, 0.5]))), num(Math.floor(rng() * 99))))),
    // a ramp that resets
    () => bin('*', num(A), call('phase', idx(), num(pick(rng, STEP_PERIODS)))),
  ];
  if (chaos > 0.35)
    builders.push(
      // the strange sequences: each step a little more number theory
      () => bin('%', call(pick(rng, ['fib', 'prime', 'collatz', 'recaman']), idx()), num(Math.max(2, Math.round(A * 2) || 2))),
      () => bin('*', num(A), call('thue', idx())),
      () => bin('*', num(A), call('lorenz', bin('*', idx(), num(pick(rng, [0.05, 0.1, 0.2]))))),
      () => bin('%', call('digits', bin('*', idx(), num(pick(rng, [3, 7, 13]))), num(pick(rng, [1, 2, 3]))), num(Math.max(2, Math.round(A * 2) || 2))),
    );
  if (chaos > 0.6 && depth < 3)
    builders.push(
      // FM: a wave whose phase is pushed by another
      () => bin('*', num(A), call('sin', bin('+', bin('*', TAU, phaseOf(c)), bin('*', num(pick(rng, [1, 2, 3])), call('sin', bin('*', TAU, phaseOf(c))))))),
      // chaos itself
      () => bin('*', num(A), call('logistic', num(round(3.6 + rng() * 0.39)), idx())),
      // one idea times another
      () => bin('*', term(c, depth + 1), call(pick(rng, WAVES), phaseOf(c))),
    );
  return pick(rng, builders)();
}

// ---------- the moves ----------

type Move = (a: Ast, c: Ctx) => Ast | null;

/** a node to change: not the hex masks and packed digits, rarely the whole formula */
function target(a: Ast, c: Ctx, ok: (x: Ast) => boolean = () => true): number | null {
  const all = nodesOf(a);
  const can = all.map((n, i) => ({ ...n, i })).filter((n) => !packed(n.a) && ok(n.a));
  if (!can.length) return null;
  // shallow parts more often: whole ideas, not single digits
  const w = can.map((n) => 1 / (1 + n.depth * 0.6));
  let r = c.rng() * w.reduce((s, x) => s + x, 0);
  for (let j = 0; j < can.length; j++) if ((r -= w[j]) <= 0) return can[j].i;
  return can[can.length - 1].i;
}

const grow: Move = (a, c) => {
  const i = target(a, c, varies);
  if (i === null) return null;
  return replaceAt(a, i, (s) => {
    const t = term(c);
    const r = c.rng();
    if (r < 0.5) return bin('+', s, t);
    if (r < 0.7) return bin('-', s, t);
    // a modulation: the part breathes with the new term
    return bin('*', s, bin('+', num(1), bin('*', num(round(0.2 + c.rng() * (0.3 + c.chaos * 0.5))), call(pick(c.rng, WAVES), phaseOf(c)))));
  });
};

const wrap: Move = (a, c) => {
  const i = target(a, c, varies);
  if (i === null) return null;
  const A = Math.max(1, Math.round(c.amp * 2));
  const wrappers: ((s: Ast) => Ast)[] = [
    (s) => call('fold', s, num(-A), num(A)),
    (s) => call('wrap', s, num(-A), num(A + (c.amp >= 1 ? 2 : 0))),
    (s) => call('quant', s, num(c.amp >= 1 ? pick(c.rng, [2, 3]) : 0.25)),
    (s) => bin('*', num(level(c)), call(pick(c.rng, WAVES), bin('/', s, num(pick(c.rng, [2, 4, 8, 12]))))),
    (s) => call('abs', s),
    (s) => bin('%', s, num(pick(c.rng, c.amp >= 1 ? [5, 7, 8, 12] : [1]))),
  ];
  if (c.chaos > 0.5)
    wrappers.push(
      (s) => bin('*', num(level(c)), call('sin', s)),
      (s) => bin('*', num(level(c)), call('tanh', bin('/', s, num(pick(c.rng, [2, 3, 4]))))),
      (s) => call('pick', bin('%', call('floor', s), num(3)), s, bin('*', s, num(2)), { k: 'neg', a: s }),
    );
  return replaceAt(a, i, pick(c.rng, wrappers));
};

const replace: Move = (a, c) => {
  // not the whole formula (that's rebirth), and not a pick's index: that is escape's
  const i = target(a, c, (x) => x !== a);
  return i === null ? null : replaceAt(a, i, () => term(c));
};

const retime: Move = (a, c) => {
  const i = target(a, c, (x) => x.k === 'var' && ['x', 'n', 't', 'k', 'bar', 'beat'].includes(x.name));
  if (i === null) return null;
  return replaceAt(a, i, (v) => {
    const name = (v as { name: string }).name;
    const r = c.rng();
    if (r < 0.35) return bin('*', v, num(pick(c.rng, name === 'x' ? [2, 3, 0.5, 4] : [2, 3, 5, 0.5])));
    // it drifts a little further each loop
    if (r < 0.6) return bin('+', v, bin('*', vr('k'), num(name === 'x' ? pick(c.rng, [0.125, 0.25, 0.5]) : pick(c.rng, [1, 2, 3]))));
    if (r < 0.8) return name === 'x' ? bin('-', num(1), v) : bin('-', vr('steps'), v);
    const other = c.time.filter((t) => t !== name);
    return other.length ? vr(pick(c.rng, other)) : v;
  });
};

/** out of a pick: its index driven by math — or the list let go, a curve through its range in its place */
const escape: Move = (a, c) => {
  const i = target(a, c, (x) => x.k === 'call' && x.fn === 'pick' && x.args.length > 2);
  if (i === null) return null;
  return replaceAt(a, i, (p) => {
    const { args } = p as { args: Ast[] };
    const [ix, ...vals] = args;
    const len = vals.length;
    const r = c.rng();
    // gently: mostly a new path through the same notes; wilder, more often a curve instead
    if (r < 0.75 - c.chaos * 0.4) {
      // a new path through the same notes
      const paths: Ast[] = [
        bin('*', ix, num(pick(c.rng, [3, 5, 7]))),
        bin('+', ix, call('floor', bin('*', vr('k'), num(pick(c.rng, [1, 2, 3]))))),
        call('floor', bin('*', num(len), call('noise', bin('*', ix, num(pick(c.rng, [0.2, 0.3, 0.5]))), num(Math.floor(c.rng() * 99))))),
        call('fold', ix, num(0), num(len - 1)),
        bin('-', num(len - 1), ix),
        call('collatz', ix),
      ];
      return call('pick', pick(c.rng, paths), ...vals);
    }
    // the list's range, as a curve
    const ns = vals.map((v) => (v.k === 'num' ? v.v : v.k === 'neg' && v.a.k === 'num' ? -v.a.v : null));
    const known = ns.filter((v): v is number => v !== null);
    const lo = known.length ? Math.min(...known) : -c.amp;
    const hi = known.length ? Math.max(...known) : c.amp;
    const mid = round((lo + hi) / 2, 1);
    const half = Math.max(c.amp >= 1 ? 1 : 0.1, round((hi - lo) / 2, 1));
    const wave = call(pick(c.rng, ['sin', 'cos']), bin('*', TAU, bin('/', ix, num(Math.max(2, len)))));
    const curve = bin('+', num(mid), bin('*', num(half), c.chaos > 0.5 ? bin('*', wave, call(pick(c.rng, WAVES), phaseOf(c))) : wave));
    return c.amp >= 1 ? call('round', curve) : curve;
  });
};

/** two ideas take turns: every m steps, or halfway through the loop */
const split: Move = (a, c) => {
  const i = target(a, c, varies);
  if (i === null) return null;
  return replaceAt(a, i, (s) => {
    const when = c.rng() < 0.6 ? call('every', vr('n'), num(pick(c.rng, [2, 3, 4, 8]))) : bin('>', vr('x'), num(pick(c.rng, [0.5, 0.75])));
    return { k: 'cond', c: when, a: c.rng() < 0.5 ? s : term(c), b: c.rng() < 0.5 ? term(c) : bin('+', s, num(c.amp >= 1 ? pick(c.rng, [2, 4, -3]) : 0.2)) };
  });
};

/** a part collapses: into one of its own parts, or a plain number */
const shrink: Move = (a, c) => {
  const i = target(a, c, (x) => kids(x).length > 0 && x !== a);
  if (i === null) return null;
  return replaceAt(a, i, (s) => {
    const ks = kids(s).filter((k) => !packed(k));
    return ks.length && c.rng() < 0.75 ? pick(c.rng, ks) : num(c.amp >= 1 ? pick(c.rng, [0, 1, 2]) : 0.5);
  });
};

/** reborn: a whole new idea — keeping a trace of the old one at most */
const rebirth: Move = (a, c) => {
  const t = term({ ...c, chaos: Math.max(c.chaos, 0.7) });
  return c.rng() < 0.5 ? bin('+', t, term(c)) : bin('+', t, call('quant', bin('/', a, num(2)), num(1)));
};

// ---------- the range a formula plays in ----------

const SAMPLES = 48;

/** the formula's values over a couple of loops: steps 0 … 47 of a 16-step pattern */
function sample(src: string, vars: readonly string[], sliders: Scope): number[] | null {
  let fn;
  try {
    fn = compile(src, vars).fn;
  } catch {
    return null;
  }
  const out: number[] = [];
  const scope: Scope = { ...sliders, a: 0, b: 0, c: 0, steps: 16, L: 7, np: 0, h: 0 };
  for (let i = 0; i < SAMPLES; i++) {
    const n = i % 16, k = Math.floor(i / 16);
    Object.assign(scope, { n, x: n / 16, t: n / 4, beat: n / 4, k, bar: Math.floor(n / 16) + k, h: [0, 3, 4, 5][k % 4] });
    let v: number;
    try {
      v = fn(scope);
    } catch {
      return null;
    }
    if (!Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}

const spreadOf = (vs: number[]) => Math.max(...vs) - Math.min(...vs);

/**
 * Morph a formula: change its shape. `vars`: the names it may read (its own sliders included);
 * `sliders`: their values, for checking what it plays. Returns the formula unchanged when no
 * morph held up.
 */
export function morphFormula(src: string, chaos: number, rng: Rng, vars: readonly string[], sliders: Scope = {}, tries = 14): string {
  let ast: Ast;
  try {
    ast = parse(src, vars).ast;
  } catch {
    return src;
  }
  const before = sample(src, vars, sliders);
  if (!before) return src;
  const spread = spreadOf(before);
  const mean = before.reduce((s, v) => s + v, 0) / before.length;
  // a level formula (0…1) moves by tenths; a pitch by degrees
  const small = Math.max(...before.map(Math.abs)) <= 1.5 && spread <= 1.5;
  const amp = small ? Math.max(0.15, spread / 2 || 0.3) : Math.max(1, Math.min(8, spread / 2 || Math.abs(mean) / 2 || 2));
  const own = [...varsIn(ast)].filter((v) => ['x', 'n', 't', 'k', 'bar', 'beat'].includes(v));
  const time = [...new Set([...own, 'n', 'x', ...(chaos > 0.5 ? ['k', 't'] : [])])];
  const c: Ctx = { rng, chaos, amp, time, stepped: own.includes('n') };
  // how big it may grow: a bigger formula tends to shed before it grows again
  const limit = Math.round(22 + chaos * 34);
  for (let attempt = 0; attempt < tries; attempt++) {
    let out = ast;
    const hasPick = nodesOf(out).some((n) => n.a.k === 'call' && n.a.fn === 'pick' && n.a.args.length > 2);
    if (chaos > 0.85 && rng() < (chaos - 0.85) * 1.6) out = rebirth(out, c) ?? out;
    else {
      const count = 1 + Math.floor(rng() * (1 + chaos * 3));
      for (let m = 0; m < count; m++) {
        const big = sizeOf(out) > limit;
        const moves: [Move, number][] = [
          [grow, big ? 0.3 : 3],
          [wrap, 2],
          [replace, 1.5 + chaos],
          [retime, 1.5],
          [split, 0.6 + chaos],
          [escape, hasPick ? 4 : 0],
          [shrink, big ? 4 : 0.4],
        ];
        let r = rng() * moves.reduce((s, [, w]) => s + w, 0);
        const move = moves.find(([, w]) => (r -= w) <= 0)?.[0] ?? grow;
        out = move(out, c) ?? out;
      }
    }
    if (out === ast) continue;
    const text = toSource(out);
    if (text === src || text.length > 260) continue;
    const after = sample(text, vars, sliders);
    if (!after) continue;
    const s2 = spreadOf(after);
    // it plays: not frozen (unless it was), and not flung far out of reach of where it was
    if (spread > 0 && s2 === 0) continue;
    const reach = (small ? 3 : 24) + (small ? 1 : 12) * chaos;
    if (Math.max(...after.map((v) => Math.abs(v - mean))) > reach + spread * (1 + chaos * 2)) continue;
    return text;
  }
  return src;
}
