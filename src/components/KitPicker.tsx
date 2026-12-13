import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SCALES, spellDegree } from '../engine/music';
import { KIT_GROUPS, KITS, TRACK_COLORS, kitGroupOf, type KitGroup } from '../engine/presets';
import { isDrum, kitPrint, voiceLabel, type Waveform } from '../engine/project';
import { asKit, kitFile, kitOf, readKitFile, savedKitOf, useLibrary } from '../state/library';
import { useStore } from '../state/store';
import { toast } from './TopBar';
import { Icon, download, fileSafe } from './ui';

/**
 * Rhythm kits in one place: pick a kit, then plant all of it, layer it, or bring
 * just its percussion — or single tracks — into the garden you are working on.
 */
export function KitPicker() {
  const [open, setOpen] = useState(false);
  const [kitId, setKitId] = useState(KITS[0].id);
  const [adopt, setAdopt] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { addKit, addKitTracks } = useStore();
  const bpm = useStore((s) => s.project.song.bpm);
  const { kits: mine, saveKit, importKits, favKits, hiddenKits, kitSort, toggleFavKit, removeKit, removeUnstarredKits, showHiddenKits, setKitSort } = useLibrary();
  const [naming, setNaming] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fav = useMemo(() => new Set(favKits), [favKits]);
  // your own kits first — the newest added at the top — then the built-in ones still in the list
  const newestFirst = useMemo(() => mine.map((k, i) => ({ k, i })).sort((a, b) => (b.k.savedAt ?? 0) - (a.k.savedAt ?? 0) || b.i - a.i).map(({ k }) => asKit(k)), [mine]);
  const allKits = [...newestFirst, ...KITS.filter((k) => !hiddenKits.includes(k.id))];
  const kit = allKits.find((k) => k.id === kitId) ?? allKits[0] ?? KITS[0];
  // the list's sections, in order — starred kits first in their own when sorted by favourites
  const byFav = kitSort === 'favorites';
  const sections: { key: string; label: string; kits: typeof allKits }[] = [
    ...(byFav ? [{ key: 'fav', label: '★ Favourites', kits: allKits.filter((k) => fav.has(k.id)) }] : []),
    ...(Object.keys(KIT_GROUPS) as KitGroup[]).map((g) => ({ key: g, label: KIT_GROUPS[g], kits: allKits.filter((k) => kitGroupOf(k) === g && !(byFav && fav.has(k.id))) })),
  ];
  // the order the list shows them in — what ‹ › flip through
  const ordered = sections.flatMap((s) => s.kits);
  /** take a kit out of the list (yours deleted, a built-in one hidden), with Undo */
  const remove = (k: { id: string; name: string }) => {
    const before = useLibrary.getState();
    const back = { kits: before.kits, hiddenKits: before.hiddenKits, favKits: before.favKits };
    removeKit(k.id);
    if (kitId === k.id) setKitId(ordered.find((x) => x.id !== k.id)?.id ?? KITS[0].id);
    toast(`${k.id.startsWith('mine:') ? 'Deleted' : 'Removed'} the kit “${k.name}”`, { label: 'Undo', run: () => useLibrary.setState(back) });
  };
  const star = (k: { id: string; name: string }) => {
    toggleFavKit(k.id);
    toast(fav.has(k.id) ? `“${k.name}” is no longer a favourite` : `★ “${k.name}” is a favourite`);
  };
  // the kit this track was planted from, and whether it has been changed since
  const planted = useStore((s) => s.project.kit);
  const tracks = useStore((s) => s.project.tracks);
  const song = useStore((s) => s.project.song);
  const edited = useMemo(() => !!planted && kitPrint({ tracks, song }) !== planted.print, [planted, tracks, song]);
  const at = planted ? ordered.findIndex((k) => k.id === planted.id) : -1;
  /** plant the kit before (-1) or after (+1) the one planted, round the list */
  const flip = (dir: 1 | -1) => {
    if (!ordered.length) return;
    const next = ordered[(((at < 0 ? (dir > 0 ? -1 : 0) : at) + dir) % ordered.length + ordered.length) % ordered.length];
    const was = planted && edited ? planted.name : null;
    addKit(next, false);
    setKitId(next.id);
    toast(`${next.name} · ${ordered.indexOf(next) + 1} of ${ordered.length}${was ? ` — your edits to ${was}: ⌘Z` : ''}`);
  };

  const saveCurrent = () => {
    const name = (naming ?? '').trim();
    setNaming(null);
    if (!name) return;
    const { project } = useStore.getState();
    if (!project.tracks.length) return toast('Nothing to save — the track has no channels');
    const replacing = mine.some((k) => k.name === name);
    const k = kitOf(project, name);
    saveKit(k);
    setKitId(`mine:${k.id}`);
    toast(`${replacing ? 'Updated' : 'Saved'} the kit “${name}” — ${k.tracks.length} channels, under My kits`);
  };
  const exportKits = (ks: typeof mine, file: string) => download(file, JSON.stringify(kitFile(ks), null, 2), 'application/json');
  // Replace track (also a double-click on a kit in the list)
  const replaceWith = (k: (typeof allKits)[number]) => {
    addKit(k, false);
    setOpen(false);
    toast(`Planted ${k.name} — ⌘Z to bring your track back`);
  };
  // one kit in the list, with export (and delete, for your own) on hover
  const kitRow = (k: (typeof allKits)[number]) => {
    const own = k.id.startsWith('mine:') ? mine.find((m) => `mine:${m.id}` === k.id) : undefined;
    const starred = fav.has(k.id);
    return (
      <li key={k.id} className="kit-row">
        <button
          className={`${k.id === kitId ? 'on' : ''} ${planted?.id === k.id ? 'planted' : ''}`}
          onMouseEnter={() => setKitId(k.id)}
          onFocus={() => setKitId(k.id)}
          onClick={() => setKitId(k.id)}
          onDoubleClick={() => replaceWith(k)}
          title="Double-click to replace the track with this kit"
        >
          <span className="serif">
            {planted?.id === k.id && <span className="kit-planted-dot" title={edited ? 'Planted — edited' : 'Planted'} aria-label="planted" />}
            {k.name}
            {planted?.id === k.id && edited && <span className="kit-edited">*</span>}
            {starred && (
              <span className="kit-fav-mark" aria-label="favourite">
                ★
              </span>
            )}
          </span>
          <small>
            {k.song?.bpm ? `${k.song.bpm} bpm · ` : ''}
            {k.tracks.length} channels
          </small>
        </button>
        <span className="kit-row-actions">
          <button className={`icon-btn kit-star ${starred ? 'on' : ''}`} onClick={() => star(k)} title={starred ? 'Unstar' : 'Star as a favourite'} aria-label={`${starred ? 'Unstar' : 'Star'} ${k.name}`} aria-pressed={starred}>
            {starred ? '★' : '☆'}
          </button>
          <button className="icon-btn" onClick={() => exportKits([own ?? savedKitOf(k)], `${fileSafe(k.name)}.soundfunc-kit.json`)} title={`Export “${k.name}” as a kit file — import it under My kits anywhere`} aria-label={`Export ${k.name}`}>
            <Icon name="download" size={12} />
          </button>
          <button className="icon-btn" onClick={() => remove(k)} title={own ? `Delete “${k.name}”` : `Remove “${k.name}” from the list (Show hidden brings it back)`} aria-label={`Delete ${k.name}`}>
            <Icon name="close" size={12} />
          </button>
        </span>
      </li>
    );
  };
  const drums = kit.tracks.map((t, i) => (isDrum(t.waveform as Waveform) ? i : -1)).filter((i) => i >= 0);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = pop.current?.offsetHeight ?? 420;
    setPos({
      left: r.right + 10,
      top: Math.max(12, Math.min(r.top - 40, window.innerHeight - h - 12)),
    });
  }, [open, kitId]);

  useEffect(() => {
    if (!open) return;
    // a click on the toast (its Undo) leaves the list open
    const close = (e: MouseEvent) => !pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.toast') && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const tempoNote = adopt && kit.song?.bpm && kit.song.bpm !== bpm ? ` · tempo → ${kit.song.bpm}` : '';

  // the planted kit as the list knows it (gone once deleted — the track keeps it)
  const plantedKit = planted ? allKits.find((k) => k.id === planted.id) : undefined;
  return (
    <>
      {plantedKit && (
        <div className="kit-quick">
          <button className={`icon-btn kit-star ${fav.has(plantedKit.id) ? 'on' : ''}`} onClick={() => star(plantedKit)} title={fav.has(plantedKit.id) ? 'Unstar this kit' : 'Star this kit as a favourite'} aria-label={fav.has(plantedKit.id) ? 'Unstar this kit' : 'Star this kit'} aria-pressed={fav.has(plantedKit.id)}>
            {fav.has(plantedKit.id) ? '★' : '☆'}
          </button>
          <button className="icon-btn" onClick={() => remove(plantedKit)} title={plantedKit.id.startsWith('mine:') ? 'Delete this kit (the track keeps playing it)' : 'Remove this kit from the list (the track keeps playing it)'} aria-label="Delete this kit">
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      <div className={`kit-bar ${planted ? 'has-kit' : ''}`}>
        {planted && (
          <button className="btn kit-flip" onClick={() => flip(-1)} title="The kit before — replaces the track (⌘Z brings it back)" aria-label="Previous kit">
            ‹
          </button>
        )}
        <button
          ref={btn}
          className={`kit-trigger ${open ? 'open' : ''}`}
          onClick={() => {
            // open on the planted kit
            if (!open && planted && allKits.some((k) => k.id === planted.id)) setKitId(planted.id);
            setOpen((o) => !o);
          }}
          aria-expanded={open}
          title={planted ? `${planted.name}${edited ? ' — edited since you planted it' : ''} · all rhythm kits` : 'Rhythm kits'}
        >
          {planted ? (
            <span className="kit-now">
              <small>
                Rhythm kit{at >= 0 ? ` · ${at + 1}/${ordered.length}` : ''}
              </small>
              <b className="serif">
                <span className="kit-name">{planted.name}</span>
                {edited && (
                  <span className="kit-edited" aria-label="edited">
                    *
                  </span>
                )}
              </b>
            </span>
          ) : (
            <span>
              <b className="serif">Rhythm kits</b>
            </span>
          )}
          <span className="kit-chevron" aria-hidden>
            ›
          </span>
        </button>
        {planted && (
          <button className="btn kit-flip" onClick={() => flip(1)} title="The next kit — replaces the track (⌘Z brings it back)" aria-label="Next kit">
            ›
          </button>
        )}
      </div>

      {open && (
        <div className="kit-pop" ref={pop} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Rhythm kits">
          <ul className="kit-list">
            <li className="kit-list-tools">
              <span className="kit-sort" role="group" aria-label="Sort kits">
                <button className={kitSort === 'newest' ? 'on' : ''} aria-pressed={kitSort === 'newest'} onClick={() => setKitSort('newest')} title="Each group as it comes — your kits newest first">
                  Newest
                </button>
                <button className={byFav ? 'on' : ''} aria-pressed={byFav} onClick={() => setKitSort('favorites')} title="Your starred kits first, in a group of their own">
                  ★ first
                </button>
              </span>
              <button
                className="btn small ghost"
                onClick={() => {
                  if (!favKits.length) return toast('Star the kits you want to keep first (☆ on a kit) — then this clears the rest');
                  const r = removeUnstarredKits();
                  if (!r.count) return toast('Every kit in the list is a favourite');
                  if (!allKits.some((k) => k.id === kitId && fav.has(k.id))) setKitId(allKits.find((k) => fav.has(k.id))?.id ?? KITS[0].id);
                  toast(`Cleared ${r.count} kit${r.count > 1 ? 's' : ''} that weren’t favourites`, { label: 'Undo', run: r.restore });
                }}
                title="Delete your kits that aren’t starred, and hide the built-in ones that aren’t (Show hidden brings those back)"
              >
                Delete all non-★
              </button>
              {hiddenKits.length > 0 && (
                <button className="btn small ghost" onClick={() => (showHiddenKits(), toast(`${hiddenKits.length} built-in kit${hiddenKits.length > 1 ? 's' : ''} back in the list`))} title="Bring back the built-in kits you removed">
                  Show {hiddenKits.length} hidden
                </button>
              )}
            </li>
            {sections[0].key === 'fav' &&
              (sections[0].kits.length
                ? [<li key="group-fav" className="kit-group-head">{sections[0].label}</li>, ...sections[0].kits.map(kitRow)]
                : [<li key="group-fav" className="kit-group-head">{sections[0].label}</li>, <li key="fav-empty" className="kit-mine-empty muted">No favourites yet — ☆ a kit to star it.</li>])}
            {/* My kits: save the track you're working on as a kit, or bring kits in from a file */}
            <li className="kit-group-head">{KIT_GROUPS.mine}</li>
            <li className="kit-mine-tools">
              {naming === null ? (
                <>
                  <button className="icon-btn" onClick={() => setNaming(useStore.getState().project.name || 'My kit')} title="Save every channel of this track, with its tempo, key and harmony, as a kit" aria-label="Save as kit">
                    <Icon name="save" size={12} />
                  </button>
                  <button className="icon-btn" onClick={() => fileRef.current?.click()} title="Import kits from a .json file" aria-label="Import kits">
                    <Icon name="upload" size={12} />
                  </button>
                  <button className="icon-btn" disabled={!mine.length} onClick={() => exportKits(mine, 'soundfunc-kits.json')} title="Export all your kits as one file" aria-label="Export all kits">
                    <Icon name="download" size={12} />
                  </button>
                </>
              ) : (
                <span className="save-voice">
                  <input
                    className="input"
                    autoFocus
                    value={naming}
                    onChange={(e) => setNaming(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') saveCurrent();
                      if (e.key === 'Escape') setNaming(null);
                    }}
                    aria-label="Kit name"
                  />
                  <button className="btn small primary" onClick={saveCurrent}>
                    Save
                  </button>
                </span>
              )}
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    const n = importKits(readKitFile(await f.text()));
                    toast(n ? `Imported ${n} kit${n > 1 ? 's' : ''} — under My kits` : 'No kits in that file');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not read that file');
                  }
                }}
              />
            </li>
            {!mine.length && <li className="kit-mine-empty muted">Nothing saved yet.</li>}
            {sections.flatMap(({ key, label, kits }) => {
              if (key === 'fav') return [];
              // My kits' header is above, with its tools
              if (key === 'mine') return kits.map(kitRow);
              return kits.length
                ? [
                    <li key={`group-${key}`} className="kit-group-head">
                      {label}
                    </li>,
                    ...kits.map(kitRow),
                  ]
                : [];
            })}
          </ul>

          <div className="kit-detail">
            <h3 className="serif">{kit.name}</h3>
            <p className="muted">{kit.description}</p>
            {kit.song && (
              <p className="kit-meta">
                {kit.song.bpm} bpm
                {kit.song.root !== undefined && ` · ${spellDegree(0, kit.song.root, kit.song.scale ?? 'major')} ${(SCALES[kit.song.scale ?? 'major'] ?? SCALES.major).label}`}
              </p>
            )}

            <div className="kit-actions">
              <button
                className="btn primary small"
                onClick={() => replaceWith(kit)}
              >
                Replace track
              </button>
              <button
                className="btn small"
                onClick={() => {
                  addKitTracks(
                    kit,
                    kit.tracks.map((_, i) => i),
                    adopt,
                  );
                  toast(`Layered all of ${kit.name}${tempoNote}`);
                }}
              >
                Layer whole kit
              </button>
              {drums.length > 0 && drums.length < kit.tracks.length && (
                <button
                  className="btn small"
                  onClick={() => {
                    addKitTracks(kit, drums, adopt);
                    toast(`Added ${drums.length} percussion channels from ${kit.name}${tempoNote}`);
                  }}
                >
                  <Icon name="plus" size={11} /> Percussion only
                </button>
              )}
            </div>

            <div className="kit-tracks-head">
              <span>Channels — add one at a time</span>
              <label title="Off: channels join your track at its own tempo. On: the track takes the kit’s tempo and key.">
                <input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} /> use kit tempo & key
              </label>
            </div>
            <ul className="kit-tracks">
              {kit.tracks.map((t, i) => {
                return (
                  <li key={i}>
                    <span
                      className="kit-swatch"
                      style={{
                        background: TRACK_COLORS[i % TRACK_COLORS.length],
                      }}
                      aria-hidden
                    />
                    <span className="kit-track-name">
                      {t.name}
                      <small>
                        {voiceLabel(t.waveform as Waveform)}
                        {t.playMode === 'glide' ? ' · glide' : ''} · {t.steps ?? 16} steps
                      </small>
                    </span>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        addKitTracks(kit, [i], adopt);
                        toast(`Added ${t.name} from ${kit.name}${tempoNote}`);
                      }}
                    >
                      <Icon name="plus" size={11} /> Add
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
