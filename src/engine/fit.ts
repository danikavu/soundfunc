import { isDrum, patternBeats, renderTrack, transposeOf, type Song, type Track } from './project';

/**
 * Fit to the others: a channel brought in from elsewhere (the bag, an imported file, a preset) is shifted to
 * sit with what the project's other channels actually play — not with the song's key. Channels on Free pitch
 * don't live in that key (pure math: their own centre, maybe between semitones), so we listen instead: render
 * everyone over the song: first, how much the new channel's notes are the others' notes (their pitch classes,
 * cents and all, across the whole loop — their key, found by ear); then, how consonant the intervals it makes
 * with what sounds at each moment are. The shift is the one that does best — up to ±6 semitones, and on a glide fine-tuned in cents. Only where the
 * channel sits moves: its own math, shape and movement stay as they are.
 */

/** how consonant each interval class is (0 = unison … 11), loosely after the usual ranking */
const CONSONANCE = [1, -0.8, -0.15, 0.55, 0.6, 0.7, -0.6, 0.8, 0.5, 0.55, -0.3, -0.7];
/** what being out of tune costs: nothing in tune, about a semitone rub's worth at a quarter tone */
const DETUNE = 1.6;
/** how far off an interval may be before it beats, in semitones */
const SIGMA = 0.12;

/**
 * Consonance of an interval (any real number of semitones): the nearest semitone interval's, less what being
 * off it costs. Kept apart, a whole room detuned alike ranks whole-semitone shifts by harmony alone (Notes),
 * and a glide still finds the cents that put it in tune with the room.
 */
export function consonance(d: number): number {
  const m = ((d % 12) + 12) % 12;
  const k = Math.round(m);
  const off = m - k;
  return CONSONANCE[k % 12] - DETUNE * (1 - Math.exp(-(off * off) / (2 * SIGMA * SIGMA)));
}
/** cents per bin when intervals are tallied */
const BIN = 5;
const BINS = 1200 / BIN;

/** the kernel, one value per bin (a whole octave of intervals) */
const KERNEL = Array.from({ length: BINS }, (_, b) => consonance((b * BIN) / 100));

/**
 * The same pitch class: 1 for the same note, less the chance level (so other notes cost), less what being off
 * in cents costs — kept apart, as in consonance, so a room detuned alike still shows its key.
 */
export function sameness(d: number): number {
  const m = ((d % 12) + 12) % 12;
  const k = Math.round(m);
  const off = m - k;
  return (k % 12 === 0 ? 1 : 0) - 1 / 12 - (1 - Math.exp(-(off * off) / (2 * SIGMA * SIGMA)));
}
const SAME = Array.from({ length: BINS }, (_, b) => sameness((b * BIN) / 100));
/** how much more sharing the others' notes weighs than how the notes sounding together sound */
const KEY_WEIGHT = 3;

/** time is looked at in frames this long (beats) */
const FRAME = 0.125;

type Frames = { midi: number; w: number }[][];

/** what a channel sounds across `span` beats: in each frame, its pitches and their weight (velocity) */
function framesOf(track: Track, song: Song, span: number): Frames {
  const frames: Frames = Array.from({ length: Math.ceil(span / FRAME) }, () => []);
  const pass = patternBeats(track);
  if (!(pass > 0)) return frames;
  const put = (from: number, to: number, midi: number, w: number) => {
    if (!(w > 0.01) || !Number.isFinite(midi)) return;
    for (let f = Math.max(0, Math.floor(from / FRAME)); f < Math.min(frames.length, Math.ceil(to / FRAME)); f++) frames[f].push({ midi, w });
  };
  const loops = Math.min(64, Math.ceil(span / pass));
  for (let k = 0; k < loops; k++) {
    const r = renderTrack(track, song, k, false, true);
    if (!r.hasOutput) break;
    const at = k * pass;
    if (track.playMode === 'glide') {
      const { beat, midi, velocity } = r.curve;
      for (let i = 0; i < beat.length; i++) put(at + beat[i], at + (i + 1 < beat.length ? beat[i + 1] : pass), midi[i], velocity[i]);
    } else for (const n of r.notes) put(at + n.beat, at + n.beat + n.duration, n.midi, n.velocity);
  }
  return frames;
}

/** the channels a newcomer is fitted to: the other melodic ones that sound */
export function fitTargets(tracks: Track[], ids: string[]): Track[] {
  const soloed = tracks.some((t) => t.solo);
  return tracks.filter((t) => !ids.includes(t.id) && !isDrum(t.waveform) && !t.muted && (!soloed || t.solo));
}

/** a glide with its pitch on Free: neither snapped nor drawn to the scale */
export const onFree = (t: Track) => t.playMode === 'glide' && !t.quantize && !(t.magnet > 0);

