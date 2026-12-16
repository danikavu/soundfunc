/**
 * Mutate off the main thread: each channel's candidates are tried in a Web Worker — several channels at
 * once, one per worker — so the music, the views and the pointer never wait on it. Where workers can't
 * run (tests, an old browser, a worker that fails to start) the same work runs here instead.
 */
import { mutateOneNode, mutateTrack } from './mutate';
import type { Song, Track } from './project';

export type MutateJob =
  | { kind: 'track'; track: Track; song: Song; chaos: number; seed: number; morph?: boolean }
  | { kind: 'node'; track: Track; song: Song; nodeId: string; chaos: number; seed: number; morph?: boolean };

/** what a job found: the new channel, or null when nothing better than what it had */
export interface MutateOutcome {
  track: Track | null;
  tried: number;
}

export function runJob(job: MutateJob): MutateOutcome {
  const r = job.kind === 'track' ? mutateTrack(job.track, job.song, job.chaos, job.seed, 40, job.morph) : mutateOneNode(job.track, job.song, job.nodeId, job.chaos, job.seed, 30, job.morph);
  return { track: r.track === job.track ? null : r.track, tried: r.tried };
}

interface Slot {
  worker: Worker;
  busy: number;
}
let pool: Slot[] | null = null;
let broken = false;
let nextId = 0;
const waiting = new Map<number, { resolve: (o: MutateOutcome) => void; job: MutateJob; slot: Slot }>();

function workers(): Slot[] | null {
  if (broken || typeof Worker === 'undefined') return null;
  if (pool) return pool;
  try {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const size = Math.max(1, Math.min(6, cores - 1));
    pool = Array.from({ length: size }, () => {
      const slot: Slot = { worker: new Worker(new URL('./mutate.worker.ts', import.meta.url), { type: 'module' }), busy: 0 };
      slot.worker.onmessage = (e: MessageEvent<{ id: number; out: MutateOutcome | null }>) => {
        const w = waiting.get(e.data.id);
        if (!w) return;
        waiting.delete(e.data.id);
        w.slot.busy--;
        // the worker hit an error on this one: do it here
        w.resolve(e.data.out ?? runJob(w.job));
      };
      slot.worker.onerror = () => fail();
      return slot;
    });
    return pool;
  } catch {
    fail();
    return null;
  }
}

/** workers can't be used here after all: everything waiting on them is worked out on this thread */
function fail() {
  broken = true;
  for (const s of pool ?? []) s.worker.terminate();
  pool = null;
  const left = [...waiting.values()];
  waiting.clear();
  for (const w of left) w.resolve(runJob(w.job));
}

/** run the jobs, in parallel where it can; results in the jobs' order */
export function runJobs(jobs: MutateJob[]): Promise<MutateOutcome[]> {
  const slots = workers();
  if (!slots) return Promise.resolve(jobs.map(runJob));
  return Promise.all(
    jobs.map(
      (job) =>
        new Promise<MutateOutcome>((resolve) => {
          const slot = slots.reduce((a, b) => (b.busy < a.busy ? b : a));
          const id = nextId++;
          slot.busy++;
          waiting.set(id, { resolve, job, slot });
          slot.worker.postMessage({ id, job });
        }),
    ),
  );
}
