import { describe, expect, it } from 'vitest';
import { compile } from './expr';
import { mulberry32, mutateFormula } from './mutate';
import { exportMidi } from './midi';
import { IMPORT_DEFAULTS, fourierFit, midiToFunctions, parseMidi, partColor, type ImportOptions } from './midiImport';
import { KITS, defaultProject, trackFromTemplate } from './presets';
import { isDrum, patternBeats, renderTrack, DRUMS, type Project, type Track, type Waveform } from './project';

/** a kit exported to MIDI the way the app writes it: one pass */
function kitMidi(id: string, loops = 1) {
  const kit = KITS.find((k) => k.id === id)!;
  const song = { ...defaultProject().song, ...kit.song, exportLoops: loops };
  const project: Project = { name: kit.name, song, tracks: kit.tracks.map((t, i) => trackFromTemplate(t, t.name, i)) };
  return exportMidi(project, undefined, 'notes');
}

/** every note the imported channels play over the file's length, as the engine renders them */
function rendered(bytes: Uint8Array, extra: Partial<ImportOptions> = {}) {
  const file = parseMidi(bytes);
  const r = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', ...extra });
  const song = { ...defaultProject().song, ...r.song };
  const total = r.report.bars * 4;
  const out: { beat: number; midi: number; vel: number; who: string }[] = [];
  const errors: string[] = [];
  r.channels.forEach((c, i) => {
    const t = trackFromTemplate(c.template, c.template.name, i) as Track;
    const len = patternBeats(t);
    for (let k = 0; k * len < total - 1e-9; k++) {
      const res = renderTrack(t, song, k, false);
      for (const e of res.errors.values()) errors.push(`${c.template.name}: ${e}`);
      for (const n of res.notes) if (k * len + n.beat < total - 1e-9) out.push({ beat: k * len + n.beat, midi: n.midi, vel: n.velocity, who: c.template.name });
    }
  });
  const want = file.parts.flatMap((p) => p.notes.map((n) => ({ beat: n.beat, midi: n.midi, vel: n.vel / 127 })));
  return { file, r, out, want, errors };
}

const sortNotes = <T extends { beat: number; midi: number }>(xs: T[]) => xs.slice().sort((a, b) => a.beat - b.beat || a.midi - b.midi);

