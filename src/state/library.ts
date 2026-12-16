import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { bigStorage } from './bigStorage';
import { KITS, uid, type Kit } from '../engine/presets';
import { SCALES, spellDegree } from '../engine/music';
import type { Block } from '../engine/graphEdit';
import { DRUMS, normalizeProject, TRACK_DEFAULTS, WAVEFORMS, type Project, type Slider, type Song, type Track, type Waveform } from '../engine/project';

/** The sound of a track, without its notes: reusable across tracks and projects. */
export interface Voice {
  id: string;
  name: string;
  waveform: Waveform;
  timbre: string;
  attack: number;
  release: number;
  /** the channel's changes to the voice's patch (filter, unison, sauce…) */
  synth?: Track['synth'];
  savedAt: number;
}

/**
 * A whole track saved as a reusable function: every node with its values and wires,
 * its sound and grid, and its own sliders.
 */
export interface SavedFunction {
  id: string;
  name: string;
  description: string;
  savedAt: number;
  track: Omit<Track, 'id' | 'name' | 'color' | 'muted' | 'solo'>;
  /** files from before tracks owned their sliders kept them here */
  sliders?: Slider[];
}

/** the file format for sharing functions */
export interface FunctionFile {
  kind: 'soundfunc-functions';
  version: 1;
  functions: SavedFunction[];
}

export function functionOf(track: Track, name: string): SavedFunction {
  const { id: _id, name: _name, color: _color, muted: _m, solo: _s, ...rest } = track;
  const graph = {
    nodes: track.graph.nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data: structuredClone(data) })),
    edges: track.graph.edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle })),
  };
  const sliders = track.sliders.map((sl) => ({ ...sl }));
  const kinds = new Set(graph.nodes.map((n) => n.type));
  return {
    id: uid('fn'),
    name,
    description: `${graph.nodes.length} nodes · ${[...kinds].filter((k) => k !== 'output' && k !== 'step').slice(0, 3).join(', ') || 'formula'}${sliders.length ? ` · ${sliders.length} slider${sliders.length > 1 ? 's' : ''}` : ''}`,
    savedAt: Date.now(),
    track: { ...rest, graph, sliders },
  };
}

/** read a functions file; throws a plain-language error for anything else */
export function readFunctionFile(text: string): SavedFunction[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t JSON');
  }
  const f = data as Partial<FunctionFile>;
  if (f.kind !== 'soundfunc-functions' || !Array.isArray(f.functions)) throw new Error('That file isn’t a SoundFunc functions file');
  return f.functions
    .filter((x) => x && typeof x.name === 'string' && x.track && Array.isArray(x.track.graph?.nodes))
    .map(({ sliders, ...x }) => ({ ...x, track: { ...TRACK_DEFAULTS, ...x.track, sliders: x.track.sliders ?? (Array.isArray(sliders) ? sliders : []) } }));
}

export const functionFile = (functions: SavedFunction[]): FunctionFile => ({ kind: 'soundfunc-functions', version: 1, functions });

/**
 * A rhythm kit you saved: every channel of a track (nodes, sliders, sound, grid) and the
 * song settings that make it groove: tempo, key, scale, harmony, length.
 */
export interface SavedKit {
  id: string;
  name: string;
  description: string;
  savedAt: number;
  song: Partial<Song>;
  tracks: Kit['tracks'];
}

/** the file format for sharing kits */
export interface KitFile {
  kind: 'soundfunc-kits';
  version: 1;
  kits: SavedKit[];
}

