/**
 * The guide for language models (and people) writing SoundFunc channels and rhythm kits by hand:
 * docs/llm/SOUNDFUNC_LLM_GUIDE.md, with an example kit file and an example functions file beside it.
 *
 * The explanations are written here; every list of options (nodes and their ports and settings,
 * formula functions, scales, voices and their patches, drums, step lengths) is generated from the code
 * itself, and llmGuide.test.ts checks the files on disk are what this builds — so the guide can't drift
 * from the app. After changing nodes, functions, voices or the like: `npx vitest run llmGuide -u`.
 */
import { CONSTANTS, FUNCTIONS } from './expr';
import { ctxVars, NODE_DEFS, type GEdge, type GNode, type Graph, type NodeData } from './graph';
import { DEFAULT_PITCH_RANGE, PITCH_MODES, RANGE_PRESETS, SCALES } from './music';
import { NODE_DOCS } from './nodeDocs';
import { DRUMS, HARMONY_VARS, STRETCH_MAX, STRETCH_MIN, TRACK_DEFAULTS, WAVEFORMS, GLIDE_WAVEFORMS, type Song, type Track } from './project';
import { FIXED_LENGTHS, MAX_STEPS, STEP_GROUPS } from './steps';
import { DRUM_BASE, PATCHES, VOICE_HINTS, type DrumParams, type SynthParams } from './synth';
import { WAVE_VOICES } from './timbre';

/** a channel as a kit or functions file carries it (no id, colour, mute or solo) */
export type ChannelTemplate = Partial<Omit<Track, 'id' | 'color' | 'muted' | 'solo'>> & { name: string; graph: Graph };

// ---------- building graphs by hand, compactly ----------

/** nodes: id → [type, data, column]; wires: "from.port>to.port" */
function graph(nodes: Record<string, [string, NodeData?, number?]>, wires: string[]): Graph {
  const rows: Record<number, number> = {};
  const out: GNode[] = Object.entries(nodes).map(([id, [type, data, col = type === 'output' ? 3 : 0]]) => {
    const row = (rows[col] = (rows[col] ?? -1) + 1);
    return { id, type, position: { x: col * 240, y: row * 150 }, data: { ...(NODE_DEFS[type]?.defaults ?? {}), ...(data ?? {}) } };
  });
  const edges: GEdge[] = wires.map((w, i) => {
    const [[source, sourceHandle], [target, targetHandle]] = w.split('>').map((s) => s.split('.'));
    return { id: `e${i + 1}`, source, sourceHandle, target, targetHandle };
  });
  return { nodes: out, edges };
}

// ---------- the examples ----------

export const EXAMPLE_SONG: Partial<Song> = {
  bpm: 90,
  root: 2,
  scale: 'minor',
  harmony: 'pick(bar, 0, 5, 3, 4)',
  repeat: 'evolve',
  pitchRange: { ...DEFAULT_PITCH_RANGE },
  lengthMode: 'fixed',
  lengthBeats: 16,
};

