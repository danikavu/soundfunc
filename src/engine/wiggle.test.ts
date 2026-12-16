import { describe, expect, it } from 'vitest';
import { PRESETS, defaultProject, trackFromPreset } from './presets';
import { renderTrack, type Track } from './project';
import { SCALES } from './music';
import { WIGGLE_DEFAULT, wiggleAt } from './wiggle';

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