export function kitOf(project: Project, name: string): SavedKit {
  const { song } = project;
  const tracks = project.tracks.map((t) => {
    const { id: _id, color: _color, muted: _m, solo: _s, ...rest } = t;
    return {
      ...rest,
      graph: {
        nodes: t.graph.nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data: structuredClone(data) })),
        edges: t.graph.edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle })),
      },
      sliders: t.sliders.map((sl) => ({ ...sl })),
    };
  });
  const scale = (SCALES[song.scale] ?? SCALES.major).label;
  return {
    id: uid('kit'),
    name,
    description: `${tracks.length} channel${tracks.length === 1 ? '' : 's'} · ${song.bpm} bpm · ${spellDegree(0, song.root, song.scale)} ${scale}: ${tracks.map((t) => t.name).join(', ')}`,
    savedAt: Date.now(),
    song: { bpm: song.bpm, root: song.root, scale: song.scale, harmony: song.harmony, lengthMode: song.lengthMode, lengthBeats: song.lengthBeats, repeat: song.repeat, pitchRange: { ...song.pitchRange } },
    tracks,
  };
}

/** a saved kit as the kit picker plants it */
export const asKit = (k: SavedKit): Kit => ({ id: `mine:${k.id}`, name: k.name, description: k.description, group: 'mine', song: k.song, tracks: k.tracks });

/** read a kits file; throws a plain-language error for anything else */
export function readKitFile(text: string): SavedKit[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t JSON');
  }
  const f = data as Partial<KitFile>;
  if (f.kind !== 'soundfunc-kits' || !Array.isArray(f.kits)) throw new Error('That file isn’t a SoundFunc kits file');
  return f.kits
    .filter((k) => k && typeof k.name === 'string' && Array.isArray(k.tracks) && k.tracks.every((t) => t && Array.isArray(t.graph?.nodes)))
    .map((k) => ({ ...k, id: k.id || uid('kit'), description: k.description ?? '', savedAt: k.savedAt ?? Date.now(), song: k.song ?? {}, tracks: k.tracks.map((t) => ({ ...TRACK_DEFAULTS, ...t, sliders: t.sliders ?? [] })) }));
}

export const kitFile = (kits: SavedKit[]): KitFile => ({ kind: 'soundfunc-kits', version: 1, kits });

/** any kit — yours or a built-in one — as it goes into a kits file */
export const savedKitOf = (k: Kit): SavedKit => ({
  id: k.id.startsWith('mine:') ? k.id.slice(5) : uid('kit'),
  name: k.name,
  description: k.description,
  savedAt: Date.now(),
  song: { ...k.song },
  tracks: structuredClone(k.tracks),
});

/** a channel as it is carried between projects: everything but where it sat in its old one */
export type ChannelTemplate = Omit<Track, 'id' | 'name' | 'color' | 'muted' | 'solo' | 'group'>;

/**
 * A channel in the bag: copied out of one project (or kit) to plant in another. Channels copied
 * together share a `batch` and plant together; a group they were in comes along by name.
 */
export interface BagChannel {
  id: string;
  name: string;
  color: string;
  savedAt: number;
  batch: string;
  groupName?: string;
  /** the project it was copied from */
  from: string;
  track: ChannelTemplate;
}

/** a channel's template, tidied like a saved function's */
export function templateOf(t: Track): ChannelTemplate {
  const { id: _id, name: _name, color: _color, muted: _m, solo: _s, group: _g, ...rest } = t;
  return {
    ...rest,
    graph: {
      nodes: t.graph.nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data: structuredClone(data) })),
      edges: t.graph.edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle })),
    },
    sliders: t.sliders.map((sl) => ({ ...sl })),
  };
}

/** the same channel? (same name and content: copying it again only brings it to the top) */
const bagKey = (c: Pick<BagChannel, 'name' | 'track'>) => `${c.name}\u0000${JSON.stringify(c.track)}`;

export interface SavedProject {
  id: string;
  name: string;
  savedAt: number;
  project: Project;
}

/**
 * The project without editor-only state (which node is selected, measured sizes…),
 * so saving stays small and selecting a node doesn't count as an unsaved change.
 */
export function cleanProject(p: Project): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) => ({
      ...t,
      solo: false,
      graph: {
        nodes: t.graph.nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data })),
        edges: t.graph.edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle })),
      },
    })),
  };
}