describe('MIDI → functions', () => {
  it('reads a file: tempo, key signature, running status, note-on with velocity 0 as a note-off', () => {
    // one track: tempo 100, key of E♭ (−3 flats), C4 for a beat (running status, the off as on-with-0), then E4
    const ev = [
      0x00, 0xff, 0x51, 0x03, 0x09, 0x27, 0xc0, // 600 000 µs = 100 bpm
      0x00, 0xff, 0x59, 0x02, 0xfd, 0x00,
      0x00, 0x90, 60, 100,
      0x83, 0x60, 60, 0, // +480 ticks, running status, velocity 0
      0x00, 64, 90,
      0x83, 0x60, 0x80, 64, 0,
      0x00, 0xff, 0x2f, 0x00,
    ];
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev]);
    const f = parseMidi(bytes);
    expect(f.bpm).toBe(100);
    expect(f.keySig).toEqual({ sf: -3, minor: false });
    expect(f.parts).toHaveLength(1);
    expect(f.parts[0].notes.map((n) => [n.beat, n.end, n.midi, n.vel])).toEqual([
      [0, 1, 60, 100],
      [1, 2, 64, 90],
    ]);
  });

  it('refuses what isn’t a MIDI file', () => {
    expect(() => parseMidi(new TextEncoder().encode('hello'))).toThrow(/Not a MIDI file/);
  });

  for (const id of ['afterhours', 'sundaypocket', 'dustyfingers', 'aguadecoco', 'cruisecontrol', 'fogline', 'liquidhour']) {
    it(`round-trips the ${id} kit: export it as MIDI, import it back, and every note comes back`, () => {
      const { out, want, errors } = rendered(kitMidi(id));
      expect(errors, id).toEqual([]);
      const got = sortNotes(out), exp = sortNotes(want);
      expect(got.length, `${id}: note count`).toBe(exp.length);
      // match each wanted note to a played one: same pitch, the same moment, the same strength
      const pool = got.slice();
      const misses: string[] = [];
      for (const w of exp) {
        const i = pool.findIndex((g) => g.midi === w.midi && Math.abs(g.beat - w.beat) < 0.02 && Math.abs(g.vel - w.vel) < 0.04);
        if (i < 0) misses.push(`${w.midi} @ ${w.beat.toFixed(3)} v${w.vel.toFixed(2)}`);
        else pool.splice(i, 1);
      }
      expect(misses.slice(0, 8), `${id}: ${misses.length} notes missing`).toEqual([]);
    });
  }

  it('finds the key, the chords and writes compact functions', () => {
    // two passes: the kit's channels are two bars, its progression four
    const { r } = rendered(kitMidi('afterhours', 2));
    expect(r.report.keyName).toBe('A Minor');
    // the kit's own progression, Am9–Fmaj9–G9–Em9 (i–VI–VII–v)
    expect(r.song.harmony).toBe('pick(bar, 0, 5, 6, 4)');
    const kick = r.channels.find((c) => c.template.name === 'Kick')!;
    expect(kick.steps).toBeLessThanOrEqual(16); // four on the floor, one bar at most — as every(n, 4)
    expect(kick.formulas.velocity).toMatch(/every\(n, 4\)/);
    // the organ stabs come back as one chord channel, not five lines
    expect(r.channels.some((c) => c.kind === 'chords')).toBe(true);
    for (const c of r.channels) for (const f of Object.values(c.formulas)) expect(f.length, `${c.template.name}: ${f}`).toBeLessThan(600);
  });

  it('maps GM drums onto the drum voices', () => {
    const { r } = rendered(kitMidi('dustyfingers'));
    const drums = r.channels.filter((c) => c.kind === 'drums').map((c) => c.template.waveform as Waveform);
    expect(drums.every((w) => isDrum(w))).toBe(true);
    expect(new Set(drums)).toEqual(new Set(['kick', 'snare', 'rim', 'hat', 'openhat']));
    expect(DRUMS.kick.gm).toBe(36);
  });

  it('without the feel: on the grid, dynamics tidied into a few levels — short formulas', () => {
    const r = midiToFunctions(parseMidi(kitMidi('afterhours', 2)), { ...IMPORT_DEFAULTS, feel: 'grid' });
    for (const c of r.channels) {
      expect(c.formulas.shift, c.template.name).toBeUndefined();
      expect(c.template.swing ?? 0, c.template.name).toBe(0);
    }
    // the clap: one level on 2 and 4 — a function, not a list
    expect(r.channels.find((c) => c.template.name === 'Clap')!.formulas.velocity).toMatch(/every\(n, 8, 4\)/);
  });

  it('notes outside the key: every one exact on the chromatic scale, or snapped into the key if asked', () => {
    // C major with a blue note: E♭ against E
    const notes = [60, 62, 63, 64, 65, 67, 69, 71, 72].map((midi, i) => ({ beat: i * 0.5, end: i * 0.5 + 0.45, midi, vel: 100 }));
    const file = { name: 'blue', bpm: 100, tempoChanges: 1, timeSig: [4, 4] as [number, number], keySig: null, parts: [{ name: 'Lead', channel: 0, program: 0, notes }] };
    const exact = midiToFunctions(file, IMPORT_DEFAULTS);
    expect(exact.song.scale).toBe('chromatic');
    const song = { ...defaultProject().song, ...exact.song };
    const t = trackFromTemplate(exact.channels[0].template, 'Lead', 0) as Track;
    expect(renderTrack(t, song, 0, false).notes.map((n) => n.midi)).toEqual(notes.map((n) => n.midi));
    const snapped = midiToFunctions(file, { ...IMPORT_DEFAULTS, exact: false });
    expect(snapped.song.scale).toBe('major');
    expect(snapped.report.snapped).toBeGreaterThan(0);
  });

  it('Functions: the feel as functions — short loops, no long lists, the same music to within its humanising', () => {
    for (const id of ['sundaypocket', 'dustyfingers', 'afterhours']) {
      const file = parseMidi(kitMidi(id, 4));
      const r = midiToFunctions(file, IMPORT_DEFAULTS);
      expect(IMPORT_DEFAULTS.feel).toBe('functions');
      const song = { ...defaultProject().song, ...r.song };
      let played = 0;
      r.channels.forEach((c, i) => {
        expect(c.steps, `${id}/${c.template.name}: a short loop`).toBeLessThanOrEqual(64);
        const t = trackFromTemplate(c.template, c.template.name, i) as Track;
        const len = patternBeats(t);
        for (let k = 0; k * len < r.report.bars * 4 - 1e-9; k++) {
          const res = renderTrack(t, song, k, false);
          expect([...res.errors.values()], `${id}/${c.template.name}`).toEqual([]);
          played += res.notes.length;
        }
      });
      const want = file.parts.reduce((a, p) => a + p.notes.length, 0);
      expect(Math.abs(played - want) / want, `${id}: ${played} played for ${want} in the file`).toBeLessThan(0.2);
    }
  });

  it('a range of bars: only those, moved to the start, the loop as long as the range', () => {
    const file = parseMidi(kitMidi('afterhours', 2)); // four bars
    const r = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', from: 2, to: 4 });
    expect(r.report.from).toBe(2);
    expect(r.report.bars).toBe(2);
    expect(r.report.fileBars).toBe(4);
    // bars 3–4 of the progression: VII then v
    expect(r.song.harmony).toBe('pick(bar, 6, 4)');
  });

  it('Math: pitch as a sum of sines — the right harmonics, few of them, every note exact', () => {
    // a line rocking between two notes on every fourth step is one sine, at the 4th harmonic
    const at = Array.from({ length: 32 }, (_, i) => i % 4 === 0);
    const rock = Array.from({ length: 32 }, (_, i) => (Math.floor(i / 4) % 2 ? 4 : 0));
    expect(fourierFit(rock, at, 'exact')).toEqual({ formula: '2 + 2 * sin(4 * tau * x - 1.57)', matched: 1, terms: 1 });
    // a melody that rises and falls once: one sine, exact
    const arc = Array.from({ length: 32 }, (_, i) => 3 * Math.sin((2 * Math.PI * i) / 32));
    expect(fourierFit(arc, at, 'exact')!.terms).toBe(1);
    // asked for one term where the line needs more: one term, as close as it gets, and says how close
    const busy = arc.map((v, i) => v + (i % 8 === 4 ? 3 : 0));
    const one = fourierFit(busy, at, 1)!;
    expect(one.terms).toBe(1);
    expect(one.matched).toBeLessThan(1);
    expect(fourierFit(busy, at, 'exact')!.matched).toBe(1);
  });

  for (const id of ['cruisecontrol', 'aguadecoco', 'fogline', 'dustyfingers']) {
    it(`Math round-trips the ${id} kit: every line a sum of sines, every note back`, () => {
      const { r, out, want } = rendered(kitMidi(id), { math: { terms: 'exact', glide: false } });
      const lines = r.channels.filter((c) => c.kind === 'melody' || c.kind === 'voice');
      expect(lines.length).toBeGreaterThan(0);
      for (const c of lines) {
        expect(c.formulas.pitch, `${id}/${c.template.name}`).not.toMatch(/pick\(/);
        expect(c.match, `${id}/${c.template.name}`).toBe(1);
      }
      const pool = sortNotes(out);
      const misses = sortNotes(want).filter((w) => {
        const i = pool.findIndex((g) => g.midi === w.midi && Math.abs(g.beat - w.beat) < 0.02);
        if (i >= 0) pool.splice(i, 1);
        return i < 0;
      });
      expect(misses.length, `${id}: notes missing`).toBe(0);
    });
  }

  it('Math with a glide line: the line passes through every note, as a glide', () => {
    const file = parseMidi(kitMidi('fogline'));
    const r = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', math: { terms: 'exact', glide: true } });
    const song = { ...defaultProject().song, ...r.song };
    const violin = r.channels.find((c) => c.template.name === 'Violin')!;
    expect(violin.template.playMode).toBe('glide');
    const t = trackFromTemplate(violin.template, 'Violin', 0) as Track;
    const res = renderTrack(t, song, 0, false);
    expect([...res.errors.values()]).toEqual([]);
    const notes = file.parts.find((p) => p.name.includes('Violin'))!.notes;
    for (const n of notes) {
      const i = res.curve.beat.findIndex((b) => b >= n.beat - 1e-9);
      expect(Math.round(res.curve.midi[i]), `at beat ${n.beat}`).toBe(n.midi);
    }
  });

  it('Smart chords: one chord channel where the old way split everything — and every note still exact', () => {
    // C major piano: triads, one with its root doubled an octave up, a C add9, a G7, and a chromatic
    // passing note (E♭) in the top voice — the old way: the key goes chromatic and every voice splits
    const n = (beat: number, midi: number) => ({ beat, end: beat + 0.9, midi, vel: 90 });
    const notes = [
      ...[60, 64, 67].map((m) => n(0, m)),
      ...[60, 64, 67, 72].map((m) => n(1, m)), // doubled root
      ...[60, 64, 67, 74].map((m) => n(2, m)), // add9
      ...[55, 59, 62, 65].map((m) => n(3, m)), // G7
      ...[57, 60, 64].map((m) => n(4, m)),
      n(4.5, 63), // E♭: a stray
      ...[53, 57, 60].map((m) => n(5, m)),
      ...[55, 59, 62].map((m) => n(6, m)),
      ...[60, 64, 67].map((m) => n(7, m)),
    ];
    const file = { name: 'piano', bpm: 100, tempoChanges: 1, timeSig: [4, 4] as [number, number], keySig: null, parts: [{ name: 'Piano', channel: 0, program: 0, notes }] };
    const old = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact' });
    expect(old.song.scale).toBe('chromatic');
    expect(old.channels.length).toBeGreaterThan(2);

    const smart = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', smartChords: true });
    expect(smart.song.scale).toBe('major');
    expect(smart.channels[0].kind).toBe('chords');
    expect(smart.channels[0].template.name).toBe('Piano');
    // only the doubled C, the 9th and the E♭ are left over: one small extra line
    expect(smart.channels).toHaveLength(2);
    expect(smart.report.extraNotes).toBe(3);
    expect(smart.channels[1].formulas.bend).toBeDefined();

    // every note comes back, the stray through its bend
    const song = { ...defaultProject().song, ...smart.song };
    const got: [number, number][] = [];
    smart.channels.forEach((c, i) => {
      const t = trackFromTemplate(c.template, c.template.name, i) as Track;
      for (const x of renderTrack(t, song, 0, false).notes) got.push([Math.round(x.beat * 100) / 100, x.midi + Math.round(x.expr?.bend[0] ?? 0)]);
    });
    const want = notes.map((x) => [x.beat, x.midi] as [number, number]);
    const key = (xs: [number, number][]) => xs.map(([b, m]) => `${b}:${m}`).sort();
    expect(key(got)).toEqual(key(want));
  });

  it('Every note a channel: a drum-rack file (one part, not on the drum channel) — a drum channel per pad, every hit back', () => {
    const hit = (beat: number, midi: number, vel = 100) => ({ beat, end: beat + 0.1, midi, vel });
    const notes = [0, 1, 2, 3].flatMap((b) => [hit(b, 36), hit(b + 0.5, 42, 80)]).concat([hit(1, 38), hit(3, 38), hit(3.5, 46, 70)]);
    const file = { name: 'rack', bpm: 120, tempoChanges: 1, timeSig: [4, 4] as [number, number], keySig: null, parts: [{ name: 'Drum Rack', channel: 0, program: null, notes }] };
    const parts = midiToFunctions(file, IMPORT_DEFAULTS);
    expect(parts.channels.some((c) => c.kind === 'drums')).toBe(false); // by part: read as a melodic part
    const r = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', split: 'notes' });
    expect(r.channels.map((c) => c.template.name)).toEqual(['Kick C2', 'Hats F#2', 'Snare D2', 'Open hat A#2']);
    expect(r.channels.map((c) => c.template.waveform)).toEqual(['kick', 'hat', 'snare', 'openhat']);
    expect(r.channels.every((c) => c.kind === 'drums')).toBe(true);
    const song = { ...defaultProject().song, ...r.song };
    const hits = r.channels.map((c, i) => {
      const t = trackFromTemplate(c.template, c.template.name, i) as Track;
      const len = patternBeats(t);
      let n = 0;
      for (let k = 0; k * len < 4 - 1e-9; k++) n += renderTrack(t, song, k, false).notes.filter((x) => k * len + x.beat < 4 - 1e-9).length;
      return n;
    });
    expect(hits).toEqual([4, 4, 2, 1]);
  });

  it('Every note with My voices: a melodic part, a channel per note wearing the library’s voices (a sine without) — drums stay drums', () => {
    const n = (beat: number, midi: number) => ({ beat, end: beat + 0.5, midi, vel: 90 });
    const lead = [n(0, 60), n(1, 64), n(2, 67), n(3, 64), n(4, 60), n(6, 72)];
    const file = {
      name: 'lead', bpm: 100, tempoChanges: 1, timeSig: [4, 4] as [number, number], keySig: null,
      parts: [{ name: 'Lead', channel: 0, program: 0, notes: lead }, { name: 'Drums', channel: 9, program: null, notes: [n(0, 36), n(2, 38)] }],
    };
    const voices = [
      { name: 'Glass', waveform: 'bell' as Waveform, timbre: 'sin(tau*p)', attack: 0.01, release: 0.4 },
      { name: 'Reed', waveform: 'flute' as Waveform, timbre: 'sin(tau*p)', attack: 0.02, release: 0.3 },
    ];
    const r = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', split: 'notes', noteSound: 'voices' }, '', voices);
    const melodic = r.channels.filter((c) => c.kind !== 'drums');
    expect(melodic.map((c) => c.midi)).toEqual([60, 64, 67, 72]);
    expect(melodic.every((c) => /^[A-G]#?\d (Glass|Reed)$/.test(c.template.name))).toBe(true);
    // handed out in turn from one shuffle: both voices used
    expect(new Set(melodic.map((c) => c.template.waveform))).toEqual(new Set(['bell', 'flute']));
    expect(melodic.every((c) => c.template.color === undefined)).toBe(true);
    expect(r.channels.filter((c) => c.kind === 'drums').map((c) => c.template.waveform)).toEqual(['kick', 'snare']);
    // each plays its own note, every time it was played
    const song = { ...defaultProject().song, ...r.song };
    for (const c of melodic) {
      const t = trackFromTemplate(c.template, c.template.name, 0) as Track;
      const len = patternBeats(t);
      const got: number[] = [];
      for (let k = 0; k * len < 8 - 1e-9; k++) for (const x of renderTrack(t, song, k, false).notes) if (k * len + x.beat < 8 - 1e-9) got.push(x.midi);
      expect(got.length, c.template.name).toBe(lead.filter((x) => x.midi === c.midi).length);
      expect(got.every((m) => m === c.midi)).toBe(true);
    }
    // the same draw each time; a new seed, another; no library: sines
    const again = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', split: 'notes', noteSound: 'voices' }, '', voices);
    expect(again.channels.map((c) => c.template.name)).toEqual(r.channels.map((c) => c.template.name));
    const bare = midiToFunctions(file, { ...IMPORT_DEFAULTS, feel: 'exact', split: 'notes', noteSound: 'voices' });
    expect(bare.channels.filter((c) => c.kind !== 'drums').every((c) => c.template.waveform === 'sine')).toBe(true);
    expect(bare.channels.filter((c) => c.kind !== 'drums').map((c) => c.template.name)).toEqual(['C4', 'E4', 'G4', 'C5']);
  });

  it('stacked copies of a note (the same note at the same moment) are one note, not a roll', () => {
    // one track, note 36 struck three times at once, then 38 alone: a file with a clip stacked on itself
    const on = (m: number, v: number) => [0x00, 0x90, m, v];
    const ev = [...on(36, 90), ...on(36, 100), ...on(36, 80), 0x83, 0x60, 0x80, 36, 0, 0x00, 0x80, 36, 0, 0x00, 0x80, 36, 0, ...on(38, 70), 0x83, 0x60, 0x80, 38, 0, 0x00, 0xff, 0x2f, 0x00];
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev]);
    const f = parseMidi(bytes);
    expect(f.parts[0].notes.map((n) => [n.beat, n.midi, n.vel])).toEqual([
      [0, 36, 100],
      [1, 38, 70],
    ]);
    const r = midiToFunctions(f, { ...IMPORT_DEFAULTS, split: 'notes' });
    for (const c of r.channels) expect(c.formulas.ratchet, c.template.name).toBeUndefined();
    expect(r.channels.every((c) => c.formulas.pitch === undefined)).toBe(true);
  });

  it('One channel: the whole file as one — a band as one chord channel, a drum file as one drum channel', () => {
    const band = midiToFunctions(parseMidi(kitMidi('afterhours')), { ...IMPORT_DEFAULTS, split: 'one' });
    expect(band.channels).toHaveLength(1);
    const drums = parseMidi(kitMidi('dustyfingers'));
    const onlyDrums = { ...drums, parts: drums.parts.filter((p) => p.channel === 9) };
    const one = midiToFunctions(onlyDrums, { ...IMPORT_DEFAULTS, feel: 'exact', split: 'one' });
    expect(one.channels).toHaveLength(1);
    expect(isDrum(one.channels[0].template.waveform as Waveform)).toBe(true);
    // every sixteenth that had a hit still has one (drums struck together are one hit now), the others tuned against the one played most
    const t = trackFromTemplate(one.channels[0].template, 'x', 0) as Track;
    const song = { ...defaultProject().song, ...one.song };
    const len = patternBeats(t), total = one.report.bars * 4;
    let n = 0;
    for (let k = 0; k * len < total - 1e-9; k++) n += renderTrack(t, song, k, false).notes.filter((x) => k * len + x.beat < total - 1e-9).length;
    const steps = new Set(onlyDrums.parts.flatMap((p) => p.notes.map((x) => Math.round(x.beat * 4))));
    expect(n).toBeGreaterThanOrEqual(steps.size);
    expect(one.channels[0].formulas.pitch).toBeDefined();
  });

  for (const id of ['sundaypocket', 'afterhours', 'aguadecoco']) {
    it(`Smart chords round-trips the ${id} kit note for note`, () => {
      const { out, want, errors } = rendered(kitMidi(id), { smartChords: true });
      expect(errors).toEqual([]);
      expect(out.length, id).toBe(want.length);
    });
  }
});