/** six channels showing most of what a kit can do; every one is checked to load and play */
export const EXAMPLE_KIT_TRACKS: ChannelTemplate[] = [
  {
    name: 'Kick',
    waveform: 'kick',
    steps: 16,
    stepBeats: 0.25,
    volume: 0.9,
    send: 0.08,
    synth: { tone: -0.2, decay: 1.1, drive: 0.2 },
    graph: graph({ beat: ['pattern', { pattern: 'X.......X.x.....', rotate: 0 }], out: ['output'] }, ['beat.out>out.velocity']),
  },
  {
    name: 'Snare',
    waveform: 'snare',
    steps: 16,
    stepBeats: 0.25,
    volume: 0.75,
    send: 0.2,
    graph: graph(
      { beat: ['pattern', { pattern: '....X.......X..o', rotate: 0 }], late: ['number', { value: 0.06, min: 0, max: 0.95 }], out: ['output'] },
      ['beat.out>out.velocity', 'late.out>out.shift'],
    ),
  },
  {
    name: 'Hats',
    waveform: 'hat',
    steps: 16,
    stepBeats: 0.25,
    volume: 0.55,
    pan: 0.25,
    swing: 0.12,
    send: 0.1,
    graph: graph(
      {
        vel: ['expr', { formula: '0.3 + 0.35*every(n, 2) + 0.25*chance(n + 16*k, 0.3, 7)' }],
        roll: ['expr', { formula: 'n % 16 == 14 ? 3 : 1' }],
        out: ['output'],
      },
      ['vel.out>out.velocity', 'roll.out>out.ratchet'],
    ),
  },
  {
    name: 'Bass',
    waveform: 'triangle',
    octave: 2,
    steps: 16,
    stepBeats: 0.25,
    volume: 0.85,
    send: 0.1,
    synth: { drive: 0.15, sub: 0.3 },
    graph: graph(
      {
        time: ['step', {}, 0],
        line: ['list', { values: '0 0 4 2', every: 4 }, 0],
        gate: ['euclid', { pulses: 5, length: 16, rotate: 0 }, 0],
        len: ['number', { value: 1.5, min: 0, max: 16 }, 0],
        sum: ['math', { op: 'add', b: 0 }, 1],
        out: ['output'],
      },
      ['time.h>sum.a', 'line.out>sum.b', 'sum.out>out.pitch', 'gate.out>out.velocity', 'len.out>out.length'],
    ),
  },
  {
    name: 'Chords',
    waveform: 'keys',
    octave: 4,
    steps: 16,
    stepBeats: 0.25,
    volume: 0.6,
    send: 0.5,
    synth: { chorus: 0.45, sauce: 0.2 },
    graph: graph(
      {
        time: ['step', {}, 0],
        hits: ['expr', { formula: 'every(n, 8) * 0.65' }, 0],
        size: ['number', { value: 4, min: 1, max: 8 }, 0],
        thirds: ['number', { value: 2, min: 1, max: 4 }, 0],
        inv: ['expr', { formula: 'h > 3 ? 1 : 0' }, 0],
        hold: ['number', { value: 7.5, min: 0, max: 64 }, 0],
        roll: ['number', { value: 0.04, min: -0.5, max: 0.5 }, 0],
        out: ['output'],
      },
      ['time.h>out.pitch', 'hits.out>out.velocity', 'size.out>out.chord', 'thirds.out>out.stack', 'inv.out>out.inversion', 'hold.out>out.length', 'roll.out>out.strum'],
    ),
  },
  {
    name: 'Glide lead',
    waveform: 'flute',
    playMode: 'glide',
    quantize: true,
    glide: 0.08,
    octave: 5,
    steps: 16,
    stepBeats: 0.25,
    volume: 0.5,
    pan: -0.2,
    send: 0.6,
    graph: graph(
      {
        time: ['step', {}, 0],
        shape: ['wave', { shape: 'sine', cycles: 2, amp: 2, offset: 2 }, 0],
        swell: ['curve', { points: '0:0:0 0.25:1:0.4 0.75:0.8:0 1:0:-0.3', repeats: 4, lo: 0, hi: 0.8 }, 0],
        sum: ['math', { op: 'add', b: 0 }, 1],
        form: ['sections', { lengths: '4 4', unit: 'bars' }, 1],
        out: ['output'],
      },
      ['shape.out>sum.a', 'time.h>sum.b', 'sum.out>out.pitch', 'swell.out>form.A', 'form.out>out.velocity'],
    ),
  },
];

export const EXAMPLE_KIT_FILE = {
  kind: 'soundfunc-kits',
  version: 1,
  kits: [
    {
      id: 'template-groove',
      name: 'Template Groove',
      description: 'An example kit: kick, snare, hats, a bass and chords on the harmony, and a gliding lead that plays every other four bars',
      savedAt: 0,
      song: EXAMPLE_SONG,
      tracks: EXAMPLE_KIT_TRACKS,
    },
  ],
};

/** one channel on its own, as My functions keeps it: a lead whose every note scoops up into pitch */
export const EXAMPLE_FUNCTION_TRACK: Omit<ChannelTemplate, 'name'> = {
  waveform: 'sawtooth',
  octave: 4,
  steps: 16,
  stepBeats: 0.25,
  volume: 0.6,
  send: 0.4,
  synth: { cutoff: 0.5, envAmount: 0.4, sauce: 0.3 },
  graph: graph(
    {
      time: ['step', {}, 0],
      tune: ['expr', { formula: 'h + pick(n/2, 0, 2, 4, 2, 5, 4, 2, 1)' }, 0],
      beat: ['pattern', { pattern: 'x.x.x..xx.x.x...', rotate: 0 }, 0],
      hold: ['number', { value: 1.8, min: 0, max: 16 }, 0],
      scoop: ['curve', { points: '0:0:0.5 1:1:0', repeats: 1, lo: -2, hi: 0 }, 1],
      out: ['output'],
    },
    ['tune.out>out.pitch', 'beat.out>out.velocity', 'hold.out>out.length', 'time.np>scoop.p', 'scoop.out>out.bend'],
  ),
};

export const EXAMPLE_FUNCTIONS_FILE = {
  kind: 'soundfunc-functions',
  version: 1,
  functions: [{ id: 'scooped-lead', name: 'Scooped lead', description: 'A sawtooth lead on the harmony; every note scoops up two semitones into pitch', savedAt: 0, track: EXAMPLE_FUNCTION_TRACK }],
};

// ---------- what the generated tables can't read from the code ----------

