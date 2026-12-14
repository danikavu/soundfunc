import type { Track } from './project';

/**
 * How a glide meets the scale: snapped (stairs), drawn to it (Magnet — smooth, lingering on the
 * notes), or free. Stored as quantize + magnet on the channel.
 */
export type PitchLock = 'snap' | 'magnet' | 'free';

/** the pull Magnet starts at */
export const MAGNET_DEFAULT = 0.6;

export const pitchLockOf = (t: Pick<Track, 'quantize' | 'magnet'>): PitchLock => (t.quantize ? 'snap' : (t.magnet ?? 0) > 0 ? 'magnet' : 'free');

/** the change that sets it — Magnet keeps the pull it had */
export const pitchLockPatch = (lock: PitchLock, pull = 0): Pick<Track, 'quantize' | 'magnet'> =>
  lock === 'snap' ? { quantize: true, magnet: pull } : lock === 'magnet' ? { quantize: false, magnet: pull > 0 ? pull : MAGNET_DEFAULT } : { quantize: false, magnet: 0 };
