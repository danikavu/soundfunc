import { useMemo } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { bigStorage } from './bigStorage';
import type { GEdge, GNode, Graph, NodeData } from '../engine/graph';
import type { EditResult } from '../engine/graphEdit';
import { applyGrid, gridOf, type Grid } from '../engine/steps';
import type { BagChannel, SavedFunction } from './library';
import { defaultProject, KITS, pickColor, PRESETS, trackFromPreset, trackFromTemplate, uid, type Kit } from '../engine/presets';
import { mutateHarmony } from '../engine/mutate';
import { runJobs } from '../engine/mutatePool';
import { blockFromSelection, deleteInputPath, insertBlock, lockedPathsBlock, pasteLockedPaths, type Block } from '../engine/graphEdit';
import { formulaNames, isDrum, kitPrint, normalizeProject, songGridLength, tidyGroups, type Group, type Project, type Slider, type Song, type Track } from '../engine/project';
import { CONSTANTS, FUNCTIONS, renameVariable } from '../engine/expr';
import { ctxVars, lockedInputs } from '../engine/graph';

const HISTORY_LIMIT = 80;

export interface NodeClip {
  block: Block;
  sliders: Slider[];
  /** the track it was copied from */
  from: string;
  /** copied from Note Out: the locked inputs whose paths these are — pasting replaces those inputs and locks them */
  locks?: string[];
}

export type TrackEdit = Partial<Track> | ((t: Track) => Partial<Track>);

interface State {
  project: Project;
  selectedTrackId: string | null;
  /** the saved garden this project came from (null = never saved) */
  currentProjectId: string | null;
  setCurrentProjectId: (id: string | null) => void;
  /** saving: the planted kit's "edited" mark now measures from what was saved (no undo step) */
  markKitSaved: () => void;
  theme: 'light' | 'dark';
  playing: boolean;
  /** the "function in full" sheet */
  showFunction: boolean;
  setShowFunction: (open: boolean) => void;
  /** randomizer dial: 0 harmonious → 1 experimental */
  chaos: number;
  /** Mutate changes formulas' shape (new terms, functions, picks let go), not only their numbers */
  morph: boolean;
  past: Project[];
  future: Project[];

