import { describe, expect, it } from 'vitest';
import { hexToLch, lchToHex, randomPalette, RANGES, spread } from './palette';
import { mulberry32 } from './mutate';

describe('channel palettes', () => {
  it('converts to OKLCH and back', () => {
    for (const c of ['#ff0000', '#00ff00', '#0000ff', '#e8742c', '#123456', '#ffffff']) expect(lchToHex(hexToLch(c))).toBe(c);
  });
  it('spreads a range evenly, its ends exact, the hue the short way round', () => {
    const r = spread('#ffb35c', '#c26cf0', 5);
    expect(r).toHaveLength(5);
    expect(r[0]).toBe('#ffb35c');
    expect(r[4]).toBe('#c26cf0');
    const L = r.map((c) => hexToLch(c).l);
    for (let i = 1; i < 4; i++) expect(Math.abs(L[i] - L[i - 1] - (L[4] - L[0]) / 4)).toBeLessThan(0.02);
    // red → blue-violet goes round through magenta, not through green
    expect(spread('#ff4060', '#6060ff', 5).every((c) => { const h = hexToLch(c).h; return h < 120 || h > 250; })).toBe(true);
    expect(spread('#ff0000', '#0000ff', 1)).toHaveLength(1);
    for (const g of RANGES) expect(spread(g.from, g.to, 8).every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });
  it('random palettes are valid, readable on the dark screen, and distinct', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { colors } = randomPalette(8, mulberry32(seed));
      expect(colors).toHaveLength(8);
      for (const c of colors) {
        expect(c).toMatch(/^#[0-9a-f]{6}$/);
        expect(hexToLch(c).l).toBeGreaterThan(0.55);
      }
      expect(new Set(colors).size).toBe(8);
    }
  });
});
