import {
  SpectralBands,
  TargetProfileId,
  TrackAcousticProfile,
  TrackAnalysis,
  TrackDiagnostic,
} from '../types/audio';

const EPS = 1e-12;

export function linearToDb(value: number): number {
  return 20 * Math.log10(Math.max(value, EPS));
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Simple in-place radix-2 Cooley-Tukey FFT for spectral analysis.
 */
function fftRadix2(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const angle = step * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIdx = i + k;
        const oddIdx = i + k + half;
        const tr = wr * real[oddIdx] - wi * imag[oddIdx];
        const ti = wr * imag[oddIdx] + wi * real[oddIdx];
        real[oddIdx] = real[evenIdx] - tr;
        imag[oddIdx] = imag[evenIdx] - ti;
        real[evenIdx] += tr;
        imag[evenIdx] += ti;
      }
    }
  }
}

/**
 * Apply ITU-R BS.1770-4 style K-weighting biquad cascade (high shelf + high pass)
 * to a mono sum buffer for accurate perceived loudness estimation.
 */
function applyKWeightingFilter(signal: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(signal.length);

  // Stage 1: High-shelf (~+4 dB above ~1500 Hz)
  const f0Shelf = 1681.974450955533;
  const gShelf = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0Shelf) / sampleRate);
  const vh = Math.pow(10, gShelf / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0_1 = 1 + k1 / qShelf + k1 * k1;
  const b0_1 = (vh + (vb * k1) / qShelf + k1 * k1) / a0_1;
  const b1_1 = (2 * (k1 * k1 - vh)) / a0_1;
  const b2_1 = (vh - (vb * k1) / qShelf + k1 * k1) / a0_1;
  const a1_1 = (2 * (k1 * k1 - 1)) / a0_1;
  const a2_1 = (1 - k1 / qShelf + k1 * k1) / a0_1;

  // Stage 2: High-pass (~38 Hz RLB weighting)
  const f0Hp = 38.13547087602444;
  const qHp = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f0Hp) / sampleRate);
  const a0_2 = 1 + k2 / qHp + k2 * k2;
  const b0_2 = 1 / a0_2;
  const b1_2 = -2 / a0_2;
  const b2_2 = 1 / a0_2;
  const a1_2 = (2 * (k2 * k2 - 1)) / a0_2;
  const a2_2 = (1 - k2 / qHp + k2 * k2) / a0_2;

  let z1_1 = 0;
  let z2_1 = 0;
  let z1_2 = 0;
  let z2_2 = 0;

  for (let i = 0; i < signal.length; i++) {
    const x = signal[i];
    const y1 = b0_1 * x + z1_1;
    z1_1 = b1_1 * x - a1_1 * y1 + z2_1;
    z2_1 = b2_1 * x - a2_1 * y1;

    const y2 = b0_2 * y1 + z1_2;
    z1_2 = b1_2 * y1 - a1_2 * y2 + z2_2;
    z2_2 = b2_2 * y1 - a2_2 * y2;

    out[i] = y2;
  }
  return out;
}

