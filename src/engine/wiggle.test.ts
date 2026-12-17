import { describe, expect, it } from 'vitest';
import { PRESETS, defaultProject, trackFromPreset } from './presets';
import { renderTrack, type Track } from './project';
import { SCALES } from './music';
import { WIGGLE_DEFAULT, wiggleAt, wiggleFormula } from './wiggle';
import { compile } from './expr';
import { ctxVars } from './graph';

/** a channel of three notes — two short, one long, rests between — as a MIDI import writes them */
function notes(patch: Partial<Track> = {}): Track {
  const t = trackFromPreset(PRESETS.find((p) => p.id === 'blank')!, 0);
  const set: Record<string, string> = { f: 'pick(n, 0, 0, 0, 0, 4, 4, 4, 4, 2, 2, 2, 2, 2, 2, 2, 2)' };
  const graph = {
    nodes: [
      ...t.graph.nodes.map((n) => (n.id === 'f' ? { ...n, data: { ...n.data, formula: set.f } } : n)),
      { id: 'v', type: 'expr', position: { x: 0, y: 300 }, data: { formula: 'pick(n, 0.9, 0, 0, 0, 0.5, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0, 0)' } },
      { id: 'l', type: 'expr', position: { x: 0, y: 450 }, data: { formula: 'pick(n, 1, 1, 1, 1, 2, 1, 1, 1, 6, 1, 1, 1, 1, 1, 1, 1)' } },
    ],
    edges: [...t.graph.edges, { id: 'v-out', source: 'v', sourceHandle: 'out', target: 'out', targetHandle: 'velocity' }, { id: 'l-out', source: 'l', sourceHandle: 'out', target: 'out', targetHandle: 'length' }],
  };
  return { ...t, graph, ...patch } as Track;
}

const song = defaultProject().song;

describe('Wiggle: a glide that plays its notes as notes, the pitch dancing inside', () => {
  it('each note held its own length at its own velocity, rests silent — the same notes Notes mode plays', () => {
    const asNotes = renderTrack(notes(), song).notes;
    expect(asNotes.map((n) => [n.step, n.velocity])).toEqual([
      [0, 0.9],
      [4, 0.5],
      [8, 0.7],
    ]);
    const r = renderTrack(notes({ playMode: 'glide', quantize: false, magnet: 0, wiggle: { ...WIGGLE_DEFAULT, depth: 0 } }), song);
    const { res } = r.curve;
    const velAt = (u: number) => r.curve.velocity[Math.round(u * res)];
    // a note sounds from its step for its length (1, 2, 6 steps), silent between
    expect([velAt(0), velAt(0.9), velAt(1.1), velAt(3)]).toEqual([0.9, 0.9, 0, 0]);
    expect([velAt(4), velAt(5.9), velAt(6.1)]).toEqual([0.5, 0.5, 0]);
    expect([velAt(8), velAt(13.9), velAt(14.1)]).toEqual([0.7, 0.7, 0]);
    // with no depth, exactly the note's pitch while it sounds
    for (const n of asNotes) expect(r.curve.midi[n.step * res + 3]).toBe(n.midi);
  });

  it('the pitch dances within ±depth around each note; Snap makes the dance scale notes (a trill)', () => {
    const asNotes = renderTrack(notes(), song).notes;
    const free = renderTrack(notes({ playMode: 'glide', quantize: false, magnet: 0, wiggle: { shape: 'sine', depth: 2, rate: 4, swell: 0 } }), song);
    const { res, midi, velocity } = free.curve;
    const around = (n: (typeof asNotes)[number]) => midi.slice(n.step * res, n.step * res + res).map((m) => m - n.midi);
    for (const n of asNotes) {
      const d = around(n);
      expect(Math.max(...d.map(Math.abs))).toBeLessThanOrEqual(2 + 1e-9);
      expect(Math.max(...d) - Math.min(...d)).toBeGreaterThan(1); // it moves
    }
    expect(velocity.filter((v) => v > 0).length).toBe((1 + 2 + 6) * res);
    const snap = renderTrack(notes({ playMode: 'glide', quantize: true, wiggle: { shape: 'zigzag', depth: 3, rate: 2, swell: 0 } }), song).curve;
    const steps = (SCALES[song.scale] ?? SCALES.major).steps;
    snap.midi.forEach((m, i) => {
      if (snap.velocity[i] === 0) return;
      expect(Number.isInteger(m)).toBe(true);
      expect(steps).toContain((((m - song.root) % 12) + 12) % 12);
    });
  });

  it('swell grows the dance in or lets it die away; Mix gives notes their own shapes, the same every pass', () => {
    const w = { shape: 'sine' as const, depth: 2, rate: 4, swell: 1 };
    // swell in: nothing at the start, all of it at the end
    expect(Math.abs(wiggleAt(w, 0.06, 1, 1))).toBeLessThan(Math.abs(wiggleAt(w, 0.81, 1, 1)));
    expect(Math.abs(wiggleAt({ ...w, swell: -1 }, 0.99 * 1, 1, 1))).toBeLessThan(0.1);
    const mix = { ...WIGGLE_DEFAULT, depth: 2 };
    const shapes = new Set(Array.from({ length: 12 }, (_, seed) => [0.05, 0.1, 0.15, 0.2].map((b) => wiggleAt(mix, b, 1, seed).toFixed(2)).join()));
    expect(shapes.size).toBeGreaterThan(6);
    expect(wiggleAt(mix, 0.3, 1, 5)).toBe(wiggleAt(mix, 0.3, 1, 5));
  });
});

