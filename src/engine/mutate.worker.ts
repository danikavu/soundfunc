/// <reference lib="webworker" />
// One of Mutate's workers: tries a channel's candidates and sends back the most musical (see mutatePool).
import { runJob, type MutateJob } from './mutatePool';

self.onmessage = (e: MessageEvent<{ id: number; job: MutateJob }>) => {
  let out = null;
  try {
    out = runJob(e.data.job);
  } catch {
    /* sent back empty: the page works it out itself */
  }
  self.postMessage({ id: e.data.id, out });
};
