import { useEffect, useMemo, useRef, useState } from 'react';
import { frames, nowSec, setDraw } from './frameDriver';
import { engine } from '../engine/audio';
import { SCALES, chordName, limitPitch, midiToName, valueToPitch } from '../engine/music';
import { BEATS_PER_BAR, audibleTracks, harmonyAt, isDrum, patternBeats, renderTrack, scaleLength, songBeats, stretchOf, transposeOf, voiceLabel, type Note, type Song, type Track, type TrackRender } from '../engine/project';
import { useSelectedTrack, useStore } from '../state/store';
import { Icon, Seg, getRender } from './ui';
import { RangeControl } from './RangeControl';
import { Pixelator } from './pixelate';
import { POP_SECONDS, burnCord, pop, sparkHead } from './fuse';
import { BACKDROP_STYLES, BackdropMemory, drawBackdrop, type BackdropFrame, type BackdropStyle } from './backdrop';

/** the Highway is drawn only for a video */
type Mode = 'score' | 'function' | 'highway';

/** the backdrop: the live sound as a figure filling the view behind the Score and Function — remembered */
const BACKDROP_KEY = 'sf.scoreBackdrop';
function loadBackdrop(): BackdropStyle {
  try {
    // Halo, since retired, became Waves
    const v = localStorage.getItem(BACKDROP_KEY)?.replace(/^halo$/, 'waves');
    return BACKDROP_STYLES.some((b) => b.value === v) ? (v as BackdropStyle) : 'off';
  } catch {
    return 'off';
  }
}
/** how strongly the backdrop shows through at most, so the notes always read first */
const BACKDROP_ALPHA = 0.5;
/** the backdrop's level, 0 … 1 of that most — remembered */
const BACKDROP_LEVEL_KEY = 'sf.scoreBackdropLevel';
function loadBackdropLevel(): number {
  try {
    const v = Number(localStorage.getItem(BACKDROP_LEVEL_KEY));
    return localStorage.getItem(BACKDROP_LEVEL_KEY) !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  } catch {
    return 1;
  }
}
/** the effects are a dot matrix: one cell is this many CSS px */
const PIXEL = 4;

interface Placed {
  track: Track;
  note: Note;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Palette {
  paper: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  rake: string;
  accent: string;
  /** how much notes glow (0 = none), and how round they are (0.5 = pills, 0 = bars) */
  glow: number;
  round: number;
}

/** the view's colours come from its own element, so the screen can have a palette of its own */
function readPalette(el: Element): Palette {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  const num = (n: string, d: number) => (v(n) === '' || !Number.isFinite(Number(v(n))) ? d : Number(v(n)));
  return { paper: v('--paper'), ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'), line: v('--line'), rake: v('--rake'), accent: v('--accent'), glow: num('--viz-glow', 0), round: num('--viz-note-round', 0.5) };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/**
 * A note's glow, made once per colour and blur and stretched around each note (nine slices, so
 * its soft edge keeps its width on a note of any size). A live shadowBlur on every note, every
 * frame, is what made playback and video takes stutter.
 */
const HALO_CORE = 8;
const halos = new Map<string, { img: HTMLCanvasElement; m: number }>();
function halo(color: string, blur: number) {
  const key = `${color}|${blur}`;
  let h = halos.get(key);
  if (!h) {
    // the shadow reaches about 1.5 × its blur beyond the shape (device pixels, like shadowBlur)
    const m = Math.ceil(blur * 1.5) + 1;
    const size = 2 * m + HALO_CORE;
    const img = document.createElement('canvas');
    img.width = img.height = size;
    const c = img.getContext('2d')!;
    // only the shadow: the shape sits off the canvas, its shadow thrown onto it
    c.shadowColor = color;
    c.shadowBlur = blur;
    c.shadowOffsetX = size * 2;
    c.fillStyle = color;
    c.fillRect(m - size * 2, m, HALO_CORE, HALO_CORE);
    if (halos.size > 400) halos.clear();
    halos.set(key, (h = { img, m }));
  }
  return h;
}
/** draw the glow of a note (x, y, w, h in drawing units; `dpr` device pixels to the unit) */
function drawHalo(g: CanvasRenderingContext2D, color: string, blur: number, dpr: number, x: number, y: number, w: number, h: number) {
  const { img, m } = halo(color, Math.max(1, Math.round(blur)));
  const e = m / dpr; // the soft edge, in drawing units
  const src = [0, m, m + HALO_CORE, 2 * m + HALO_CORE];
  const sw = [m, HALO_CORE, m];
  const dx = [x - e, x, x + w], dw = [e, w, e];
  const dy = [y - e, y, y + h], dh = [e, h, e];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) g.drawImage(img, src[c], src[r], sw[c], sw[r], dx[c], dy[r], dw[c], dh[r]);
}

/**
 * A thin ink line with a soft glow in the track's colour: the halo is a few wide, faint strokes
 * under the line (as soft as a blur, at a fraction of its cost). Points come in as one continuous run.
 */
function glowLine(g: CanvasRenderingContext2D, pts: [number, number][], ink: string, color: string, opts: { width: number; glow: number; alpha?: number }) {
  if (pts.length < 2) return;
  const trace = () => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  };
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (opts.glow > 0) {
    trace();
    g.strokeStyle = color;
    for (const [grow, a] of [
      [9, 0.07],
      [5, 0.11],
      [2.6, 0.2],
    ]) {
      g.globalAlpha = a * opts.glow;
      g.lineWidth = opts.width + grow * Math.min(1, 0.4 + opts.glow);
      g.stroke();
    }
  }
  trace();
  g.strokeStyle = ink;
  g.globalAlpha = opts.alpha ?? 1;
  g.lineWidth = opts.width;
  g.stroke();
  g.globalAlpha = 1;
}

interface ScoreItem {
  track: Track;
  notes: Note[];
  /** glide tracks: continuous [beat, midi, velocity] */
  glide: [number, number, number][];
}

/**
 * One pass of the song, as playback hears it: the track's loops k that overlap
 * [offset, offset + total) — loop count, bar and harmony keep running from pass to pass.
 * `at` maps each loop to its start within the pass (it can be negative when lengths don't divide).
 */
function passLoops(track: Track, song: Song, offset: number, total: number, withTraces?: TrackRender) {
  const len = patternBeats(track);
  const out: { k: number; at: number; r: TrackRender }[] = [];
  if (len <= 0) return out;
  for (let k = Math.floor(offset / len + 1e-9); k * len < offset + total - 1e-9; k++) {
    out.push({ k, at: k * len - offset, r: k === 0 && withTraces ? withTraces : renderTrack(track, song, k, false) });
  }
  return out;
}

/** the Highway: how sharply the road recedes (the far end is 1 / (1 + K) as wide as the strike line) */
const HIGHWAY_K = 3;

interface HighwayIn {
  melodic: ScoreItem[];
  drums: ScoreItem[];
  total: number;
  lo: number;
  hi: number;
  /** where the playhead is in the pass (beats), or null when stopped */
  playBeat: number | null;
  levelOf: (id: string) => number;
  secPerBeat: number;
  swell: number;
  song: Song;
  offset: number;
}

/** the whole pass, drawn small: kept while the score and the size stay the same */
const mapCache = new WeakMap<object, { key: string; img: HTMLCanvasElement }>();

/**
 * The Highway: the notes come down a road towards a strike line near the bottom — pitch across,
 * time into the distance, a few seconds ahead — so a song of any length reads at one size. A thin map
 * of the whole pass under it shows where you are. Drawn quiet: hairlines, soft fades, a gentle flash on the line.
 */
