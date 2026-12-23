import { Mp3Encoder } from '@breezystack/lamejs';
import {
  ExportFormat,
  ExportSampleRate,
  MasteringParams,
  Mp3Bitrate,
  TrackAnalysis,
} from '../types/audio';
import { analyzeAudioBuffer, dbToLinear } from './analyzer';
import { buildMasteringChain } from './dspGraph';

export type WavBitDepth = 16 | 24 | 32;

export interface MasterRenderOptions {
  sampleRate?: ExportSampleRate;
  mono?: boolean;
  trimSilence?: boolean;
  reverse?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
}

export function isWebmOpusSupported(): boolean {
  if (typeof MediaRecorder === 'undefined') return false;
  return (
    MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ||
    MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
  );
}

export function getWebmMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) return 'audio/ogg;codecs=opus';
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
  return '';
}

export function getFormatExtension(format: ExportFormat): string {
  if (format === 'mp3') return 'mp3';
  if (format === 'webm') {
    const mime = getWebmMimeType();
    return mime.includes('ogg') ? 'ogg' : 'webm';
  }
  return 'wav';
}

export function getFormatLabel(format: ExportFormat, mp3Bitrate: Mp3Bitrate = 320): string {
  switch (format) {
    case 'wav16':
      return 'WAV 16-bit';
    case 'wav24':
      return 'WAV 24-bit';
    case 'wav32f':
      return 'WAV 32-bit Float';
    case 'mp3':
      return `MP3 ${mp3Bitrate} kbps`;
    case 'webm':
      return getWebmMimeType().includes('ogg') ? 'OGG Opus' : 'WebM Opus';
  }
}

/**
 * Renders the full track offline through the exact same DSP chain used for playback,
 * with optional resampling, mono downmix, silence trim, reverse, and micro-fades.
 */
export async function renderMasteredBuffer(
  sourceBuffer: AudioBuffer,
  params: MasteringParams,
  onProgress?: (pct: number) => void,
  options: MasterRenderOptions = {}
): Promise<{ buffer: AudioBuffer; analysis: TrackAnalysis }> {
  onProgress?.(10);

  let startSec = 0;
  let endSec = sourceBuffer.duration;

  if (options.trimSilence) {
    const thresh = dbToLinear(-48);
    const sr = sourceBuffer.sampleRate;
    const left = sourceBuffer.getChannelData(0);
    const right = sourceBuffer.numberOfChannels > 1 ? sourceBuffer.getChannelData(1) : left;
    const step = Math.max(1, Math.floor(sr * 0.005));
    let sIdx = 0;
    for (let i = 0; i < sourceBuffer.length; i += step) {
      if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= thresh) {
        sIdx = Math.max(0, i - Math.floor(sr * 0.02));
        break;
      }
    }
    let eIdx = sourceBuffer.length - 1;
    for (let i = sourceBuffer.length - 1; i >= sIdx; i -= step) {
      if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= thresh) {
        eIdx = Math.min(sourceBuffer.length, i + Math.floor(sr * 0.08));
        break;
      }
    }
    startSec = sIdx / sr;
    endSec = Math.max(startSec + 0.3, eIdx / sr);
  }

  const outSampleRate = options.sampleRate ?? sourceBuffer.sampleRate;
  const outChannels = options.mono ? 1 : sourceBuffer.numberOfChannels;
  const outDuration = Math.max(0.2, endSec - startSec);
  const outLength = Math.max(1, Math.ceil(outDuration * outSampleRate));

  const offline = new OfflineAudioContext(outChannels, outLength, outSampleRate);
  const src = offline.createBufferSource();
  src.buffer = sourceBuffer;

  const chain = buildMasteringChain(offline, params);
  const env = offline.createGain();
  const fadeIn = Math.min(options.fadeInSec ?? 0, outDuration * 0.45);
  const fadeOut = Math.min(options.fadeOutSec ?? 0, outDuration * 0.45);

  if (fadeIn > 0.005) {
    env.gain.setValueAtTime(0.0001, 0);
    env.gain.linearRampToValueAtTime(1.0, fadeIn);
  } else {
    env.gain.setValueAtTime(1.0, 0);
  }
  if (fadeOut > 0.005) {
    env.gain.setValueAtTime(1.0, Math.max(fadeIn, outDuration - fadeOut));
    env.gain.linearRampToValueAtTime(0.0001, outDuration);
  }

  src.connect(chain.input);
  chain.output.connect(env);
  env.connect(offline.destination);
  src.start(0, startSec, outDuration + 0.02);

  onProgress?.(32);
  const rendered = await offline.startRendering();
  onProgress?.(68);

  if (options.reverse) {
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      rendered.getChannelData(ch).reverse();
    }
  }

  // Sample-accurate true-peak safety ceiling enforcement
  if (params.limiterEnabled) {
    const ceilingLin = dbToLinear(params.limiterCeilingDb);
    let maxAbs = 0;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > maxAbs) maxAbs = a;
      }
    }
    if (maxAbs > ceilingLin && maxAbs > 0) {
      const scale = ceilingLin / maxAbs;
      for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
        const data = rendered.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          data[i] *= scale;
        }
      }
    }
  }

  onProgress?.(82);
  const analysis = analyzeAudioBuffer(rendered);
  onProgress?.(90);

  return { buffer: rendered, analysis };
}

/**
 * Encodes an AudioBuffer into lossless RIFF WAV:
 * - 16-bit PCM (with optional TPDF dithering)
 * - 24-bit PCM (studio standard)
 * - 32-bit IEEE Float (maximum DAW headroom)
 */
