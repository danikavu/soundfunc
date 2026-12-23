import { describe, expect, it } from 'vitest';
import type { OfflineTake } from './audio';
import { TakeClock } from './takeClock';

/** a stand-in AudioBuffer: a 1 kHz tone from 0.3 s on, at 48 kHz */
function take(): OfflineTake {
  const sr = 48_000, len = sr * 3;
  const d = new Float32Array(len);
  for (let i = Math.round(0.3 * sr); i < len; i++) d[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  const buffer = { sampleRate: sr, length: len, numberOfChannels: 1, duration: 3, getChannelData: () => d } as unknown as AudioBuffer;
  const bps = 2; // 120 bpm
  return {
    buffer,
    timeAt: (b) => 0.3 + b / bps,
    beatAt: (t) => (t - 0.3) * bps,
    start: 0.3,
    stop: 0.3 + 4 / bps,
    fades: new Map([['b', { from: 0, to: 1, t0: 1.3, t1: 1.306, prev: { from: 0, to: 0, t0: 0, t1: 0.001 } }]]),
  };
}

describe('the render clock', () => {
  it('position: nothing before the music, beats while it plays, nothing once it stops', () => {
    const c = new TakeClock(take(), 4);
    c.t = 0.1;
    expect(c.position()).toBeNull();
    c.t = 1.3;
    expect(c.position()).toBeCloseTo(2, 6);
    c.t = 2.4;
    expect(c.position()).toBeNull();
  });

  it('levels follow the plan: a channel off until its loop, then on', () => {
    const c = new TakeClock(take(), 4);
    c.t = 1;
    expect(c.levelOf('b')).toBe(0);
    c.t = 1.5;
    expect(c.levelOf('b')).toBe(1);
    expect(c.levelOf('never-switched')).toBe(1);
  });

  it('spectrum: silence before the tone, its peak where 1 kHz is after', () => {
    const c = new TakeClock(take(), 4);
    const out = new Uint8Array(1024);
    c.t = 0.2;
    c.spectrum(out);
    expect(Math.max(...out)).toBe(0);
    c.t = 1;
    for (let i = 0; i < 20; i++) c.spectrum(out); // let the smoothing settle
    const peak = out.indexOf(Math.max(...out));
    expect(Math.abs(peak - 1000 / (48_000 / 2048))).toBeLessThan(1.5);
    expect(out[peak]).toBeGreaterThan(200);
  });
});
