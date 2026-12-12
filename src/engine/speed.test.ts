import { describe, expect, it } from 'vitest';
import { compileAst, compileClosures, parse } from './expr';
import { ctxVars, type Graph } from './graph';
import { KITS, PRESETS, trackFromPreset } from './presets';
import { renderTrack, SONG_DEFAULTS, type Song, type Track } from './project';
import { runJobs } from './mutatePool';
import { useStore } from '../state/store';

const song: Song = { ...SONG_DEFAULTS, harmony: 'pick(bar, 0, 5, 3, 4)' };
const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b)) || a === b;

/** every formula in the presets and kits */
function formulas(): string[] {
  const graphs: Graph[] = [...PRESETS.map((p) => p.track.graph), ...KITS.flatMap((k) => k.tracks.map((t) => t.graph))].filter(Boolean) as Graph[];
  const out = new Set<string>();
  for (const g of graphs) for (const n of g.nodes) if (typeof n.data.formula === 'string') out.add(n.data.formula);
  return [...out];
}

describe('speed: the fast paths give exactly what the slow ones did', () => {
  it('a formula compiled to one function gives the same value as the closures, everywhere', () => {
    const all = [...formulas(), '-x^2', '!a + !!b', 'a ? b : c ? 1 : 2', '2pi x', 'a == b != c', 'a && b || c', '-(-a)', '5 % -3', 'pick(n, 1, 2, 3, 4, 5)', 'max(a, b, c, 1)', 'clamp(a)', '0x1f + 0b101', 'e^-x'];
    expect(all.length).toBeGreaterThan(100);
    const vars = ['a', 'b', 'c', ...ctxVars, 'p', 'i', 'bar', 'L'];
    let checked = 0;
    for (const f of all) {
      let ast;
      try {
        ast = parse(f).ast;
      } catch {
        continue;
      }
      const fast = compileAst(ast), slow = compileClosures(ast);
      for (let i = 0; i < 40; i++) {
        const s: Record<string, number> = {};
        vars.forEach((v, j) => (s[v] = i % 7 === 0 ? 0 : Math.sin(i * 1.7 + j) * (j % 3 === 0 ? 20 : 3) + (v === 'n' || v === 'k' ? i : 0)));
        if (i % 5 === 0) delete s.c; // a variable the scope lacks reads 0
        const x = fast(s), y = slow(s);
        expect(same(x, y), `${f} at ${JSON.stringify(s)}: ${x} vs ${y}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4000);
  });

  it('the lite render (for Mutate) has the full render’s notes and its curve at every step', () => {
    for (const p of PRESETS) {
      const t = trackFromPreset(p, 0);
      const full = renderTrack(t, song, 1, false), lite = renderTrack(t, song, 1, false, true);
      expect(lite.notes.map(({ expr: _e, ...n }) => n)).toEqual(full.notes.map(({ expr: _e, ...n }) => n));
      const res = full.curve.res;
      for (let n = 0; n < t.steps && full.hasOutput; n++) {
        expect(lite.curve.midi[n]).toBe(full.curve.midi[n * res]);
        expect(lite.curve.velocity[n]).toBe(full.curve.velocity[n * res]);
      }
    }
  });

  it('a wire into a node that runs later (a cycle) reads 0, as before', () => {
    const g: Graph = {
      nodes: [
        { id: 'a', type: 'expr', position: { x: 0, y: 0 }, data: { formula: 'a + 1' } },
        { id: 'b', type: 'expr', position: { x: 0, y: 0 }, data: { formula: 'a + 2' } },
        { id: 'o', type: 'output', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'a' },
        { id: 'e2', source: 'b', sourceHandle: 'out', target: 'a', targetHandle: 'a' },
        { id: 'e3', source: 'b', sourceHandle: 'out', target: 'o', targetHandle: 'pitch' },
      ],
    };
    const t = { ...trackFromPreset(PRESETS[0], 0), graph: g } as Track;
    const r = renderTrack(t, song, 0, false);
    expect(r.errors.size).toBeGreaterThan(0);
    expect(r.pitchCurve.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('Mutate still mutates, one undo step, through the job runner (no workers here: it runs in place)', async () => {
    const t = trackFromPreset(PRESETS.find((p) => p.track.graph.nodes.length > 4)!, 0);
    const [out] = await runJobs([{ kind: 'track', track: t, song, chaos: 0.5, seed: 7 }]);
    expect(out.track).not.toBeNull();
    expect(out.tried).toBe(40);
    const s = useStore.getState();
    s.loadProject({ ...s.project, tracks: [t, { ...t, id: 'locked', locked: true }] });
    const before = useStore.getState().project;
    const r = await useStore.getState().mutate('garden');
    expect(r).toMatchObject({ tracks: 1, locked: 1 });
    expect(useStore.getState().project.tracks[0]).not.toBe(t);
    expect(useStore.getState().project.tracks[1]).toBe(before.tracks[1]);
    useStore.getState().undo();
    expect(useStore.getState().project).toBe(before);
  });
});
