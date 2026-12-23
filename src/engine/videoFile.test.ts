import { describe, expect, it } from 'vitest';
import { alignOnsets, onsets, SAME_MUSIC } from './videoFile';

/** a beat-ish signal: decaying hits at irregular times, as a mono channel */
function music(sr: number, seconds: number, seed = 1) {
  const x = new Float32Array(Math.round(sr * seconds));
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let t = 0.1; t < seconds; t += 0.12 + rnd() * 0.3) {
    const a = Math.round(t * sr), amp = 0.2 + rnd() * 0.7, f = 80 + rnd() * 600;
    for (let i = 0; i < sr * 0.1 && a + i < x.length; i++) x[a + i] += amp * Math.exp(-i / (sr * 0.03)) * Math.sin((2 * Math.PI * f * i) / sr);
  }
  return x;
}

/** the "master": louder, squashed, at another rate, and starting `lead` seconds earlier (or later, negative) */
function mastered(src: Float32Array, srIn: number, srOut: number, lead: number) {
  const out = new Float32Array(Math.round(((src.length / srIn) + Math.max(0, lead) + 0.5) * srOut));
  for (let i = 0; i < out.length; i++) {
    const t = i / srOut - lead;
    const j = Math.round(t * srIn);
    const v = j >= 0 && j < src.length ? src[j] : 0;
    out[i] = Math.tanh(v * 3) * 0.9;
  }
  return out;
}

describe('lining a master up with the video', () => {
  it('finds where the video begins inside a master that starts early, late, or on time', () => {
    const take = music(48000, 6);
    for (const lead of [0, 0.75, -0.4, 2.013]) {
      const m = mastered(take, 48000, 44100, lead);
      const a = alignOnsets(onsets([take], 48000), onsets([m], 44100));
      expect(a.seconds).toBeCloseTo(lead, 2);
      expect(a.confidence).toBeGreaterThan(SAME_MUSIC);
    }
  });

  it('other music is not a match', () => {
    const a = alignOnsets(onsets([music(48000, 6, 1)], 48000), onsets([music(48000, 6, 99)], 48000));
    expect(a.confidence).toBeLessThan(SAME_MUSIC);
  });
});
