import { levelAt, type OfflineTake, type VirtualClock } from './audio';
import { fft } from './fft';

/** the analyser's own settings (AnalyserNode defaults, as the engine's): what the picture reads live */
const SIZE = 2048;
const SMOOTHING = 0.8;
const MIN_DB = -100;
const MAX_DB = -30;

/** the Blackman window an AnalyserNode uses */
const WINDOW = Float64Array.from({ length: SIZE }, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE) + 0.08 * Math.cos((4 * Math.PI * i) / SIZE));

/**
 * A rendered take played back for the picture, frame by frame: set `t` (seconds into the file) and the
 * engine reads where the song is, each channel's level, and the sound's waveform and spectrum from here —
 * the same as an AnalyserNode would have heard it live, so the quake and the backdrop move as they do live.
 */
export class TakeClock implements VirtualClock {
  t = 0;
  private mono: Float32Array;
  private smooth = new Float64Array(SIZE / 2);
  private re = new Float64Array(SIZE);
  private im = new Float64Array(SIZE);

  constructor(
    private take: OfflineTake,
    private endBeat: number,
  ) {
    const b = take.buffer;
    this.mono = new Float32Array(b.length);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) this.mono[i] += d[i] / b.numberOfChannels;
    }
  }

  get sampleRate() {
    return this.take.buffer.sampleRate;
  }

  /** null before the music starts and once it has stopped (the picture is blank, then holds) */
  position(): number | null {
    if (this.t < this.take.start) return null;
    const beat = this.take.beatAt(this.t);
    return beat >= this.endBeat ? null : Math.max(0, beat);
  }

  levelOf(trackId: string): number {
    return levelAt(this.take.fades.get(trackId), this.t);
  }

  /** the last SIZE samples heard at `t` */
  private window(out: Float32Array | Float64Array) {
    const end = Math.round(this.t * this.sampleRate);
    for (let i = 0; i < SIZE; i++) {
      const j = end - SIZE + i;
      out[i] = j >= 0 && j < this.mono.length ? this.mono[j] : 0;
    }
  }

  waveform(out: Float32Array<ArrayBuffer>): boolean {
    this.window(out);
    return true;
  }

  spectrum(out: Uint8Array<ArrayBuffer>): boolean {
    this.window(this.re);
    for (let i = 0; i < SIZE; i++) (this.re[i] *= WINDOW[i]), (this.im[i] = 0);
    fft(this.re, this.im);
    for (let k = 0; k < SIZE / 2 && k < out.length; k++) {
      const mag = Math.hypot(this.re[k], this.im[k]) / SIZE;
      this.smooth[k] = SMOOTHING * this.smooth[k] + (1 - SMOOTHING) * mag;
      const db = 20 * Math.log10(this.smooth[k] + 1e-12);
      out[k] = Math.max(0, Math.min(255, Math.round((255 * (db - MIN_DB)) / (MAX_DB - MIN_DB))));
    }
    return true;
  }
}
