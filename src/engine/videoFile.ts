import { fft } from './fft';
import { ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSource, Conversion, Input, Mp4OutputFormat, Output } from 'mediabunny';

/**
 * Video files that other programs take. A browser's MediaRecorder writes a *fragmented* MP4 (or WebM):
 * Ableton calls it corrupted and phones read its length from the first fragment (a few seconds). Here a take
 * becomes a plain MP4 — H.264 and AAC, one index at the front, the real duration. A take's clean sound is
 * lined up with its picture by ear (see align).
 */

const mp4Output = () => new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
const blobOf = (o: Output) => new Blob([(o.target as BufferTarget).buffer!], { type: 'video/mp4' });

/** a video's frame rate when it is written again: steady, so no frame is shown twice or skipped */
const FPS = 30;

/**
 * A live take as a plain MP4. The browser's own recording drops and doubles frames and audio blocks when the
 * page is busy (heard as crackles, seen as stutter), so it is not copied: the picture is encoded again at a
 * steady 30 frames a second, and the sound is `clean` — the mix as it played, kept beside the recording —
 * lined up with the picture by its onsets. Without a clean copy, the recording's own sound is used.
 */
export async function finalizeVideo(take: Blob, clean: AudioBuffer | null, onProgress?: (p: number) => void): Promise<Blob> {
  if (clean) {
    // the bar: lining the sound up is the first tenth, writing the picture the rest
    onProgress?.(0.02);
    const heard = await videoAudio(take).catch(() => null);
    onProgress?.(0.06);
    const a = heard ? align(heard, clean) : null;
    onProgress?.(0.1);
    // the clean sound from where the picture starts — or, if it can't be lined up, as it was kept (it began with the recording)
    const sound = a && a.confidence >= SAME_MUSIC ? cut(clean, a.seconds, heard!.duration) : heard ? cut(clean, 0, heard.duration) : clean;
    return withAudio(take, sound, onProgress && ((p) => onProgress(0.1 + 0.85 * p)));
  }
  const input = new Input({ source: new BlobSource(take), formats: ALL_FORMATS });
  const output = mp4Output();
  const { width, height } = await sizeOf(take);
  const enc = await encoders(width, height);
  const conv = await Conversion.init({ input, output, video: { ...enc.video, frameRate: FPS, forceTranscode: true }, audio: { ...enc.audio }, showWarnings: false });
  if (!conv.isValid) throw new Error(`can’t write this take as MP4 (${conv.discardedTracks.map((d) => d.reason).join(', ')})`);
  if (onProgress) conv.onProgress = (p) => onProgress(0.95 * p);
  await conv.execute();
  onProgress?.(1);
  return blobOf(output);
}

/**
 * What this machine can encode. Browsers hand H.264 and AAC to the system's encoders, which differ: Windows'
 * AAC encoder takes only 96–192 kbps, some H.264 encoders refuse a bitrate or a tall picture in hardware. So
 * the settings are asked for, best first, and the first one the machine takes is used.
 */
export interface Encoders {
  video: { codec: 'avc'; bitrate: number; hardwareAcceleration: 'no-preference' | 'prefer-software' };
  audio: { codec: 'aac'; bitrate: number };
}
const VIDEO_TRIES = [12_000_000, 8_000_000, 5_000_000].flatMap((bitrate) => (['no-preference', 'prefer-software'] as const).map((hardwareAcceleration) => ({ bitrate, hardwareAcceleration })));
const AUDIO_TRIES = [192_000, 160_000, 128_000];
const known = new Map<string, Encoders>();

export async function encoders(width: number, height: number, sampleRate = 48_000): Promise<Encoders> {
  const key = `${width}x${height}@${sampleRate}`;
  const had = known.get(key);
  if (had) return had;
  let video: Encoders['video'] | null = null;
  for (const t of VIDEO_TRIES)
    if (await canEncodeVideo('avc', { width, height, bitrate: t.bitrate, hardwareAcceleration: t.hardwareAcceleration }).catch(() => false)) {
      video = { codec: 'avc', ...t };
      break;
    }
  let audio: Encoders['audio'] | null = null;
  for (const bitrate of AUDIO_TRIES)
    if (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate, bitrate }).catch(() => false)) {
      audio = { codec: 'aac', bitrate };
      break;
    }
  if (!video) throw new Error(`this browser can’t encode H.264 video at ${width}×${height}`);
  if (!audio) throw new Error(`this browser can’t encode AAC audio at ${sampleRate / 1000} kHz stereo`);
  const e = { video, audio };
  known.set(key, e);
  return e;
}

