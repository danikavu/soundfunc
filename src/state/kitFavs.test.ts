import { describe, expect, it } from 'vitest';
import { KITS } from '../engine/presets';
import { useLibrary } from './library';

const kit = (name: string) => ({ id: name, name, description: '', savedAt: 1, song: {}, tracks: [] });

describe('rhythm kit favourites', () => {
  it('imports are dated now (newest first), stars stick, and clearing the rest can be undone', () => {
    const L = () => useLibrary.getState();
    useLibrary.setState({ kits: [], favKits: [], hiddenKits: [] });
    L().importKits([kit('A'), kit('B')]);
    const [a, b] = L().kits;
    expect(b.savedAt).toBeGreaterThan(a.savedAt);
    L().toggleFavKit(`mine:${b.id}`);
    L().toggleFavKit(KITS[1].id);
    const r = L().removeUnstarredKits();
    expect(L().kits.map((k) => k.name)).toEqual(['B']);
    expect(L().hiddenKits).toHaveLength(KITS.length - 1);
    expect(L().hiddenKits).not.toContain(KITS[1].id);
    expect(r.count).toBe(1 + KITS.length - 1);
    r.restore();
    expect(L().kits).toHaveLength(2);
    expect(L().hiddenKits).toEqual([]);
    // removing: yours are deleted (and unstarred), built-ins hidden until shown again
    L().removeKit(`mine:${b.id}`);
    expect(L().favKits).toEqual([KITS[1].id]);
    L().removeKit(KITS[0].id);
    expect(L().hiddenKits).toEqual([KITS[0].id]);
    L().showHiddenKits();
    expect(L().hiddenKits).toEqual([]);
  });
});