  setProjectName: (name: string) => void;
  setSong: (patch: Partial<Song>, record?: boolean) => void;
  updateTrack: (id: string, patch: Partial<Track>, record?: boolean) => void;
  /** give channels their own colours, in one undo step */
  setColors: (colors: Record<string, string>, record?: boolean) => void;
  selectTrack: (id: string) => void;
  /** the channels selected together (see pickedIds; empty = just the selected one) */
  picked: string[];
  /** add a channel to the selection or take it out, or select every channel from the selected one to it */
  pickTrack: (id: string, how: 'toggle' | 'range') => void;
  setPicked: (ids: string[]) => void;
  /** change several channels at once (one undo step) — the same for all, or worked out for each */
  editTracks: (ids: string[], edit: TrackEdit, record?: boolean) => void;
  /** change every selected channel — with `alike`, only those of the selected one's kind (drum or melodic) */
  editPicked: (edit: TrackEdit, opts?: { record?: boolean; alike?: boolean }) => void;
  /** move channels, keeping their order, to before the channel at index `to` (the count = the end) — into a group, or out of any (null) */
  moveTracks: (ids: string[], to: number, group?: string | null) => void;
  /** a new group of these channels, where the first of them is; returns its id */
  groupTracks: (ids: string[]) => string | null;
  /** its channels stay, loose */
  ungroup: (groupId: string) => void;
  updateGroup: (groupId: string, patch: Partial<Group>) => void;
  duplicateTracks: (ids: string[]) => void;
  removeTracks: (ids: string[]) => void;
  addTrack: (presetId: string) => void;
  /** add a ready-made track (e.g. an imported function) and select it */
  plantTrack: (track: Track) => void;
  /** plant a saved function: its track, with its own sliders */
  plantFunction: (fn: SavedFunction) => void;
  /**
   * plant channels from the bag: before channel `at` (the end when left out), into `group` (an existing
   * one) — or, when two or more came from the same group, in a new group of that name. Returns their ids.
   */
  plantChannels: (channels: BagChannel[], at?: number, group?: string | null) => string[];
  /** run a structural edit (explode, collapse, insert…) on a track's graph; returns an error message or null */
  applyGraphEdit: (trackId: string, edit: (g: Graph) => EditResult) => string | null;
  /** a node being listened to on its own (not saved) */
  audition: { trackId: string; nodeId: string } | null;
  setAudition: (a: { trackId: string; nodeId: string } | null) => void;
  /** add a slider to a track for `value`; returns its name */
  addSlider: (trackId: string, value: number, name?: string) => string;
  updateSlider: (trackId: string, name: string, patch: Partial<Slider>) => void;
  /** rename everywhere the track uses it; false if the name is taken or invalid */
  renameSlider: (trackId: string, from: string, to: string) => boolean;
  /** remove, writing its current value back into the track's formulas */
  removeSlider: (trackId: string, name: string) => void;
  /** the "paste a function" sheet */
  showImport: boolean;
  setShowImport: (open: boolean) => void;
  /** the video studio: record the visuals, the functions and the sound for socials */
  showVideo: boolean;
  setShowVideo: (open: boolean) => void;
  /**
   * While the video studio is open, a channel's M fades it instead of muting it (out at once, back
   * in on the next loop): the channels faded out, the ones waiting to come in, and the fade itself.
   */
  liveFades: { down: string[]; cued: string[]; toggle: (id: string) => void; toggleMany: (ids: string[]) => void } | null;
  setLiveFades: (f: State['liveFades']) => void;
  /** plant a multi-track kit (and its tempo/key); replaces the current tracks unless layering */
  /** a kit by id (built in), or the kit itself (a saved one) */
  addKit: (kit: string | Kit, layer?: boolean) => void;
  /**
   * plant channels read from a file (MIDI): never re-gridded — the song is fixed only when every
   * channel is the same allowed length, otherwise free, so each loops on its own as it was found
   */
  /** `group`: the channels come in as one group, named after the file */
  plantImported: (channels: (Partial<Track> & { name: string; graph: Graph })[], song: Partial<Song>, opts: { layer: boolean; adoptSong: boolean; name: string; group?: boolean }) => void;
  /** add some of a kit's tracks (e.g. just its drums) to the current garden */
  addKitTracks: (kit: string | Kit, trackIndexes: number[], adoptSong?: boolean) => void;
  duplicateTrack: (id: string) => void;
  /** mute / solo every track at once (one undo step) */
  setAllTracks: (flag: 'muted' | 'solo' | 'locked', on: boolean) => void;
  /** change every melodic channel at once — glide, snap to scale… (drums have neither); one undo step */
  patchMelodic: (patch: Partial<Pick<Track, 'playMode' | 'quantize' | 'magnet'>>) => void;
  /** copied nodes (with their wires and the sliders they read), ready to paste into any track */
  clipboard: NodeClip | null;
  /** copy nodes of a track; returns how many */
  copyNodes: (trackId: string, ids: string[]) => number;
  /** paste the clipboard into a track; returns how many nodes landed, or an error */
  pasteNodes: (trackId: string, at?: { x: number; y: number }) => number | string;
  /** clear Note Out inputs: their wires and every node only they use; returns how many nodes went */
  deleteInputPaths: (trackId: string, inputs: string[]) => number;
  /** copy Note Out's locked inputs with every node feeding them; returns what was copied, for a toast */
  copyLocks: (trackId: string) => string;
  /** paste copied locked inputs into a track's Note Out, replacing what fed them; returns a toast */
  pasteLocks: (trackId: string) => string;
  /** mutate one node by the randomizer dial; false if nothing changed */
  /** resolves true when the node changed (worked out off the main thread) */
  mutateNode: (trackId: string, nodeId: string) => Promise<boolean>;
  removeTrack: (id: string) => void;
  /** give every track the same step length (one undo step) */
  setStepBeatsAll: (stepBeats: number) => void;
  /** change a track's steps or step length — with a fixed song length, the track still fills it exactly */
  setGrid: (trackId: string | string[], patch: Partial<Grid>) => void;
  /** the song's length (every track fills it) or 'free' (each track loops on its own) */
  setSongLength: (length: number | 'free') => void;
  /** remove every track at once (one undo step) */
  clearTracks: () => void;
  setGraph: (trackId: string, nodes: GNode[], edges: GEdge[], record?: boolean) => void;
  updateNodeData: (trackId: string, nodeId: string, patch: NodeData) => void;
  /** lock / unlock nodes against the randomizer (one undo step) */
  setLocked: (trackId: string, nodeIds: string[] | 'all', locked: boolean) => void;
  /** lock one Note Out input: every node wired into it, however deep, is left alone by Mutate */
  setInputLocked: (trackId: string, input: string, locked: boolean) => void;
  /** lock (or free) these Note Out inputs on every channel at once — one undo step */
  setInputLockedAll: (inputs: string[], locked: boolean) => void;
  loadProject: (p: Project, savedId?: string | null) => void;
  resetProject: () => void;
  toggleTheme: () => void;
  setPlaying: (on: boolean) => void;
  setChaos: (chaos: number) => void;
  setMorph: (morph: boolean) => void;
  /** mutate the selected track (or tracks), or every track plus the harmony; one undo step */
  mutate: (scope: 'track' | 'garden') => Promise<{ tracks: number; tried: number; locked: number }>;
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
}

/** Mutate's Safe ↔ Wild, where it starts (and where a double-click puts it back) */
export const DEFAULT_CHAOS = 0.3;

/** mutations run one after another, each from the project as the one before left it (holding R stacks them up) */
let mutating: Promise<unknown> = Promise.resolve();
function queued<T>(job: () => Promise<T>): Promise<T> {
  const run = mutating.then(job, job);
  mutating = run.catch(() => undefined);
  return run;
}

