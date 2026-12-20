import { describe, expect, it } from 'vitest';
import { mulberry32, mutateSteps, mutateTrack } from './mutate';
import { type Track } from './project';
import { defaultProject } from './presets';
import { ALL_STEPS } from './steps';

const base = () => {
  const p = defaultProject();
  return { song: p.song, track: p.tracks.find((t) => t.graph.nodes.length)! as Track };
};

describe('mutate: the step length lock', () => {
  it('leaves a locked step length alone', () => {
    const { song, track } = base();
    expect(mutateSteps({ ...track, stepsUnlocked: undefined }, song, 1, mulberry32(1), true)).toBeNull();
    for (let s = 0; s < 6; s++) expect(mutateTrack({ ...track, stepsUnlocked: undefined }, song, 0.9, s, 4).track.stepBeats).toBe(track.stepBeats);
  });

  it('grid: moves to another note value and keeps the song length', () => {
    const { song, track } = base();
    const free = { ...song, lengthMode: 'free' as const };
    const seen = new Set<number>();
    for (let s = 0; s < 40; s++) {
      const g = mutateSteps({ ...track, stepsUnlocked: 'grid' }, free, 0.5, mulberry32(s), true)!;
      expect(g).not.toBeNull();
      expect(ALL_STEPS.some((x) => Math.abs(x.beats - g.stepBeats) < 1e-9)).toBe(true);
      expect(g.stepBeats).not.toBeCloseTo(track.stepBeats, 6);
      seen.add(g.stepBeats);
      // a fixed song: the loop stays exactly its length
      const f = mutateSteps({ ...track, stepsUnlocked: 'grid' }, song, 0.5, mulberry32(s), true);
      if (f) expect(f.steps * f.stepBeats).toBeCloseTo(song.lengthBeats, 6);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('any: any length, within reach', () => {
    const { song, track } = base();
    const free = { ...song, lengthMode: 'free' as const };
    let offGrid = 0;
    for (let s = 0; s < 40; s++) {
      const g = mutateSteps({ ...track, stepsUnlocked: 'any' }, free, 0.8, mulberry32(s), true)!;
      expect(g.stepBeats).toBeGreaterThanOrEqual(1 / 16);
      expect(g.stepBeats).toBeLessThanOrEqual(4);
      if (!ALL_STEPS.some((x) => Math.abs(x.beats - g.stepBeats) < 1e-6)) offGrid++;
    }
    expect(offGrid).toBeGreaterThan(30);
  });

  it('Mutate moves an unlocked step some of the time', () => {
    const { song, track } = base();
    let moved = 0;
    for (let s = 0; s < 12; s++) if (mutateTrack({ ...track, stepsUnlocked: 'grid' }, song, 0.8, s * 31, 3).track.stepBeats !== track.stepBeats) moved++;
    expect(moved).toBeGreaterThan(3);
  });
});
