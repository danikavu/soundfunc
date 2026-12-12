import { describe, expect, it } from 'vitest';
import { readFunctionFile, readKitFile } from '../state/library';
import { tryCompile } from './expr';
import { compileGraph, ctxVars, NODE_DEFS, type Graph } from './graph';
import {
  buildGuide,
  COMPUTED_FALLBACKS,
  DRUM_FIELDS,
  EXAMPLE_FUNCTIONS_FILE,
  EXAMPLE_KIT_FILE,
  EXAMPLE_SONG,
  SONG_FIELDS,
  SYNTH_FIELDS,
  TRACK_FIELDS,
} from './llmGuide';
import { HARMONY_VARS, renderTrack, SONG_DEFAULTS, TRACK_DEFAULTS, type Song, type Track } from './project';
import { DRUM_BASE, PATCHES } from './synth';

const song: Song = { ...SONG_DEFAULTS, ...EXAMPLE_SONG };

/** what an LLM-written channel must get right: real node types, settings and ports, one Note Out, no errors */
function problems(name: string, g: Graph): string[] {
  const out: string[] = [];
  const ids = new Set(g.nodes.map((n) => n.id));
  if (ids.size !== g.nodes.length) out.push(`${name}: repeated node ids`);
  if (g.nodes.filter((n) => n.type === 'output').length !== 1) out.push(`${name}: needs exactly one output node`);
  for (const n of g.nodes) {
    const d = NODE_DEFS[n.type];
    if (!d) {
      out.push(`${name}: unknown node type ${n.type}`);
      continue;
    }
    const known = new Set([...d.params.map((p) => p.key), ...Object.keys(d.defaults)]);
    for (const k of Object.keys(n.data)) if (!known.has(k)) out.push(`${name}: ${n.id} has unknown setting ${k}`);
  }
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  for (const e of g.edges) {
    const s = byId.get(e.source), t = byId.get(e.target);
    if (!s || !t) out.push(`${name}: edge ${e.id} joins a missing node`);
    else {
      if (!NODE_DEFS[s.type].outputs.some((p) => p.id === e.sourceHandle)) out.push(`${name}: ${s.type} has no output ${e.sourceHandle}`);
      if (!NODE_DEFS[t.type].inputs.some((p) => p.id === e.targetHandle)) out.push(`${name}: ${t.type} has no input ${e.targetHandle}`);
    }
  }
  const taken = g.edges.map((e) => `${e.target}.${e.targetHandle}`);
  if (new Set(taken).size !== taken.length) out.push(`${name}: an input has two wires`);
  for (const [id, err] of compileGraph(g).errors) out.push(`${name}: ${id}: ${err}`);
  return out;
}

/** it makes sound: notes, or a glide that is audible somewhere */
const plays = (t: Track) => {
  const r = renderTrack(t, song, 0, false);
  return r.notes.length > 0 || r.curve.velocity.some((v) => v > 0.05);
};

describe('the LLM guide', () => {
  it('documents every computed input default, channel field, song field and synth setting the code has', () => {
    for (const d of Object.values(NODE_DEFS)) for (const p of d.inputs) if (typeof p.fallback === 'function') expect(COMPUTED_FALLBACKS[`${d.type}.${p.id}`], `${d.type}.${p.id}`).toBeTruthy();
    for (const k of Object.keys(TRACK_DEFAULTS)) if (k !== 'muted' && k !== 'solo') expect(TRACK_FIELDS[k], k).toBeTruthy();
    for (const k of ['bpm', 'root', 'scale', 'harmony', 'repeat', 'pitchRange', 'lengthMode', 'lengthBeats']) expect(SONG_FIELDS[k], k).toBeTruthy();
    for (const k of Object.keys(PATCHES.sine)) expect((SYNTH_FIELDS as Record<string, string>)[k], k).toBeTruthy();
    for (const k of Object.keys(DRUM_BASE)) expect((DRUM_FIELDS as Record<string, string>)[k], k).toBeTruthy();
  });

  it('its example kit loads through the kit importer, and every channel is valid and plays', () => {
    const kits = readKitFile(JSON.stringify(EXAMPLE_KIT_FILE));
    expect(kits).toHaveLength(1);
    expect(kits[0].tracks.length).toBe(6);
    for (const t of kits[0].tracks) {
      expect(problems(t.name, t.graph)).toEqual([]);
      expect(plays({ ...TRACK_DEFAULTS, ...t, id: t.name, color: '#fff' } as Track), t.name).toBe(true);
    }
    // the chords follow the harmony: over four bars (four passes of the one-bar loop) their root moves with it
    const chords = { ...TRACK_DEFAULTS, ...kits[0].tracks.find((t) => t.name === 'Chords')!, id: 'c', color: '#fff' } as Track;
    const roots = [0, 1, 2, 3].map((k) => renderTrack(chords, song, k, false).notes[0]?.midi);
    expect(new Set(roots).size).toBeGreaterThan(2);
  });

  it('its example functions file loads through the functions importer, valid and playing', () => {
    const fns = readFunctionFile(JSON.stringify(EXAMPLE_FUNCTIONS_FILE));
    expect(fns).toHaveLength(1);
    const t = { ...fns[0].track, name: fns[0].name, id: 'f', color: '#fff', muted: false, solo: false } as Track;
    expect(problems(fns[0].name, t.graph)).toEqual([]);
    expect(plays(t)).toBe(true);
    // the scoop bends every note
    const r = renderTrack(t, song, 0, false);
    expect(r.notes.every((n) => n.expr && n.expr.bend[0] < -1)).toBe(true);
  });

  it('every formula the guide recommends compiles', () => {
    const vars = ['a', 'b', 'c', ...ctxVars];
    // inline code with a call or an operator in it, fenced blocks left out
    const text = buildGuide().replace(/```[\s\S]*?```/g, '');
    const shown = text
      .split('\n')
      .flatMap((line) => line.split('`').filter((_, i) => i % 2 === 1))
      .filter((c) => /\(.*\)|[%?]/.test(c) && /[a-z0-9]/i.test(c) && !/[^=!<>]=[^=]/.test(c))
      .map((c) => c.replace(/\\\|/g, '|'));
    const formulas = shown.filter((f) => /^[\w\s.+\-*/%^()<>=!&|?:,]+$/.test(f) && !f.includes('…'));
    expect(formulas.length).toBeGreaterThan(15);
    for (const f of formulas) {
      // the harmony's own variables, and p for waves
      const r = tryCompile(f, [...vars, ...HARMONY_VARS, 'p', 'i']);
      expect(r.error, f).toBeFalsy();
    }
  });

  it('the files in docs/llm are what the code builds (update: npx vitest run llmGuide -u)', async () => {
    await expect(buildGuide()).toMatchFileSnapshot('../../docs/llm/SOUNDFUNC_LLM_GUIDE.md');
    await expect(`${JSON.stringify(EXAMPLE_KIT_FILE, null, 2)}\n`).toMatchFileSnapshot('../../docs/llm/example.soundfunc-kit.json');
    await expect(`${JSON.stringify(EXAMPLE_FUNCTIONS_FILE, null, 2)}\n`).toMatchFileSnapshot('../../docs/llm/example.soundfunc-functions.json');
  });
});
