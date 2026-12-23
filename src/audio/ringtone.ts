import {
  AudioSegment,
  FadeCurveType,
  HookCandidate,
  MasteringParams,
  RingtoneExportOptions,
} from '../types/audio';
import { dbToLinear } from './analyzer';
import { buildMasteringChain } from './dspGraph';

/**
 * Evaluates normalized fade envelope gain in [0, 1] for a given curve shape.
 */
export function evalFadeCurve(t: number, curve: FadeCurveType): number {
  const x = Math.max(0, Math.min(1, t));
  if (curve === 'smooth') {
    // Raised-cosine S-curve (equal feel, ultra musical)
    return 0.5 - 0.5 * Math.cos(Math.PI * x);
  }
  if (curve === 'exp') {
    // Concave exponential swell
    return x * x * x;
  }
  return x;
}

/**
 * Scans the track's energy envelope and finds up to 3 distinct loudest/most
 * expressive candidate sections (e.g., chorus / drop) for instant ringtone trimming.
 */
export function findBestHooks(buffer: AudioBuffer, clipDurationSec: number): HookCandidate[] {
  const duration = buffer.duration;
  const clipLen = Math.min(clipDurationSec, duration);
  if (duration <= clipLen + 0.5) {
    return [{ id: 1, label: 'Весь трек', startSec: 0, endSec: duration, energyScore: 100 }];
  }

  const sr = buffer.sampleRate;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;

  const hopSec = 0.5;
  const hopSamples = Math.max(1, Math.floor(sr * hopSec));
  const numFrames = Math.floor(buffer.length / hopSamples);
  const frameRms = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(buffer.length, start + hopSamples);
    const step = Math.max(1, Math.floor((end - start) / 1024));
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += step) {
      const m = 0.5 * (left[i] + right[i]);
      sum += m * m;
      count++;
    }
    frameRms[f] = Math.sqrt(sum / Math.max(1, count));
  }

  const winFrames = Math.max(1, Math.round(clipLen / hopSec));
  const scores: { startFrame: number; score: number }[] = [];

  for (let start = 0; start + winFrames <= numFrames; start++) {
    let sum = 0;
    let transientBonus = 0;
    for (let k = 0; k < winFrames; k++) {
      const cur = frameRms[start + k];
      sum += cur;
      if (k > 0) {
        const diff = cur - frameRms[start + k - 1];
        if (diff > 0) transientBonus += diff * 0.35;
      }
    }
    const startPos = start / numFrames;
    const posBonus = startPos >= 0.08 && startPos <= 0.85 ? 1.04 : 0.96;
    scores.push({ startFrame: start, score: ((sum + transientBonus) / winFrames) * posBonus });
  }

  scores.sort((a, b) => b.score - a.score);
  const maxScore = scores[0]?.score || 1;
  const picked: HookCandidate[] = [];
  const minSeparationFrames = Math.max(winFrames * 0.55, Math.round(8 / hopSec));

  for (const cand of scores) {
    if (picked.length >= 3) break;
    const overlaps = picked.some(
      (p) => Math.abs(p.startSec / hopSec - cand.startFrame) < minSeparationFrames
    );
    if (overlaps) continue;
    const startSec = Math.max(0, Math.min(duration - clipLen, cand.startFrame * hopSec));
    picked.push({
      id: picked.length + 1,
      label: picked.length === 0 ? 'Яркий фрагмент' : `Вариант ${picked.length + 1}`,
      startSec: Math.round(startSec * 10) / 10,
      endSec: Math.round(Math.min(duration, startSec + clipLen) * 10) / 10,
      energyScore: Math.round((cand.score / maxScore) * 100),
    });
  }

  return picked;
}

export interface SilenceTrimResult {
  startSec: number;
  endSec: number;
  trimmedStartSec: number;
  trimmedEndSec: number;
}

export interface InternalSilenceAnalysis {
  keptSegments: AudioSegment[];
  removedRanges: { startSec: number; endSec: number }[];
  removedTotalSec: number;
}

/**
 * Finds the start & end times trimming leading and trailing silence below thresholdDb.
 */
export function detectSilenceBounds(
  buffer: AudioBuffer,
  thresholdDb = -46,
  padStartSec = 0.02,
  padEndSec = 0.08
): SilenceTrimResult {
  const threshLin = dbToLinear(thresholdDb);
  const sr = buffer.sampleRate;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const step = Math.max(1, Math.floor(sr * 0.005));

  let startSample = 0;
  let foundStart = false;
  for (let i = 0; i < buffer.length; i += step) {
    if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= threshLin) {
      startSample = Math.max(0, i - Math.floor(sr * padStartSec));
      foundStart = true;
      break;
    }
  }

  let endSample = buffer.length - 1;
  if (foundStart) {
    for (let i = buffer.length - 1; i >= startSample; i -= step) {
      if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= threshLin) {
        endSample = Math.min(buffer.length, i + Math.floor(sr * padEndSec));
        break;
      }
    }
  }

  const startSec = Math.round((startSample / sr) * 100) / 100;
  const endSec = Math.round(Math.max(Math.min(buffer.duration, startSec + 0.25), endSample / sr) * 100) / 100;
  return {
    startSec,
    endSec,
    trimmedStartSec: Math.round(startSec * 100) / 100,
    trimmedEndSec: Math.round(Math.max(0, buffer.duration - endSec) * 100) / 100,
  };
}