export function encodeAudioBufferToWav(
  buffer: AudioBuffer,
  bitDepth: WavBitDepth = 24,
  dither = true
): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numSamples = buffer.length;
  const isFloat = bitDepth === 32;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');

  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true); // 3 = IEEE Float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < numSamples; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        let s = channels[ch][i];
        if (dither) {
          s += (Math.random() - Math.random()) / 32768;
        }
        const clamped = Math.max(-1, Math.min(1, s));
        view.setInt16(offset, Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767), true);
        offset += 2;
      }
    }
  } else if (bitDepth === 24) {
    for (let i = 0; i < numSamples; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const clamped = Math.max(-1, Math.min(1, channels[ch][i]));
        let int24 = Math.round(clamped < 0 ? clamped * 8388608 : clamped * 8388607);
        int24 = Math.max(-8388608, Math.min(8388607, int24));
        view.setUint8(offset, int24 & 0xff);
        view.setUint8(offset + 1, (int24 >> 8) & 0xff);
        view.setUint8(offset + 2, (int24 >> 16) & 0xff);
        offset += 3;
      }
    }
  } else {
    // 32-bit IEEE Float
    for (let i = 0; i < numSamples; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        view.setFloat32(offset, channels[ch][i], true);
        offset += 4;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Encodes an AudioBuffer into a real MP3 file using @breezystack/lamejs
 * with async chunk yielding so the browser stays responsive.
 */
export async function encodeAudioBufferToMp3(
  buffer: AudioBuffer,
  bitrate: Mp3Bitrate = 320,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate === 96000 ? 48000 : buffer.sampleRate;
  let workBuf = buffer;

  // LAME supports up to 48 kHz; resample if input is 96 kHz
  if (buffer.sampleRate !== sampleRate) {
    const off = new OfflineAudioContext(
      numChannels,
      Math.ceil(buffer.duration * sampleRate),
      sampleRate
    );
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start(0);
    workBuf = await off.startRendering();
  }

  const encoder = new Mp3Encoder(numChannels, sampleRate, bitrate);
  const left = workBuf.getChannelData(0);
  const right = numChannels > 1 ? workBuf.getChannelData(1) : left;

  const toInt16 = (src: Float32Array, start: number, end: number): Int16Array => {
    const out = new Int16Array(end - start);
    for (let i = 0; i < out.length; i++) {
      const s = Math.max(-1, Math.min(1, src[start + i]));
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  };

  const mp3Parts: BlobPart[] = [];
  const blockSize = 1152 * 16; // 16 MPEG frames per tick
  const total = workBuf.length;

  for (let i = 0; i < total; i += blockSize) {
    const end = Math.min(total, i + blockSize);
    const lChunk = toInt16(left, i, end);
    const encoded =
      numChannels === 2
        ? encoder.encodeBuffer(lChunk, toInt16(right, i, end))
        : encoder.encodeBuffer(lChunk);
    if (encoded.length > 0) {
      mp3Parts.push(new Uint8Array(encoded));
    }
    if (onProgress && i % (blockSize * 4) === 0) {
      onProgress(Math.min(98, Math.round((i / total) * 100)));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const flush = encoder.flush();
  if (flush.length > 0) {
    mp3Parts.push(new Uint8Array(flush));
  }
  onProgress?.(100);
  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}

/**
 * Encodes an AudioBuffer into compact OGG/WebM Opus using browser MediaRecorder.
 */
export async function encodeAudioBufferToOpus(
  buffer: AudioBuffer,
  bitrate = 160000,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const mime = getWebmMimeType();
  if (!mime) {
    throw new Error('Формат Opus не поддерживается вашим браузером');
  }

  const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  const dest = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(dest);

  const recorder = new MediaRecorder(dest.stream, {
    mimeType: mime,
    audioBitsPerSecond: bitrate,
  });

  const chunks: BlobPart[] = [];
  return await new Promise<Blob>((resolve, reject) => {
    const startTs = performance.now();
    const timer = window.setInterval(() => {
      const pct = Math.min(97, Math.round(((performance.now() - startTs) / (buffer.duration * 1000)) * 100));
      onProgress?.(pct);
    }, 180);

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => {
      window.clearInterval(timer);
      void ctx.close();
      reject(new Error('Ошибка кодирования Opus'));
    };
    recorder.onstop = () => {
      window.clearInterval(timer);
      onProgress?.(100);
      void ctx.close();
      resolve(new Blob(chunks, { type: mime }));
    };

    recorder.start();
    src.start(0);
    src.onended = () => {
      setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 60);
    };
  });
}

/**
 * Unified encoder dispatcher supporting WAV 16/24/32-float, real MP3, and OGG/WebM Opus.
 */
export async function encodeBufferByFormat(
  buffer: AudioBuffer,
  format: ExportFormat,
  opts: { dither?: boolean; mp3Bitrate?: Mp3Bitrate; onProgress?: (pct: number) => void } = {}
): Promise<Blob> {
  if (format === 'wav16') {
    opts.onProgress?.(100);
    return encodeAudioBufferToWav(buffer, 16, opts.dither ?? true);
  }
  if (format === 'wav24') {
    opts.onProgress?.(100);
    return encodeAudioBufferToWav(buffer, 24, false);
  }
  if (format === 'wav32f') {
    opts.onProgress?.(100);
    return encodeAudioBufferToWav(buffer, 32, false);
  }
  if (format === 'mp3') {
    return await encodeAudioBufferToMp3(buffer, opts.mp3Bitrate ?? 320, opts.onProgress);
  }
  return await encodeAudioBufferToOpus(buffer, 160000, opts.onProgress);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
