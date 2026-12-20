import { describe, expect, it } from 'vitest';
import { consonance, fitChannels, fittedTranspose, tuneLabel } from './fit';
import { defaultProject, PRESETS, trackFromPreset } from './presets';
import { renderTrack, type Song, type Track } from './project';
import { DEFAULT_PITCH_RANGE } from './music';

const song: Song = { bpm: 100, root: 0, scale: 'chromatic', reverb: 0, exportLoops: 1, harmony: '0', pitchRange: { ...DEFAULT_PITCH_RANGE }, lengthMode: 'fixed', lengthBeats: 8, repeat: 'evolve', exportCurves: 'simple', exportMidi: 'standard', bendRange: 24, mpeBendRange: 48 } as Song;

/** a channel whose pitch (semitones over C4) is `formula`: notes, or a glide on Free */
function chan(formula: string, glide = false, extra: Partial<Track> = {}): Track {
  const t = trackFromPreset(PRESETS.find((p) => p.id === 'blank')!, 0);
  return {
    ...t,
    pitchMode: 'semitone',
    playMode: glide ? 'glide' : 'notes',
    quantize: !glide,
    magnet: 0,
    graph: { ...t.graph, nodes: t.graph.nodes.map((n) => (n.type === 'expr' ? { ...n, data: { ...n.data, formula } } : n)) },
    ...extra,
  };
}

// C major arpeggio, 30 cents sharp, gliding freely — "pure math" off the song's key
const room = [chan('pick(n, 0, 4, 7, 12, 7, 4) + 0.3', true), chan('pick(floor(n / 4), 0, 7, 4, 7) - 12 + 0.3', true)];

describe('Fit to the others', () => {
  it('the kernel: fifths and unisons sit, seconds and quarter tones rub', () => {
    expect(consonance(0)).toBeCloseTo(1, 3);
    expect(consonance(7)).toBeGreaterThan(0.7);
    expect(consonance(1)).toBeLessThan(-0.5);
    expect(consonance(0.5)).toBeLessThan(-0.5);
    expect(consonance(19)).toBeCloseTo(consonance(7), 6);
  });

  it('notes in D major against a C major room: down two, in whole semitones', () => {
    // the song's scale is None (chromatic): the notes play exactly what they say
    const d = chan('pick(n % 4, 2, 6, 9, 6)', false, { id: 'new' });
    expect(renderTrack(d, song).notes[0].midi).toBe(62);
    const fit = fitChannels([...room, d], song, ['new'])!;
    expect(fit.shift).toBe(-2);
    expect(fit.against).toBe(2);
    expect(fit.gain).toBeGreaterThan(0.5);
    const tuned = { ...d, transpose: fittedTranspose(d, fit.shift) };
    expect(renderTrack(tuned, song).notes[0].midi).toBe(60);
    // fitted, it stays put
    expect(fitChannels([...room, tuned], song, ['new'])!.shift).toBe(0);
  });

  it('in the song’s scale the notes snap first: a D minor line (D F A) goes up to E G B', () => {
    const major = { ...song, scale: 'major' } as Song;
    const d = chan('pick(n % 4, 2, 6, 9, 6)', false, { id: 'new' });
    expect(renderTrack(d, major).notes.slice(0, 3).map((n) => n.midi)).toEqual([62, 65, 69]);
    expect(fitChannels([...room, d], major, ['new'])!.shift).toBe(2);
  });

  it('a room 40¢ sharp in the same scale: notes in that scale stay put, a glide comes up 40¢', () => {
    const hira = { ...song, root: 2, scale: 'hirajoshi' } as Song;
    const sharp = [chan('pick(n % 5, 0, 2, 3, 7, 8) + 0.4', true), chan('pick(floor(n / 4), 0, 7, 3, 7) - 12 + 0.4', true)];
    const deg = (glide: boolean) => ({ ...chan('n % 8', glide, { id: 'new', pitchMode: 'degree' as const, quantize: true }) });
    expect(fitChannels([...sharp, deg(false)], hira, ['new'])!.shift).toBe(0);
    expect(fitChannels([...sharp, deg(true)], hira, ['new'])!.shift).toBeCloseTo(0.4, 5);
  });

  it('the default song’s channels on Free, 40¢ sharp: a newcomer in its key stays, one from another key comes home', () => {
    const p = defaultProject();
    const room = p.tracks.map((t) => ({ ...t, playMode: 'glide' as const, quantize: false, magnet: 0, transpose: 0.4 }));
    const blank = { ...trackFromPreset(PRESETS.find((x) => x.id === 'blank')!, 3), id: 'new' };
    expect(fitChannels([...room, blank], p.song, ['new'])!.shift).toBe(0);
    for (const from of [3, -2, 5]) expect(fitChannels([...room, { ...blank, transpose: from }], p.song, ['new'])!.shift).toBe(-from);
    // as a glide it takes the cents as well
    expect(fitChannels([...room, { ...blank, playMode: 'glide' as const, transpose: 3 }], p.song, ['new'])!.shift).toBeCloseTo(-2.6, 5);
  });

  it('a glide finds the room’s cents too', () => {
    const g = chan('pick(n % 4, 2, 6, 9, 6)', true, { id: 'new' });
    const fit = fitChannels([...room, g], song, ['new'])!;
    expect(fit.shift).toBeCloseTo(-1.7, 5);
    expect(tuneLabel(fit.shift)).toBe('−1 st 70¢');
  });

  it('nothing to fit to: null; drums and muted channels are not the room', () => {
    const d = chan('n % 4', false, { id: 'new' });
    expect(fitChannels([d], song, ['new'])).toBeNull();
    expect(fitChannels([{ ...room[0], muted: true }, d], song, ['new'])).toBeNull();
  });

  it('Tune labels', () => {
    expect(tuneLabel(0)).toBe('0');
    expect(tuneLabel(3)).toBe('+3 st');
    expect(tuneLabel(-0.35)).toBe('−35¢');
  });
});