export interface Fit {
  /** semitones to add to each fitted channel's Tune (0: it already sits best) */
  shift: number;
  /** how many channels it was fitted to */
  against: number;
  /** how much better it sits, 0 … 1 (of the way from the worst shift to the best) */
  gain: number;
}

/**
 * The shift that makes `ids` sit best with the project's other channels. Whole semitones if any of them
 * plays notes (they stay MIDI notes), otherwise in steps of 5 cents. Null when there is nothing to fit to.
 */
export function fitChannels(tracks: Track[], song: Song, ids: string[]): Fit | null {
  const mine = tracks.filter((t) => ids.includes(t.id) && !isDrum(t.waveform));
  const refs = fitTargets(tracks, ids);
  if (!mine.length || !refs.length) return null;
  // a fixed song: its length; a free one: the longest pass (the loops line up there, near enough)
  const span = Math.min(128, song.lengthMode === 'free' ? Math.max(...[...mine, ...refs].map(patternBeats)) : song.lengthBeats);
  const a = mine.map((t) => framesOf(t, song, span));
  const b = refs.map((t) => framesOf(t, song, span));
  // intervals sounding together, and the two channels' pitch content across the loop, both tallied by bin
  const together = new Float64Array(BINS);
  const across = new Float64Array(BINS);
  const histA = new Float64Array(BINS);
  const histB = new Float64Array(BINS);
  const bin = (m: number) => ((Math.round((m * 100) / BIN) % BINS) + BINS) % BINS;
  for (let f = 0; f < Math.ceil(span / FRAME); f++) {
    const here = b.flatMap((x) => x[f] ?? []);
    for (const x of a) {
      for (const p of x[f] ?? []) {
        histA[bin(p.midi)] += p.w;
        for (const q of here) together[bin(p.midi - q.midi)] += p.w * q.w;
      }
    }
    for (const q of here) histB[bin(q.midi)] += q.w;
  }
  for (let i = 0; i < BINS; i++) if (histA[i]) for (let j = 0; j < BINS; j++) if (histB[j]) across[(i - j + BINS) % BINS] += histA[i] * histB[j];
  const norm = (v: Float64Array) => {
    const s = v.reduce((x, y) => x + y, 0);
    if (s > 0) for (let i = 0; i < BINS; i++) v[i] /= s;
  };
  norm(together);
  norm(across);
  if (!together.some((v) => v > 0) && !across.some((v) => v > 0)) return null;
  const score = (shift: number) => {
    const o = Math.round((shift * 100) / BIN);
    let s = 0;
    for (let i = 0; i < BINS; i++) {
      const j = (((i + o) % BINS) + BINS) % BINS;
      // in key with them (the same notes, the same cents), and sounding well against what plays at that moment
      s += KEY_WEIGHT * across[i] * SAME[j] + together[i] * KERNEL[j];
    }
    return s;
  };
  const whole = mine.some((t) => t.playMode !== 'glide');
  const step = whole ? 1 : BIN / 100;
  const tries: { shift: number; v: number }[] = [];
  for (let s = -6; s <= 6 + 1e-9; s += step) {
    const shift = Math.round(s * 100) / 100;
    tries.push({ shift, v: score(shift) });
  }
  const top = Math.max(...tries.map((x) => x.v));
  const low = Math.min(...tries.map((x) => x.v));
  const spread = top - low;
  if (spread < 1e-9) return { shift: 0, against: refs.length, gain: 0 };
  // the smallest move wins a near tie: nobody wants a fifth up for nothing
  let best = 0;
  let bestV = -Infinity;
  for (const x of tries) {
    const v = x.v - Math.abs(x.shift) * 0.004 * spread;
    if (v > bestV + 1e-12) (bestV = v), (best = x.shift);
  }
  const gain = (score(best) - score(0)) / spread;
  return { shift: best, against: refs.length, gain: Math.max(0, gain) };
}

/** the Tune a channel gets from a fit: within ±24, and whole semitones in Notes mode */
export const fittedTranspose = (t: Track, shift: number) => {
  const v = Math.max(-24, Math.min(24, (t.transpose ?? 0) + shift));
  return Math.round((t.playMode === 'glide' ? v : Math.round(v)) * 100) / 100;
};

/** "+3 st", "−0.35 st" → shown as "+3 st", "−35¢", "+2 st 20¢" */
export function tuneLabel(st: number): string {
  if (Math.abs(st) < 0.005) return '0';
  const sign = st < 0 ? '−' : '+';
  const a = Math.abs(st);
  const whole = Math.floor(a + 1e-6);
  const cents = Math.round((a - whole) * 100);
  return `${sign}${whole ? `${whole} st` : ''}${whole && cents ? ' ' : ''}${cents ? `${cents}¢` : ''}`;
}

export { transposeOf };