function drawHighway(g: CanvasRenderingContext2D, W: number, H: number, dpr: number, P: Palette, o: HighwayIn, score: object): Pick<BackdropFrame, 'area' | 'playX' | 'sparks'> {
  const { melodic, drums, total, lo, hi, playBeat, levelOf, secPerBeat, swell } = o;
  const pb = playBeat ?? 0;
  // a few seconds ahead, whatever the tempo (from 1½ to 4 bars), and a breath behind the line
  const ahead = Math.min(16, Math.max(6, 3.2 / secPerBeat));
  const behind = Math.min(1, ahead * 0.07);
  const K = HIGHWAY_K, s1 = 1 / (1 + K);
  const mapH = Math.max(14, Math.round(H * 0.045));
  const padX = Math.round(W * 0.04);
  const mapY = H - mapH - Math.round(H * 0.025);
  const horizon = Math.round(H * 0.07);
  const strike = Math.round(mapY - H * 0.1);
  const roadW = W - padX * 2;
  const cx = W / 2;
  // depth: z = 0 on the strike line, 1 at the far end; below the line, a short straight stretch fading out
  const zMin = -behind / ahead;
  const past = Math.round((mapY - strike) * 0.35);
  const sc = (z: number) => (z >= 0 ? 1 / (1 + K * z) : 1 + 0.06 * (z / zMin));
  const yAt = (z: number) => (z >= 0 ? horizon + ((strike - horizon) * (sc(z) - s1)) / (1 - s1) : strike + past * (z / zMin));
  const xAt = (u: number, z: number) => cx + (u - 0.5) * roadW * sc(z);
  const zOf = (d: number) => d / ahead;
  /** how much is seen at this depth: fading into the distance, and below the line */
  const fade = (z: number) => (z >= 0 ? 1 - 0.85 * z * z : Math.max(0, 1 + z / -zMin));

  // the columns: melodic pitches across the road, then a narrow lane for each drum
  const rows = hi - lo + 1;
  const dl = drums.length ? Math.min(0.07, 0.3 / drums.length) : 0;
  const gap = melodic.length && drums.length ? 0.03 : 0;
  const mEnd = melodic.length ? 1 - drums.length * dl - gap : 0;
  const laneW = drums.length && !melodic.length ? 1 / drums.length : dl;
  const drumU = (i: number) => mEnd + gap + (i + 0.5) * laneW;
  const pitchU = (m: number) => ((m - lo + 0.5) / rows) * mEnd;
  const colW = mEnd / rows;

  const quad = (u: number, half: number, z0: number, z1: number) => {
    g.beginPath();
    g.moveTo(xAt(u - half, z0), yAt(z0));
    g.lineTo(xAt(u + half, z0), yAt(z0));
    g.lineTo(xAt(u + half, z1), yAt(z1));
    g.lineTo(xAt(u - half, z1), yAt(z1));
    g.closePath();
  };

  // the road: two edges, a hairline for each root pitch and each drum lane, faint bar lines across
  g.lineWidth = 1;
  g.strokeStyle = P.ink3;
  for (const u of [0, 1]) {
    g.globalAlpha = 0.28;
    g.beginPath();
    g.moveTo(xAt(u, 0), yAt(0));
    g.lineTo(xAt(u, 1), yAt(1));
    g.stroke();
    g.globalAlpha = 0.1;
    g.beginPath();
    g.moveTo(xAt(u, 0), yAt(0));
    g.lineTo(xAt(u, zMin), yAt(zMin));
    g.stroke();
  }
  g.globalAlpha = 0.07;
  for (let m = lo; m <= hi && melodic.length; m++) {
    if ((((m - o.song.root) % 12) + 12) % 12 !== 0) continue;
    const u = pitchU(m);
    g.beginPath();
    g.moveTo(xAt(u, 0), yAt(0));
    g.lineTo(xAt(u, 1), yAt(1));
    g.stroke();
  }
  drums.forEach((_, i) => {
    const u = drumU(i) - laneW / 2;
    if (u < 0.001) return;
    g.beginPath();
    g.moveTo(xAt(u, 0), yAt(0));
    g.lineTo(xAt(u, 1), yAt(1));
    g.stroke();
  });
  // beats and bars, moving down the road; a chord written at the road's left edge where it changes
  {
    let prev = '';
    for (let b = Math.ceil(pb - behind); b <= pb + ahead; b++) {
      const z = zOf(b - pb);
      if (z < zMin || z > 1) continue;
      const bar = b % BEATS_PER_BAR === 0;
      g.globalAlpha = (bar ? 0.16 : 0.05) * fade(z);
      g.beginPath();
      g.moveTo(xAt(0, z), yAt(z));
      g.lineTo(xAt(1, z), yAt(z));
      g.stroke();
      if (z < 0) continue;
      const c = chordName(harmonyAt(o.song, o.offset + b), o.song.root, o.song.scale);
      if (c.name !== prev && melodic.length) {
        g.globalAlpha = 0.55 * fade(z);
        g.fillStyle = P.ink2;
        g.font = `${Math.max(7, 12 * sc(z))}px Doto, monospace`;
        g.textAlign = 'right';
        g.fillText(c.name, xAt(0, z) - 6 * sc(z), yAt(z) + 4 * sc(z));
      }
      prev = c.name;
    }
    g.textAlign = 'left';
  }

  /** every place a note (start d beats from now, lasting len) is on the road: this pass, the last and the next */
  const places = (beat: number, len: number, fn: (d: number) => void) => {
    let d = ((((beat - pb) % total) + total) % total) - total;
    for (; d < ahead; d += total) if (d + len >= -behind) fn(d);
  };
  const sparks: BackdropFrame['sparks'] = [];
  const flashes: (() => void)[] = [];
  /** a note on the line: a soft light where it strikes, a little bigger with Swell */
  const flash = (color: string, u: number, half: number, k: number) => {
    const x0 = xAt(u - half, 0), x1 = xAt(u + half, 0);
    const grow = (1 + swell * 0.8) * k;
    flashes.push(() => {
      if (P.glow > 0) drawHalo(g, color, P.glow * 12 * grow, dpr, x0, strike - 2, x1 - x0, 4);
      g.globalAlpha = 0.85 * k;
      g.fillStyle = color;
      roundRect(g, x0, strike - 1.5 * grow, x1 - x0, 3 * grow, 1.5 * grow);
      g.fill();
    });
  };

  for (const { track, notes, glide } of melodic) {
    const level = levelOf(track.id);
    if (level < 0.02) continue;
    if (glide.length) {
      // a glide: one thin line down the road, per sounding stretch
      for (const shift of [-total, 0, total]) {
        let run: [number, number][] = [];
        let lit = false;
        const flush = () => {
          glowLine(g, run, track.color, track.color, { width: 1.1, glow: 0.4, alpha: 0.75 * level });
          run = [];
        };
        for (const [b, m, v] of glide) {
          const d = b + shift - pb;
          if (d < -behind || d > ahead || v < 0.01) {
            if (run.length) flush();
            continue;
          }
          // on the line: it lights; below it, a glide is not drawn (it has played)
          if (!lit && playBeat !== null && d <= 0 && d > -0.06) {
            lit = true;
            sparks.push({ key: `${track.id}:${Math.floor(b * 4)}`, x: xAt(pitchU(m), 0), y: strike, color: track.color });
            flash(track.color, pitchU(m), colW * 0.6, level);
          }
          if (d < 0) continue;
          const z = zOf(d);
          run.push([xAt(pitchU(m), z), yAt(z)]);
        }
        flush();
      }
      continue;
    }
    for (const n of notes) {
      const len = Math.max(n.duration, ahead * 0.012);
      places(n.beat, len, (d) => {
        const z0 = Math.max(zMin, zOf(d)), z1 = Math.min(1, zOf(d + len));
        if (z1 <= z0) return;
        const on = playBeat !== null && d <= 0 && d + Math.max(n.duration, 0.05) > 0;
        const u = pitchU(n.midi), half = colW * 0.39;
        g.globalAlpha = (on ? 0.9 : 0.3 + 0.4 * n.velocity) * level * fade((z0 + z1) / 2);
        g.fillStyle = track.color;
        quad(u, half, z0, z1);
        g.fill();
        if (on && level > 0.1) {
          flash(track.color, u, half, level);
          sparks.push({ key: `${track.id}:${n.beat}:${n.midi}`, x: xAt(u, 0), y: strike, color: track.color });
        }
      });
    }
  }
  drums.forEach(({ track, notes }, i) => {
    const level = levelOf(track.id);
    if (level < 0.02) return;
    const u = drumU(i), half = laneW * 0.33, len = ahead * 0.016;
    for (const n of notes)
      places(n.beat, len, (d) => {
        const z0 = Math.max(zMin, zOf(d)), z1 = Math.min(1, zOf(d + len));
        if (z1 <= z0) return;
        // a hit lights the line for a moment after it is struck
        const since = -d * secPerBeat;
        const on = playBeat !== null && since >= 0 && since < 0.12;
        g.globalAlpha = (on ? 0.9 : 0.3 + 0.45 * n.velocity) * level * fade((z0 + z1) / 2);
        g.fillStyle = track.color;
        quad(u, half, z0, z1);
        g.fill();
        if (on && level > 0.1) {
          flash(track.color, u, half, level * (1 - since / 0.12));
          sparks.push({ key: `${track.id}:${n.beat}`, x: xAt(u, 0), y: strike, color: track.color });
        }
      });
  });

  // the strike line, and what lands on it
  g.globalAlpha = 0.45;
  g.strokeStyle = P.accent;
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(xAt(0, 0), strike);
  g.lineTo(xAt(1, 0), strike);
  g.stroke();
  for (const f of flashes) f();
  g.globalAlpha = 1;

  // the map: the whole pass, small, with the stretch on the road marked
  const mapX = padX, mapW = W - padX * 2;
  const key = `${W}x${H}x${dpr}`;
  let cached = mapCache.get(score);
  if (!cached || cached.key !== key) {
    const img = document.createElement('canvas');
    img.width = Math.max(1, Math.round(mapW * dpr));
    img.height = Math.max(1, Math.round(mapH * dpr));
    const m = img.getContext('2d')!;
    m.scale(dpr, dpr);
    const drumH = drums.length ? Math.min(mapH * 0.3, drums.length * 2) : 0;
    const melH = mapH - drumH - (drumH ? 1 : 0);
    const bxm = (b: number) => (b / total) * mapW;
    for (const { track, notes, glide } of melodic) {
      m.fillStyle = track.color;
      m.globalAlpha = 0.55;
      const ym = (p: number) => ((hi - p) / Math.max(1, hi - lo)) * (melH - 1.5);
      for (const n of notes) m.fillRect(bxm(n.beat), ym(n.midi), Math.max(0.8, bxm(n.duration)), 1.5);
      for (let i = 0; i < glide.length; i += Math.max(1, Math.floor(glide.length / (mapW * 2)))) if (glide[i][2] >= 0.01) m.fillRect(bxm(glide[i][0]), ym(glide[i][1]), 1, 1.2);
    }
    drums.forEach(({ track, notes }, i) => {
      m.fillStyle = track.color;
      m.globalAlpha = 0.45;
      const y = mapH - drumH + (i * drumH) / drums.length;
      for (const n of notes) m.fillRect(bxm(n.beat), y, 0.8, Math.max(0.8, drumH / drums.length - 0.4));
    });
    cached = { key, img };
    mapCache.set(score, cached);
  }
  g.globalAlpha = 0.07;
  g.fillStyle = P.ink3;
  roundRect(g, mapX - 3, mapY - 3, mapW + 6, mapH + 6, 3);
  g.fill();
  g.globalAlpha = 0.75;
  g.drawImage(cached.img, mapX, mapY, mapW, mapH);
  // the road's stretch, and the playhead
  const wx = mapX + (pb / total) * mapW, ww = Math.min(mapW, (ahead / total) * mapW);
  g.globalAlpha = 0.14;
  g.fillStyle = P.accent;
  g.fillRect(wx, mapY - 3, Math.min(ww, mapX + mapW - wx), mapH + 6);
  if (wx + ww > mapX + mapW) g.fillRect(mapX, mapY - 3, wx + ww - mapX - mapW, mapH + 6);
  g.globalAlpha = 0.8;
  g.fillRect(wx - 0.5, mapY - 4, 1.2, mapH + 8);
  // bar a / b, quiet, at the map's right
  g.globalAlpha = 0.5;
  g.fillStyle = P.ink3;
  g.font = `${Math.max(9, Math.round(mapH * 0.55))}px Doto, monospace`;
  g.textAlign = 'right';
  const bars = Math.max(1, Math.ceil(total / BEATS_PER_BAR));
  g.fillText(`bar ${Math.floor(pb / BEATS_PER_BAR) + 1} / ${bars}`, mapX + mapW, mapY - 8);
  g.textAlign = 'left';
  g.globalAlpha = 1;
  return { area: { x0: xAt(0, 0), x1: xAt(1, 0), y0: horizon, y1: strike }, playX: null, sparks };
}