/** inputs whose value when unwired is computed, written out (checked: every computed fallback has one) */
export const COMPUTED_FALLBACKS: Record<string, string> = {
  'func.x': 'x',
  'wave.p': 'x',
  'curve.p': 'x',
  'series.n': 'n',
  'euclid.n': 'n',
  'pattern.n': 'n',
  'list.n': 'n',
  'chance.n': 'n + k·steps',
  'math.b': 'the node’s `b` setting',
  'compare.b': 'the node’s `b` setting',
  'switch.then': 'the node’s `then` setting',
  'switch.else': 'the node’s `else` setting',
};

/** every channel field a file may set (checked against the Track type's defaults) */
export const TRACK_FIELDS: Record<string, string> = {
  name: 'string — the channel’s name. Required.',
  graph: '{ nodes, edges } — the channel’s function (see “The graph”). Required; must hold exactly one `output` node.',
  waveform: 'the voice: a melodic voice or a drum (see “Sound”).',
  steps: `integer 1…${MAX_STEPS} — steps in the channel’s loop.`,
  stepBeats: 'beats per step (0.25 = a sixteenth note; see “Step lengths”).',
  stretch: `${STRETCH_MIN}…${STRETCH_MAX} — plays the same function over stretch × as long (2 = half speed) without changing n, x, t, k.`,
  octave: 'integer, about 1…7 — the octave degree 0 sits in (4 = middle C’s octave).',
  pitchMode: `${Object.keys(PITCH_MODES).map((m) => `'${m}'`).join(' | ')} — how Note Out’s pitch is read (see “Pitch”).`,
  timbre: 'formula of p (0 → 1, one cycle) — the wave when waveform is `custom` (or a patch’s wave is custom).',
  timbreUnlocked: 'boolean — let Mutate change the custom wave too (default off).',
  transpose: 'semitones, −24 … 24 — Tune: the whole channel shifted after the scale (whole semitones in Notes mode, any amount on a glide); omit for 0.',
  stepsUnlocked: '`grid` | `any` — let Mutate move the step length too: `grid` to another note value (1/8, 1/16t, dotted…), `any` to any length; omit to keep it locked (default).',
  volume: '0…1 — the channel’s level.',
  pan: '−1 (left) … 1 (right).',
  attack: 'seconds — the amp’s attack (0.001…2 is sensible).',
  release: 'seconds — the amp’s release after the note ends.',
  send: '0…1 — how much goes to the reverb.',
  swing: '0…0.95 — every odd step is played late by this fraction of a step.',
  playMode: "'notes' (a note per step) | 'glide' (one continuous voice following the pitch; needs a glide-capable voice).",
  quantize: 'boolean — glide only: snap the slide to the scale (true) or slide freely (false).',
  magnet: 'number 0 … 1 — glide with quantize false: draws the slide smoothly to the scale’s notes (it lingers on each, never steps); 0 = free pitch, 0.6 a good pull. Ignored when quantize is true.',
  glide: 'seconds — glide only: portamento between steps.',
  wiggle: "{ shape, depth, rate, per, swell } — glide only: play the notes as notes (each held its length at its velocity, rests silent) with the pitch dancing inside each: shape 'mix' (every note its own) | 'sine' | 'zigzag' | 'saw' | 'square' | 'drift' | 'nodes' (the dance is whatever is wired to Note Out's bend — np runs 0 → 1 across each note, nb counts beats into it); depth semitones each way (0…12); rate cycles per `per`: 'beat' (free time, 0.25…8) | 'step' (the grid, 0.125…4) | 'note' (each note the same number of cycles, 0.5…16); swell −1 (dies away) … 1 (grows in). Leave it out for a glide that follows the curve.",
  sliders: '[{ name, value, min, max }] — named constants this channel’s formulas can read by name.',
  synth: 'object — changes to the voice’s patch (melodic) or to the drum (see “Sound design”). Only the keys you set change.',
  group: 'string — a group id in the project (leave it out in files).',
  locked: 'boolean — Mutate leaves the whole channel alone.',
};

/** song fields a kit may carry (checked against the Song type) */
export const SONG_FIELDS: Record<string, string> = {
  bpm: 'tempo, beats per minute (40…240 is sensible).',
  root: 'the key’s root: 0 = C, 1 = C♯, 2 = D … 11 = B.',
  scale: 'a scale key from the table below.',
  harmony: `formula — the chord progression: a scale degree for each moment, read as \`h\` by every channel. Variables: ${HARMONY_VARS.map((v) => `\`${v}\``).join(', ')}. \`'0'\` = always the tonic.`,
  repeat: "'evolve' (k, bar and the harmony keep counting from pass to pass) | 'exact' (every pass of the song restarts the clock: note-for-note repeats).",
  pitchRange: "{ mode: 'wrap' | 'clamp' | 'off', low, high } — MIDI notes every pitch is kept inside (wrap moves by octaves).",
  lengthMode: "'fixed' | 'free' — kept for saved tracks; a kit never changes the user’s song length (see “Length”).",
  lengthBeats: `${FIXED_LENGTHS.join(' | ')} — as above.`,
  reverb: '0…1 — the room’s level (a project setting; kits usually leave it out).',
};

