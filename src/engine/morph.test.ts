import { describe, expect, it } from 'vitest';
import { compile, parse, tokenize } from './expr';
import { ctxVars } from './graph';
import { morphFormula, sizeOf } from './morph';
import { mulberry32, mutateTrack } from './mutate';
import { PRESETS, defaultProject, trackFromPreset } from './presets';
import type { Track } from './project';

const VARS = ['a', 'b', 'c', ...ctxVars, 'r'];
/** the formula's shape: its tokens with every number blanked — what in-place mutation never changes */
const shape = (src: string) =>
  tokenize(src)
    .map((t) => (t.t === 'eof' ? '' : t.t === 'num' ? '#' : t.t === 'id' && /^(sin|cos)$/.test(t.v) ? 'trig' : String(t.v)))
    .join(' ');

/** an empty channel whose formula is `formula`, with a slider r = 3 */
function channel(formula: string): Track {
  const t = trackFromPreset(PRESETS.find((p) => p.id === 'blank')!, 0);
  return { ...t, sliders: [{ name: 'r', value: 3, min: 0, max: 8, initial: 3 }], graph: { ...t.graph, nodes: t.graph.nodes.map((n) => (n.id === 'f' ? { ...n, data: { ...n.data, formula } } : n)) } };
}
const formulaOf = (t: Track) => String(t.graph.nodes.find((n) => n.id === 'f')!.data.formula);

describe('Morph', () => {
  it('changes a formula’s shape — new terms and functions, not only numbers — and every result plays', () => {
    const src = 'sin(x * r) * 4';
    const outs = Array.from({ length: 30 }, (_, i) => morphFormula(src, 0.5, mulberry32(i + 1), VARS, { r: 3 }));
    const reshaped = outs.filter((o) => shape(o) !== shape(src));
    expect(reshaped.length).toBeGreaterThan(25);
    // grown: most come out bigger than they went in
    expect(outs.filter((o) => sizeOf(parse(o, VARS).ast) > sizeOf(parse(src, VARS).ast)).length).toBeGreaterThan(15);
    for (const o of outs) {
      const fn = compile(o, VARS).fn;
      for (let n = 0; n < 32; n++) expect(Number.isFinite(fn({ n, x: n / 16, t: n / 4, k: 1, r: 3, h: 0, bar: 0, steps: 16, L: 7, beat: n / 4, np: 0, a: 0, b: 0, c: 0 }))).toBe(true);
    }
  });

  it('gets out of a pick: a new path through its notes, or a curve through its range', () => {
    const src = 'pick(n, 0, 2, 4, 2, 5, 4, 2, 0)';
    const outs = Array.from({ length: 30 }, (_, i) => morphFormula(src, 0.6, mulberry32(i + 7), VARS));
    const escaped = outs.filter((o) => !/^pick\(n, /.test(o) || !o.includes('pick('));
    expect(escaped.length).toBeGreaterThan(20);
    expect(outs.some((o) => !o.includes('pick('))).toBe(true); // let go into a curve
    expect(outs.some((o) => /pick\((?!n,)/.test(o))).toBe(true); // a new path through the same notes
  });

  it('a formula morphed again and again stays a size you can read', () => {
    const rng = mulberry32(5);
    let f = 'sin(x * r) * 4';
    let biggest = 0;
    for (let i = 0; i < 60; i++) {
      f = morphFormula(f, 1, rng, VARS, { r: 3 });
      biggest = Math.max(biggest, f.length);
    }
    expect(biggest).toBeLessThanOrEqual(260);
  });

  it('through Mutate: Morph reshapes the channel’s formula (sliders and all); without it, its numbers move', () => {
    const song = defaultProject().song;
    const t = channel('sin(x * r) * 4');
    const morphed = Array.from({ length: 6 }, (_, i) => formulaOf(mutateTrack(t, song, 0.9, 11 + i, 40, true).track));
    expect(morphed.filter((f) => shape(f) !== shape('sin(x * r) * 4')).length).toBeGreaterThanOrEqual(5);
    // a formula that reads a slider used to be left as it was (its name wasn't allowed): now it mutates
    const plain = Array.from({ length: 6 }, (_, i) => formulaOf(mutateTrack(t, song, 0.9, 11 + i).track));
    expect(plain.some((f) => f !== 'sin(x * r) * 4')).toBe(true);
  });
});