function estimateTruePeakSample(samples: Float32Array): number {
  let maxAbs = 0;
  const len = samples.length;
  for (let i = 0; i < len; i++) {
    const s = Math.abs(samples[i]);
    if (s > maxAbs) maxAbs = s;
  }
  // 4-point cubic Catmull-Rom interpolation around loud peaks to catch inter-sample overs
  const threshold = maxAbs * 0.85;
  let truePeak = maxAbs;
  for (let i = 1; i < len - 2; i++) {
    if (Math.abs(samples[i]) > threshold || Math.abs(samples[i + 1]) > threshold) {
      const p0 = samples[i - 1];
      const p1 = samples[i];
      const p2 = samples[i + 1];
      const p3 = samples[i + 2];
      for (let t = 0.25; t <= 0.75; t += 0.25) {
        const t2 = t * t;
        const t3 = t2 * t;
        const val =
          0.5 *
          (2 * p1 +
            (-p0 + p2) * t +
            (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
            (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
        const av = Math.abs(val);
        if (av > truePeak) truePeak = av;
      }
    }
  }
  return truePeak;
}

function buildDiagnostics(
  lufs: number,
  truePeakDb: number,
  crestDb: number,
  correlation: number,
  widthRatio: number,
  clippedSamples: number,
  dcOffset: number,
  spectrum: SpectralBands,
  profile: TrackAcousticProfile
): TrackDiagnostic[] {
  const diagnostics: TrackDiagnostic[] = [];

  if (truePeakDb >= -0.05 || clippedSamples > 12) {
    diagnostics.push({
      level: 'issue',
      title: 'Обнаружены перегрузки и клиппинг',
      detail: `Пик достигает ${truePeakDb.toFixed(1)} dBTP (клип-отсчётов: ${clippedSamples}). Лимитер снизит уровень до безопасного потолка.`,
    });
  } else if (truePeakDb > -0.5) {
    diagnostics.push({
      level: 'warn',
      title: 'Мало запаса по пикам',
      detail: `True Peak ${truePeakDb.toFixed(1)} dBTP — при сжатии в MP3/AAC возможны искажения.`,
    });
  }

  if (profile.mudScoreDb >= 1.6) {
    diagnostics.push({
      level: 'warn',
      title: `Резонанс «каши» около ${profile.mudPeakHz} Гц`,
      detail: `Локальный горб +${profile.mudScoreDb.toFixed(1)} дБ в нижней середине${
        profile.lowMudSideRatio > 0.36 ? ' и лишний стерео-низ в боковом канале' : ''
      }. Модуль «Анти-каша» прицельно очистит эту зону.`,
    });
  } else if (spectrum.lowMid > 1.8) {
    diagnostics.push({
      level: 'warn',
      title: 'Мутная нижняя середина',
      detail: `Избыток энергии в районе 250–1000 Гц (+${spectrum.lowMid.toFixed(1)} дБ) снижает прозрачность.`,
    });
  }

  if (profile.harshnessDb >= 1.8) {
    diagnostics.push({
      level: 'warn',
      title: `Резкость и сибилянты на ${(profile.harshPeakHz / 1000).toFixed(1)} кГц`,
      detail: `Выделенный пик жёсткости (+${profile.harshnessDb.toFixed(1)} дБ). Де-эссер автоматически настроен на эту частоту.`,
    });
  }

  if (profile.detailDeficitDb >= 1.6 || spectrum.air < -3.0) {
    diagnostics.push({
      level: 'warn',
      title: 'Скрытая детализация и мало «воздуха»',
      detail: `Провал читаемости в районе ${(profile.detailFocusHz / 1000).toFixed(1)} кГц. Поднимем артикуляцию и микродинамику.`,
    });
  }

  if (lufs < -19) {
    diagnostics.push({
      level: 'warn',
      title: 'Заметно тихий микс',
      detail: `Интегральная громкость ${lufs.toFixed(1)} LUFS — на стримингах трек прозвучит тише референсов.`,
    });
  } else if (lufs > -8.5) {
    diagnostics.push({
      level: 'warn',
      title: 'Высокая плотность громкости',
      detail: `Громкость ${lufs.toFixed(1)} LUFS — компрессия будет минимальной, чтобы не зажать атаку.`,
    });
  } else {
    diagnostics.push({
      level: 'ok',
      title: 'Адекватный уровень громкости',
      detail: `Исходная громкость ${lufs.toFixed(1)} LUFS хорошо подходит для точной финальной полировки.`,
    });
  }

  if (crestDb < 6.0) {
    diagnostics.push({
      level: 'warn',
      title: 'Пережатая динамика',
      detail: `Crest-фактор ${crestDb.toFixed(1)} дБ. Применим обход тяжёлой компрессии и сохраним транзиенты.`,
    });
  } else if (crestDb > 14.5) {
    diagnostics.push({
      level: 'ok',
      title: 'Широкий динамический диапазон',
      detail: `Crest-фактор ${crestDb.toFixed(1)} дБ (LRA ${profile.loudnessRangeLu.toFixed(1)} LU) — большой запас для аккуратного уплотнения.`,
    });
  }

  if (profile.subRumbleDb > 1.5) {
    diagnostics.push({
      level: 'warn',
      title: 'Инфразвуковой гул ниже 36 Гц',
      detail: `Лишняя энергия в саб-низу (+${profile.subRumbleDb.toFixed(1)} дБ) крадёт запас громкости — фильтр срежет её автоматически.`,
    });
  } else if (spectrum.sub < -2.5) {
    diagnostics.push({
      level: 'warn',
      title: 'Лёгкий суб-бас',
      detail: `В полосе 20–80 Гц не хватает опоры (${spectrum.sub.toFixed(1)} дБ).`,
    });
  }

  if (correlation < 0.15) {
    diagnostics.push({
      level: 'issue',
      title: 'Риск фазовых проблем',
      detail: `Стереокорреляция ${correlation.toFixed(2)} — при суммировании в моно часть звуков пропадёт.`,
    });
  } else if (profile.lowEndCorrelation < 0.45 && widthRatio > 0.2) {
    diagnostics.push({
      level: 'warn',
      title: 'Расползающийся бас в стерео',
      detail: `Корреляция низа ниже 150 Гц всего ${profile.lowEndCorrelation.toFixed(2)} — моно-бас кроссовер соберёт фундамент в центр.`,
    });
  } else if (widthRatio < 0.18) {
    diagnostics.push({
      level: 'warn',
      title: 'Узкая стереобаза',
      detail: `Полезно аккуратно расширить стерео выше 120 Гц, сохранив бас в моно.`,
    });
  }

  if (Math.abs(dcOffset) > 0.008) {
    diagnostics.push({
      level: 'warn',
      title: 'Смещение постоянной составляющей',
      detail: `DC-смещение ${(dcOffset * 100).toFixed(2)}% будет убрано фильтром высоких частот.`,
    });
  }

  if (diagnostics.length === 0) {
    diagnostics.push({
      level: 'ok',
      title: 'Сбалансированный исходник',
      detail: 'Серьёзных дефектов не выявлено — достаточно финальной полировки.',
    });
  }

  return diagnostics;
}

export function analyzeAudioBuffer(buffer: AudioBuffer): TrackAnalysis {
  const sampleRate = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const duration = buffer.duration;

  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : left;

  // 1. Sample stats (Peak, RMS, DC, clipping, stereo correlation, M/S width)
  let sumSq = 0;
  let sumL = 0;
  let sumR = 0;
  let sumLR = 0;
  let sumL2 = 0;
  let sumR2 = 0;
  let sumMid2 = 0;
  let sumSide2 = 0;
  let clippedSamples = 0;

  const stride = length > sampleRate * 180 ? 2 : 1; // keep very long tracks fast
  let count = 0;

  for (let i = 0; i < length; i += stride) {
    const l = left[i];
    const r = right[i];
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al >= 0.999) clippedSamples++;
    if (channels > 1 && ar >= 0.999) clippedSamples++;

    sumL += l;
    sumR += r;
    sumLR += l * r;
    sumL2 += l * l;
    sumR2 += r * r;
    sumSq += 0.5 * (l * l + r * r);

    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r);
    sumMid2 += mid * mid;
    sumSide2 += side * side;
    count++;
  }

  const peakL = estimateTruePeakSample(left);
  const peakR = channels > 1 ? estimateTruePeakSample(right) : peakL;
  let rawPeak = 0;
  for (let i = 0; i < length; i += stride) {
    const p = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (p > rawPeak) rawPeak = p;
  }
  const truePeak = Math.max(peakL, peakR, rawPeak);

  const rms = Math.sqrt(sumSq / Math.max(count, 1));
  const peakDb = linearToDb(rawPeak);
  const truePeakDb = linearToDb(truePeak);
  const rmsDb = linearToDb(rms);
  const crestFactorDb = Math.max(0, peakDb - rmsDb);
  const dcOffset = 0.5 * (sumL / Math.max(count, 1) + sumR / Math.max(count, 1));

  const denomCorr = Math.sqrt(sumL2 * sumR2);
  const stereoCorrelation = channels > 1 && denomCorr > EPS ? sumLR / denomCorr : 1;
  const stereoWidthRatio = channels > 1 && sumMid2 > EPS ? Math.sqrt(sumSide2 / sumMid2) : 0;

  // 2. K-weighted gated loudness approximation (BS.1770-4 style)
  // Downsample mono sum for speed when calculating K-weighted loudness blocks
  const monoLen = Math.min(length, sampleRate * 240);
  const mono = new Float32Array(monoLen);
  const offsetStart = length > monoLen ? Math.floor((length - monoLen) / 2) : 0;
  for (let i = 0; i < monoLen; i++) {
    mono[i] = 0.5 * (left[offsetStart + i] + right[offsetStart + i]);
  }
  const kWeighted = applyKWeightingFilter(mono, sampleRate);
  const blockSize = Math.floor(sampleRate * 0.4); // 400ms block
  const hopSize = Math.floor(sampleRate * 0.1);   // 100ms hop
  const blockPowers: number[] = [];

  for (let start = 0; start + blockSize <= kWeighted.length; start += hopSize) {
    let bp = 0;
    for (let i = start; i < start + blockSize; i++) {
      bp += kWeighted[i] * kWeighted[i];
    }
    const meanPower = bp / blockSize;
    // Stereo summed power factor ~ 2 channels equivalent when using mono average
    const blockPower = channels > 1 ? meanPower * 2 : meanPower;
    const blockLufs = -0.691 + 10 * Math.log10(Math.max(blockPower, EPS));
    if (blockLufs > -70) {
      blockPowers.push(blockPower);
    }
  }

  let integratedLufs = -70;
  if (blockPowers.length > 0) {
    const absMean = blockPowers.reduce((a, b) => a + b, 0) / blockPowers.length;
    const relGateDb = -0.691 + 10 * Math.log10(Math.max(absMean, EPS)) - 10;
    const relGatePow = Math.pow(10, (relGateDb + 0.691) / 10);
    const gated = blockPowers.filter((p) => p >= relGatePow);
    const finalPow =
      gated.length > 0 ? gated.reduce((a, b) => a + b, 0) / gated.length : absMean;
    integratedLufs = -0.691 + 10 * Math.log10(Math.max(finalPow, EPS));
  } else {
    integratedLufs = rmsDb - 0.691;
  }

  // Short-term max (3-second window)
  const stWin = Math.min(30, blockPowers.length); // 30 * 100ms = 3s
  let shortTermMaxLufs = integratedLufs;
  if (stWin > 0) {
    let maxPow = 0;
    for (let i = 0; i + stWin <= blockPowers.length; i++) {
      let s = 0;
      for (let k = 0; k < stWin; k++) s += blockPowers[i + k];
      const avg = s / stWin;
      if (avg > maxPow) maxPow = avg;
    }
    shortTermMaxLufs = -0.691 + 10 * Math.log10(Math.max(maxPow, EPS));
  }

  // 3. Multi-window FFT Spectral Analysis (Hann window, 4096 samples)
  const fftSize = 4096;
  const numWindows = Math.min(28, Math.max(4, Math.floor(length / fftSize)));
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binCount = fftSize / 2;
  const avgMag = new Float64Array(binCount);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  const usableSpan = Math.max(1, length - fftSize);
  let activeWindows = 0;

  for (let w = 0; w < numWindows; w++) {
    const start = Math.floor((w / Math.max(1, numWindows - 1)) * usableSpan);
    let winEnergy = 0;
    for (let i = 0; i < fftSize; i++) {
      const m = 0.5 * (left[start + i] + right[start + i]);
      winEnergy += m * m;
      re[i] = m * hann[i];
      im[i] = 0;
    }
    if (winEnergy / fftSize < 1e-7) continue;
    fftRadix2(re, im);
    for (let b = 0; b < binCount; b++) {
      avgMag[b] += re[b] * re[b] + im[b] * im[b];
    }
    activeWindows++;
  }

  const freqRes = sampleRate / fftSize;
  const bandEnergy = (fMin: number, fMax: number) => {
    const b0 = Math.max(1, Math.floor(fMin / freqRes));
    const b1 = Math.min(binCount - 1, Math.ceil(fMax / freqRes));
    let sum = 0;
    let n = 0;
    for (let b = b0; b <= b1; b++) {
      sum += avgMag[b] / Math.max(activeWindows, 1);
      n++;
    }
    // Pink-noise tilt compensation (+3 dB/oct) so flat musical balance reads near 0 dB
    const center = Math.sqrt(fMin * fMax);
    const tiltDb = 3.0 * Math.log2(center / 1000);
    return 10 * Math.log10(Math.max(sum / Math.max(n, 1), EPS)) + tiltDb;
  };

  const rawSub = bandEnergy(28, 80);
  const rawLow = bandEnergy(80, 250);
  const rawLowMid = bandEnergy(250, 1000);
  const rawPresence = bandEnergy(1000, 4000);
  const rawAir = bandEnergy(4000, 16000);
  const meanBand = (rawSub + rawLow + rawLowMid + rawPresence + rawAir) / 5;

  const spectrum: SpectralBands = {
    sub: rawSub - meanBand,
    low: rawLow - meanBand,
    lowMid: rawLowMid - meanBand,
    presence: rawPresence - meanBand,
    air: rawAir - meanBand,
  };

  // 64 log-spaced curve points for smooth before/after spectral charts
  const curvePoints = 64;
  const rawCurve: number[] = [];
  const fStart = 28;
  const fEnd = Math.min(18000, sampleRate * 0.45);
  for (let i = 0; i < curvePoints; i++) {
    const t0 = i / curvePoints;
    const t1 = (i + 1) / curvePoints;
    const fl = fStart * Math.pow(fEnd / fStart, t0);
    const fh = fStart * Math.pow(fEnd / fStart, t1);
    rawCurve.push(bandEnergy(fl, Math.max(fl + freqRes, fh)));
  }
  const curveMean = rawCurve.reduce((a, b) => a + b, 0) / rawCurve.length;
  const spectrumCurve = rawCurve.map((v) => Math.max(-24, Math.min(18, v - curveMean)));

  // 4. Low-end stereo correlation (<150 Hz) & low-mid Side/Mid mud ratio (120–420 Hz)
  let lowEndCorrelation = 1;
  let lowMudSideRatio = 0;
  if (channels > 1) {
    const dt = stride / sampleRate;
    const rcLp150 = 1 / (2 * Math.PI * 150);
    const alphaLp150 = dt / (rcLp150 + dt);
    const rcLp420 = 1 / (2 * Math.PI * 420);
    const alphaLp420 = dt / (rcLp420 + dt);
    const rcLp120 = 1 / (2 * Math.PI * 120);
    const alphaLp120 = dt / (rcLp120 + dt);

    let lpL150 = 0;
    let lpR150 = 0;
    let lowSumLR = 0;
    let lowSumL2 = 0;
    let lowSumR2 = 0;

    let lpM420 = 0;
    let lpM120 = 0;
    let lpS420 = 0;
    let lpS120 = 0;
    let mudMid2 = 0;
    let mudSide2 = 0;

    for (let i = 0; i < length; i += stride) {
      const l = left[i];
      const r = right[i];
      lpL150 += alphaLp150 * (l - lpL150);
      lpR150 += alphaLp150 * (r - lpR150);
      lowSumLR += lpL150 * lpR150;
      lowSumL2 += lpL150 * lpL150;
      lowSumR2 += lpR150 * lpR150;

      const m = 0.5 * (l + r);
      const s = 0.5 * (l - r);
      lpM420 += alphaLp420 * (m - lpM420);
      lpM120 += alphaLp120 * (m - lpM120);
      lpS420 += alphaLp420 * (s - lpS420);
      lpS120 += alphaLp120 * (s - lpS120);
      const bpM = lpM420 - lpM120;
      const bpS = lpS420 - lpS120;
      mudMid2 += bpM * bpM;
      mudSide2 += bpS * bpS;
    }

    const lowDenom = Math.sqrt(lowSumL2 * lowSumR2);
    lowEndCorrelation = lowDenom > EPS ? lowSumLR / lowDenom : 1;
    lowMudSideRatio = mudMid2 > EPS ? Math.sqrt(mudSide2 / mudMid2) : 0;
  }

  // 5. Fine Spectral Fingerprint: mud peak, sibilance peak, detail dip, centroid, tilt, flatness
  const safeAvgMag = (b: number) => avgMag[b] / Math.max(activeWindows, 1);

  // Mud peak search in 180..480 Hz (comparing local 60 Hz slice vs clean shoulders)
  const shoulderLow = bandEnergy(85, 145);
  const shoulderMid = bandEnergy(680, 1050);
  const mudBaseline = 0.55 * shoulderLow + 0.45 * shoulderMid;
  let mudPeakHz = 285;
  let mudScoreDb = -10;
  for (let cf = 190; cf <= 460; cf += 20) {
    const e = bandEnergy(cf - 35, cf + 35);
    const excess = e - mudBaseline;
    if (excess > mudScoreDb) {
      mudScoreDb = excess;
      mudPeakHz = cf;
    }
  }
  mudScoreDb = Math.max(0, mudScoreDb);

  // Harshness / sibilance peak search in 4000..10000 Hz vs 2000..3400 Hz baseline
  const presenceBase = bandEnergy(2000, 3400);
  let harshPeakHz = 6800;
  let harshnessDb = -10;
  for (let cf = 4200; cf <= 9600; cf += 450) {
    const e = bandEnergy(cf - 450, cf + 450);
    const excess = e - presenceBase;
    if (excess > harshnessDb) {
      harshnessDb = excess;
      harshPeakHz = cf;
    }
  }
  harshnessDb = Math.max(0, harshnessDb);

  // Detail & articulation trough in 2200..6000 Hz vs 550..1300 Hz mid-anchor
  const clarityAnchor = bandEnergy(550, 1300);
  let detailFocusHz = 3400;
  let detailDeficitDb = -10;
  for (let cf = 2200; cf <= 5800; cf += 300) {
    const e = bandEnergy(cf - 450, cf + 450);
    const deficit = clarityAnchor - 0.8 - e;
    if (deficit > detailDeficitDb) {
      detailDeficitDb = deficit;
      detailFocusHz = cf;
    }
  }
  detailDeficitDb = Math.max(0, detailDeficitDb);

  // Sub-sonic rumble (<36 Hz vs 45..95 Hz kick/sub anchor)
  const subRumbleDb = Math.max(0, bandEnergy(18, 36) - bandEnergy(45, 95));

  // Spectral centroid & flatness (100..14000 Hz)
  const bLo = Math.max(1, Math.floor(100 / freqRes));
  const bHi = Math.min(binCount - 1, Math.ceil(14000 / freqRes));
  let weightedFreq = 0;
  let totalMagSum = 0;
  let logSum = 0;
  let binN = 0;
  for (let b = bLo; b <= bHi; b++) {
    const p = Math.max(safeAvgMag(b), EPS);
    const mag = Math.sqrt(p);
    weightedFreq += b * freqRes * mag;
    totalMagSum += mag;
    logSum += Math.log(p);
    binN++;
  }
  const spectralCentroidHz = Math.round(totalMagSum > EPS ? weightedFreq / totalMagSum : 1600);
  const arithMeanP = totalMagSum > 0 ? Math.pow(totalMagSum / Math.max(1, binN), 2) : EPS;
  const geomMeanP = Math.exp(logSum / Math.max(1, binN));
  const spectralFlatness = Math.max(0, Math.min(1, geomMeanP / Math.max(arithMeanP, EPS)));

  // Spectral tilt (dB/oct across log curve)
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < spectrumCurve.length; i++) {
    const oct = (i / (spectrumCurve.length - 1)) * 9; // ~28 Hz..14 kHz ~9 octaves
    const y = spectrumCurve[i];
    sumX += oct;
    sumY += y;
    sumXY += oct * y;
    sumXX += oct * oct;
  }
  const nCurve = spectrumCurve.length;
  const denomSlope = nCurve * sumXX - sumX * sumX;
  const spectralTiltDbPerOct =
    Math.abs(denomSlope) > EPS ? (nCurve * sumXY - sumX * sumY) / denomSlope : 0;

  // 6. Transient Density Index & LRA (Loudness Range 10th-to-95th percentile)
  let loudnessRangeLu = Math.max(1.5, Math.min(18, crestFactorDb * 0.55));
  if (blockPowers.length >= 6) {
    const sorted = blockPowers
      .map((p) => -0.691 + 10 * Math.log10(Math.max(p, EPS)))
      .sort((a, b) => a - b);
    const p10 = sorted[Math.floor(sorted.length * 0.1)];
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    loudnessRangeLu = Math.max(1.0, Math.round((p95 - p10) * 10) / 10);
  }

  // Fast 12ms envelope vs 140ms local envelope to detect percussive punch
  const fastStep = Math.max(1, Math.floor(sampleRate * 0.012));
  const envLimit = Math.min(length, sampleRate * 120);
  const envStart = length > envLimit ? Math.floor((length - envLimit) / 2) : 0;
  const fastRms: number[] = [];
  for (let s = envStart; s + fastStep <= envStart + envLimit; s += fastStep) {
    let e = 0;
    const subStride = Math.max(1, Math.floor(fastStep / 32));
    let k = 0;
    for (let i = s; i < s + fastStep; i += subStride) {
      const m = 0.5 * (left[i] + right[i]);
      e += m * m;
      k++;
    }
    fastRms.push(Math.sqrt(e / Math.max(1, k)));
  }
  let transientHits = 0;
  let activeFrames = 0;
  for (let i = 3; i < fastRms.length; i++) {
    const localAvg = (fastRms[i - 1] + fastRms[i - 2] + fastRms[i - 3]) / 3;
    if (fastRms[i] > 0.015) {
      activeFrames++;
      if (fastRms[i] > localAvg * 1.65) transientHits++;
    }
  }
  const transientIndex = Math.max(
    0,
    Math.min(1, (transientHits / Math.max(1, activeFrames)) * 4.2)
  );

  // 7. Deterministic Character Classification & Suggested Target Inference
  let suggestedTargetId: TargetProfileId = 'streaming';
  if (
    stereoWidthRatio < 0.16 &&
    spectrum.sub < -2.2 &&
    spectrum.presence > -0.5 &&
    spectralCentroidHz > 1100
  ) {
    suggestedTargetId = 'podcast';
  } else if (
    stereoWidthRatio < 0.28 &&
    spectrum.sub < -1.5 &&
    spectrum.presence > 0.6 &&
    crestFactorDb >= 7.5
  ) {
    suggestedTargetId = 'vocal';
  } else if (spectrum.sub > 3.2 && integratedLufs > -10.5 && crestFactorDb < 7.0) {
    suggestedTargetId = 'phonk';
  } else if (spectrum.sub > 2.0 && transientIndex >= 0.36 && integratedLufs > -13) {
    suggestedTargetId = spectrum.low > 1.2 ? 'club' : 'hiphop';
  } else if (spectrum.sub > 2.4 && spectrum.presence > 0.0) {
    suggestedTargetId = 'hiphop';
  } else if (
    spectrum.presence > 0.8 &&
    spectrum.sub < 1.5 &&
    transientIndex >= 0.34 &&
    crestFactorDb < 10.5
  ) {
    suggestedTargetId = 'rock';
  } else if (spectrum.air < -2.5 && spectralCentroidHz < 1350 && spectrum.low > 0.8) {
    suggestedTargetId = 'lofi';
  } else if (crestFactorDb >= 13.5 && loudnessRangeLu >= 7.5) {
    suggestedTargetId = spectralCentroidHz < 1350 ? 'cinema' : 'jazz';
  } else if (crestFactorDb >= 11.2 && loudnessRangeLu >= 6.0) {
    suggestedTargetId = 'acoustic';
  } else if (spectrum.presence > 0.6 && spectrum.air > -0.4 && integratedLufs > -13.5) {
    suggestedTargetId = 'pop';
  }

  let characterLabel = 'Сбалансированный современный микс';
  if (suggestedTargetId === 'podcast') {
    characterLabel = 'Речь / Вокальный моно-фокус';
  } else if (suggestedTargetId === 'vocal') {
    characterLabel = 'Вокальный / Лидер-фокус';
  } else if (suggestedTargetId === 'phonk') {
    characterLabel = 'Сверхплотный саб-микс (Фонк / Бас)';
  } else if (suggestedTargetId === 'lofi') {
    characterLabel = 'Тёплый винтажный / Lo-Fi тембр';
  } else if (suggestedTargetId === 'rock') {
    characterLabel = 'Насыщенный инструментальный / рок-микс';
  } else if (mudScoreDb >= 2.2 && spectralCentroidHz < 1400) {
    characterLabel = 'Тёмный микс с избытком нижней середины';
  } else if (harshnessDb >= 2.5 && spectralCentroidHz > 2600) {
    characterLabel = 'Яркий / резковатый верхний спектр';
  } else if (transientIndex >= 0.48 && spectrum.sub >= 1.0) {
    characterLabel = 'Плотный ритмичный бит с выраженной атакой';
  } else if (crestFactorDb < 6.2) {
    characterLabel = 'Плотно сжатый громкий мастер';
  } else if (crestFactorDb >= 12.0) {
    characterLabel = 'Живой динамичный / акустический микс';
  } else if (detailDeficitDb >= 2.0) {
    characterLabel = 'Мягкий сдержанный микс';
  }

  const profile: TrackAcousticProfile = {
    spectralCentroidHz,
    spectralTiltDbPerOct: Math.round(spectralTiltDbPerOct * 100) / 100,
    spectralFlatness: Math.round(spectralFlatness * 1000) / 1000,
    mudPeakHz,
    mudScoreDb: Math.round(mudScoreDb * 10) / 10,
    lowMudSideRatio: Math.round(lowMudSideRatio * 100) / 100,
    harshPeakHz,
    harshnessDb: Math.round(harshnessDb * 10) / 10,
    detailDeficitDb: Math.round(detailDeficitDb * 10) / 10,
    detailFocusHz,
    subRumbleDb: Math.round(subRumbleDb * 10) / 10,
    lowEndCorrelation: Math.round(lowEndCorrelation * 100) / 100,
    transientIndex: Math.round(transientIndex * 100) / 100,
    loudnessRangeLu,
    characterLabel,
    suggestedTargetId,
  };

  // 8. Waveform display peaks (240 buckets)
  const peakBuckets = 240;
  const waveformPeaks: number[] = [];
  const bucketSize = Math.max(1, Math.floor(length / peakBuckets));
  for (let b = 0; b < peakBuckets; b++) {
    const start = b * bucketSize;
    const end = Math.min(length, start + bucketSize);
    const step = Math.max(1, Math.floor((end - start) / 64));
    let maxV = 0;
    for (let i = start; i < end; i += step) {
      const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (v > maxV) maxV = v;
    }
    waveformPeaks.push(Math.min(1, maxV));
  }

  const diagnostics = buildDiagnostics(
    integratedLufs,
    truePeakDb,
    crestFactorDb,
    stereoCorrelation,
    stereoWidthRatio,
    clippedSamples,
    dcOffset,
    spectrum,
    profile
  );

  return {
    duration,
    sampleRate,
    channels,
    integratedLufs,
    shortTermMaxLufs,
    peakDb,
    truePeakDb,
    rmsDb,
    crestFactorDb,
    stereoCorrelation,
    stereoWidthRatio,
    clippedSamples,
    dcOffset,
    spectrum,
    spectrumCurve,
    waveformPeaks,
    diagnostics,
    profile,
  };
}
