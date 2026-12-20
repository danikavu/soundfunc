import { ALL_FORMATS, AudioBufferSource, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } from 'mediabunny';

/**
 * Video files that other programs take. A browser's MediaRecorder writes a *fragmented* MP4 (or WebM):
 * Ableton calls it corrupted and phones read its length from the first fragment (a few seconds). Here a take
 * becomes a plain MP4 — H.264 and AAC, one index at the front, the real duration — copied, not re-encoded,
 * when the codecs already fit. And its audio can be swapped for a mastered mix, lined up by ear (see align).
 */

const mp4Output = () => new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
const blobOf = (o: Output) => new Blob([(o.target as BufferTarget).buffer!], { type: 'video/mp4' });

/** a recorded take as a plain MP4: H.264 + AAC, copied when it can be */
export async function finalizeVideo(take: Blob): Promise<Blob> {
  const input = new Input({ source: new BlobSource(take), formats: ALL_FORMATS });
  const output = mp4Output();
  const conv = await Conversion.init({ input, output, video: { codec: 'avc' }, audio: { codec: 'aac', bitrate: 256_000 }, showWarnings: false });
  // the sound must come along: a take whose audio would be dropped (a codec this browser can't write) is not "fixed"
  const hadAudio = !!(await input.getPrimaryAudioTrack());
  const lost = conv.discardedTracks.filter((d) => d.track.type === 'audio');
  if (hadAudio && lost.length) throw new Error(`the take’s sound would be lost (${lost.map((d) => d.reason).join(', ')})`);
  if (!conv.isValid) throw new Error(`can’t write this take as MP4 (${conv.discardedTracks.map((d) => d.reason).join(', ')})`);
  await conv.execute();
  const out = blobOf(output);
  if (hadAudio && !(await new Input({ source: new BlobSource(out), formats: ALL_FORMATS }).getPrimaryAudioTrack())) throw new Error('the MP4 came out without its sound');
  return out;
}

/** the video of `video` with `audio` as its sound (from its first frame on), as a plain MP4 */
export async function withAudio(video: Blob, audio: AudioBuffer): Promise<Blob> {
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  const output = mp4Output();
  const conv = await Conversion.init({ input, output, video: { codec: 'avc' }, audio: { discard: true }, composable: true, showWarnings: false });
  if (!conv.isValid) throw new Error('this video has no picture this browser can write as MP4');
  const sound = new AudioBufferSource({ codec: 'aac', bitrate: 256_000 });
  output.addAudioTrack(sound);
  await output.start();
  const picture = conv.execute();
  // a second at a time, so the muxer can interleave it with the picture
  const sr = audio.sampleRate;
  for (let at = 0; at < audio.length; at += sr) {
    const n = Math.min(sr, audio.length - at);
    const part = new AudioBuffer({ length: n, numberOfChannels: audio.numberOfChannels, sampleRate: sr });
    for (let c = 0; c < audio.numberOfChannels; c++) part.copyToChannel(audio.getChannelData(c).subarray(at, at + n), c);
    await sound.add(part);
  }
  sound.close();
  await picture;
  await output.finalize();
  return blobOf(output);
}

/** any audio (or a video's sound) the browser can read, as stereo at 48 kHz */
export async function decodeAudio(file: Blob): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: 48_000 });
  return ctx.decodeAudioData(await file.arrayBuffer());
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

/** in-place radix-2 FFT (inverse: conjugate in, conjugate and scale out) */
function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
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
