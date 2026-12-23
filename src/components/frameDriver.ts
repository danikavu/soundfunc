/**
 * Who draws a video's frames, and when. Live, the visualizer and the studio's frame draw themselves on
 * every animation frame. While a video renders, they stop doing that: the renderer sets the time and asks
 * for one frame at a time — the visualizer first (its canvas is drawn into the frame), then the frame.
 */
export const frames = { rendering: false, t: 0 };

const draws = new Map<'viz' | 'frame', () => void>();

/** offer a draw for rendering; returns its withdrawal */
export function setDraw(key: 'viz' | 'frame', fn: () => void): () => void {
  draws.set(key, fn);
  return () => {
    if (draws.get(key) === fn) draws.delete(key);
  };
}

/** draw one frame at `frames.t` */
export function drawFrame() {
  draws.get('viz')?.();
  draws.get('frame')?.();
}

/** the time animations run on: the render's while rendering, else the page's (seconds) */
export const nowSec = () => (frames.rendering ? frames.t : performance.now() / 1000);