/** what each synth setting does and its range (checked against the patch's keys) */
export const SYNTH_FIELDS: Record<keyof SynthParams, string> = {
  wave: "'sine' | 'triangle' | 'sawtooth' | 'square' | 'custom' | 'fm' — the oscillator. custom plays the channel’s `timbre` (or the patch’s `shape`).",
  fmRatio: 'fm: the modulator’s frequency ratio to the note (1, 2, 3.5…; non-integers ring like bells).',
  fmIndex: 'fm: how hard it modulates, 0…6 (bright bark at the strike).',
  fmDecay: 'fm: seconds for the modulation to fall away.',
  unison: 'integer 1…7 — copies of the oscillator.',
  detune: 'cents, 0…40 — how far the unison copies spread.',
  width: '0…1 — stereo spread of the unison.',
  sub: '0…1 — a sine an octave below.',
  noise: '0…1 — breath / air.',
  filter: "'lowpass' | 'bandpass' | 'highpass' | 'off'.",
  cutoff: '0…1 → 30 Hz … 17 kHz (exponential).',
  resonance: '0…1 (0.8+ squelches).',
  envAmount: '0…1 — how far the filter opens at each note’s start (up to six octaves).',
  envDecay: 'seconds — how fast the filter falls back.',
  keyTrack: '0…1 — how much the cutoff follows the note.',
  decay: 'seconds — the amp falls from full to `sustain` over this.',
  sustain: '0…1 — the level a held note settles at (0 = plucked / struck).',
  drive: '0…1 — soft saturation.',
  vibrato: '0…1 — depth (up to a third of a semitone), blooming in over half a second.',
  wow: '0…1 — slow tape drift of pitch, shared by the channel’s notes.',
  chorus: '0…1.',
  delay: '0…1 — echo level.',
  delayTime: 'beats — echo time (0.75 = dotted eighth).',
  sauce: '0…1 — the macro: wider, thicker, warmer, a little echo. Never takes anything away.',
  gain: 'the patch’s own level (voices are balanced around 1).',
  shape: 'formula of p — a stock voice’s own wave, used when `wave` is custom.',
};

export const DRUM_FIELDS: Record<keyof DrumParams, string> = {
  tone: '−1 (darker) … 1 (brighter).',
  decay: '× how long the hit rings (1 = as made; 0.5 tight, 2 long).',
  drive: '0…1 — saturation, punch.',
  sauce: '0…1 — a little longer, warmer, punchier.',
};

// ---------- the guide ----------

const code = (s: string) => `\`${s.replace(/\|/g, '\\|')}\``;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const json = (v: unknown) => JSON.stringify(v);
const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function nodeReference(): string {
  return Object.values(NODE_DEFS)
    .map((d) => {
      const out: string[] = [`### \`${d.type}\` — ${d.label} *(${d.category})*`, '', d.hint, ''];
      const paramKeys = new Set(d.params.map((p) => p.key));
      if (d.params.length) {
        out.push(
          table(
            ['data key', 'kind', 'values', 'default', 'meaning'],
            d.params.map((p) => [
              code(p.key),
              p.kind,
              p.kind === 'select' ? p.options.map((o) => `${code(o.value)} (${o.label})`).join(', ') : p.kind === 'number' ? [p.min !== undefined ? `min ${p.min}` : '', p.max !== undefined ? `max ${p.max}` : ''].filter(Boolean).join(', ') || 'any number' : p.kind === 'curve' ? 'points "x:y:bend …"' : p.kind === 'formula' ? 'formula' : 'text',
              d.defaults[p.key] === undefined ? '—' : code(json(d.defaults[p.key])),
              NODE_DOCS[`${d.type}.${p.key}`] ?? p.label,
            ]),
          ),
          '',
        );
      }
      const extra = Object.entries(d.defaults).filter(([k]) => !paramKeys.has(k));
      if (extra.length) out.push(`Other data keys (defaults): ${extra.map(([k, v]) => `${code(k)} = ${code(json(v))}`).join(', ')}.`, '');
      if (d.inputs.length)
        out.push(
          '**Inputs** (`targetHandle`):',
          '',
          table(
            ['port', 'when unwired', 'meaning'],
            d.inputs.map((p) => [code(p.id), typeof p.fallback === 'function' ? COMPUTED_FALLBACKS[`${d.type}.${p.id}`] : String(p.fallback ?? 0), NODE_DOCS[`${d.type}.${p.id}`] ?? p.label]),
          ),
          '',
        );
      if (d.outputs.length) out.push('**Outputs** (`sourceHandle`):', '', table(['port', 'meaning'], d.outputs.map((p) => [code(p.id), NODE_DOCS[`${d.type}.${p.id}`] ?? p.label])), '');
      return out.join('\n');
    })
    .join('\n');
}