export const useStore = create<State>()(
  persist(
    (set, get) => {
      /** apply a project change, optionally recording an undo step */
      const commit = (fn: (p: Project) => Project, record = true) =>
        set((s) => ({
          project: tidyGroups(fn(s.project)),
          ...(record ? { past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [] } : {}),
        }));
      const mapTrack = (id: string, fn: (t: Track) => Track) => (p: Project) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === id ? fn(t) : t)),
      });

      return {
        project: defaultProject(),
        selectedTrackId: null,
        currentProjectId: null,
        setCurrentProjectId: (currentProjectId) => set({ currentProjectId }),
        markKitSaved: () => {
          const p = get().project;
          if (!p.kit) return;
          const print = kitPrint(p);
          if (print !== p.kit.print) set({ project: { ...p, kit: { ...p.kit, print } } });
        },
        theme: 'light',
        playing: false,
        chaos: DEFAULT_CHAOS,
        morph: false,
        showFunction: false,
        setShowFunction: (showFunction) => set({ showFunction }),
        past: [],
        future: [],

        setProjectName: (name) => commit((p) => ({ ...p, name }), false),
        setSong: (patch, record = true) => commit((p) => ({ ...p, song: { ...p.song, ...patch } }), record),
        updateTrack: (id, patch, record = true) => commit(mapTrack(id, (t) => ({ ...t, ...patch })), record),
        setColors: (colors, record = true) => commit((p) => ({ ...p, tracks: p.tracks.map((t) => (colors[t.id] ? { ...t, color: colors[t.id] } : t)) }), record),
        selectTrack: (id) => set({ selectedTrackId: id, picked: [] }),
        picked: [],
        pickTrack: (id, how) => {
          const s = get();
          const tracks = s.project.tracks;
          const now = pickedIds(s);
          const main = primaryOf(s)?.id ?? id;
          if (how === 'range') {
            const a = tracks.findIndex((t) => t.id === main), b = tracks.findIndex((t) => t.id === id);
            return set({ selectedTrackId: main, picked: tracks.slice(Math.min(a, b), Math.max(a, b) + 1).map((t) => t.id) });
          }
          if (!now.includes(id)) return set({ selectedTrackId: id, picked: [...now, id] });
          const left = now.filter((x) => x !== id);
          if (left.length) set({ selectedTrackId: id === main ? left[left.length - 1] : main, picked: left });
        },
        setPicked: (picked) => set((s) => ({ picked, selectedTrackId: picked.length && !picked.includes(s.selectedTrackId ?? '') ? picked[0] : s.selectedTrackId })),
        editTracks: (ids, edit, record = true) =>
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => (ids.includes(t.id) ? { ...t, ...(typeof edit === 'function' ? edit(t) : edit) } : t)) }), record),
        editPicked: (edit, { record = true, alike = false } = {}) => {
          const s = get();
          const main = primaryOf(s);
          if (!main) return;
          const ids = pickedIds(s);
          get().editTracks(alike ? s.project.tracks.filter((t) => ids.includes(t.id) && isDrum(t.waveform) === isDrum(main.waveform)).map((t) => t.id) : ids, edit, record);
        },
        moveTracks: (ids, to, group) => {
          const p0 = get().project;
          const joined = group === undefined ? p0.tracks : p0.tracks.map((t) => (ids.includes(t.id) && (t.group ?? null) !== group ? { ...t, group: group ?? undefined } : t));
          const next = tidyGroups({ ...p0, tracks: movedTo(joined, ids, to) });
          if (next.tracks.some((t, i) => t !== p0.tracks[i]) || next.tracks.length !== p0.tracks.length || (next.groups?.length ?? 0) !== (p0.groups?.length ?? 0)) commit(() => next);
        },
        groupTracks: (ids) => {
          const p0 = get().project;
          if (!ids.length) return null;
          const taken = new Set((p0.groups ?? []).map((g) => g.name));
          let n = 1;
          while (taken.has(`Group ${n}`)) n++;
          const g: Group = { id: uid('group'), name: `Group ${n}` };
          const at = p0.tracks.findIndex((t) => ids.includes(t.id));
          commit((p) => ({ ...p, groups: [...(p.groups ?? []), g], tracks: movedTo(p.tracks.map((t) => (ids.includes(t.id) ? { ...t, group: g.id } : t)), ids, at) }));
          return g.id;
        },
        ungroup: (id) => commit((p) => ({ ...p, groups: (p.groups ?? []).filter((g) => g.id !== id), tracks: p.tracks.map((t) => (t.group === id ? { ...t, group: undefined } : t)) })),
        updateGroup: (id, patch) => commit((p) => ({ ...p, groups: (p.groups ?? []).map((g) => (g.id === id ? { ...g, ...patch } : g)) }), !('collapsed' in patch)),
        duplicateTracks: (ids) => {
          const { tracks } = get().project;
          const names = tracks.map((t) => t.name), colours = tracks.map((t) => t.color);
          const copies = tracks
            .filter((t) => ids.includes(t.id))
            .map((src): Track => {
              const copy = { ...structuredClone(src), id: uid('track'), name: copyName(src.name, names), color: pickColor(colours), solo: false };
              names.push(copy.name);
              colours.push(copy.color);
              return copy;
            });
          if (!copies.length) return;
          const last = tracks.reduce((n, t, i) => (ids.includes(t.id) ? i : n), 0);
          commit((p) => ({ ...p, tracks: [...p.tracks.slice(0, last + 1), ...copies, ...p.tracks.slice(last + 1)] }));
          set({ selectedTrackId: copies[0].id, picked: copies.map((t) => t.id) });
        },
        removeTracks: (ids) => {
          const { tracks } = get().project;
          const first = tracks.findIndex((t) => ids.includes(t.id));
          if (first < 0) return;
          commit((p) => ({ ...p, tracks: p.tracks.filter((t) => !ids.includes(t.id)) }));
          const left = get().project.tracks;
          if (!left.some((t) => t.id === get().selectedTrackId)) set({ selectedTrackId: left[Math.min(first, left.length - 1)]?.id ?? null });
          set({ picked: [] });
        },
        addTrack: (presetId) => {
          const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];
          const made = trackFromPreset(preset, get().project.tracks.length);
          const track = fitToSong({ ...made, color: pickColor(colorsIn(get().project)) }, get().project.song);
          commit((p) => ({ ...p, tracks: [...p.tracks, track] }));
          set({ selectedTrackId: track.id });
        },
        plantImported: (channels, fileSong, { layer, adoptSong, name, group }) => {
          const start = layer ? get().project.tracks.length : 0;
          // channels that bring a colour (the MIDI preview's) keep it; the rest get a fresh one
          const fresh = withNewColors(
            channels.map((t, i) => trackFromTemplate(t, t.name, start + i)),
            layer ? colorsIn(get().project) : [],
          );
          const tracks = fresh.map((t, i) => (channels[i].color ? { ...t, color: channels[i].color! } : t));
          const cur = get().project.song;
          // the song's Length is yours: an import never changes it — the channels fit into it
          const song: Song = { ...cur, ...withoutLength(adoptSong || !layer ? fileSong : {}), ...lengthOf(cur) };
          const fitted = tracks.map((t) => fitToSong(t, song));
          // as a group: one new group named after the file (another name if a group already has it)
          const kept = layer ? (get().project.groups ?? []) : [];
          let g: Group | null = null;
          if (group && fitted.length) {
            const taken = new Set(kept.map((x) => x.name));
            const base = name.trim() || 'Imported';
            let label = base;
            for (let n = 2; taken.has(label); n++) label = `${base} ${n}`;
            g = { id: uid('group'), name: label };
          }
          const placed = g ? fitted.map((t) => ({ ...t, group: g!.id })) : fitted;
          commit((p) => ({
            ...p,
            name: layer ? p.name : name,
            song,
            tracks: layer ? [...p.tracks, ...placed] : placed,
            groups: g ? [...kept, g] : layer ? p.groups : [],
            // a file in the kit's place: the track is no longer that kit
            kit: layer ? p.kit : undefined,
          }));
          if (!layer) set({ currentProjectId: null });
          set({ selectedTrackId: tracks[0]?.id ?? get().selectedTrackId });
        },
        addKit: (which, layer = false) => {
          const kit = typeof which === 'string' ? KITS.find((k) => k.id === which) : which;
          if (!kit) return;
          const start = layer ? get().project.tracks.length : 0;
          const tracks = withNewColors(
            kit.tracks.map((t, i) => trackFromTemplate(t, t.name, start + i)),
            layer ? colorsIn(get().project) : [],
          );
          const cur = get().project.song;
          // the song's Length is yours: a kit never changes it — its channels fit into it
          const song: Song = { ...cur, ...withoutLength(kit.song ?? {}), ...lengthOf(cur) };
          const fitted = tracks.map((t) => fitToSong(t, song));
          commit((p) => {
            if (layer) return { ...p, song, tracks: [...p.tracks, ...fitted] };
            // a kit that replaces the garden starts a new one — unnamed, like any other — and remembers
            // which kit it is, as planted (so the kit can be named, flipped and shown as edited)
            const next = { ...p, name: 'Untitled', song, tracks: fitted };
            return { ...next, kit: { id: kit.id, name: kit.name, print: kitPrint(next) } };
          });
          if (!layer) set({ currentProjectId: null });
          set({ selectedTrackId: tracks[0]?.id ?? null });
        },
        plantTrack: (planted) => {
          const track = { ...planted, color: pickColor(colorsIn(get().project)) };
          commit((p) => ({ ...p, tracks: [...p.tracks, fitToSong(track, p.song)] }));
          set({ selectedTrackId: track.id });
        },
        applyGraphEdit: (trackId, edit) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return 'No channel';
          const r = edit(t.graph);
          if ('error' in r) return r.error;
          commit(mapTrack(trackId, (x) => ({ ...x, graph: r.graph })));
          // let the editor bring the new nodes into view
          window.dispatchEvent(new CustomEvent('sf-fit'));
          return null;
        },
        audition: null,
        setAudition: (audition) => set({ audition }),
        addSlider: (trackId, value, name) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return '';
          const taken = new Set(t.sliders.map((s) => s.name));
          let n = name;
          for (let i = 1; !n || !validSliderName(n) || taken.has(n); i++) n = `s${i}`;
          const span = Math.max(1, Math.abs(value) * 2);
          const slider: Slider = value >= 0 && value <= 1 ? { name: n, value, min: 0, max: 1, initial: value } : { name: n, value, min: Math.min(0, value - span), max: value + span, initial: value };
          commit(mapTrack(trackId, (x) => ({ ...x, sliders: [...x.sliders, slider] })));
          return n;
        },
        updateSlider: (trackId, name, patch) =>
          commit(mapTrack(trackId, (x) => ({ ...x, sliders: x.sliders.map((s) => (s.name === name ? { ...s, ...patch } : s)) })), false),
        renameSlider: (trackId, from, to) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return false;
          if (from === to) return true;
          if (!validSliderName(to) || t.sliders.some((s) => s.name === to)) return false;
          commit(mapTrack(trackId, (x) => rewriteFormulas({ ...x, sliders: x.sliders.map((s) => (s.name === from ? { ...s, name: to } : s)) }, (f) => renameVariable(f, from, to))));
          return true;
        },
        removeSlider: (trackId, name) => {
          const s = get().project.tracks.find((x) => x.id === trackId)?.sliders.find((x) => x.name === name);
          if (!s) return;
          const literal = s.value < 0 ? `(${s.value})` : String(s.value);
          commit(mapTrack(trackId, (x) => rewriteFormulas({ ...x, sliders: x.sliders.filter((y) => y.name !== name) }, (f) => renameVariable(f, name, literal))));
        },
        plantFunction: (fn) => {
          const { project } = get();
          const track = fitToSong({ ...trackFromTemplate(structuredClone(fn.track), fn.name, project.tracks.length), color: pickColor(colorsIn(project)) }, project.song);
          commit((p) => ({ ...p, tracks: [...p.tracks, track] }));
          set({ selectedTrackId: track.id });
        },
        plantChannels: (channels, at, group) => {
          const p0 = get().project;
          if (!channels.length) return [];
          const used = colorsIn(p0);
          // a group they shared comes along — when there are at least two of them to fill it
          const groups: Group[] = [];
          const newGroup = new Map<string, string>();
          if (!group) {
            const taken = new Set((p0.groups ?? []).map((g) => g.name));
            const count = new Map<string, number>();
            for (const c of channels) if (c.groupName) count.set(c.groupName, (count.get(c.groupName) ?? 0) + 1);
            for (const [name, n] of count) {
              if (n < 2) continue;
              let label = name;
              for (let i = 2; taken.has(label); i++) label = `${name} ${i}`;
              taken.add(label);
              const g: Group = { id: uid('group'), name: label };
              groups.push(g);
              newGroup.set(name, g.id);
            }
          }
          const tracks = channels.map((c, i): Track => {
            // its own colour, unless a channel here wears it already
            const color = c.color && !used.includes(c.color) ? c.color : pickColor(used);
            used.push(color);
            const t = trackFromTemplate(structuredClone(c.track), c.name, p0.tracks.length + i);
            const g = group ?? (c.groupName ? newGroup.get(c.groupName) : undefined);
            return fitToSong({ ...t, color, muted: false, solo: false, group: g ?? undefined }, p0.song);
          });
          const to = Math.max(0, Math.min(at ?? p0.tracks.length, p0.tracks.length));
          commit((p) => tidyGroups({ ...p, groups: [...(p.groups ?? []), ...groups], tracks: [...p.tracks.slice(0, to), ...tracks, ...p.tracks.slice(to)] }));
          const ids = tracks.map((t) => t.id);
          set({ selectedTrackId: ids[0], picked: ids.length > 1 ? ids : [] });
          return ids;
        },
        showImport: false,
        setShowImport: (showImport) => set({ showImport }),
        showVideo: false,
        setShowVideo: (showVideo) => set({ showVideo }),
        liveFades: null,
        setLiveFades: (liveFades) => set({ liveFades }),
        addKitTracks: (which, trackIndexes, adoptSong = false) => {
          const kit = typeof which === 'string' ? KITS.find((k) => k.id === which) : which;
          if (!kit || !trackIndexes.length) return;
          const start = get().project.tracks.length;
          const tracks = withNewColors(
            trackIndexes.map((i, j) => trackFromTemplate(kit.tracks[i], kit.tracks[i].name, start + j)),
            colorsIn(get().project),
          );
          commit((p) => {
            const song = adoptSong ? { ...p.song, ...withoutLength(kit.song ?? {}), ...lengthOf(p.song) } : p.song;
            return { ...p, song, tracks: [...p.tracks, ...tracks.map((t) => fitToSong(t, song))] };
          });
          set({ selectedTrackId: tracks[0].id });
        },
        patchMelodic: (patch) => commit((p) => ({ ...p, tracks: p.tracks.map((t) => (isDrum(t.waveform) ? t : { ...t, ...patch })) })),
        setAllTracks: (flag, on) => commit((p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, [flag]: on })) })),
        clipboard: null,
        copyNodes: (trackId, ids) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return 0;
          const block = blockFromSelection(t.graph, ids, 'clipboard');
          if ('error' in block) return 0;
          const used = formulaNames({ nodes: block.nodes, edges: [] });
          set({ clipboard: { block, sliders: t.sliders.filter((sl) => used.has(sl.name)).map((sl) => ({ ...sl })), from: trackId } });
          return block.nodes.length;
        },
        pasteNodes: (trackId, at) => {
          const clip = get().clipboard;
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!clip) return 'Nothing copied yet — select nodes and press ⌘C';
          if (!t) return 'No channel';
          // wires into Note Out only where this track's Note Out is still free
          const out = t.graph.nodes.find((n) => n.type === 'output');
          const busy = new Set(t.graph.edges.filter((e) => e.target === out?.id).map((e) => String(e.targetHandle)));
          const block = { ...clip.block, toOutput: (clip.block.toOutput ?? []).filter((w) => !busy.has(w.port)) };
          // paste beside what's there: to the right of the source when it is the same track
          const minX = Math.min(...block.nodes.map((n) => n.position.x)), minY = Math.min(...block.nodes.map((n) => n.position.y));
          const r = insertBlock(t.graph, block, at ?? (clip.from === trackId ? { x: minX + 40, y: minY + 40 } : { x: minX, y: minY }));
          const missing = clip.sliders.filter((sl) => !t.sliders.some((x) => x.name === sl.name));
          commit(mapTrack(trackId, (x) => ({ ...x, graph: r.graph, sliders: [...x.sliders, ...missing] })));
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sf-fit'));
          return r.ids.length;
        },
        deleteInputPaths: (trackId, inputs) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return 0;
          const r = deleteInputPath(t.graph, inputs);
          commit(mapTrack(trackId, (x) => ({ ...x, graph: r.graph })));
          return r.removed;
        },
        copyLocks: (trackId) => {
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!t) return 'No channel';
          const { block, inputs } = lockedPathsBlock(t.graph);
          if (!inputs.length) return 'Nothing locked — lock an input on Note Out first';
          const used = block ? formulaNames({ nodes: block.nodes, edges: [] }) : new Set<string>();
          const empty: Block = { id: 'locks', name: 'locks', description: '', nodes: [], edges: [], toOutput: [] };
          set({ clipboard: { block: block ?? empty, sliders: t.sliders.filter((sl) => used.has(sl.name)).map((sl) => ({ ...sl })), from: trackId, locks: inputs } });
          const n = block?.nodes.length ?? 0;
          return `Copied the locked ${inputs.join(', ')}${n ? ` with ${n} node${n > 1 ? 's' : ''}` : ''} — open another channel and paste on its Note Out (or ⌘V)`;
        },
        pasteLocks: (trackId) => {
          const clip = get().clipboard;
          const t = get().project.tracks.find((x) => x.id === trackId);
          if (!clip?.locks) return 'No locked inputs copied — use the copy button on a Note Out';
          if (!t) return 'No channel';
          const b = clip.block.nodes.length ? clip.block : null;
          const at = b ? { x: Math.min(...b.nodes.map((n) => n.position.x)), y: Math.min(...b.nodes.map((n) => n.position.y)) } : { x: 0, y: 0 };
          const r = pasteLockedPaths(t.graph, b, clip.locks, at);
          if ('error' in r) return r.error;
          const missing = clip.sliders.filter((sl) => !t.sliders.some((x) => x.name === sl.name));
          commit(mapTrack(trackId, (x) => ({ ...x, graph: r.graph, sliders: [...x.sliders, ...missing] })));
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sf-fit'));
          return `Pasted the locked ${clip.locks.join(', ')} into ${t.name}${r.ids.length ? ` · ${r.ids.length} node${r.ids.length > 1 ? 's' : ''}` : ''}${missing.length ? ' · with their sliders' : ''} — ⌘Z to undo`;
        },
        mutateNode: (trackId, nodeId) =>
          queued(async () => {
            const { project, chaos, morph } = get();
            const t = project.tracks.find((x) => x.id === trackId);
            if (!t || t.locked) return false;
            const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
            const [r] = await runJobs([{ kind: 'node', track: t, song: project.song, nodeId, chaos, seed, morph }]);
            // edited while it was worked out: the edit stands
            if (!r.track || get().project.tracks.find((x) => x.id === trackId) !== t) return false;
            commit(mapTrack(trackId, () => r.track!));
            return true;
          }),
        duplicateTrack: (id) => {
          const src = get().project.tracks.find((t) => t.id === id);
          if (!src) return;
          const copy: Track = { ...structuredClone(src), id: uid('track'), name: copyName(src.name, get().project.tracks.map((t) => t.name)), color: pickColor(colorsIn(get().project)), solo: false };
          commit((p) => {
            const i = p.tracks.findIndex((t) => t.id === id);
            const tracks = [...p.tracks];
            tracks.splice(i + 1, 0, copy);
            return { ...p, tracks };
          });
          set({ selectedTrackId: copy.id });
        },
        setStepBeatsAll: (stepBeats) =>
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, ...applyGrid(gridOf(t), { stepBeats }, songGridLength(p.song)) })) })),
        setGrid: (which, patch) => {
          const ids = Array.isArray(which) ? which : [which];
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => (ids.includes(t.id) ? { ...t, ...applyGrid(gridOf(t), patch, songGridLength(p.song)) } : t)) }));
        },
        setSongLength: (length) =>
          commit((p) => {
            // free: every track keeps the loop it has; fixed: every track fills the new length
            if (length === 'free') return { ...p, song: { ...p.song, lengthMode: 'free' } };
            const song: Song = { ...p.song, lengthMode: 'fixed', lengthBeats: length };
            return { ...p, song, tracks: p.tracks.map((t) => fitToSong(t, song)) };
          }),
        clearTracks: () => {
          commit((p) => ({ ...p, tracks: [], kit: undefined }));
          set({ selectedTrackId: null, audition: null });
        },
        removeTrack: (id) => {
          commit((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== id) }));
          if (get().selectedTrackId === id) set({ selectedTrackId: get().project.tracks[0]?.id ?? null });
        },
        setGraph: (trackId, nodes, edges, record = false) =>
          commit(mapTrack(trackId, (t) => ({ ...t, graph: { nodes, edges } })), record),
        setLocked: (trackId, nodeIds, locked) =>
          commit(
            mapTrack(trackId, (t) => ({
              ...t,
              graph: {
                ...t.graph,
                nodes: t.graph.nodes.map((n) =>
                  // "Unlock all" frees Note Out's locked inputs too
                  n.type === 'output' && nodeIds === 'all' && !locked
                    ? { ...n, data: { ...n.data, lockedInputs: '' } }
                    : nodeIds === 'all' || nodeIds.includes(n.id)
                      ? { ...n, data: { ...n.data, locked } }
                      : n,
                ),
              },
            })),
          ),
        setInputLocked: (trackId, input, locked) =>
          commit(
            mapTrack(trackId, (t) => ({
              ...t,
              graph: {
                ...t.graph,
                nodes: t.graph.nodes.map((n) => {
                  if (n.type !== 'output') return n;
                  const rest = lockedInputs(n).filter((h) => h !== input);
                  return { ...n, data: { ...n.data, lockedInputs: (locked ? [...rest, input] : rest).join(',') } };
                }),
              },
            })),
          ),
        setInputLockedAll: (inputs, locked) =>
          commit((p) => ({
            ...p,
            tracks: p.tracks.map((t) => ({
              ...t,
              graph: {
                ...t.graph,
                nodes: t.graph.nodes.map((n) => {
                  if (n.type !== 'output') return n;
                  const rest = lockedInputs(n).filter((h) => !inputs.includes(h));
                  return { ...n, data: { ...n.data, lockedInputs: (locked ? [...rest, ...inputs] : rest).join(',') } };
                }),
              },
            })),
          })),
        updateNodeData: (trackId, nodeId, patch) =>
          commit(
            mapTrack(trackId, (t) => ({
              ...t,
              graph: {
                ...t.graph,
                nodes: t.graph.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
              },
            })),
            false,
          ),
        loadProject: (raw, savedId = null) => {
          const project = normalizeProject(raw);
          commit(() => project);
          set({ currentProjectId: savedId });
          set({ selectedTrackId: project.tracks[0]?.id ?? null });
        },
        resetProject: () => get().loadProject(defaultProject()),
        setPlaying: (playing) => set({ playing }),
        setChaos: (chaos) => set({ chaos }),
        setMorph: (morph) => set({ morph }),
        mutate: (scope) =>
          queued(async () => {
            const { project, chaos, morph } = get();
            const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
            const targets = pickedIds(get());
            let song = project.song;
            if (scope === 'garden' && chaos > 0.15 && !song.harmonyLocked) song = { ...song, harmony: mutateHarmony(song.harmony, chaos, seed) };
            let locked = 0;
            const picked = project.tracks.filter((t) => {
              if (scope === 'track' && !targets.includes(t.id)) return false;
              if (t.locked) locked++;
              return !t.locked;
            });
            // each channel's candidates are tried in a worker, several channels at once; the page stays live meanwhile
            const results = await runJobs(picked.map((t) => ({ kind: 'track', track: t, song, chaos, seed: seed + project.tracks.indexOf(t) * 7919, morph })));
            const found = new Map(picked.map((t, i) => [t.id, { from: t, to: results[i].track }]));
            const tried = results.reduce((n, r) => n + r.tried, 0);
            let changed = 0;
            // a channel edited while its mutation was worked out keeps the edit; so does a harmony changed meanwhile
            commit((p) => ({
              ...p,
              song: p.song.harmony === project.song.harmony ? { ...p.song, harmony: song.harmony } : p.song,
              tracks: p.tracks.map((t) => {
                const f = found.get(t.id);
                if (!f?.to || f.from !== t) return t;
                changed++;
                return f.to;
              }),
            }));
            return { tracks: changed, tried, locked };
          }),
        toggleTheme: () => set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
        /** snapshot before a continuous edit (typing, dragging) so it undoes as one step */
        // nothing changed since the last checkpoint (a double-click's second press…): one undo step is enough
        checkpoint: () => set((s) => (s.past[s.past.length - 1] === s.project ? { future: [] } : { past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [] })),
        undo: () =>
          set((s) => {
            const prev = s.past[s.past.length - 1];
            if (!prev) return s;
            return { project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future] };
          }),
        redo: () =>
          set((s) => {
            const next = s.future[0];
            if (!next) return s;
            return { project: next, future: s.future.slice(1), past: [...s.past, s.project] };
          }),
      };
    },
    {
      name: 'soundfunc',
      storage: createJSONStorage(() => bigStorage),
      version: 2,
      // projects saved by older versions just get the new track fields filled in
      migrate: (state) => {
        const s = state as { project?: Project };
        if (s.project) s.project = normalizeProject(s.project);
        return s as State;
      },
      merge: (persisted, current) => {
        const p = persisted as Partial<State> | undefined;
        return { ...current, ...p, project: p?.project ? normalizeProject(p.project) : current.project };
      },
      partialize: (s) => ({ project: s.project, selectedTrackId: s.selectedTrackId, theme: s.theme, chaos: s.chaos, morph: s.morph, currentProjectId: s.currentProjectId }),
    },
  ),
);