// plot layout for the Function view, shared by drawing and scrubbing
const PLOT = { padL: 54, padR: 46, padT: 48, padB: 18 };

/**
 * A stage is the Visualizer drawn for a video: only its canvas, at a fixed pixel ratio (so a frame
 * looks the same on any screen), showing the given view, the canvas handed to whoever composes the frame.
 */
export interface VizStage {
  view: Mode;
  pixelRatio: number;
  onCanvas: (canvas: HTMLCanvasElement | null) => void;
  /** how much of each channel is heard (0 … 1): faded channels fade on screen too */
  level?: (trackId: string) => number;
  /** 0 … 1: what sounds swells — a note grows and quakes a little; a line thickens and quakes just behind the playhead */
  swell?: number;
  /** asked every frame: true draws nothing at all and forgets what was played (a take about to start) */
  blank?: () => boolean;  /** asked every frame: true leaves the picture as it is (a take's last notes ringing out) */
  hold?: () => boolean;
  /** asked every frame: where a take began (a song position), or null — its first loop is written in as it plays */
  takeFrom?: () => number | null;
}

/** a fast, uneven wobble, −1 … 1, its own for each seed */
const wobble = (now: number, seed: number) => Math.sin(now * 53 + seed) * 0.55 + Math.sin(now * 89 + seed * 1.7) * 0.3 + Math.sin(now * 131 + seed * 2.3) * 0.15;

/** how much a line swells just behind the playhead (0 … 1): full at the playhead, gone a beat back */
const SWELL_BEATS = 0.75;