const changed = (p: SynthParams) => Object.fromEntries(Object.entries(p).filter(([k, v]) => (PATCHES.sine as unknown as Record<string, unknown>)[k] !== v && k !== 'shape'));

export function buildGuide(): string {
  const exampleKit = JSON.stringify(EXAMPLE_KIT_FILE, null, 2);
  return `<!-- Generated by src/engine/llmGuide.ts — edit that file, then run: npx vitest run llmGuide -u -->

# SoundFunc — a guide for writing channels and rhythm kits

SoundFunc is a music app where every channel is a **function of time**: a small graph of nodes (or one formula) is evaluated once per step of a loop and its result is turned into notes. This guide is everything a language model needs to write SoundFunc material that loads and sounds right: **rhythm kits** (several channels plus tempo, key and harmony) and **functions** (single channels). All option lists below are generated from the app’s code.

Two files sit next to this guide and are checked by the app’s tests — copy their shape:

- \`example.soundfunc-kit.json\` — a six-channel kit (drums, bass, chords, a gliding lead).
- \`example.soundfunc-functions.json\` — a single channel (a lead whose notes scoop into pitch).

## 1. What to produce

Output **one JSON file**, nothing else around it.

| you want | file | import it in SoundFunc |
| --- | --- | --- |
| a whole groove: several channels, tempo, key, chords | kits file, \`kind: "soundfunc-kits"\` (save as \`name.soundfunc-kit.json\`) | sidebar → **Rhythm kits** → *My kits* → the import (↑) icon; then pick the kit and **Replace track** or **Layer whole kit** |
| one or more single channels | functions file, \`kind: "soundfunc-functions"\` | sidebar → **My functions** → import, then plant one |

\`\`\`jsonc
// kits file
{ "kind": "soundfunc-kits", "version": 1, "kits": [ { "id": "…", "name": "…", "description": "…", "savedAt": 0, "song": { … }, "tracks": [ <channel>, … ] } ] }
// functions file
{ "kind": "soundfunc-functions", "version": 1, "functions": [ { "id": "…", "name": "…", "description": "…", "savedAt": 0, "track": <channel without "name"> } ] }
\`\`\`

A **channel** is \`{ "name", "waveform", "steps", "stepBeats", …, "graph": { "nodes": […], "edges": […] } }\`. Fields left out take their defaults; \`id\`, \`color\`, \`muted\` and \`solo\` are assigned by the app.

### Checklist (most mistakes are one of these)

1. Every channel’s graph has **exactly one \`output\` node** (Note Out). Nothing sounds without it.
2. Edges name real ports: \`sourceHandle\` is an **output** id of the source node, \`targetHandle\` an **input** id of the target. Node ids are unique within a channel; edge ids too.
3. **Velocity 0 is a rest.** Note Out plays a note on a step only when velocity ≥ 0.01. Unwired velocity is 0.8 — every step plays.
4. **Pitch is a scale degree** (by default) above the key’s root in the channel’s \`octave\` — not a MIDI note and not Hz. \`0\` = root, \`7\` = an octave up in a 7-note scale, negative goes down.
5. **The harmony is not added for you.** A channel follows the song’s chords only if its pitch reads \`h\` (Time node’s \`h\` output, or \`h\` in a formula): pitch = \`h + …\`.
6. **Drums ignore pitch** except as tuning (semitones, −24…24); their note is fixed. Drive them with velocity patterns.
7. Formulas use the language below — \`sin(tau*x)\`, \`n % 4\`, \`a ? b : c\`, \`pick(i, …)\`. No JavaScript (\`Math.sin\`, \`**\`, \`let\`) and no unknown names.
8. Glides (\`playMode: "glide"\`) need a glide-capable voice: ${GLIDE_WAVEFORMS.map(code).join(', ')}.
9. Keep levels sane: \`volume\` 0.4…0.9, drums ≈0.6…0.9, pads and chords lower. \`send\` (reverb) small on drums and bass (≤0.2), larger on pads and leads.

## 2. Time: steps and the clock

Each channel loops over \`steps\` steps of \`stepBeats\` beats each (a beat is a quarter note; 4 beats to a bar). Every step, the graph is evaluated with this clock:

${table(['variable', 'meaning'], [...ctxVars].map((v) => [code(v), NODE_DOCS[`step.${v}`]?.replace(/^\S+ — /, '') ?? (v === 'steps' ? 'the number of steps in the loop' : v === 'L' ? 'how many degrees the scale has per octave (7 for major, 5 for pentatonic)' : v === 'beat' ? 'beats since the song began (all loops counted)' : '')]))}

\`n\` and \`x\` restart every loop; \`k\` counts the loops (use it to vary passes: \`k % 2\`, \`chance(n + steps*k, …)\`); \`bar\`, \`beat\` and \`h\` follow the whole song. The **Time** node (\`step\`) outputs these clock values as ports; in a **Formula** node they are plain variables.

### Step lengths

${STEP_GROUPS.map((g) => `**${g.title}:** ${g.items.map((s) => `${code(String(+s.beats.toFixed(6)))} = ${s.label} (${s.hint})`).join(' · ')}`).join('\n\n')}

A loop lasts \`steps × stepBeats × stretch\` beats. 16 × 0.25 = 4 beats = one bar; 64 × 0.25 = four bars.

### Length

The user’s song has a length (${FIXED_LENGTHS.join(', ')} beats, or *free*). **A kit never changes it**: when planted, each channel keeps its \`stepBeats\` and its \`steps\` are recomputed to fill the song (a 16-step channel in a 16-beat song becomes 64 steps). Write patterns that still make sense when repeated — index with \`n % 16\`, \`every(n, 8)\`, Pattern and Steps nodes (they wrap) — rather than assuming the loop ends at step 15. For things that change over bars use \`bar\`, \`t\` or the Sections node.

## 3. The graph

\`\`\`jsonc
"graph": {
  "nodes": [
    { "id": "beat", "type": "pattern", "position": { "x": 0, "y": 0 }, "data": { "pattern": "X...x...", "rotate": 0 } },
    { "id": "out",  "type": "output",  "position": { "x": 720, "y": 0 }, "data": {} }
  ],
  "edges": [ { "id": "e1", "source": "beat", "sourceHandle": "out", "target": "out", "targetHandle": "velocity" } ]
}
\`\`\`

- **Nodes** carry \`id\`, \`type\` (from the reference below), \`position\` (canvas pixels; lay nodes out left → right, ~240 px per column, ~150 px per row, Note Out on the right) and \`data\` (the node’s settings; missing keys take the defaults below).
- **Edges** wire one output port to one input port. An input takes at most one wire. An unwired input uses its default (“when unwired”).
- The graph is evaluated in dependency order every step; cycles are errors. Values are plain numbers.
- The simplest channel is one **Formula** (\`expr\`) per Note Out input you need. Use specialised nodes where they say more (Pattern for drums, Steps for basslines, Curve for envelopes, Sections for form).
- Optional, against Mutate (the randomiser): \`"lockedInputs": "velocity,length"\` in the \`output\` node’s \`data\` holds every node feeding those inputs; \`"locked": true\` in any node’s \`data\` holds that node.

## 4. Note Out — what each input does

Each step Note Out reads all its inputs and makes a note (or a chord, or a rest). Values are clamped as shown.

${table(
  ['input', 'unwired', 'range used', 'meaning'],
  NODE_DEFS.output.inputs.map((p) => [
    code(p.id),
    String(p.fallback),
    ({ pitch: 'any (see Pitch)', velocity: '0…1; < 0.01 = rest', length: '0.05…64 steps', shift: '0…0.95 of a step', ratchet: 'integer 1…8', chord: 'integer 1…8 notes', stack: 'scale steps', inversion: 'integer', strum: '−0.5…0.5 steps', bend: 'semitones (glide: −48…48)', pressure: '0…1', slide: '0…1' } as Record<string, string>)[p.id] ?? '',
    NODE_DOCS[`output.${p.id}`]?.replace(/^\S+ — /, '') ?? '',
  ]),
)}

- **bend, pressure, slide** are *per-note expression*: they are read continuously **while each note sounds**. Wire the Time node’s \`np\` (0 → 1 across the sounding note) into a Curve’s phase to shape every note (scoops, falls, swells, vibrato). They only cost anything when wired.
- In **glide** mode the channel is one continuous voice: pitch is followed smoothly, velocity is its loudness (0 = silent), \`bend\` adds semitones to the slide, \`pressure\` scales the loudness and \`slide\` moves the filter. length / ratchet / chord / strum don’t apply.
- On **drums**, only velocity, shift, ratchet and (as tuning in semitones) pitch matter.

## 5. Pitch

${table(['pitchMode', 'pitch value means'], Object.entries(PITCH_MODES).map(([k, v]) => [code(k), v + (k === 'degree' ? ' — the default; 0 = the root in `octave`, fractional values round to the nearest degree (glide: slide between degrees)' : k === 'semitone' ? ' — 0 = the root in `octave`, 12 = an octave up (still snapped to the scale unless gliding with quantize off)' : ' — −1 … 1 spans two octaves of the scale')]))}

The song’s **pitchRange** keeps notes playable: *wrap* (default, ${DEFAULT_PITCH_RANGE.low}…${DEFAULT_PITCH_RANGE.high}) moves out-of-range notes by octaves, *clamp* pins them, *off* allows MIDI 0…127. Presets: ${RANGE_PRESETS.map((r) => `${r.label} ${r.low}–${r.high}`).join(', ')}.

Octaves: bass \`octave\` 1–2, chords and keys 3–4, leads 4–5, bells and whistles 5–6. Chords stack \`chord\` notes \`stack\` scale steps apart from the pitch (2 = thirds), \`inversion\` lifts the lowest ones an octave.

## 6. Song: tempo, key, harmony

${table(['field', 'meaning'], Object.entries(SONG_FIELDS).map(([k, v]) => [code(k), v]))}

**Keys** (\`root\`): ${NOTE.map((n, i) => `${i} = ${n}`).join(', ')}.

**Scales** (\`scale\`; steps are semitones above the root):

${table(['scale', 'name', 'semitones', 'degrees per octave'], Object.entries(SCALES).map(([k, s]) => [code(k), s.label + (s.hint ? ` — ${s.hint}` : ''), s.steps.join(' '), String(s.steps.length)]))}

**Harmony** is one formula giving the chord’s scale degree at each moment (rounded). Channels read it as \`h\`. Examples:

- \`0\` — stay on the tonic.
- \`pick(bar, 0, 5, 3, 4)\` — i–VI–iv–v, one chord per bar, looping every 4 bars.
- \`pick(floor(beat/2), 0, 3, 4, 4)\` — two chords a bar.
- \`pick(bar/2, 0, 3)\` — two bars each.
- \`pick(bar, 1, 4, 0, 0)\` in major — ii–V–I.

## 7. Formula language

Used by Formula nodes, the song’s harmony and custom waves (\`timbre\`, a formula of \`p\`).

- Numbers: \`3\`, \`0.25\`, \`1e-3\`, hex \`0x2F\`, binary \`0b1011\`.
- Operators, loosest to tightest: \`c ? a : b\` · \`||\` · \`&&\` · \`< <= > >= == !=\` (give 1 or 0) · \`+ -\` · \`* / %\` · unary \`- !\` · \`^\` (power, groups right: \`-x^2\` is \`-(x^2)\`). \`%\` is a **positive** modulo (\`-1 % 4 = 3\`).
- Implicit multiplication after a number or \`)\`: \`2x\`, \`3(x+1)\`, \`(a)(b)\`. Not between two names — write \`a*b\`.
- Variables in a Formula node: inputs \`a\`, \`b\`, \`c\`; the clock ${[...ctxVars].map(code).join(', ')}; the channel’s slider names.
- Constants: ${Object.entries(CONSTANTS).map(([k, v]) => `${code(k)} = ${+v.toFixed(6)}`).join(', ')}.
- Integer-like arguments (indexes, steps) are floored where it matters (\`pick\`, \`euclid\`, \`every\`…).

### Functions

${table(['function', 'what it does'], Object.entries(FUNCTIONS).map(([k, f]) => [code(k), f.doc]))}

Idioms: \`sin(tau*x)\` one cycle per loop · \`sine(t/4)\` one cycle a bar · \`pick(n % 8, 0, 2, 4, 7, 4, 2, 0, -1)\` a riff · \`h + pick(n % 4, 0, 2, 4, 7)\` an arpeggio on the chord · \`euclid(n, 5, 16, 0)\` a Euclidean gate · \`every(n, 4) * 0.9\` four on the floor · \`chance(n + steps*k, 0.3, 1)\` sparse random hits that change each loop · \`0.5 + 0.5*noise(t, 3)\` a drifting value · \`tone(h, 1, 3, L)\` the middle voice of a voice-led triad on the chord.

## 8. Node reference

Every node type, its settings (\`data\`), its input ports (edge \`targetHandle\`) and output ports (edge \`sourceHandle\`).

${nodeReference()}
### Pattern notation (\`pattern\` node)

One character per step, wrapping: \`X\` accent (1) · \`x\` hit (0.75) · \`o\` ghost (0.35) · \`1\`–\`9\` velocity in ninths · \`.\` \`-\` \`_\` rest. Spaces and \`|\` are ignored: \`"X..x|..X.|x..x|...."\`.

### Curve points (\`curve\` node)

\`points\` is a space-separated list of \`x:y:bend\`: \`x\` 0…1 across one repeat, \`y\` 0…1 between \`lo\` (bottom) and \`hi\` (top), \`bend\` −1…1 bends the segment that follows (> 0 starts slow, < 0 starts fast). \`"0:0:0 0.1:1:0 1:0:-0.5"\` is a quick attack and a long fall. \`repeats\` plays the shape that many times across its phase (the loop’s \`x\` unless wired — wire Time’s \`np\` for once per note, or a formula like \`t/4\` for once per bar).

## 9. Sound

### Melodic voices (\`waveform\`)

Each voice is a full synth patch; \`synth\` on the channel changes only the keys it sets. Patch values shown are those that differ from the plain base (${json(Object.fromEntries(Object.entries(PATCHES.sine).filter(([k]) => k !== 'shape')))}).

${table(['waveform', 'name', 'character', 'glide', 'patch'], (Object.keys(WAVEFORMS) as (keyof typeof WAVEFORMS)[]).map((w) => [code(w), WAVEFORMS[w], VOICE_HINTS[w], GLIDE_WAVEFORMS.includes(w) ? 'yes' : '—', code(json(changed(PATCHES[w])))]))}

### Drums (\`waveform\`)

${table(['waveform', 'name', 'General MIDI note'], Object.entries(DRUMS).map(([k, d]) => [code(k), d.label, String(d.gm)]))}

Use one channel per drum voice. Drum \`synth\` keys (defaults ${json(DRUM_BASE)}):

${table(['key', 'meaning'], Object.entries(DRUM_FIELDS).map(([k, v]) => [code(k), v]))}

### Sound design (\`synth\` on a melodic channel)

${table(['key', 'meaning'], Object.entries(SYNTH_FIELDS).map(([k, v]) => [code(k), v]))}

Also on the channel: \`attack\` and \`release\` (seconds), \`volume\`, \`pan\`, \`send\` (reverb), \`swing\`.

**Custom waves.** With \`waveform: "custom"\` the channel plays its own \`timbre\`: one cycle as a formula of \`p\` (0 → 1), e.g. \`sin(tau*p) + 0.5*sin(2*tau*p) + 0.25*sin(3*tau*p)\` (a soft saw). It is normalised, so only the shape matters. Phase modulation inside one cycle (\`sin(tau*p + 2*sin(3*tau*p))\`) gives FM-like growls and bells.

### The Sonic Menagerie (ready-made custom voices)

To use one, copy its fields onto a channel (\`waveform: "custom"\` plus the rest):

${WAVE_VOICES.map((v) => `- **${v.name}** (\`${v.id}\`) — ${v.hint}\n  \`${json({ waveform: 'custom', timbre: v.timbre, attack: v.attack, release: v.release, synth: v.synth })}\``).join('\n')}

