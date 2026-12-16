/**
 * The channel bag's two moves: copy channels in (a button, or ⌘C with no nodes selected) and plant
 * them out — into any project or kit, since the bag lives in the library, not in a project.
 */
import { useLibrary } from './library';
import { useStore } from './store';

/** copy these channels (by id) into the bag, in the list's order; returns a line for a toast */
export function copyToBag(ids: string[]): string {
  const { project } = useStore.getState();
  const tracks = project.tracks.filter((t) => ids.includes(t.id));
  const n = useLibrary.getState().bagChannels(tracks, project.groups ?? [], project.name || 'Untitled');
  if (!n) return 'No channel to copy';
  return n === 1 ? `Copied “${tracks[0].name}” to the channel bag — plant it in any project or kit` : `Copied ${n} channels to the channel bag — plant them in any project or kit`;
}

/** ⌘C with no nodes selected: the selected channels — or the open one */
export function copySelectedChannels(): string | null {
  const { picked, selectedTrackId, project } = useStore.getState();
  const ids = picked.length > 1 ? picked : selectedTrackId ? [selectedTrackId] : [];
  if (!ids.length || !project.tracks.some((t) => ids.includes(t.id))) return null;
  return copyToBag(ids);
}

/** ⌘V after copying channels: the last batch copied, after the channels there are */
export function pasteLastBatch(): string | null {
  const { bag } = useLibrary.getState();
  if (!bag.length) return null;
  const batch = bag.filter((c) => c.batch === bag[0].batch);
  useStore.getState().plantChannels(batch);
  return batch.length === 1 ? `Planted “${batch[0].name}” from the channel bag` : `Planted ${batch.length} channels from the channel bag`;
}