export function Visualizer({ stage }: { stage?: VizStage } = {}) {
  const project = useStore((s) => s.project);
  const theme = useStore((s) => s.theme);
  const playing = useStore((s) => s.playing);
  const selectTrack = useStore((s) => s.selectTrack);
  const selected = useSelectedTrack();
  const [chosenMode, setMode] = useState<Mode>('score');
  const mode = stage?.view ?? chosenMode;
  const ratio = () => stage?.pixelRatio ?? (window.devicePixelRatio || 1);
  const onCanvas = stage?.onCanvas;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  /** a channel's share of the picture: its fade level on a stage, else all of it */
  const levelOf = (id: string) => stageRef.current?.level?.(id) ?? engine.levelOf(id);
  useEffect(() => {
    onCanvas?.(canvasRef.current);
    return () => onCanvas?.(null);
  }, [onCanvas]);
  /** the Score draws the notes in as the playhead reaches them — remembered between visits */
  const [drawIn, setDrawIn] = useState(() => {
    try {
      return localStorage.getItem('sf.scoreDraw') === '1';
    } catch {
      return false;
    }
  });
  const toggleDrawIn = () =>
    setDrawIn((on) => {
      try {
        localStorage.setItem('sf.scoreDraw', on ? '0' : '1');
      } catch {
        /* private window: it just won't be remembered */
      }
      return !on;
    });
  /** the vertical line that rides the playhead — never on a video stage; on the page it can be turned off (remembered) */
  const [lineOn, setLineOn] = useState(() => {
    try {
      return localStorage.getItem('sf.playLine') !== '0';
    } catch {
      return true;
    }
  });
  const showLine = !stage && lineOn;
  const toggleLine = () =>
    setLineOn((on) => {
      try {
        localStorage.setItem('sf.playLine', on ? '0' : '1');
      } catch {
        /* just not remembered */
      }
      dirty.current = true;
      return !on;
    });
  const [tip, setTip] = useState<{ x: number; y: number; text: string[] } | null>(null);
  const [backdrop, setBackdropState] = useState<BackdropStyle>(loadBackdrop);
  const backdropRef = useRef(backdrop);
  backdropRef.current = backdrop;
  const backdropMem = useRef(new BackdropMemory());
  const [backdropLevel, setBackdropLevelState] = useState(loadBackdropLevel);
  const backdropLevelRef = useRef(backdropLevel);
  backdropLevelRef.current = backdropLevel;
  const setBackdropLevel = (v: number) => {
    setBackdropLevelState(v);
    try {
      localStorage.setItem(BACKDROP_LEVEL_KEY, String(v));
    } catch {
      /* just not remembered */
    }
  };
  const pixels = useRef<Pixelator | null>(null);
  /** what the last frame drew, for the backdrop: where the music sits, the playhead's x, and what sounds where */
  const live = useRef<Pick<BackdropFrame, 'area' | 'playX' | 'sparks'>>({ area: { x0: 0, x1: 1, y0: 0, y1: 1 }, playX: null, sparks: [] });
  /** the next backdrop round the list (or the one before): Off → Waves → Phase → EQ → Sono → Life → Julia → Snake → Off */
  const cycleBackdrop = (by = 1) =>
    setBackdropState((b) => {
      const n = BACKDROP_STYLES.length;
      const next = BACKDROP_STYLES[(BACKDROP_STYLES.findIndex((x) => x.value === b) + by + n) % n].value;
      try {
        localStorage.setItem(BACKDROP_KEY, next);
      } catch {
        /* just not remembered */
      }
      backdropMem.current = new BackdropMemory();
      dirty.current = true;
      return next;
    });

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const placedRef = useRef<Placed[]>([]);
  const hoverRef = useRef<Placed | null>(null);
  const scrubRef = useRef<number | null>(null);
  const dirty = useRef(true);
  const palette = useRef<Palette | null>(null);
  /** the visible stretch of the song, in beats; span 0 = the whole loop */
  const viewRef = useRef({ start: 0, span: 0 });
  /** where the plot sits on the canvas, for mapping the pointer (set while drawing) */
  const geom = useRef({ padL: 16, iw: 1 });
  const [, setViewTick] = useState(0);
  /** which pass of the song the playhead is in (0 when stopped) — the views draw what is playing */
  const [pass, setPass] = useState(0);
  const passRef = useRef(0);
  /**
   * the pitch span seen so far this play-through, so the views keep their scale from pass
   * to pass and only ever widen; it starts again when you stop or change the garden
   */
  const spanRef = useRef<{ score?: { of: unknown; lo: number; hi: number }; fn?: { of: unknown; lo: number; hi: number } }>({});
  const sticky = (which: 'score' | 'fn', of: unknown, lo: number, hi: number) => {
    const prev = spanRef.current[which];
    if (pass > 0 && prev && prev.of === of) (lo = Math.min(lo, prev.lo)), (hi = Math.max(hi, prev.hi));
    spanRef.current[which] = { of, lo, hi };
    return [lo, hi];
  };

  // every audible track tiled across the longest pattern — loop k matters for evolving tracks
  const songTotal = songBeats(audibleTracks(project.tracks), project.song);
  /** where this pass starts, in beats since play began */
  const offset = pass * songTotal;
  const score = useMemo(() => {
    const tracks = audibleTracks(project.tracks);
    const total = songTotal;
    const items: ScoreItem[] = tracks.map((track) => {
      const notes: Note[] = [];
      const glide: ScoreItem['glide'] = [];
      const isGlide = track.playMode === 'glide' && !isDrum(track.waveform);
      for (const { at, r } of passLoops(track, project.song, offset, total, getRender(track, project.song))) {
        const inPass = (b: number) => at + b >= -1e-9 && at + b < total - 1e-9;
        if (isGlide) {
          r.curve.beat.forEach((b, i) => inPass(b) && glide.push([at + b, r.curve.midi[i], r.curve.velocity[i]]));
        } else for (const n of r.notes) if (inPass(n.beat)) notes.push({ ...n, beat: at + n.beat });
      }
      return { track, notes, glide };
    });
    const melodic = items.filter((it) => !isDrum(it.track.waveform));
    const drums = items.filter((it) => isDrum(it.track.waveform));
    let lo = 127, hi = 0;
    for (const it of melodic) {
      for (const n of it.notes) (lo = Math.min(lo, n.midi)), (hi = Math.max(hi, n.midi));
      for (const [, m, v] of it.glide) if (v >= 0.01) (lo = Math.min(lo, Math.floor(m))), (hi = Math.max(hi, Math.ceil(m)));
    }
    if (lo > hi) (lo = 48), (hi = 72);
    [lo, hi] = sticky('score', project, lo, hi);
    return { melodic, drums, total, lo: lo - 2, hi: hi + 2 };
  }, [project, songTotal, offset]);

  const fn = useMemo(() => (selected ? getRender(selected, project.song) : null), [selected, project.song]);

  // the selected track across the whole song loop (as long as the Score), loop k included
  const fnFull = useMemo(() => {
    if (!selected || !fn) return null;
    const total = score.total;
    const raw: number[] = [], vel: number[] = [], midi: number[] = [];
    const steps: { beat: number; raw: number; vel: number }[] = [];
    const inPass = (b: number) => b >= -1e-9 && b < total - 1e-9;
    for (const { at, r } of passLoops(selected, project.song, offset, total, fn)) {
      r.curve.beat.forEach((b, i) => {
        if (!inPass(at + b)) return;
        raw.push(r.curve.raw[i]);
        vel.push(r.curve.velocity[i]);
        midi.push(r.curve.midi[i]);
      });
      r.pitchCurve.forEach((v, n) => {
        const beat = at + n * selected.stepBeats * stretchOf(selected);
        if (inPass(beat)) steps.push({ beat, raw: v, vel: r.velocityCurve[n] });
      });
    }
    // curve samples are evenly spaced: dt beats apart
    return { raw, vel, midi, steps, dt: (selected.stepBeats * stretchOf(selected)) / fn.curve.res, total };
  }, [selected, fn, project.song, score.total, offset]);

  /** the visible window, clamped to the song */
  const view = () => {
    const total = score.total;
    const span = viewRef.current.span > 0 ? Math.min(viewRef.current.span, total) : total;
    const start = Math.min(Math.max(0, viewRef.current.start), total - span);
    return { start, span, total, zoomed: span < total - 1e-9 };
  };
  const setView = (start: number, span: number) => {
    viewRef.current = { start, span };
    dirty.current = true;
    setViewTick((t) => t + 1);
  };
  /** zoom by a factor around a point given as a fraction (0…1) across the plot */
  const zoomAt = (factor: number, fx = 0.5) => {
    const v = view();
    const span = Math.min(v.total, Math.max(0.5, v.span * factor));
    const anchor = v.start + fx * v.span;
    setView(span >= v.total ? 0 : anchor - fx * span, span >= v.total ? 0 : span);
  };

  useEffect(() => {
    palette.current = null;
    dirty.current = true;
  }, [theme]);
  useEffect(() => {
    dirty.current = true;
  }, [score, fn, fnFull, mode, selected?.id, drawIn, playing]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    // the canvas, not the frame: the Score's functions can take room under it
    const ro = new ResizeObserver(() => {
      const dpr = ratio();
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      dirty.current = true;
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // y-range of the Function plot (raw values), shared with scrubbing
  // y-range of the Function plot (raw values). With a pitch range on, the plot
  // stays within the values that range allows, so a stray −8373 can't flatten it.
  const fnRange = useMemo(() => {
    const out = { lo: -1, hi: 1, edges: null as null | { lo: number; hi: number }, outside: 0 };
    if (!fnFull || !selected) return out;
    let lo = Infinity, hi = -Infinity;
    for (const v of fnFull.raw) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    if (!isFinite(lo) || !isFinite(hi)) (lo = -1), (hi = 1);
    [lo, hi] = sticky('fn', fn, lo, hi);
    const range = project.song.pitchRange;
    if (range && range.mode !== 'off' && !isDrum(selected.waveform)) {
      // the raw values that land on the range's edges, for this track's pitch mapping
      const base = 12 * (selected.octave + 1) + project.song.root;
      const L = scaleLength(project.song);
      const toRaw = (m: number) => (selected.pitchMode === 'semitone' ? m - base : selected.pitchMode === 'degree' ? ((m - base) * L) / 12 : (m - base) / 12);
      const eLo = toRaw(range.low), eHi = toRaw(range.high);
      out.edges = { lo: eLo, hi: eHi };
      out.outside = fnFull.raw.filter((v, i) => fnFull.vel[i] >= 0.01 && (v < eLo - 1e-9 || v > eHi + 1e-9)).length / Math.max(1, fnFull.vel.filter((v) => v >= 0.01).length);
      lo = Math.max(lo, eLo);
      hi = Math.min(hi, eHi);
      if (lo > hi) (lo = eLo), (hi = eHi);
    }
    if (hi - lo < 1e-6) (lo -= 1), (hi += 1);
    const span = hi - lo;
    return { ...out, lo: lo - span * 0.08, hi: hi + span * 0.08 };
  }, [fnFull, selected, project.song, fn]);

  // ⌘/Ctrl + scroll (or a trackpad pinch) zooms around the pointer; scrolling pans while zoomed
  useEffect(() => {
    const canvas = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - r.left - geom.current.padL) / geom.current.iw));
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomAt(Math.exp(e.deltaY * 0.01), fx);
        return;
      }
      const v = view();
      if (!v.zoomed) return;
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      setView(v.start + (d / geom.current.iw) * v.span, v.span);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  });

  // draw loop
  useEffect(() => {
    let raf = 0;
    const wave = new Float32Array(2048);
    const spectrum = new Uint8Array(1024);
    // live it draws itself every animation frame; while a video renders, the renderer asks for each frame
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (frames.rendering) return;
      paint();
    };
    const paint = () => {
      const pos = engine.position();
      // repeating exactly, every pass is the first one
      const nowPass = pos === null || !(songTotal > 0) || project.song.repeat === 'exact' ? 0 : Math.floor(pos / songTotal + 1e-9);
      if (nowPass !== passRef.current) {
        passRef.current = nowPass;
        setPass(nowPass);
      }
      // a take ringing out: its last picture stays, rather than the whole score popping back
      if (stageRef.current?.hold?.()) return;
      // a backdrop moves on its own, even while stopped
      if (!dirty.current && pos === null && backdropRef.current === 'off' && !stageRef.current) return;
      dirty.current = false;
      // a last frame can come after the canvas is gone
      const canvas = canvasRef.current;
      if (!canvas) return;
      const g = canvas.getContext('2d')!;
      const dpr = ratio();
      const W = canvas.width / dpr, H = canvas.height / dpr;
      const P = (palette.current ??= readPalette(wrapRef.current!));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      // a take about to start: an empty picture, and no trace of what played before
      if (stageRef.current?.blank?.()) {
        backdropMem.current = new BackdropMemory();
        live.current = { ...live.current, playX: null, sparks: [] };
        return;
      }
      const secPerBeat = 60 / project.song.bpm;
      // the backdrop: a dot-matrix figure of the live sound, laid under everything, faint
      const bd = backdropRef.current;
      if (bd !== 'off') {
        const heard = engine.waveform(wave) && engine.spectrum(spectrum);
        const frame: BackdropFrame = {
          ...live.current,
          wave: heard ? wave : null,
          spectrum: heard ? spectrum : null,
          sampleRate: engine.sampleRate,
          bpm: project.song.bpm,
          playing: pos !== null,
          chord: harmonyAt(project.song, offset + (pos === null ? 0 : pos % score.total)),
          scaleLen: scaleLength(project.song),
          tracks: [...score.melodic, ...score.drums].map((it) => it.track),
          now: nowSec(),
          cell: PIXEL,
        };
        // glow is measured in the small canvas's pixels: scale it down with them
        const dots = (pixels.current ??= new Pixelator()).draw(W, H, dpr, PIXEL, (bg) => drawBackdrop(bg, W, H, { ...P, glow: P.glow / PIXEL }, frame, bd, backdropMem.current));
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalAlpha = BACKDROP_ALPHA * backdropLevelRef.current;
        g.drawImage(dots, 0, 0);
        g.restore();
      }
      // follow the playhead while zoomed in: turn the page when it runs off the edge
      let vw = view();
      if (pos !== null && vw.zoomed) {
        const pb = pos % vw.total;
        if (pb < vw.start || pb > vw.start + vw.span) {
          viewRef.current = { start: Math.floor(pb / vw.span) * vw.span, span: vw.span };
          vw = view();
          setViewTick((t) => t + 1); // keep the "bars a–b" label in step
        }
      }
      const offsetBars = Math.round(offset / BEATS_PER_BAR);
      /** bar ticks and numbers along the bottom, spaced to the zoom */
      const timeAxis = (bx: (b: number) => number, y: number, left: number, right: number) => {
        const ppb = (right - left) / vw.span;
        g.fillStyle = P.ink3;
        g.font = '10.5px Doto, monospace';
        g.textAlign = 'left';
        const labelEvery = Math.max(1, Math.ceil(36 / (ppb * BEATS_PER_BAR)));
        for (let b = Math.floor(vw.start); b <= vw.start + vw.span + 1e-9; b++) {
          const x = bx(b);
          if (x < left - 1 || x > right + 1) continue;
          const isBar = b % BEATS_PER_BAR === 0;
          if (!isBar && ppb < 7) continue;
          g.globalAlpha = isBar ? 0.5 : 0.18;
          g.fillRect(x - 0.5, y, 1, isBar ? 6 : 3);
          const bar = b / BEATS_PER_BAR;
          if (isBar && bar % labelEvery === 0) {
            g.globalAlpha = 0.65;
            g.fillText(String(bar + offsetBars + 1), x + 3, y + 13);
          }
        }
        g.globalAlpha = 1;
      };

      if (mode === 'score') {
        const padL = 16, padR = 16, padT = 66, padB = 24;
        const iw = W - padL - padR;
        geom.current = { padL, iw };
        const { melodic, drums, total, lo, hi } = score;
        const laneH = drums.length ? Math.min(18, (H - padT - padB) * 0.4 / drums.length) : 0;
        const drumTop = H - padB - laneH * drums.length;
        const rows = hi - lo + 1;
        const rowH = (drumTop - padT - (drums.length ? 10 : 0)) / rows;
        const bx = (b: number) => padL + ((b - vw.start) / vw.span) * iw;
        const visible = (b0: number, b1: number) => b1 >= vw.start && b0 <= vw.start + vw.span;
        const my = (m: number) => padT + (hi - m) * rowH;
        const scale = (SCALES[project.song.scale] ?? SCALES.major).steps;
        const playBeat = pos === null ? null : pos % total;
        /** draw-in: while playing, only what the playhead has reached this pass — the score is written as it plays */
        const from = stageRef.current?.takeFrom?.() ?? null;
        const firstLoop = pos !== null && from !== null && pos - from < total;
        const until = (drawIn || firstLoop) && playBeat !== null ? playBeat : Infinity;
        const placed: Placed[] = [];
        /** swell: how much what sounds grows and quakes */
        const swell = stageRef.current?.swell ?? 0;
        const lowness = (y: number) => Math.max(0, Math.min(1, (y - padT) / (H - padB - padT)));
        const nowT = nowSec();

        // raked sand: one line per in-scale pitch, the root a little darker (a video is left clear)
        if (melodic.length && !stageRef.current) {
          for (let m = lo; m <= hi; m++) {
            const pc = (((m - project.song.root) % 12) + 12) % 12;
            if (!scale.includes(pc)) continue;
            g.strokeStyle = pc === 0 ? P.line : P.rake;
            g.lineWidth = 1;
            g.beginPath();
            const y = my(m) + rowH / 2;
            g.moveTo(padL, y);
            g.lineTo(W - padR, y);
            g.stroke();
          }
        }
        // harmony band: the chord of each bar, written only where it changes
        {
          const song = project.song;
          let prev = '';
          g.font = '11px Doto, monospace';
          g.textAlign = 'left';
          const first = Math.max(0, Math.floor(vw.start / BEATS_PER_BAR));
          const ppb = (bx(BEATS_PER_BAR) - bx(0)) / BEATS_PER_BAR;
          let lastX = -Infinity;
          for (let bar = first; bar * BEATS_PER_BAR < Math.min(total, vw.start + vw.span); bar++) {
            const x0 = bx(bar * BEATS_PER_BAR);
            if (bar % 2 === 1 && !stageRef.current) {
              const x = Math.max(padL, x0);
              g.fillStyle = P.rake;
              g.fillRect(x, padT - 14, Math.min(W - padR, bx((bar + 1) * BEATS_PER_BAR)) - x, H - padB - padT + 14);
            }
            // chords may change on any beat: write each where it starts (the first visible one always)
            for (let b = 0; b < BEATS_PER_BAR; b++) {
              const beat = bar * BEATS_PER_BAR + b;
              if (beat >= total) break;
              const c = chordName(harmonyAt(song, offset + beat), song.root, song.scale);
              const label = `${c.roman}  ${c.name}`;
              const x = Math.max(padL, bx(beat));
              if ((label !== prev || (bar === first && b === 0)) && x - lastX > Math.min(56, ppb * 2 - 4)) {
                g.fillStyle = P.ink2;
                g.globalAlpha = 0.85;
                g.fillText(b ? c.name : label, x + 4, padT - 18);
                g.globalAlpha = 1;
                lastX = x;
              }
              prev = label;
            }
          }
        }
        timeAxis(bx, H - padB + 4, padL, W - padR);
        // keep notes inside the plot when zoomed
        g.save();
        g.beginPath();
        g.rect(padL - 2, 0, iw + 4, H);
        g.clip();

        const sparks: BackdropFrame['sparks'] = [];
        const stone = (track: Track, note: Note, x: number, y: number, w: number, h: number, isSel: boolean) => {
          placed.push({ track, note, x, y, w, h });
          const sounding = playBeat !== null && playBeat >= note.beat && playBeat < note.beat + Math.max(note.duration, 0.05);
          if (sounding && levelOf(track.id) > 0.1) sparks.push({ key: `${track.id}:${note.beat}:${note.midi}`, x: x + h / 2, y: y + h / 2, color: track.color });
          // on a lit screen notes read like a display: brighter, even when not selected
          g.globalAlpha = P.glow > 0 ? (isSel ? 0.55 + 0.45 * note.velocity : 0.35 + 0.35 * note.velocity) : isSel ? 0.35 + 0.65 * note.velocity : 0.2 + 0.3 * note.velocity;
          g.globalAlpha *= levelOf(track.id);
          // swelling while it sounds, and a moment after it is struck (a drum hit is short): it grows, and quakes a little — the low a little more
          const since = playBeat === null ? Infinity : ((playBeat - note.beat + total) % total) * secPerBeat;
          const active = sounding ? 1 : since < 0.35 ? 1 - since / 0.35 : 0;
          if (active > 0 && swell > 0) {
            const k = swell * active * (0.6 + 0.4 * note.velocity);
            const grow = h * 0.6 * k;
            const quake = 2.6 * k * (0.6 + 0.6 * lowness(y));
            const seed = note.beat * 7.3 + note.midi;
            x += quake * wobble(nowT, seed) - grow / 2;
            y += quake * wobble(nowT, seed + 11) - grow / 2;
            w += grow;
            h += grow;
          }
          g.fillStyle = track.color;
          if (P.glow > 0) drawHalo(g, track.color, P.glow * (sounding ? 14 : 7), dpr, x, y - (sounding ? 1 : 0), w, h + (sounding ? 2 : 0));
          roundRect(g, x, y - (sounding ? 1 : 0), w, h + (sounding ? 2 : 0), h * P.round);
          g.fill();
          // a note that bends: draw the bend as a line leaving the note (a semitone per row)
          const e = note.expr;
          if (e && e.bend.some((b) => Math.abs(b) > 1e-3) && note.duration > 0) {
            g.globalAlpha = isSel ? 0.95 : 0.55;
            g.strokeStyle = track.color;
            g.lineWidth = 1.4;
            g.beginPath();
            e.at.forEach((a, i) => {
              const px = x + (a / note.duration) * w, py = y + h / 2 - e.bend[i] * rowH;
              if (i) g.lineTo(px, py);
              else g.moveTo(px, py);
            });
            g.stroke();
          }
          // the fuse: a note long enough to see it burns from its start to its end; a short one catches with a burst
          if (playBeat !== null && levelOf(track.id) > 0.1) {
            let age = (playBeat - note.beat) * secPerBeat;
            if (age < 0) age += total * secPerBeat;
            const seed = Math.round(note.beat * 97 + note.midi * 13 + track.color.length);
            const runs = w > 12 && note.duration * secPerBeat > 0.15;
            if (sounding && runs) {
              const head = x + Math.min(1, Math.max(0, (playBeat - note.beat) / note.duration)) * w;
              g.globalAlpha = 1;
              burnCord(g, x, y, h, head, h * P.round);
              fuses.push(() => sparkHead(g, head, y + h / 2, now, seed, track.color, isSel ? 1 : 0.75));
            } else if (age < POP_SECONDS) fuses.push(() => pop(g, x + Math.min(w, h) / 2, y + h / 2, age, seed, track.color, isSel ? 1 : 0.75));
          }
        };
        /** sparks are drawn over every note, after them all */
        const fuses: (() => void)[] = [];
        const now = nowSec();

        for (const { track, notes, glide } of melodic) {
          if (levelOf(track.id) < 0.02) continue;
          const isSel = track.id === selected?.id;
          if (glide.length) {
            // a glide track is one fine, glowing line per sounding stretch
            let run: [number, number][] = [];
            const hot: [number, number][] = [];
            const flush = () => {
              glowLine(g, run, track.color, track.color, { width: isSel ? 1.3 : 0.9, glow: isSel ? 1 : 0.45, alpha: (isSel ? 0.95 : 0.5) * levelOf(track.id) });
              run = [];
            };
            for (const [b, m, v] of glide) {
              if (b > until) break;
              if (v < 0.01 || !visible(b, b)) {
                flush();
                continue;
              }
              run.push([bx(b), my(m) + rowH / 2]);
              // the stretch just played swells: drawn again over it, thicker, quaking a little
              if (swell > 0 && playBeat !== null && b <= playBeat && playBeat - b < SWELL_BEATS && levelOf(track.id) > 0.1) {
                const q = 2.2 * swell * Math.min(1, v * 1.5);
                hot.push([bx(b) + q * wobble(nowT, b * 13), my(m) + rowH / 2 + q * wobble(nowT, b * 13 + 5)]);
              }
              if (playBeat !== null && b <= playBeat && playBeat - b < 0.05 && levelOf(track.id) > 0.1) {
                sparks.push({ key: `${track.id}:${Math.floor(b * 4)}`, x: bx(b), y: my(m) + rowH / 2, color: track.color });
                // a glide burns along its line: the spark rides it at the playhead
                const px = bx(b), py = my(m) + rowH / 2, seed = track.id.length * 17 + Math.floor(b);
                fuses.push(() => sparkHead(g, px, py, now, seed, track.color, isSel ? 0.9 : 0.65));
              }
            }
            flush();
            if (hot.length > 1) glowLine(g, hot, track.color, track.color, { width: (isSel ? 1.3 : 0.9) * (1 + 3 * swell), glow: 1, alpha: levelOf(track.id) });
            continue;
          }
          for (const note of notes) {
            if (!visible(note.beat, note.beat + note.duration) || note.beat > until) continue;
            const x = bx(note.beat);
            // a note still being written grows from its start to the playhead, like a pen stroke
            const end = Math.min(note.beat + note.duration, until);
            const w = Math.max(3, bx(end) - x - (end < note.beat + note.duration ? 0 : 1.5));
            const h = Math.max(3, Math.min(rowH * 0.78, 14));
            stone(track, note, x, my(note.midi) + (rowH - h) / 2, w, h, isSel);
          }
        }

        // drum lanes
        drums.forEach(({ track, notes }, li) => {
          const isSel = track.id === selected?.id;
          const y0 = drumTop + li * laneH;
          g.globalAlpha = 1;
          g.fillStyle = P.ink3;
          g.font = '9.5px Doto, monospace';
          g.textAlign = 'left';
          if (!stageRef.current) {
            g.strokeStyle = P.rake;
            g.beginPath();
            g.moveTo(padL, y0 + laneH / 2);
            g.lineTo(W - padR, y0 + laneH / 2);
            g.stroke();
          }
          const h = Math.max(3, laneH * 0.62);
          if (levelOf(track.id) >= 0.02) for (const note of notes) {
            if (!visible(note.beat, note.beat + note.duration) || note.beat > until) continue;
            const x = bx(note.beat);
            const w = Math.max(h * 0.8, Math.min(bx(note.beat + note.duration) - x - 1, h * 1.4));
            stone(track, note, x, y0 + (laneH - h) / 2, w, h, isSel);
          }
        });
        for (const f of fuses) f();

        g.restore();
        g.globalAlpha = 1;
        placedRef.current = placed;
        live.current = { area: { x0: padL, x1: W - padR, y0: padT, y1: drumTop }, playX: playBeat !== null && visible(playBeat, playBeat) ? bx(playBeat) : null, sparks };
        const hov = hoverRef.current;
        if (hov) {
          g.strokeStyle = P.ink;
          g.lineWidth = 1.2;
          roundRect(g, hov.x - 1.5, hov.y - 1.5, hov.w + 3, hov.h + 3, (hov.h + 3) / 2);
          g.stroke();
        }
        if (showLine && playBeat !== null && visible(playBeat, playBeat)) {
          const x = bx(playBeat);
          g.strokeStyle = P.accent;
          g.globalAlpha = 0.7;
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(x, padT - 8);
          g.lineTo(x, H - padB);
          g.stroke();
          g.globalAlpha = 1;
        }
      } else if (mode === 'highway') {
        placedRef.current = [];
        live.current = drawHighway(g, W, H, dpr, P, { ...score, playBeat: pos === null ? null : pos % score.total, levelOf, secPerBeat, swell: stageRef.current?.swell ?? 0, song: project.song, offset }, score);
      } else if (mode === 'function' && fnFull && selected) {
        placedRef.current = [];
        const { padL, padR, padT, padB } = PLOT;
        const iw = W - padL - padR;
        geom.current = { padL, iw };
        const glide = selected.playMode === 'glide' && !isDrum(selected.waveform);
        const N = fnFull.raw.length;
        const dt = fnFull.dt;
        const { lo, hi } = fnRange;
        const velH = Math.min(34, (H - padT - padB) * 0.2);
        const ch = H - padT - padB - velH - 12;
        const sx = (beat: number) => padL + ((beat - vw.start) / vw.span) * iw;
        // values beyond the plot (outside the pitch range) ride along its edge
        const sy = (v: number) => padT + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * ch;
        const vBase = H - padB;

        // axes: raw value on the left, the note it becomes on the right, x along the bottom
        g.font = '11px Doto, monospace';
        let lastNote = '';
        for (let i = 0; i <= 4; i++) {
          const v = lo + ((hi - lo) * i) / 4;
          const y = sy(v);
          g.strokeStyle = P.rake;
          g.beginPath();
          g.moveTo(padL, y);
          g.lineTo(W - padR, y);
          g.stroke();
          g.fillStyle = P.ink3;
          g.textAlign = 'right';
          g.fillText(v.toFixed(1), padL - 8, y + 3);
          if (!isDrum(selected.waveform)) {
            // the note you will hear at this height — after the pitch range
            const m = limitPitch(valueToPitch(v, selected.pitchMode, project.song.root, project.song.scale, selected.octave, !glide || selected.quantize, false, glide ? selected.magnet ?? 0 : 0), project.song.pitchRange) + transposeOf(selected);
            const name = midiToName(Math.round(m));
            g.textAlign = 'left';
            if (name !== lastNote) g.fillText(name, W - padR + 8, y + 3);
            lastNote = name;
          }
        }
        if (lo < 0 && hi > 0) {
          g.strokeStyle = P.line;
          g.setLineDash([2, 4]);
          g.beginPath();
          g.moveTo(padL, sy(0));
          g.lineTo(W - padR, sy(0));
          g.stroke();
          g.setLineDash([]);
        }
        timeAxis(sx, padT + ch + 3, padL, W - padR);
        if (fnRange.edges) {
          g.strokeStyle = P.accent;
          g.globalAlpha = 0.35;
          g.setLineDash([4, 4]);
          for (const e of [fnRange.edges.lo, fnRange.edges.hi]) {
            if (e < lo || e > hi) continue;
            g.beginPath();
            g.moveTo(padL, sy(e));
            g.lineTo(W - padR, sy(e));
            g.stroke();
          }
          g.setLineDash([]);
          g.globalAlpha = 1;
        }
        g.fillStyle = P.ink3;
        g.textAlign = 'left';
        g.fillText('y', padL - 30, padT - 14);
        // pattern boundaries, when the track is shorter than the loop
        const len = patternBeats(selected);
        if (len < fnFull.total - 1e-9) {
          g.strokeStyle = P.line;
          g.setLineDash([1, 5]);
          for (let b = Math.ceil(offset / len + 1e-9) * len - offset; b < fnFull.total; b += len) {
            if (b < 1e-9 || b < vw.start || b > vw.start + vw.span) continue;
            g.beginPath();
            g.moveTo(sx(b), padT);
            g.lineTo(sx(b), padT + ch);
            g.stroke();
          }
          g.setLineDash([]);
        }
        g.save();
        g.beginPath();
        // a take's first loop: the curve is written in up to the playhead
        const takeAt = stageRef.current?.takeFrom?.() ?? null;
        const writing = pos !== null && takeAt !== null && pos - takeAt < fnFull.total;
        g.rect(padL - 1, 0, writing ? Math.max(0, sx(pos % fnFull.total) - padL + 1) : iw + 2, H);
        g.clip();

        // a channel switched off in a video shows no curve until it is back
        if (levelOf(selected.id) >= 0.02) {
        // the function, as one ink stroke — gaps where it is silent
        g.lineJoin = 'round';
        g.lineCap = 'round';
        const i0 = Math.max(1, Math.floor(vw.start / dt)), i1 = Math.min(N, Math.ceil((vw.start + vw.span) / dt) + 2);
        // when zoomed far out, draw at most ~2 segments per pixel
        const stride = Math.max(1, Math.floor((i1 - i0) / (iw * 2)));
        // one path per stretch: sounding stretches glow, silent ones are a faint hairline
        let run: [number, number][] = [];
        let runSilent: boolean | null = null;
        // swell: the stretch of the curve just played thickens and quakes a little
        const swellFn = stageRef.current?.swell ?? 0;
        const hotFn: [number, number][] = [];
        const fnPlay = pos === null ? null : pos % fnFull.total;
        const fnNow = nowSec();
        const flush = () => {
          if (runSilent) glowLine(g, run, P.ink3, selected.color, { width: 0.8, glow: 0, alpha: 0.4 });
          else glowLine(g, run, P.ink, selected.color, { width: 1.1, glow: 1 });
        };
        for (let i = Math.max(0, i0 - stride); i < i1; i += stride) {
          const silent = fnFull.vel[i] < 0.01;
          const pt: [number, number] = [sx(i * dt), sy(fnFull.raw[i])];
          if (swellFn > 0 && !silent && fnPlay !== null && i * dt <= fnPlay && fnPlay - i * dt < SWELL_BEATS) {
            const q = 3 * swellFn * Math.min(1, fnFull.vel[i] * 1.5);
            hotFn.push([pt[0] + q * wobble(fnNow, i * 0.7), pt[1] + q * wobble(fnNow, i * 0.7 + 5)]);
          }
          if (runSilent !== null && silent !== runSilent) {
            run.push(pt); // join the stretches
            flush();
            run = [];
          }
          runSilent = silent;
          run.push(pt);
        }
        flush();
        if (hotFn.length > 1) glowLine(g, hotFn, P.ink, selected.color, { width: 1.1 * (1 + 3 * swellFn), glow: 1 });
        g.globalAlpha = 1;

        // velocity: a continuous wash in glide mode, reeds per step in notes mode
        if (glide) {
          g.fillStyle = selected.color;
          g.globalAlpha = 0.18;
          g.beginPath();
          g.moveTo(sx(0), vBase);
          for (let i = 0; i < N; i++) g.lineTo(sx(i * dt), vBase - fnFull.vel[i] * velH);
          g.lineTo(sx(N * dt), vBase);
          g.fill();
          g.globalAlpha = 1;
        } else {
          const ppb = iw / vw.span;
          for (const st of fnFull.steps) {
            if (st.beat < vw.start - 1 || st.beat > vw.start + vw.span + 1) continue;
            const v = st.vel;
            const x = sx(st.beat), y = sy(st.raw);
            if (ppb * selected.stepBeats * stretchOf(selected) < 2 && v < 0.01) continue; // too dense to show rests
            g.globalAlpha = v < 0.01 ? 0.25 : 1;
            g.fillStyle = v < 0.01 ? P.paper : selected.color;
            g.strokeStyle = v < 0.01 ? P.ink3 : selected.color;
            g.lineWidth = 1.2;
            g.beginPath();
            g.arc(x, y, 2.5 + v * 2.5, 0, Math.PI * 2);
            g.fill();
            g.stroke();
            g.globalAlpha = 0.25 + v * 0.75;
            g.strokeStyle = P.ink2;
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(x, vBase);
            g.lineTo(x, vBase - v * velH);
            g.stroke();
          }
          g.globalAlpha = 1;
        }

        }
        g.restore();
        // the playhead (or the scrub cursor) rides the curve
        const beat = scrubRef.current ?? (pos === null ? null : pos % fnFull.total);
        // for the backdrop: the plot, the playhead, and the curve's point while it sounds (a new spark each step)
        live.current = { area: { x0: padL, x1: W - padR, y0: padT, y1: padT + ch }, playX: null, sparks: [] };
        if (beat !== null && beat >= vw.start && beat <= vw.start + vw.span) {
          const i = Math.min(N - 1, Math.floor(beat / dt));
          const x = sx(beat), y = sy(fnFull.raw[i]);
          live.current.playX = x;
          if (fnFull.vel[i] >= 0.01) live.current.sparks.push({ key: `${selected.id}:${Math.floor(beat / (selected.stepBeats * stretchOf(selected)))}`, x, y, color: selected.color });
          if (showLine) {
            g.strokeStyle = P.accent;
            g.globalAlpha = 0.35;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(x, padT - 6);
            g.lineTo(x, vBase);
            g.stroke();
            g.globalAlpha = 1;
          }
          // the spark burns while a note of this channel sounds (a glide: while its curve does)
          const own = [...score.melodic, ...score.drums].find((it) => it.track.id === selected.id);
          const sounding = glide ? fnFull.vel[i] >= 0.01 : !!own?.notes.some((nt) => beat >= nt.beat && beat < nt.beat + Math.max(nt.duration, 0.05));
          if (sounding && levelOf(selected.id) >= 0.02) sparkHead(g, x, y, nowSec(), 7, selected.color, 1.15);
          else {
            // silent here: the fuse waits, unlit
            g.fillStyle = P.accent;
            g.globalAlpha = 0.5;
            g.beginPath();
            g.arc(x, y, 3, 0, Math.PI * 2);
            g.fill();
            g.globalAlpha = 1;
          }
        }
      }
    };
    raf = requestAnimationFrame(draw);
    const unoffer = stageRef.current ? setDraw('viz', paint) : () => undefined;
    return () => {
      cancelAnimationFrame(raf);
      unoffer();
    };
  }, [mode, score, fnFull, fnRange, selected, project.song, offset, drawIn, showLine]);

  const hit = (e: React.MouseEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // prefer the selected track when stones overlap
    let best: Placed | null = null;
    for (const p of placedRef.current) {
      if (x >= p.x - 2 && x <= p.x + p.w + 2 && y >= p.y - 3 && y <= p.y + p.h + 3) {
        if (!best || p.track.id === selected?.id) best = p;
      }
    }
    return { best, x };
  };

  /** Function view: map the pointer's x onto the curve and sound it */
  const scrubAt = (e: React.PointerEvent) => {
    if (!fnFull || !selected) return;
    const r = canvasRef.current!.getBoundingClientRect();
    const v = view();
    const fx = Math.min(0.9999, Math.max(0, (e.clientX - r.left - PLOT.padL) / (r.width - PLOT.padL - PLOT.padR)));
    const beat = v.start + fx * v.span;
    const i = Math.min(fnFull.raw.length - 1, Math.floor(beat / fnFull.dt));
    scrubRef.current = beat;
    dirty.current = true;
    engine.scrub(selected, fnFull.midi[i], fnFull.vel[i]);
    const bar0 = Math.floor(beat / BEATS_PER_BAR), inBar = beat - bar0 * BEATS_PER_BAR;
    const bar = bar0 + Math.round(offset / BEATS_PER_BAR) + 1;
    setTip({
      x: e.clientX - r.left,
      y: 64,
      text: [
        `bar ${bar} · beat ${(inBar + 1).toFixed(2)}  ·  y ${fnFull.raw[i].toFixed(3)}`,
        isDrum(selected.waveform) ? voiceLabel(selected.waveform) : `${midiToName(Math.round(fnFull.midi[i]))}  ·  ${fnFull.midi[i].toFixed(2)}`,
      ],
    });
  };
  const endScrub = () => {
    if (scrubRef.current === null) return;
    scrubRef.current = null;
    dirty.current = true;
    engine.scrubEnd();
    setTip(null);
  };

  if (stage)
    return (
      <div className="viz viz-stage" ref={wrapRef}>
        <canvas ref={canvasRef} />
      </div>
    );

  return (
    <div className="viz" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          if (mode !== 'function') return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          scrubAt(e);
        }}
        onPointerMove={(e) => {
          if (mode === 'function') {
            if (scrubRef.current !== null) scrubAt(e);
            return;
          }
          if (mode !== 'score') return;
          const { best, x } = hit(e);
          if (best !== hoverRef.current) dirty.current = true;
          hoverRef.current = best;
          setTip(
            best
              ? {
                  x,
                  y: best.y,
                  text: isDrum(best.track.waveform)
                    ? [`${best.note.name}  ·  vel ${Math.round(best.note.velocity * 127)}  ·  step ${best.note.step}`, `${best.track.name}${best.note.tune ? `  ·  tune ${best.note.tune.toFixed(1)}` : ''}`]
                    : [
                        `${best.note.name}  ·  midi ${best.note.midi}  ·  ${best.note.freq.toFixed(1)} Hz`,
                        `vel ${(best.note.velocity * 127).toFixed(0)}  ·  ${best.note.duration.toFixed(2)} beats  ·  step ${best.note.step}`,
                        `${best.track.name}  ·  f = ${best.note.raw.toFixed(3)}  ·  chord ${chordName(best.note.h, project.song.root, project.song.scale).name}`,
                      ],
                }
              : null,
          );
        }}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onPointerLeave={() => {
          if (mode === 'function') return;
          hoverRef.current = null;
          dirty.current = true;
          setTip(null);
        }}
        onDoubleClick={() => setView(0, 0)}
        onClick={(e) => {
          if (mode !== 'score') return;
          const { best } = hit(e);
          if (best) {
            selectTrack(best.track.id);
            engine.preview(best.track, best.note.midi, best.note.velocity);
          }
        }}
        style={{ cursor: mode === 'function' ? 'ew-resize' : tip ? 'pointer' : 'default', touchAction: 'none' }}
      />
      <div className="viz-legend">
        <h2>{mode === 'score' ? 'The Track' : selected?.name ?? '—'}</h2>
        <span className="muted">
          {(project.song.repeat === 'exact' ? '⟲ repeats exactly · ' : pass > 0 ? `pass ${pass + 1} · ` : '')}
          {mode === 'score' && `${Number(score.total.toFixed(3))} beats · ${midiToName(score.lo + 2)}–${midiToName(score.hi - 2)}${score.drums.length ? ` · ${score.drums.length} drum lanes` : ''}`}
          {mode === 'function' &&
            `y = f(x) · ${Number(score.total.toFixed(3))} beats · drag to hear it${
              fnRange.outside > 0
                ? ` · ${Math.max(1, Math.round(fnRange.outside * 100))}% ${project.song.pitchRange.mode === 'wrap' ? 'wrapped' : 'clamped'} into ${midiToName(project.song.pitchRange.low)}–${midiToName(project.song.pitchRange.high)}`
                : ''
            }`}
        </span>
      </div>
      <RangeControl />
      <div className="viz-zoom">
        {view().zoomed && (
          <span className="muted">
            bars {Math.floor((offset + view().start) / BEATS_PER_BAR) + 1}–{Math.ceil((offset + view().start + view().span) / BEATS_PER_BAR)}
          </span>
        )}
        {mode === 'score' && (
          <button
            className={`icon-btn ${drawIn ? 'on' : ''}`}
            aria-pressed={drawIn}
            onClick={toggleDrawIn}
            title={drawIn ? 'Drawing the notes in as it plays — click to show the whole score' : 'Draw the notes in as the track plays (the whole score shows when stopped)'}
            aria-label="Draw as it plays"
          >
            <Icon name="pen" size={13} />
          </button>
        )}
        {mode !== 'highway' && (
          <button
            className={`icon-btn ${lineOn ? 'on' : ''}`}
            aria-pressed={lineOn}
            onClick={toggleLine}
            title={lineOn ? 'Playhead line shown — click to hide it' : 'Show the playhead line'}
            aria-label="Playhead line"
          >
            <Icon name="playhead" size={13} />
          </button>
        )}
        <button className="icon-btn" onClick={() => zoomAt(1 / 1.6)} title="Zoom in (⌘/Ctrl + scroll, or pinch)">
          <Icon name="plus" size={13} />
        </button>
        <button className="icon-btn" onClick={() => zoomAt(1.6)} title="Zoom out">
          <Icon name="minus" size={13} />
        </button>
        <button className="icon-btn" onClick={() => setView(0, 0)} title="Show the whole loop (double-click the view)" disabled={!view().zoomed}>
          <Icon name="fit" size={13} />
        </button>
      </div>
      <div className="viz-tabs">
        <Seg<Mode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'score', label: 'Score' },
            { value: 'function', label: 'Function' },
          ]}
        />
        {/* the backdrop, and how strongly it shows */}
        <span className="seg backdrop-key">
          <button
            className={backdrop !== 'off' ? 'on' : ''}
            aria-pressed={backdrop !== 'off'}
            onClick={(e) => cycleBackdrop(e.shiftKey ? -1 : 1)}
            title={`Backdrop: ${BACKDROP_STYLES.find((b) => b.value === backdrop)!.hint} — click for the next (Off, Waves, Phase, EQ, Sono, Life, Julia, Snake), ⇧-click for the one before`}
            aria-label="Backdrop"
          >
            <Icon name="wave" size={13} />
            <span>{BACKDROP_STYLES.find((b) => b.value === backdrop)!.label}</span>
          </button>
        </span>
        {/* always there, so nothing in the row moves as the key is clicked */}
        <input
          className="backdrop-level"
          type="range"
          min={0.05}
          max={1}
          step={0.01}
          value={backdropLevel}
          disabled={backdrop === 'off'}
          onChange={(e) => setBackdropLevel(Number(e.target.value))}
          onDoubleClick={() => setBackdropLevel(1)}
          title={backdrop === 'off' ? 'Backdrop opacity — turn a backdrop on first' : `Backdrop opacity: ${Math.round(backdropLevel * 100)}% (double-click for full)`}
          aria-label="Backdrop opacity"
        />
      </div>
      {tip && (
        <div className="viz-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      )}
    </div>
  );
}