// selecting another channel any other way (a new one, another project…) ends a selection of several
useStore.subscribe((s, prev) => {
  if (s.selectedTrackId !== prev.selectedTrackId && s.picked.length && !s.picked.includes(s.selectedTrackId ?? '')) useStore.setState({ picked: [] });
});

/** the channel the panels show: the selected one, else the first */
const primaryOf = (s: Pick<State, 'project' | 'selectedTrackId'>): Track | undefined => s.project.tracks.find((t) => t.id === s.selectedTrackId) ?? s.project.tracks[0];

/** every selected channel, in the list's order: the ones selected together, or just the one */
export function pickedIds(s: Pick<State, 'project' | 'selectedTrackId' | 'picked'>): string[] {
  const main = primaryOf(s);
  if (!main) return [];
  const ids = s.project.tracks.filter((t) => s.picked.includes(t.id)).map((t) => t.id);
  return ids.length > 1 && ids.includes(main.id) ? ids : [main.id];
}

/** the selected channels (always the one the panels show among them) */
export function usePicked(): Track[] {
  const project = useStore((s) => s.project);
  const selectedTrackId = useStore((s) => s.selectedTrackId);
  const picked = useStore((s) => s.picked);
  return useMemo(() => {
    const ids = pickedIds({ project, selectedTrackId, picked });
    return project.tracks.filter((t) => ids.includes(t.id));
  }, [project, selectedTrackId, picked]);
}