## 10. Channel fields

${table(['field', 'default', 'meaning'], Object.entries(TRACK_FIELDS).map(([k, v]) => [code(k), k in TRACK_DEFAULTS ? code(json((TRACK_DEFAULTS as Record<string, unknown>)[k])) : '—', v]))}

## 11. Recipes

- **Four on the floor:** kick, \`expr\` velocity \`every(n, 4)\`.
- **Backbeat with a lazy snare:** snare, Pattern \`"....X.......X..."\`, a Number 0.05 into \`shift\`.
- **Hats that breathe:** \`0.3 + 0.4*every(n, 2) + 0.2*chance(n + steps*k, 0.25, 3)\`; ratchet \`n % 16 == 15 ? 4 : 1\` for a roll; triplet feel with \`stepBeats\` 1/6 or \`swing\` 0.15–0.3.
- **Bass on the chords:** pitch \`h + pick(floor(n/4), 0, 0, 4, 2)\` in \`octave\` 2, velocity \`euclid(n, 5, 16, 0)\`, length 1.5.
- **Chords:** pitch \`h\`, chord 3 or 4, stack 2, velocity on the hits you want (\`every(n, 8)\`), length long (6–8 steps), strum 0.03, a little \`chorus\`.
- **Voice-led parts:** \`tone(h, i, 3, L)\` is voice \`i\` (0 = lowest) of the triad on the chord, kept in one window so voices move little between chords — three channels with pitch \`tone(h, 0, 3, L)\`, \`tone(h, 1, 3, L)\`, \`tone(h, 2, 3, L)\` make a voice-led section; \`tone(h, n % 3, 3, L)\` arpeggiates it. With Note Out’s chord input instead, an inversion like \`h > 3 ? 1 : 0\` keeps the chords from jumping.
- **Sidechain pump:** a Curve \`"0:0:0 0.08:1:0.5 1:1:0"\`, repeats = beats in the loop, into a Math \`mul\` with the hit velocity (or straight into \`pressure\` for held chords).
- **Scoop into every note:** Time \`np\` → Curve (\`lo\` −2, \`hi\` 0, points \`"0:0:0.5 1:1:0"\`) → \`bend\`.
- **808 slide:** glide mode (\`sine\` or \`triangle\`, \`octave\` 1–2), \`quantize\` true, \`glide\` 0.08–0.15.
- **Evolving parts:** use \`k\` (loop count) and \`bar\`: \`pick(k % 3, …)\`, \`chance(…, seed + k)\`; or a **Sections** node to play A for 4 bars, then B.
- **Call and response:** velocity \`(bar % 2 == 0) * every(n, 2)\` on one channel and \`(bar % 2 == 1) * every(n, 2)\` on another — comparisons give 1 or 0, so they gate.

## 12. Example kit

\`\`\`json
${exampleKit}
\`\`\`
`;
}