/**
 * Detects both edge silences and internal quiet pauses below thresholdDb lasting at least minSilenceSec.
 */
export function detectInternalSilences(
  buffer: AudioBuffer,
  thresholdDb = -42,
  minSilenceSec = 0.6,
  paddingSec = 0.06
): InternalSilenceAnalysis {
  const sr = buffer.sampleRate;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const threshLin = dbToLinear(thresholdDb);
  const hopSec = 0.02; // 20ms analysis frames
  const hopSamples = Math.max(1, Math.floor(sr * hopSec));
  const numFrames = Math.ceil(buffer.length / hopSamples);

  const isSilent = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const s = f * hopSamples;
    const e = Math.min(buffer.length, s + hopSamples);
    let peak = 0;
    const stride = Math.max(1, Math.floor((e - s) / 128));
    for (let i = s; i < e; i += stride) {
      const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (a > peak) peak = a;
    }
    if (peak < threshLin) isSilent[f] = 1;
  }

  const minSilentFrames = Math.max(1, Math.ceil(minSilenceSec / hopSec));
  const padFrames = Math.round(paddingSec / hopSec);
  const removedRanges: { startSec: number; endSec: number }[] = [];

  let i = 0;
  while (i < numFrames) {
    if (!isSilent[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < numFrames && isSilent[j]) j++;
    const runLen = j - i;
    if (runLen >= minSilentFrames) {
      const isLeading = i === 0;
      const isTrailing = j === numFrames;
      const rs = isLeading ? 0 : Math.min(numFrames, i + padFrames);
      const re = isTrailing ? numFrames : Math.max(rs, j - padFrames);
      if (re > rs) {
        removedRanges.push({
          startSec: Math.round(rs * hopSec * 100) / 100,
          endSec: Math.round(Math.min(buffer.duration, re * hopSec) * 100) / 100,
        });
      }
    }
    i = j;
  }

  const keptSegments: AudioSegment[] = [];
  let cursor = 0;
  let removedTotalSec = 0;
  removedRanges.forEach((r, idx) => {
    removedTotalSec += r.endSec - r.startSec;
    if (r.startSec - cursor >= 0.12) {
      keptSegments.push({
        id: `keep_${idx + 1}`,
        label: `Фрагмент ${keptSegments.length + 1}`,
        startSec: Math.round(cursor * 100) / 100,
        endSec: Math.round(r.startSec * 100) / 100,
      });
    }
    cursor = Math.max(cursor, r.endSec);
  });

  if (buffer.duration - cursor >= 0.12) {
    keptSegments.push({
      id: `keep_last`,
      label: `Фрагмент ${keptSegments.length + 1}`,
      startSec: Math.round(cursor * 100) / 100,
      endSec: Math.round(buffer.duration * 100) / 100,
    });
  }

  if (keptSegments.length === 0) {
    keptSegments.push({
      id: 'keep_all',
      label: 'Весь трек',
      startSec: 0,
      endSec: Math.round(buffer.duration * 100) / 100,
    });
  }

  return {
    keptSegments,
    removedRanges,
    removedTotalSec: Math.round(removedTotalSec * 100) / 100,
  };
}

/**
 * Creates a new trimmed AudioBuffer keeping [startSec, endSec] with tiny de-click ramps.
 */
export function extractTrimmedBuffer(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer {
  const sr = source.sampleRate;
  const sFrame = Math.max(0, Math.min(source.length - 1, Math.floor(startSec * sr)));
  const eFrame = Math.max(sFrame + 1, Math.min(source.length, Math.floor(endSec * sr)));
  const len = eFrame - sFrame;
  const out = new AudioBuffer({
    numberOfChannels: source.numberOfChannels,
    length: len,
    sampleRate: sr,
  });
  const ramp = Math.min(Math.floor(sr * 0.008), Math.floor(len * 0.1));
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(sFrame, eFrame));
    for (let i = 0; i < ramp; i++) {
      const g = i / ramp;
      dst[i] *= g;
      dst[len - 1 - i] *= g;
    }
  }
  return out;
}

/**
 * Removes given segments list and stitches kept segments cleanly with short crossfade.
 */