/** the list with some of its items moved, in their own order, to before the one at `to` */
export function movedTo<T extends { id: string }>(list: T[], ids: string[], to: number): T[] {
  const moving = list.filter((t) => ids.includes(t.id));
  const before = list.slice(0, to).filter((t) => !ids.includes(t.id)), after = list.slice(to).filter((t) => !ids.includes(t.id));
  return [...before, ...moving, ...after];
}

/** the song's Length — set only by the user, never by an import */
const lengthOf = (s: Song) => ({ lengthMode: s.lengthMode, lengthBeats: s.lengthBeats });
function withoutLength(s: Partial<Song>): Partial<Song> {
  const { lengthMode: _m, lengthBeats: _b, ...rest } = s;
  void _m;
  void _b;
  return rest;
}

/** with a fixed song length, a track is re-gridded to fill it exactly; a free song leaves it as it is */
/** a track re-gridded to the song's Length, as planting it does */
export function fitToSong(t: Track, song: Song): Track {
  const L = songGridLength(song);
  return L === null ? t : { ...t, ...applyGrid(gridOf(t), {}, L) };
}

const RESERVED = new Set<string>([...ctxVars, 'a', 'b', 'c', 'p', ...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)]);
export const validSliderName = (n: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !RESERVED.has(n);

/** apply a rewrite to every formula in the project: Formula nodes and the harmony */
/** rewrite one track's formulas */
function rewriteFormulas(t: Track, fn: (src: string) => string): Track {
  return {
    ...t,
    graph: { ...t.graph, nodes: t.graph.nodes.map((n) => (n.type === 'expr' ? { ...n, data: { ...n.data, formula: fn(String(n.data.formula ?? '')) } } : n)) },
  };
}

export function useSelectedTrack(): Track | null {
  return useStore((s) => s.project.tracks.find((t) => t.id === s.selectedTrackId) ?? s.project.tracks[0] ?? null);
}

/** "Bass" → "Bass copy", then "Bass copy 2"… */
function copyName(name: string, taken: string[]): string {
  const base = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  let n = base;
  for (let i = 2; taken.includes(n); i++) n = `${base} ${i}`;
  return n;
}

const colorsIn = (p: Project) => p.tracks.map((t) => t.color);

/** give each new channel its own random colour, unused by the others */
function withNewColors(tracks: Track[], taken: string[]): Track[] {
  const used = [...taken];
  return tracks.map((t) => {
    const color = pickColor(used);
    used.push(color);
    return { ...t, color };
  });
}