/** Comparable fingerprint of a project's content. */
export const projectKey = (p: Project) => JSON.stringify(cleanProject(p));

export function voiceOf(track: Track, name: string): Voice {
  return { id: uid('voice'), name, waveform: track.waveform, timbre: track.timbre, attack: track.attack, release: track.release, synth: track.synth ? { ...track.synth } : undefined, savedAt: Date.now() };
}

/** Does this track currently sound like this voice? */
export const wearsVoice = (t: Track, v: Voice) =>
  t.waveform === v.waveform &&
  (v.waveform !== 'custom' || t.timbre === v.timbre) &&
  Math.abs(t.attack - v.attack) < 1e-6 &&
  Math.abs(t.release - v.release) < 1e-6 &&
  JSON.stringify(t.synth ?? {}) === JSON.stringify(v.synth ?? {});

/** the file format for sharing voices (sounds): one voice, or every one */
export interface VoiceFile {
  kind: 'soundfunc-voices';
  version: 1;
  voices: Voice[];
}

export const voiceFile = (voices: Voice[]): VoiceFile => ({ kind: 'soundfunc-voices', version: 1, voices });

const isWaveform = (w: unknown): w is Waveform => typeof w === 'string' && (w in WAVEFORMS || w in DRUMS);
const num = (v: unknown, fallback: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** read a voices file; throws a plain-language error for anything else */
export function readVoiceFile(text: string): Voice[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t JSON');
  }
  const f = data as Partial<VoiceFile>;
  if (f.kind !== 'soundfunc-voices' || !Array.isArray(f.voices)) throw new Error('That file isn’t a SoundFunc voices file');
  return f.voices
    .filter((v) => v && typeof v.name === 'string' && v.name.trim() && isWaveform(v.waveform))
    .map((v) => ({
      id: uid('voice'),
      name: v.name.trim(),
      waveform: v.waveform,
      timbre: typeof v.timbre === 'string' && v.timbre.trim() ? v.timbre : TRACK_DEFAULTS.timbre,
      attack: num(v.attack, TRACK_DEFAULTS.attack, 0, 10),
      release: num(v.release, TRACK_DEFAULTS.release, 0, 20),
      synth: v.synth && typeof v.synth === 'object' && !Array.isArray(v.synth) ? { ...v.synth } : undefined,
      savedAt: typeof v.savedAt === 'number' ? v.savedAt : Date.now(),
    }));
}

interface Library {
  voices: Voice[];
  projects: SavedProject[];
  blocks: Block[];
  functions: SavedFunction[];
  kits: SavedKit[];
  /** starred kits, by the id the picker knows them by (`mine:…` for yours, the built-in id otherwise) */
  favKits: string[];
  /** built-in kits taken out of the list (they can't be deleted; Show them again brings them back) */
  hiddenKits: string[];
  /** how the picker lists kits: each group newest first, or the starred ones first in a group of their own */
  kitSort: 'newest' | 'favorites';
  /** saving under an existing name replaces it */
  saveKit: (kit: SavedKit) => void;
  deleteKit: (id: string) => void;
  toggleFavKit: (pickerId: string) => void;
  /** take a kit out of the list: delete yours, hide a built-in one */
  removeKit: (pickerId: string) => void;
  /** every kit not starred out of the list; returns how many, and a way to bring them back */
  removeUnstarredKits: () => { count: number; restore: () => void };
  showHiddenKits: () => void;
  setKitSort: (sort: 'newest' | 'favorites') => void;
  /** add kits from a file; names that already exist get a number; returns how many */
  importKits: (kits: SavedKit[]) => number;
  /** the channel bag, newest first */
  bag: BagChannel[];
  /** copy channels into the bag (as one batch); returns how many */
  bagChannels: (tracks: Track[], groups: { id: string; name: string }[], from: string) => number;
  /** take channels out of the bag; returns a way to put them back */
  removeFromBag: (ids: string[]) => () => void;
  /** empty the bag; returns a way to fill it again */
  clearBag: () => () => void;
  saveFunction: (fn: SavedFunction) => void;
  deleteFunction: (id: string) => void;
  /** add functions from a file; names that already exist get a number; returns how many */
  importFunctions: (fns: SavedFunction[]) => number;
  saveBlock: (block: Block) => void;
  deleteBlock: (id: string) => void;
  saveVoice: (voice: Voice) => void;
  deleteVoice: (id: string) => void;
  /** add voices from a file; names that already exist get a number; returns how many */
  importVoices: (voices: Voice[]) => number;
  /** save (or overwrite, when `id` is given) a project; returns its id */
  saveProject: (project: Project, id?: string | null) => string;
  deleteProject: (id: string) => void;
}

