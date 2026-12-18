import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultProject } from '../engine/presets';
import { projectKey, useLibrary } from '../state/library';
import { useStore } from '../state/store';
import { toast } from './TopBar';
import { Icon } from './ui';

/** a project's name as saved, for comparing: "Untitled" when blank, case and outer spaces ignored */
const nameKey = (name: string) => (name.trim() || 'Untitled').toLowerCase();

/**
 * Save the current garden. ⌘S. One saved project per name: it overwrites its own saved copy while the name
 * is unchanged; renamed (or never saved) it is a new project — or saves over the one with that name. A copy
 * (⇧⌘S) gets the next free number ("Name 2").
 */
export function saveGarden(asCopy = false) {
  // what is saved is the new baseline for the planted kit's edited mark (*)
  useStore.getState().markKitSaved();
  const { currentProjectId, setCurrentProjectId, setProjectName } = useStore.getState();
  const { saveProject, deleteProject, projects } = useLibrary.getState();
  if (asCopy) {
    // "Name" → "Name 2", "Name 3"…
    const base = useStore.getState().project.name.replace(/\s+\d+$/, '') || 'Untitled';
    let i = 2;
    while (projects.some((x) => nameKey(x.name) === nameKey(`${base} ${i}`))) i++;
    setProjectName(`${base} ${i}`);
  }
  const p = useStore.getState().project;
  const key = nameKey(p.name);
  // its own saved copy, only while it still has that copy's name: renamed, it saves as a new project and the old one stays
  const ownCopy = asCopy ? undefined : projects.find((x) => x.id === currentProjectId);
  const own = ownCopy && nameKey(ownCopy.name) === key ? ownCopy.id : null;
  const named = projects.find((x) => nameKey(x.name) === key && x.id !== own);
  const id = saveProject(p, own ?? named?.id ?? null);
  // no other saved project keeps that name: a renamed project saved under another's takes its place,
  // and repeats left from before (several "Untitled") go
  for (const x of projects) if (x.id !== id && nameKey(x.name) === key) deleteProject(x.id);
  setCurrentProjectId(id);
  toast(named ? `Saved over “${named.name}”` : `Saved “${p.name || 'Untitled'}”`);
}

/** true when the open garden differs from its saved copy (or was never saved) */
export function useUnsaved(): boolean {
  const project = useStore((s) => s.project);
  const currentProjectId = useStore((s) => s.currentProjectId);
  const saved = useLibrary((s) => s.projects.find((p) => p.id === currentProjectId));
  const savedKey = useMemo(() => (saved ? projectKey(saved.project) : null), [saved]);
  return useMemo(() => savedKey === null || projectKey(project) !== savedKey, [project, savedKey]);
}

function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function GardenMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const projects = useLibrary((s) => s.projects);
  const deleteProject = useLibrary((s) => s.deleteProject);
  const currentProjectId = useStore((s) => s.currentProjectId);
  const loadProject = useStore((s) => s.loadProject);
  const unsaved = useUnsaved();
  const currentName = useStore((s) => s.project.name);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const leave = (what: string) =>
    !unsaved || confirm(`“${currentName}” has unsaved changes. ${what} anyway?\n(You can still get them back with ⌘Z.)`);

  return (
    <div className="menu garden-menu" ref={ref}>
      <button className="icon-btn save-btn" onClick={() => saveGarden()} title={unsaved ? 'Save (⌘S) — there are unsaved changes' : 'Save (⌘S) — saved'} aria-label="Save track">
        <Icon name="save" size={21} />
        {unsaved && <span className="unsaved-dot" />}
      </button>
      <button className={`icon-btn garden-caret ${open ? 'active' : ''}`} onClick={() => setOpen((o) => !o)} title="Your tracks — save as a copy, open, start anew" aria-label="Your tracks">
        <Icon name="caret" size={13} />
      </button>
      {open && (
        <div className="menu-pop garden-pop">
          <button
            onClick={() => {
              saveGarden();
              setOpen(false);
            }}
          >
            Save <kbd>⌘S</kbd>
            <small>{currentProjectId ? 'Update the saved copy' : 'Keep this track in your library'}</small>
          </button>
          <button
            onClick={() => {
              saveGarden(true);
              setOpen(false);
            }}
          >
            Save as a copy <small>Branch off under a new name</small>
          </button>
          <button
            onClick={() => {
              if (!leave('Start a new track')) return;
              loadProject(defaultProject());
              setOpen(false);
            }}
          >
            New track <small>Start from the default three channels</small>
          </button>
          <hr />
          <div className="garden-list-head">Your tracks</div>
          {projects.length === 0 && <p className="muted garden-empty">Nothing saved yet. Save keeps every channel, node and setting.</p>}
          {projects.map((sp) => (
            <div key={sp.id} className={`garden-row ${sp.id === currentProjectId ? 'current' : ''}`}>
              <button
                onClick={() => {
                  if (sp.id !== currentProjectId && !leave(`Open “${sp.name}”`)) return;
                  loadProject(sp.project, sp.id);
                  setOpen(false);
                  toast(`Opened “${sp.name}”`);
                }}
              >
                <span className="serif">{sp.name}</span>
                <small>
                  {sp.project.tracks.length} channels · {sp.project.song.bpm} bpm · {ago(sp.savedAt)}
                  {sp.id === currentProjectId && (unsaved ? ' · open, edited' : ' · open')}
                </small>
              </button>
              <button
                className="icon-btn"
                title={`Delete “${sp.name}”`}
                onClick={() => {
                  deleteProject(sp.id);
                  toast(`Deleted the saved track “${sp.name}”`);
                  if (sp.id === currentProjectId) useStore.getState().setCurrentProjectId(null);
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