export function stitchSegmentsRaw(
  source: AudioBuffer,
  keptSegments: AudioSegment[],
  crossfadeSec = 0.035
): AudioBuffer {
  const sr = source.sampleRate;
  const segLens = keptSegments.map((s) =>
    Math.max(1, Math.round((Math.min(source.duration, s.endSec) - Math.max(0, s.startSec)) * sr))
  );
  const cfMax = Math.round(crossfadeSec * sr);
  let total = 0;
  segLens.forEach((len, i) => {
    total += len;
    if (i > 0) total -= Math.min(cfMax, Math.floor(Math.min(segLens[i - 1], len) * 0.4));
  });
  total = Math.max(1, total);

  const out = new AudioBuffer({
    numberOfChannels: source.numberOfChannels,
    length: total,
    sampleRate: sr,
  });

  let writePos = 0;
  for (let sIdx = 0; sIdx < keptSegments.length; sIdx++) {
    const seg = keptSegments[sIdx];
    const sFrame = Math.floor(Math.max(0, seg.startSec) * sr);
    const len = segLens[sIdx];
    const cf =
      sIdx > 0 ? Math.min(cfMax, Math.floor(Math.min(segLens[sIdx - 1], len) * 0.4)) : 0;

    for (let ch = 0; ch < source.numberOfChannels; ch++) {
      const src = source.getChannelData(ch);
      const dst = out.getChannelData(ch);
      const base = writePos - cf;
      for (let i = 0; i < len; i++) {
        const readIdx = Math.min(source.length - 1, sFrame + i);
        const targetIdx = base + i;
        if (targetIdx < 0 || targetIdx >= total) continue;
        if (i < cf && cf > 0) {
          const t = i / cf;
          dst[targetIdx] = dst[targetIdx] * Math.cos(t * Math.PI * 0.5) + src[readIdx] * Math.sin(t * Math.PI * 0.5);
        } else {
          dst[targetIdx] = src[readIdx];
        }
      }
    }
    writePos += len - cf;
  }
  return out;
}

/**
 * Splits a track into equal-duration parts (e.g., 15s / 30s / 60s for Stories/Reels/Ringtones).
 */
export function buildEqualSplitSegments(duration: number, chunkSec: number): AudioSegment[] {
  const safeChunk = Math.max(2, chunkSec);
  const segments: AudioSegment[] = [];
  let t = 0;
  let idx = 1;
  while (t < duration - 0.5) {
    const end = Math.min(duration, t + safeChunk);
    segments.push({
      id: `part_${idx}`,
      label: `Часть ${idx}`,
      startSec: Math.round(t * 10) / 10,
      endSec: Math.round(end * 10) / 10,
    });
    t = end;
    idx++;
  }
  return segments;
}

/**
 * Computes the remaining segments when cutting out a middle range [cutStart, cutEnd].
 */
export function buildCutOutMiddleSegments(
  duration: number,
  cutStart: number,
  cutEnd: number
): AudioSegment[] {
  const s = Math.max(0, Math.min(duration, cutStart));
  const e = Math.max(s, Math.min(duration, cutEnd));
  const out: AudioSegment[] = [];
  if (s > 0.2) {
    out.push({ id: 'keep_left', label: 'Начало', startSec: 0, endSec: s });
  }
  if (duration - e > 0.2) {
    out.push({ id: 'keep_right', label: 'Продолжение', startSec: e, endSec: duration });
  }
  return out;
}

/**
 * Renders and stitches one or more segments with smooth crossfades, custom fade curve
 * shapes (linear / smooth S-curve / exponential), speed/pitch shift, reverse, active
 * mastering chain, phone-speaker clarity boost, mono downmix, and true-peak normalization.
 */