/** a video's picture size */
async function sizeOf(video: Blob): Promise<{ width: number; height: number }> {
  const t = await new Input({ source: new BlobSource(video), formats: ALL_FORMATS }).getPrimaryVideoTrack();
  if (!t) throw new Error('this file has no picture');
  return { width: t.displayWidth, height: t.displayHeight };
}

/** the picture of `video`, encoded again at a steady frame rate, with `audio` as its sound (from its first frame on) */
export async function withAudio(video: Blob, audio: AudioBuffer, onProgress?: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  const output = mp4Output();
  const { width, height } = await sizeOf(video);
  const enc = await encoders(width, height, audio.sampleRate);
  const conv = await Conversion.init({ input, output, video: { ...enc.video, frameRate: FPS, forceTranscode: true }, audio: { discard: true }, composable: true, showWarnings: false });
  if (!conv.isValid) throw new Error('this video has no picture this browser can write as MP4');
  // the encoder's 1 comes before the file is written out: the last stretch is the writing
  if (onProgress) conv.onProgress = (p) => onProgress(0.95 * p);
  const sound = new AudioBufferSource({ ...enc.audio });
  output.addAudioTrack(sound);
  await output.start();
  const picture = conv.execute();
  await addAudio(sound, audio);
  sound.close();
  await picture;
  await output.finalize();
  onProgress?.(1);
  return blobOf(output);
}

/** `audio` into `sound`, a second at a time (so the muxer can interleave it with the picture) */
async function addAudio(sound: AudioBufferSource, audio: AudioBuffer, from = 0, to = audio.length) {
  const sr = audio.sampleRate;
  for (let at = from; at < to; at += sr) {
    const n = Math.min(sr, to - at);
    const part = new AudioBuffer({ length: n, numberOfChannels: audio.numberOfChannels, sampleRate: sr });
    for (let c = 0; c < audio.numberOfChannels; c++) part.copyToChannel(audio.getChannelData(c).subarray(at, at + n), c);
    await sound.add(part);
  }
}

/**
 * A rendered video: `frames` pictures of `canvas`, each drawn by `draw(i)` just before it is taken, and
 * `audio` as the sound — encoded as H.264 and AAC into a plain MP4, frame by frame, as fast as the machine can.
 */
export async function renderMp4(canvas: HTMLCanvasElement, audio: AudioBuffer, frames: number, fps: number, draw: (i: number) => Promise<void> | void): Promise<Blob> {
  const enc = await encoders(canvas.width, canvas.height, audio.sampleRate);
  const output = mp4Output();
  const picture = new CanvasSource(canvas, { ...enc.video, keyFrameInterval: 2 });
  output.addVideoTrack(picture, { frameRate: fps });
  const sound = new AudioBufferSource({ ...enc.audio });
  output.addAudioTrack(sound);
  await output.start();
  const sr = audio.sampleRate;
  let heard = 0;
  for (let i = 0; i < frames; i++) {
    await draw(i);
    await picture.add(i / fps, 1 / fps);
    // the sound keeps a second ahead of the picture
    const want = Math.min(audio.length, Math.round(((i + 1) / fps + 1) * sr));
    if (want - heard >= sr || i === frames - 1) {
      await addAudio(sound, audio, heard, i === frames - 1 ? audio.length : want);
      heard = i === frames - 1 ? audio.length : want;
    }
  }
  picture.close();
  sound.close();
  await output.finalize();
  return blobOf(output);
}

/** a video's sound, decoded in full (at its own rate) */
export async function videoAudio(video: Blob): Promise<AudioBuffer> {
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error('no sound');
  const parts: { at: number; buf: AudioBuffer }[] = [];
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) parts.push({ at: timestamp, buf: buffer });
  if (!parts.length) throw new Error('no sound');
  const sr = parts[0].buf.sampleRate;
  const ch = Math.max(...parts.map((p) => p.buf.numberOfChannels));
  const end = Math.max(...parts.map((p) => p.at + p.buf.duration));
  const out = new AudioBuffer({ length: Math.max(1, Math.ceil(end * sr)), numberOfChannels: ch, sampleRate: sr });
  for (const p of parts) {
    const at = Math.max(0, Math.round(p.at * sr));
    for (let c = 0; c < ch; c++) {
      const src = p.buf.getChannelData(Math.min(c, p.buf.numberOfChannels - 1));
      out.getChannelData(c).set(src.subarray(0, Math.min(src.length, out.length - at)), at);
    }
  }
  return out;
}

/** a take tap's frames as an AudioBuffer */
export function bufferOf(audio: { sampleRate: number; l: Float32Array; r: Float32Array }): AudioBuffer {
  const b = new AudioBuffer({ length: Math.max(1, audio.l.length), numberOfChannels: 2, sampleRate: audio.sampleRate });
  b.getChannelData(0).set(audio.l);
  b.getChannelData(1).set(audio.r);
  return b;
}