export const useLibrary = create<Library>()(
  persist(
    (set, get) => ({
      voices: [],
      projects: [],
      blocks: [],
      functions: [],
      kits: [],
      favKits: [],
      hiddenKits: [],
      kitSort: 'newest',
      saveKit: (kit) => set((s) => ({ kits: [...s.kits.filter((k) => k.name !== kit.name), kit] })),
      deleteKit: (id) => set((s) => ({ kits: s.kits.filter((k) => k.id !== id), favKits: s.favKits.filter((f) => f !== `mine:${id}`) })),
      toggleFavKit: (pickerId) => set((s) => ({ favKits: s.favKits.includes(pickerId) ? s.favKits.filter((f) => f !== pickerId) : [...s.favKits, pickerId] })),
      removeKit: (pickerId) =>
        pickerId.startsWith('mine:')
          ? get().deleteKit(pickerId.slice(5))
          : set((s) => ({ hiddenKits: s.hiddenKits.includes(pickerId) ? s.hiddenKits : [...s.hiddenKits, pickerId], favKits: s.favKits.filter((f) => f !== pickerId) })),
      removeUnstarredKits: () => {
        const { kits, hiddenKits, favKits } = get();
        const fav = new Set(favKits);
        const keep = kits.filter((k) => fav.has(`mine:${k.id}`));
        const hide = KITS.filter((k) => !fav.has(k.id) && !hiddenKits.includes(k.id)).map((k) => k.id);
        set({ kits: keep, hiddenKits: [...hiddenKits, ...hide] });
        return { count: kits.length - keep.length + hide.length, restore: () => set({ kits, hiddenKits }) };
      },
      showHiddenKits: () => set({ hiddenKits: [] }),
      setKitSort: (kitSort) => set({ kitSort }),
      importKits: (kits) => {
        const taken = new Set(get().kits.map((k) => k.name));
        const now = Date.now();
        const added = kits.map((k, at) => {
          let name = k.name, i = 2;
          while (taken.has(name)) name = `${k.name} ${i++}`;
          taken.add(name);
          // it joins My kits now — newest first puts it at the top, whatever date the file carries
          return { ...k, id: uid('kit'), name, savedAt: now + at };
        });
        set((s) => ({ kits: [...s.kits, ...added] }));
        return added.length;
      },
      bag: [],
      bagChannels: (tracks, groups, from) => {
        if (!tracks.length) return 0;
        const batch = uid('batch');
        const now = Date.now();
        const added: BagChannel[] = tracks.map((t, i) => ({
          id: uid('bag'),
          name: t.name,
          color: t.color,
          // in the list's order, newest first: the first copied channel at the top of its batch
          savedAt: now + tracks.length - i,
          batch,
          groupName: groups.find((g) => g.id === t.group)?.name,
          from,
          track: templateOf(t),
        }));
        const again = new Set(added.map(bagKey));
        set((s) => ({ bag: [...added, ...s.bag.filter((c) => !again.has(bagKey(c)))] }));
        return added.length;
      },
      removeFromBag: (ids) => {
        const before = get().bag;
        set({ bag: before.filter((c) => !ids.includes(c.id)) });
        return () => set((s) => ({ bag: [...before.filter((c) => ids.includes(c.id) && !s.bag.some((x) => x.id === c.id)), ...s.bag].sort((a, b) => b.savedAt - a.savedAt) }));
      },
      clearBag: () => {
        const before = get().bag;
        set({ bag: [] });
        return () => set((s) => ({ bag: [...s.bag, ...before.filter((c) => !s.bag.some((x) => x.id === c.id))].sort((a, b) => b.savedAt - a.savedAt) }));
      },
      // saving under an existing name replaces it
      saveFunction: (fn) => set((s) => ({ functions: [...s.functions.filter((f) => f.name !== fn.name), fn] })),
      deleteFunction: (id) => set((s) => ({ functions: s.functions.filter((f) => f.id !== id) })),
      importFunctions: (fns) => {
        const taken = new Set(get().functions.map((f) => f.name));
        const now = Date.now();
        const added = fns.map((f, i) => {
          let name = f.name, n = 2;
          while (taken.has(name)) name = `${f.name} ${n++}`;
          taken.add(name);
          // it joins My functions now — "newest first" puts it at the top, whatever date the file carries
          return { ...f, id: uid('fn'), name, savedAt: now + i };
        });
        set((s) => ({ functions: [...s.functions, ...added] }));
        return added.length;
      },
      saveBlock: (block) => set((s) => ({ blocks: [...s.blocks.filter((b) => b.name !== block.name), block] })),
      deleteBlock: (id) => set((s) => ({ blocks: s.blocks.filter((b) => b.id !== id) })),
      saveVoice: (voice) => set((s) => ({ voices: [...s.voices.filter((v) => v.name !== voice.name), voice] })),
      deleteVoice: (id) => set((s) => ({ voices: s.voices.filter((v) => v.id !== id) })),
      importVoices: (voices) => {
        const taken = new Set(get().voices.map((v) => v.name));
        const added = voices.map((v) => {
          let name = v.name, i = 2;
          while (taken.has(name)) name = `${v.name} ${i++}`;
          taken.add(name);
          return { ...v, id: uid('voice'), name };
        });
        set((s) => ({ voices: [...s.voices, ...added] }));
        return added.length;
      },
      saveProject: (project, id) => {
        const existing = id ? get().projects.find((p) => p.id === id) : undefined;
        const entry: SavedProject = { id: existing?.id ?? uid('garden'), name: project.name || 'Untitled', savedAt: Date.now(), project: cleanProject(project) };
        set((s) => ({ projects: [entry, ...s.projects.filter((p) => p.id !== entry.id)] }));
        return entry.id;
      },
      deleteProject: (id) => set((s) => ({ projects: s.projects.filter((p) => p.id !== id) })),
    }),
    {
      name: 'soundfunc-library',
      storage: createJSONStorage(() => bigStorage),
      version: 1,
      merge: (persisted, current) => {
        const p = persisted as Partial<Library> | undefined;
        return {
          ...current,
          voices: p?.voices ?? [],
          blocks: p?.blocks ?? [],
          kits: p?.kits ?? [],
          favKits: p?.favKits ?? [],
          hiddenKits: p?.hiddenKits ?? [],
          kitSort: p?.kitSort === 'favorites' ? 'favorites' : 'newest',
          bag: (p?.bag ?? []).filter((c) => c?.track && Array.isArray(c.track.graph?.nodes)).map((c) => ({ ...c, track: { ...TRACK_DEFAULTS, ...c.track, sliders: c.track.sliders ?? [] } })),
          functions: (p?.functions ?? []).map(({ sliders, ...f }) => ({ ...f, track: { ...TRACK_DEFAULTS, ...f.track, sliders: f.track.sliders ?? sliders ?? [] } })),
          projects: (p?.projects ?? []).map((sp) => ({ ...sp, project: normalizeProject(sp.project) })),
        };
      },
    },
  ),
);