describe('Wiggle, opened up', () => {
  const sb = 0.25;
  it('Rate counts per beat (free), per step (the grid) or per note (each note the same number of cycles)', () => {
    const w = { shape: 'sine' as const, depth: 1, rate: 1, swell: 0 };
    // a quarter of a cycle in: the sine at its top
    expect(wiggleAt({ ...w, per: 'beat' }, 0.25, 4, 1, sb)).toBeCloseTo(1);
    expect(wiggleAt({ ...w, per: 'step' }, sb / 4, 4, 1, sb)).toBeCloseTo(1);
    expect(wiggleAt({ ...w, per: 'note' }, 1, 4, 1, sb)).toBeCloseTo(1);
    expect(wiggleAt({ ...w, per: 'note' }, 0.25, 1, 1, sb)).toBeCloseTo(1);
  });

  it('Open as nodes writes the very same dance as a formula on bend (np, nb)', () => {
    for (const shape of ['sine', 'zigzag', 'saw', 'square'] as const)
      for (const per of ['beat', 'step', 'note'] as const) {
        const w = { shape, depth: 2, rate: 2, per, swell: 0.5 };
        const f = compile(wiggleFormula(w, sb), [...ctxVars]).fn;
        for (const nb of [0.03, 0.11, 0.2, 0.37, 0.61]) {
          const len = 0.75;
          const want = wiggleAt(w, nb, len, 3, sb);
          const got = f({ n: 0, x: 0, t: nb, k: 0, steps: 16, h: 0, bar: 0, L: 7, beat: nb, np: nb / len, nb });
          expect(got, `${shape} ${per} @${nb}`).toBeCloseTo(want, 6);
        }
      }
  });

  it('Shape: Nodes — the dance is whatever is wired to bend, np running across each note', () => {
    const t = notes({ playMode: 'glide', quantize: false, magnet: 0, wiggle: { shape: 'nodes', depth: 1, rate: 4, swell: 0 } });
    const out = t.graph.nodes.find((n) => n.type === 'output')!;
    // a fall over each note: 0 at its start, −3 at its end
    const graph = { nodes: [...t.graph.nodes, { id: 'w', type: 'expr', position: { x: 0, y: 600 }, data: { formula: '-3 * np' } }], edges: [...t.graph.edges, { id: 'w-bend', source: 'w', sourceHandle: 'out', target: out.id, targetHandle: 'bend' }] };
    const r = renderTrack({ ...t, graph }, song);
    const { res, midi } = r.curve;
    const base = renderTrack(notes(), song).notes;
    // the long note (steps 8 … 14): from its pitch down to 3 below, evenly
    const at = (u: number) => midi[Math.round(u * res)] - base[2].midi;
    expect(at(8)).toBeCloseTo(0);
    expect(at(11)).toBeCloseTo(-1.5, 1);
    expect(at(13.9)).toBeLessThan(-2.8);
  });
});

describe('the formula editor knows every clock variable the engine has', () => {
  it('nothing the engine reads is flagged as unknown while typing', async () => {
    const { NODE_VARS } = await import('../components/FormulaEditor');
    for (const v of ctxVars) expect(Object.keys(NODE_VARS), v).toContain(v);
  });
});
