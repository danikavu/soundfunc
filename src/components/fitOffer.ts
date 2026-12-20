import { fitChannels, fittedTranspose, fitTargets, onFree, tuneLabel, type Fit } from '../engine/fit';
import { isDrum } from '../engine/project';
import { useStore } from '../state/store';
import { toast } from './TopBar';

/** shift these channels' Tune by the fit (one undo step); the fit, or null when there was nothing to fit to */
export function applyFit(ids: string[]): Fit | null {
  const { project, editTracks } = useStore.getState();
  const fit = fitChannels(project.tracks, project.song, ids);
  if (fit?.shift) editTracks(ids, (t) => (isDrum(t.waveform) ? {} : { transpose: fittedTranspose(t, fit.shift) }));
  return fit;
}

/** the toast after Fit: what moved, or why nothing did */
export function fitSaid(fit: Fit | null, count = 1): string {
  if (!fit) return 'Nothing to fit to — no other melodic channel is playing';
  const them = `${fit.against} channel${fit.against > 1 ? 's' : ''}`;
  if (!fit.shift) return `Already sits best with the other ${them}`;
  return `Tuned ${count > 1 ? `${count} channels ` : ''}${tuneLabel(fit.shift)} to sit with the other ${them} — ⌘Z to undo`;
}

/**
 * After channels arrive (bag, import, a preset): when the project has channels on Free pitch — their own
 * math, not the song's key — and the newcomers would sit clearly better moved, the toast offers the fit.
 * Says `message` either way (or nothing, when there is no message and nothing to offer).
 */
export function offerFit(ids: string[], message?: string) {
  const { project } = useStore.getState();
  const melodic = project.tracks.filter((t) => ids.includes(t.id) && !isDrum(t.waveform)).map((t) => t.id);
  const free = melodic.length > 0 && fitTargets(project.tracks, ids).some(onFree);
  const fit = free ? fitChannels(project.tracks, project.song, melodic) : null;
  if (fit && fit.shift && fit.gain > 0.15) {
    const label = `Fit ${tuneLabel(fit.shift)}`;
    toast(`${message ? `${message} · ` : ''}Your Free channels play their own key — fit ${melodic.length > 1 ? 'these' : 'it'} to them?`, {
      label,
      run: () => toast(fitSaid(applyFit(melodic), melodic.length)),
    });
  } else if (message) toast(message);
}
