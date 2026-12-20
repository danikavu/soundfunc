import { describe, expect, it } from 'vitest';
import { saveGarden } from '../components/GardenMenu';
import { useLibrary } from './library';
import { useStore } from './store';

const S = () => useStore.getState();
const names = () => useLibrary.getState().projects.map((p) => p.name).sort();

// toasts go to the window: a stand-in here
(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };

describe('saving projects', () => {
  it('a renamed project saves as a new one and the old stays', () => {
    useLibrary.setState({ projects: [] });
    S().setCurrentProjectId(null);
    S().setProjectName('project1');
    saveGarden();
    expect(names()).toEqual(['project1']);
    const first = useLibrary.getState().projects[0];
    // keep editing, same name: it updates its own copy
    S().setSong({ bpm: 133 });
    saveGarden();
    expect(names()).toEqual(['project1']);
    expect(useLibrary.getState().projects[0].project.song.bpm).toBe(133);
    // edit on, rename, save: a second project — project1 is untouched
    S().setSong({ bpm: 140 });
    S().setProjectName('project2');
    saveGarden();
    expect(names()).toEqual(['project1', 'project2']);
    const p1 = useLibrary.getState().projects.find((p) => p.name === 'project1')!;
    expect(p1.id).toBe(first.id);
    expect(p1.project.song.bpm).toBe(133);
    expect(S().currentProjectId).not.toBe(first.id);
    // saving project2 again updates project2 only
    saveGarden();
    expect(names()).toEqual(['project1', 'project2']);
  });
});