// ---------- lining two recordings of the same music up ----------

/** how finely the onsets are compared: frames a second */
const RATE = 500;

/** where the music changes: the rise of its loudness, frame by frame (in dB, so a master's compression matters little) */
export function onsets(ch: Float32Array[], sampleRate: number): Float32Array {
  const hop = sampleRate / RATE;
  const n = Math.floor(ch[0].length / hop);
  const out = new Float32Array(n);
  let prev = -100;
  for (let f = 0; f < n; f++) {
    let e = 0;
    const a = Math.floor(f * hop), b = Math.floor((f + 1) * hop);
    for (const c of ch) for (let i = a; i < b; i++) e += c[i] * c[i];
    const db = 10 * Math.log10(e / ((b - a) * ch.length) + 1e-10);
    out[f] = Math.max(0, db - prev);
    prev = db;
  }
  let mean = 0;
  for (const v of out) mean += v;
  mean /= n || 1;
  for (let f = 0; f < n; f++) out[f] -= mean;
  return out;
}

export interface Alignment {
  /** seconds into `other` where `ref` begins (negative: `other` begins that much later than `ref`) */
  seconds: number;
  /** how alike the two are, lined up so: 1 = the same onsets; above ~0.35 it is the same music (a master too) */
  confidence: number;
}

/** where `other` (onsets) sits against `ref` (onsets): ref[i] ≈ other[i + d] — d in frames, cross-correlated */
export function alignOnsets(ref: Float32Array, other: Float32Array): Alignment {
  let n = 1;
  while (n < ref.length + other.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(ref);
  br.set(other);
  fft(ar, ai);
  fft(br, bi);
  // conj(A) · B → c(d) = Σ ref[i] · other[i + d]
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const im = ar[i] * bi[i] - ai[i] * br[i];
    ar[i] = r;
    ai[i] = im;
  }
  fft(ar, ai, true);
  const at = (d: number) => ar[(d + n) % n];
  let best = 0, peak = -Infinity;
  for (let d = -(ref.length - 1); d < other.length; d++) if (at(d) > peak) (peak = at(d)), (best = d);
  // between frames: a parabola through the peak and its neighbours
  const y0 = at(best - 1), y2 = at(best + 1);
  const den = y0 - 2 * peak + y2;
  const frac = den < 0 ? (0.5 * (y0 - y2)) / den : 0;
  // how alike the two are where they overlap, at that lag: 1 = the same onsets, near 0 = other music
  let ab = 0, aa = 0, bb = 0;
  for (let i = Math.max(0, -best); i < ref.length && i + best < other.length; i++) {
    const x = ref[i], y = other[i + best];
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return { seconds: (best + frac) / RATE, confidence: ab / Math.sqrt(aa * bb + 1e-20) };
}

/** above this, two recordings are the same music */
export const SAME_MUSIC = 0.35;

export const align = (ref: AudioBuffer, other: AudioBuffer): Alignment =>
  alignOnsets(onsets(channels(ref), ref.sampleRate), onsets(channels(other), other.sampleRate));

const channels = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

/** `seconds` of `buf` from `from` seconds in, silence where it has none (before its start, after its end) */
export function cut(buf: AudioBuffer, from: number, seconds: number): AudioBuffer {
  const sr = buf.sampleRate;
  const len = Math.max(1, Math.round(seconds * sr));
  const out = new AudioBuffer({ length: len, numberOfChannels: Math.max(2, buf.numberOfChannels), sampleRate: sr });
  const start = Math.round(from * sr);
  for (let c = 0; c < out.numberOfChannels; c++) {
    const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
    const dst = out.getChannelData(c);
    const a = Math.max(0, -start), b = Math.min(len, src.length - start);
    if (b > a) dst.set(src.subarray(start + a, start + b), a);
  }
  return out;
}

/** an AudioBuffer as a 24-bit stereo WAV — what a mastering session wants */
export function wavOf(buf: AudioBuffer): Uint8Array {
  const ch = [buf.getChannelData(0), buf.getChannelData(Math.min(1, buf.numberOfChannels - 1))];
  const frames = buf.length;
  const bytes = frames * 6;
  const out = new Uint8Array(44 + bytes);
  const v = new DataView(out.buffer);
  const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * 6, true);
  v.setUint16(32, 6, true);
  v.setUint16(34, 24, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++)
    for (const c of ch) {
      const s = Math.max(-8388607, Math.min(8388607, Math.round(c[i] * 8388607)));
      out[o++] = s & 255;
      out[o++] = (s >> 8) & 255;
      out[o++] = (s >> 16) & 255;
    }
  return out;
}
