import { describe, expect, it } from 'vitest';
import { useLibrary } from './library';
import { useStore } from './store';
import { copyToBag, pasteLastBatch } from './bag';

const S = () => useStore.getState();
const L = () => useLibrary.getState();

describe('channel bag', () => {
  it('copies channels (as one batch, groups by name), plants them anywhere, and forgets on request', () => {
    useLibrary.setState({ bag: [] });
    const [a, b, c] = S().project.tracks;
    S().groupTracks([a.id, b.id]);
    const group = S().project.groups![0];
    copyToBag([a.id, b.id]);
    expect(L().bag.map((x) => x.name)).toEqual([a.name, b.name]);
    expect(L().bag.every((x) => x.groupName === group.name && x.batch === L().bag[0].batch)).toBe(true);
    // copying the same channel again only brings it to the top
    copyToBag([c.id]);
    copyToBag([a.id]);
    expect(L().bag.map((x) => x.name)).toEqual([a.name, c.name, b.name]);

    // into another project: a fresh one with one channel
    useStore.setState({ project: { ...S().project, tracks: [c], groups: [] } });
    const pair = L().bag.filter((x) => x.groupName);
    expect(pair).toHaveLength(2);
    const ids = S().plantChannels(pair, 0);
    const p = S().project;
    expect(p.tracks.map((t) => t.id)).toEqual([...ids, c.id]);
    // two from the same group: a new group of that name
    expect(p.groups).toHaveLength(1);
    expect(p.groups![0].name).toBe(group.name);
    expect(p.tracks.slice(0, 2).every((t) => t.group === p.groups![0].id)).toBe(true);
    // its graph came along, new ids
    expect(p.tracks[0].graph.nodes.length).toBe(a.graph.nodes.length);
    expect(ids).not.toContain(a.id);

    // one on its own joins the group it is dropped into, wherever it goes
    const one = S().plantChannels([L().bag[1]], 1, p.groups![0].id);
    expect(S().project.tracks[1].id).toBe(one[0]);
    expect(S().project.tracks[1].group).toBe(p.groups![0].id);

    // ⌘V plants the last batch at the end
    pasteLastBatch();
    expect(S().project.tracks.at(-1)!.name).toBe(a.name);

    // removing and emptying can be undone
    const undo = L().removeFromBag([L().bag[0].id]);
    expect(L().bag).toHaveLength(2);
    undo();
    expect(L().bag).toHaveLength(3);
    const refill = L().clearBag();
    expect(L().bag).toEqual([]);
    refill();
    expect(L().bag.map((x) => x.name)).toEqual([a.name, c.name, b.name]);
  });
});