export async function renderRingtoneBuffer(
  sourceBuffer: AudioBuffer,
  params: MasteringParams,
  options: RingtoneExportOptions
): Promise<AudioBuffer> {
  const validSegs = options.segments
    .map((s) => ({
      startSec: Math.max(0, Math.min(sourceBuffer.duration - 0.1, s.startSec)),
      endSec: Math.max(0.1, Math.min(sourceBuffer.duration, s.endSec)),
    }))
    .filter((s) => s.endSec - s.startSec >= 0.15);

  if (validSegs.length === 0) {
    throw new Error('Нет корректных фрагментов для экспорта');
  }

  const speed = Math.max(0.5, Math.min(1.8, options.speed));
  const outChannels = options.mono ? 1 : sourceBuffer.numberOfChannels;
  const srcSr = sourceBuffer.sampleRate;
  const crossfadeSec = Math.max(0, Math.min(1.5, options.crossfadeSec));

  // Step 1: Assemble stitched buffer in source sample rate with smooth equal-power crossfades
  let totalRawLen = 0;
  const segLengths = validSegs.map((s) => Math.max(1, Math.round((s.endSec - s.startSec) * srcSr)));
  const cfSamplesMax = Math.round(crossfadeSec * srcSr);

  segLengths.forEach((len, i) => {
    totalRawLen += len;
    if (i > 0) {
      const cf = Math.min(cfSamplesMax, Math.floor(Math.min(segLengths[i - 1], len) * 0.45));
      totalRawLen -= cf;
    }
  });
  totalRawLen = Math.max(1, totalRawLen);

  const stitched = new AudioBuffer({
    numberOfChannels: sourceBuffer.numberOfChannels,
    length: totalRawLen,
    sampleRate: srcSr,
  });

  let writePos = 0;
  for (let sIdx = 0; sIdx < validSegs.length; sIdx++) {
    const seg = validSegs[sIdx];
    const startFrame = Math.floor(seg.startSec * srcSr);
    const len = segLengths[sIdx];
    const cf =
      sIdx > 0
        ? Math.min(cfSamplesMax, Math.floor(Math.min(segLengths[sIdx - 1], len) * 0.45))
        : 0;

    for (let ch = 0; ch < sourceBuffer.numberOfChannels; ch++) {
      const srcData = sourceBuffer.getChannelData(ch);
      const dstData = stitched.getChannelData(ch);
      const baseWrite = writePos - cf;
      for (let i = 0; i < len; i++) {
        const readIdx = Math.min(sourceBuffer.length - 1, startFrame + i);
        const sample = srcData[readIdx];
        const targetIdx = baseWrite + i;
        if (targetIdx < 0 || targetIdx >= totalRawLen) continue;
        if (i < cf && cf > 0) {
          // Equal-power crossfade between outgoing previous tail and incoming segment
          const t = i / cf;
          const gainOut = Math.cos(t * Math.PI * 0.5);
          const gainIn = Math.sin(t * Math.PI * 0.5);
          dstData[targetIdx] = dstData[targetIdx] * gainOut + sample * gainIn;
        } else {
          dstData[targetIdx] = sample;
        }
      }
    }
    writePos += len - cf;
  }

  // Optional reverse before DSP/fades
  if (options.reverse) {
    for (let ch = 0; ch < stitched.numberOfChannels; ch++) {
      stitched.getChannelData(ch).reverse();
    }
  }

  // Step 2: Resample + Speed shift + Mastering chain + Phone-speaker clarity
  const outDuration = Math.max(0.25, stitched.duration / speed);
  const outSampleRate = options.sampleRate;
  const outFrames = Math.max(1, Math.ceil(outDuration * outSampleRate));

  const offline = new OfflineAudioContext(outChannels, outFrames, outSampleRate);
  const src = offline.createBufferSource();
  src.buffer = stitched;
  src.playbackRate.value = speed;

  let tail: AudioNode = src;

  if (options.applyMastering) {
    const chain = buildMasteringChain(offline, params);
    tail.connect(chain.input);
    tail = chain.output;
  }

  if (options.phoneBoost) {
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 135;
    hp.Q.value = 0.7;

    const midPresence = offline.createBiquadFilter();
    midPresence.type = 'peaking';
    midPresence.frequency.value = 2600;
    midPresence.Q.value = 1.0;
    midPresence.gain.value = 2.6;

    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.01;
    comp.release.value = 0.12;

    tail.connect(hp);
    hp.connect(midPresence);
    midPresence.connect(comp);
    tail = comp;
  }

  tail.connect(offline.destination);
  src.start(0);

  const rendered = await offline.startRendering();

  // Step 3: Apply exact shaped Fade-In / Fade-Out curve sample-accurately
  const fiFrames = Math.min(
    Math.floor(rendered.length * 0.48),
    Math.round(options.fadeInSec * outSampleRate)
  );
  const foFrames = Math.min(
    Math.floor(rendered.length * 0.48),
    Math.round(options.fadeOutSec * outSampleRate)
  );

  for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
    const data = rendered.getChannelData(ch);
    if (fiFrames > 0) {
      for (let i = 0; i < fiFrames; i++) {
        data[i] *= evalFadeCurve(i / fiFrames, options.fadeCurve);
      }
    }
    if (foFrames > 0) {
      const startFo = rendered.length - foFrames;
      for (let i = 0; i < foFrames; i++) {
        data[startFo + i] *= evalFadeCurve(1 - i / foFrames, options.fadeCurve);
      }
    }
  }

  // Step 4: Peak normalize so ringtone sounds loud & clean on any device
  const targetPeakLin = dbToLinear(options.normalizeDb);
  let maxAbs = 0;
  for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
    const data = rendered.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > maxAbs) maxAbs = a;
    }
  }
  if (maxAbs > 1e-6) {
    const scale = targetPeakLin / maxAbs;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.max(-1, Math.min(1, data[i] * scale));
      }
    }
  }

  return rendered;
}