describe('Packed lists: seq()', () => {
  const ev = (src: string, n: number) => compile(src).fn({ n });
  it('reads digits left to right, wraps like pick, and the last number holds what is left', () => {
    // base 16 holds 13 digits a number: 15 values are 13 + 2
    const vals = [2, 2, 4, 5, 9, 7, 15, 0, 1, 3, 3, 12, 10, 6, 8];
    const src = `seq(n, 16, 15, 0x${vals.slice(0, 13).map((d) => d.toString(16)).join('')}, 0x${vals.slice(13).map((d) => d.toString(16)).join('')})`;
    for (let n = -15; n < 45; n++) expect(ev(src, n)).toBe(vals[((n % 15) + 15) % 15]);
    // base 10: the number spells the list
    expect([0, 1, 2, 3, 4].map((n) => ev('seq(n, 10, 5, 31415)', n))).toEqual([3, 1, 4, 1, 5]);
    // another base: 12 holds 14 digits, still exact near 2^53
    const twelve = Array.from({ length: 14 }, (_, i) => (i * 5 + 11) % 12);
    const packed = twelve.reduce((a, d) => a * 12 + d, 0);
    expect(twelve.map((_, n) => ev(`seq(n, 12, 14, ${packed})`, n))).toEqual(twelve);
  });

  const all = (r: ReturnType<typeof midiToFunctions>) => r.channels.flatMap((c) => Object.values(c.formulas)).join('\n');
  for (const id of ['sundaypocket', 'afterhours', 'aguadecoco', 'dustyfingers']) {
    it(`the ${id} kit plays note for note the same, packed or not`, () => {
      for (const extra of [{}, { smartChords: true }, { harmony: false }] as Partial<ImportOptions>[]) {
        const plain = rendered(kitMidi(id, 2), extra);
        const packed = rendered(kitMidi(id, 2), { ...extra, pack: true });
        expect(packed.errors).toEqual([]);
        expect(sortNotes(packed.out)).toEqual(sortNotes(plain.out));
        expect(all(packed.r).length).toBeLessThanOrEqual(all(plain.r).length);
      }
    });
  }

  it('Mutate moves the notes a packed list holds — never its base or length, the numbers kept as written', () => {
    const src = 'seq(floor(n / 2), 16, 15, 0x4556666665699, 0x99) - 2';
    let changed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const out = mutateFormula(src, 0.4, mulberry32(seed), ['n']);
      const m = /^seq\(\w+\(n \/ \d+\), 16, 15, 0x([0-9A-F]{13}), 0x([0-9A-F]{2})\)/.exec(out);
      expect(m, out).not.toBeNull();
      const was = '455666666569999', now = m![1] + m![2];
      const moved = [...now].filter((c, i) => c !== was[i]).length;
      expect(moved).toBeLessThanOrEqual(4);
      if (moved) changed++;
    }
    expect(changed).toBeGreaterThan(10);
    // base 10: digits stay 1–9, the number as long as it was
    for (let seed = 1; seed <= 40; seed++) {
      const out = mutateFormula('seq(n, 10, 8, 34565432) + 1', 0.8, mulberry32(seed), ['n']);
      expect(out, out).toMatch(/^seq\(n, 10, 8, [1-9]{8}\)/);
    }
  });

  it('a long melody packs far shorter, the odd steps patched', () => {
    // a line in pairs of steps (a few broken), long enough that pick is long
    const line = [2, 3, 4, 4, 4, 3, 4, 7, 7, 7, 6, 4, 2, 2, -1, 0, 0, 0, 2, 3, 4, 4, 4, 6, 7, 7, 6, 8, 9, 9, 8, 8, 4, 4, 0, 0, 3, 2, 3, 3, 4, 3, 4, 4, 1, 2, 1, 1];
    const steps = line.flatMap((d) => [d, d]);
    steps[81] = 5; // broken pairs
    steps[93] = 9;
    const scale = [0, 2, 4, 5, 7, 9, 11];
    const midi = (d: number) => 60 + 12 * Math.floor(d / 7) + scale[((d % 7) + 7) % 7];
    const notes = steps.map((d, i) => ({ beat: i / 4, end: i / 4 + 0.2, midi: midi(d), vel: 100 }));
    const file = { name: 'line', bpm: 100, tempoChanges: 1, timeSig: [4, 4] as [number, number], keySig: null, parts: [{ name: 'Lead', channel: 0, program: 0, notes }] };
    const opts = { ...IMPORT_DEFAULTS, feel: 'exact' as const, harmony: false };
    const plain = midiToFunctions(file, opts).channels[0].formulas.pitch;
    const packed = midiToFunctions(file, { ...opts, pack: true }).channels[0].formulas.pitch;
    expect(plain).toMatch(/^pick\(n,/);
    expect(packed).toMatch(/seq\(floor\(n \/ 2\), /);
    expect(packed).toMatch(/\(n % 96 == 81\)/);
    expect(packed.length).toBeLessThan(plain.length * 0.5);
    // step for step the same
    for (let n = 0; n < 192; n++) expect(compile(packed).fn({ n, h: 0 }), `step ${n}`).toBe(compile(plain).fn({ n, h: 0 }));
  });
});

describe('the song’s Length is the user’s', () => {
  it('no import changes it: MIDI (add or replace), kits (layer or replace), kit channels, presets', async () => {
    const { useStore } = await import('../state/store');
    const st = () => useStore.getState();
    const check = (what: string) => {
      const s = st().project.song;
      expect([s.lengthMode, s.lengthBeats], what).toEqual(['fixed', 64]);
      for (const t of st().project.tracks) expect(t.steps * t.stepBeats, `${what}: ${t.name}`).toBeCloseTo(64, 6);
    };
    st().resetProject();
    st().setSongLength(64);
    check('start');
    const r = midiToFunctions(parseMidi(kitMidi('afterhours')), { ...IMPORT_DEFAULTS, math: { terms: 'exact', glide: false } });
    st().plantImported(r.channels.map((c) => c.template), r.song, { layer: true, adoptSong: true, name: 'x' });
    check('MIDI added');
    st().plantImported(r.channels.map((c) => c.template), r.song, { layer: false, adoptSong: true, name: 'x' });
    check('MIDI replacing');
    st().addKit(KITS[0], true);
    check('kit layered');
    st().addKit(KITS[1], false);
    check('kit replacing');
    st().addKitTracks(KITS[2], [0, 1], true);
    check('kit channels with the kit’s song');
    st().addTrack('fib');
    check('a function preset');
  });

  it('groups and colours: every channel says what it plays and wears its part’s preview colour', () => {
    const file = parseMidi(kitMidi('sundaypocket'));
    const r = midiToFunctions(file, IMPORT_DEFAULTS);
    const role = (name: string) => r.channels.find((c) => c.template.name === name)!.role;
    expect([role('Kick'), role('Snare'), role('Hats')]).toEqual(['drums', 'drums', 'drums']);
    expect(role('Bass')).toBe('bass');
    expect(role('Rhodes')).toBe('chords');
    for (const c of r.channels) {
      expect(c.color, c.template.name).toBe(partColor(c.part));
      expect(c.template.color, c.template.name).toBe(c.color);
    }
    // a chosen stretch keeps each part's colour, even where earlier parts have no notes in it
    const later = midiToFunctions(file, { ...IMPORT_DEFAULTS, fromBeat: 8, toBeat: 12 });
    for (const c of later.channels) expect(c.color).toBe(partColor(c.part));
  });
});

