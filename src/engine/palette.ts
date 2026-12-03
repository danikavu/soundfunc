/**
 * Colours for several channels at once: a range spread evenly from one colour to another, a few
 * ready-made ranges, or a random palette built on a colour scheme. Worked out in OKLCH, so the
 * steps look even and every colour reads equally well on the dark screen.
 */

export interface Lch {
  l: number;
  c: number;
  /** degrees */
  h: number;
}

const toLin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const fromLin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

export function hexToLch(hex: string): Lch {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x888888;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

/** linear sRGB of an OKLCH colour (may be out of gamut) */
function lchToLin({ l, c, h }: Lch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

/** an OKLCH colour as #rrggbb — its chroma eased down until it fits sRGB, so the hue holds */
export function lchToHex(col: Lch): string {
  let c = col.c;
  let rgb = lchToLin({ ...col, c });
  for (let i = 0; i < 30 && rgb.some((v) => v < -1e-4 || v > 1 + 1e-4); i++) rgb = lchToLin({ ...col, c: (c *= 0.92) });
  return `#${rgb.map((v) => Math.round(fromLin(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** `n` colours evenly from `from` to `to` (the hue the short way round), both ends included */
export function spread(from: string, to: string, n: number): string[] {
  if (n <= 0) return [];
  const a = hexToLch(from), b = hexToLch(to);
  // a grey end takes the other end's hue, so the range doesn't swing through other colours
  if (a.c < 0.02) a.h = b.h;
  if (b.c < 0.02) b.h = a.h;
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    return lchToHex({ l: a.l + (b.l - a.l) * t, c: a.c + (b.c - a.c) * t, h: (a.h + dh * t + 360) % 360 });
  });
}

export interface ColourRange {
  name: string;
  from: string;
  to: string;
}

/** ready-made ranges, each bright enough for the screen */
export const RANGES: ColourRange[] = [
  { name: 'Sunset', from: '#ffb35c', to: '#c26cf0' },
  { name: 'Ember', from: '#ffd166', to: '#e5484d' },
  { name: 'Ocean', from: '#5fe3d0', to: '#6a7cf5' },
  { name: 'Forest', from: '#c4e27a', to: '#2fae84' },
  { name: 'Aurora', from: '#62e6a5', to: '#c38cff' },
  { name: 'Candy', from: '#ff8fc7', to: '#7fd1ff' },
  { name: 'Dusk', from: '#f4a3b5', to: '#5b6fd8' },
  { name: 'Mint', from: '#e8f7d0', to: '#3fbf9a' },
];

export type Scheme = 'analogous' | 'complementary' | 'triadic' | 'split' | 'golden' | 'duotone';
export const SCHEMES: Record<Scheme, string> = {
  analogous: 'neighbouring hues',
  complementary: 'two opposite hues',
  triadic: 'three hues a third apart',
  split: 'a hue and the two beside its opposite',
  golden: 'hues a golden angle apart',
  duotone: 'a sweep from one hue to a far one',
};

/**
 * A random palette of `n` colours on a random scheme: hues placed by the scheme, the lightness and
 * the chroma kept in the band that reads on the dark screen, each colour nudged a little so
 * neighbours stay apart.
 */
export function randomPalette(n: number, rng: () => number = Math.random, scheme?: Scheme): { colors: string[]; scheme: Scheme } {
  const all = Object.keys(SCHEMES) as Scheme[];
  const s = scheme ?? all[Math.floor(rng() * all.length)];
  const h0 = rng() * 360;
  const L = 0.7 + rng() * 0.1, C = 0.11 + rng() * 0.06;
  // the scheme's anchor hues; channels go round them, a little apart within each
  const anchors =
    s === 'complementary' ? [0, 180] : s === 'triadic' ? [0, 120, 240] : s === 'split' ? [0, 150, 210] : s === 'analogous' ? [-40, 0, 40] : [0];
  const colors = Array.from({ length: n }, (_, i) => {
    let h: number, l = L, c = C;
    if (s === 'golden') h = h0 + i * 137.508;
    else if (s === 'duotone') h = h0 + (n === 1 ? 0 : (i / (n - 1)) * (140 + 60 * (rng() - 0.5)));
    else if (s === 'analogous') h = h0 + (n === 1 ? 0 : (i / (n - 1) - 0.5) * 100);
    else {
      const a = anchors[i % anchors.length], round = Math.floor(i / anchors.length);
      // further channels on the same anchor step lighter / darker and a few degrees over
      h = h0 + a + round * 14 * (round % 2 ? 1 : -1);
      l = L + (round % 2 ? 0.07 : -0.06) * Math.min(1, round);
    }
    // a touch of life: no two exactly alike
    l += (rng() - 0.5) * 0.05;
    c += (rng() - 0.5) * 0.03;
    return lchToHex({ l: Math.min(0.88, Math.max(0.6, l)), c: Math.max(0.06, c), h: ((h % 360) + 360) % 360 });
  });
  return { colors, scheme: s };
}
