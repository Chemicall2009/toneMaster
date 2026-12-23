import {
  DEFAULT_EQ_BANDS,
  MasteringParams,
  TARGET_PROFILES,
  TargetProfileId,
  TrackAnalysis,
} from '../types/audio';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface AutoPluginSelection {
  id: string;
  label: string;
  active: boolean;
  reason: string;
}

/**
 * Computes individualized mastering chain parameters and per-plugin activation
 * decisions directly from the track's fine-grained acoustic fingerprint and target.
 * Note: De-Mud and Detail Enhancer stay OFF by default until explicitly enabled.
 */
export function calculateAutoMaster(
  analysis: TrackAnalysis,
  targetId: TargetProfileId
): { params: MasteringParams; summary: string[]; plugins: AutoPluginSelection[] } {
  const target = TARGET_PROFILES.find((p) => p.id === targetId) ?? TARGET_PROFILES[0];
  const prof = analysis.profile;
  const summary: string[] = [];
  const plugins: AutoPluginSelection[] = [];

  // 1. Input headroom trim
  let inputGainDb = 0;
  if (analysis.truePeakDb > -0.6) {
    inputGainDb = clamp(-1.4 - analysis.truePeakDb, -6, 0);
  } else if (analysis.integratedLufs < -22) {
    inputGainDb = clamp(-18.5 - analysis.integratedLufs, 0, 5.5);
  }
  inputGainDb = round1(inputGainDb);

  // 2. Adaptive Sub-sonic High-Pass & optional High-Cut (for Lo-Fi / Podcast)
  let highPassHz = target.defaultHighPassHz;
  if (prof.subRumbleDb > 1.2) {
    highPassHz = Math.round(clamp(highPassHz + prof.subRumbleDb * 3.5, 28, 52));
  } else if (
    analysis.spectrum.sub > 4.0 &&
    targetId !== 'club' &&
    targetId !== 'hiphop' &&
    targetId !== 'phonk'
  ) {
    highPassHz = Math.max(highPassHz, 35);
  }
  if (Math.abs(analysis.dcOffset) > 0.005) {
    highPassHz = Math.max(highPassHz, 30);
  }

  const lowPassHz =
    targetId === 'lofi'
      ? 12800
      : targetId === 'podcast'
        ? 17200
        : 22000;

  // 3. Individualized 6-Band EQ + Bass Punch + Broad Tone Tilt
  const damp = analysis.crestFactorDb < 7.0 ? 0.48 : 0.58;
  const subDiff = (target.idealSpectrum.sub - analysis.spectrum.sub) * damp;
  const lowDiff = (target.idealSpectrum.low - analysis.spectrum.low) * damp;
  const lowMidDiff = (target.idealSpectrum.lowMid - analysis.spectrum.lowMid) * damp;
  const presenceDiff = (target.idealSpectrum.presence - analysis.spectrum.presence) * damp;
  const airDiff = (target.idealSpectrum.air - analysis.spectrum.air) * damp;

  const eqGains = [
    round1(clamp(subDiff, -4.5, 4.5)),
    round1(clamp(lowDiff * 0.72 + lowMidDiff * 0.32, -4.2, 3.2)),
    round1(clamp(lowMidDiff * 0.8, -4.0, 2.8)),
    round1(clamp(presenceDiff * 0.82, -3.2, 3.8)),
    round1(clamp(presenceDiff * 0.3 + airDiff * 0.45, -3.0, 3.6)),
    round1(clamp(airDiff * 0.88, -3.0, 4.5)),
  ];

  const eqBands = DEFAULT_EQ_BANDS.map((band, idx) => ({
    ...band,
    gain: eqGains[idx],
  }));

  const maxEqMove = eqBands.reduce(
    (best, cur) => (Math.abs(cur.gain) > Math.abs(best.gain) ? cur : best),
    eqBands[0]
  );
  const eqNeeded =
    Math.abs(maxEqMove.gain) >= 0.35 || prof.subRumbleDb > 1.0 || lowPassHz < 22000;

  const desiredTilt =
    targetId === 'lofi'
      ? -1.4
      : targetId === 'club' || targetId === 'hiphop' || targetId === 'phonk'
        ? -0.25
        : targetId === 'pop'
          ? 0.4
          : targetId === 'acoustic' || targetId === 'jazz'
            ? -0.1
            : -0.35;
  const toneTiltDb = round1(clamp((desiredTilt - prof.spectralTiltDbPerOct) * 0.45, -2.0, 1.8));

  let bassPunchDb = 0;
  if (
    targetId !== 'podcast' &&
    targetId !== 'vocal' &&
    targetId !== 'jazz' &&
    prof.transientIndex >= 0.28 &&
    analysis.spectrum.sub < target.idealSpectrum.sub + 1.4
  ) {
    const punchNeed = clamp(target.idealSpectrum.sub - analysis.spectrum.sub + 0.8, 0, 3.4);
    bassPunchDb = round1(
      clamp(
        punchNeed * (0.4 + prof.transientIndex * 0.5) + (targetId === 'phonk' ? 0.6 : 0),
        0,
        3.2
      )
    );
  }

  plugins.push({
    id: 'eq',
    label: `EQ (${highPassHz} Гц)`,
    active: eqNeeded,
    reason: eqNeeded
      ? `${maxEqMove.label} ${maxEqMove.gain > 0 ? '+' : ''}${maxEqMove.gain.toFixed(1)} дБ`
      : 'Спектр уже ровный',
  });
  if (Math.abs(maxEqMove.gain) >= 0.8) {
    summary.push(
      `EQ: ${maxEqMove.label.toLowerCase()} ${maxEqMove.gain > 0 ? 'усилено' : 'ослаблено'} на ${Math.abs(maxEqMove.gain).toFixed(1)} дБ, HP ${highPassHz} Гц`
    );
  }

  // 4. Anti-Mud & Detail Enhancer: calibrated to track frequencies, but OFF by default
  const mudExcess =
    prof.mudScoreDb * 0.72 +
    Math.max(0, analysis.spectrum.lowMid - target.idealSpectrum.lowMid) * 0.42;
  const sideMudExcess = analysis.channels > 1 ? Math.max(0, prof.lowMudSideRatio - 0.26) : 0;
  const deMudFreqHz = clamp(prof.mudPeakHz, 180, 480);
  const deMudAmount = Math.round(clamp(16 + mudExcess * 15, 0, 70));
  const deMudSideClean =
    analysis.channels > 1
      ? Math.round(clamp(25 + sideMudExcess * 95 + mudExcess * 6, 20, 82))
      : 0;

  const clarityNeed =
    prof.detailDeficitDb * 0.65 +
    Math.max(0, target.idealSpectrum.presence - analysis.spectrum.presence) * 0.45 +
    Math.max(0, target.idealSpectrum.air - analysis.spectrum.air) * 0.35;
  const detailFocusHz = clamp(prof.detailFocusHz, 2000, 6500);
  const detailAmount = Math.round(clamp(14 + clarityNeed * 14, 0, 64));
  const detailMicroComp = Math.round(clamp(24 + clarityNeed * 9, 20, 60));

  plugins.push({
    id: 'demud',
    label: `Анти-каша ${deMudFreqHz} Гц`,
    active: false,
    reason: 'Выключено по умолчанию — включите во вкладке «Чистота» при необходимости',
  });
  plugins.push({
    id: 'detail',
    label: `Детали ${(detailFocusHz / 1000).toFixed(1)}к`,
    active: false,
    reason: 'Выключено по умолчанию — включите во вкладке «Чистота» при необходимости',
  });

  // 5. Precision De-Esser / Harshness Suppressor locked onto actual harshPeakHz
  const deEsserNeeded =
    prof.harshnessDb >= 1.1 || targetId === 'podcast' || targetId === 'vocal';
  const deEsserFreqHz = clamp(Math.round(prof.harshPeakHz / 100) * 100, 4000, 10200);
  const deEsserAmountDb = deEsserNeeded
    ? round1(
        clamp(
          prof.harshnessDb * 0.95 +
            (targetId === 'podcast' || targetId === 'vocal' ? 1.8 : 0.4),
          0.8,
          6.2
        )
      )
    : 0;
  const deEsserQ = prof.harshnessDb >= 2.8 ? 3.2 : 2.4;

  plugins.push({
    id: 'deesser',
    label: deEsserNeeded ? `Де-эссер ${(deEsserFreqHz / 1000).toFixed(1)}к` : 'Де-эссер',
    active: deEsserNeeded,
    reason: deEsserNeeded
      ? `Снятие резкости −${deEsserAmountDb.toFixed(1)} дБ на ${(deEsserFreqHz / 1000).toFixed(1)} кГц`
      : 'Резких сибилянтов нет',
  });
  if (deEsserNeeded && deEsserAmountDb >= 1.5) {
    summary.push(
      `Де-эссер: −${deEsserAmountDb.toFixed(1)} дБ на частоте ${(deEsserFreqHz / 1000).toFixed(1)} кГц`
    );
  }

  // 6. Adaptive Glue Compressor (with NY parallel mix)
  const isOverCompressed =
    analysis.crestFactorDb < 6.0 && analysis.integratedLufs > -10.0 && targetId !== 'phonk';
  const compEnabled = !isOverCompressed;
  const crestExcess = Math.max(0, analysis.crestFactorDb - target.targetCrestDb);
  const compRatio = compEnabled
    ? round1(
        clamp(
          1.4 + crestExcess * 0.22 + (prof.loudnessRangeLu > 7 ? 0.35 : 0),
          1.4,
          target.maxCompRatio
        )
      )
    : 1.3;
  const compThresholdDb = round1(clamp(analysis.rmsDb + inputGainDb - 1.2, -32, -8));
  const compAttackMs =
    targetId === 'podcast' || targetId === 'vocal'
      ? 14
      : Math.round(
          clamp(
            18 +
              prof.transientIndex * 34 +
              (targetId === 'acoustic' || targetId === 'jazz' ? 10 : 0),
            14,
            58
          )
        );
  const compReleaseMs = Math.round(
    clamp(
      targetId === 'club' || targetId === 'phonk'
        ? 100 - prof.transientIndex * 20
        : 195 - prof.transientIndex * 45,
      75,
      280
    )
  );
  const compKneeDb =
    prof.loudnessRangeLu > 8 || targetId === 'jazz'
      ? 22
      : targetId === 'acoustic'
        ? 18
        : 12;
  const compMakeupDb = compEnabled
    ? round1(clamp(crestExcess * 0.2 + (compRatio - 1.3) * 0.55, 0.4, 3.8))
    : 0;
  const compMix =
    targetId === 'hiphop' || targetId === 'rock'
      ? 72
      : targetId === 'jazz' || targetId === 'cinema'
        ? 60
        : 100;

  plugins.push({
    id: 'comp',
    label: compEnabled ? `Компрессор ${compRatio.toFixed(1)}:1` : 'Компрессор',
    active: compEnabled,
    reason: compEnabled
      ? `Атака ${compAttackMs} мс · смешение ${compMix}% · порог ${compThresholdDb.toFixed(0)} дБ`
      : 'Трек уже плотный — сохранён в обходе',
  });
  if (compEnabled) {
    summary.push(
      `Компрессор: ${compRatio.toFixed(1)}:1, атака ${compAttackMs} мс (под ${
        prof.transientIndex >= 0.4 ? 'плотные ударные' : 'плавную динамику'
      })`
    );
  } else {
    summary.push('Компрессор: переведён в обход, чтобы не зажать уже плотный микс');
  }

  // 7. Harmonic Exciter / Tape vs Tube Warmth
  const airDeficit = Math.max(0, target.idealSpectrum.air - analysis.spectrum.air);
  const overBright = prof.spectralCentroidHz > 2900 && prof.harshnessDb > 2.2;
  const needsWarmth =
    prof.spectralFlatness < 0.22 ||
    airDeficit > 0.6 ||
    analysis.crestFactorDb > 9 ||
    targetId === 'lofi' ||
    targetId === 'phonk';
  const exciterEnabled = needsWarmth && !overBright && targetId !== 'jazz';
  const exciterDrive = exciterEnabled
    ? Math.round(
        clamp(
          12 + target.warmthBias * 34 + airDeficit * 5 + (1 - prof.spectralFlatness) * 10,
          10,
          72
        )
      )
    : 12;
  const exciterMix = exciterEnabled
    ? Math.round(clamp(14 + target.warmthBias * 24 + airDeficit * 4, 12, 54))
    : 0;
  const exciterToneHz =
    targetId === 'lofi'
      ? 1500
      : prof.spectralCentroidHz < 1300
        ? 2200
        : targetId === 'podcast'
          ? 3500
          : 3200;
  const exciterAsym =
    targetId === 'lofi' || targetId === 'acoustic'
      ? 78
      : targetId === 'rock' || targetId === 'phonk'
        ? 28
        : 45;

  plugins.push({
    id: 'exciter',
    label: exciterEnabled ? `Сатурация ${exciterMix}%` : 'Сатурация',
    active: exciterEnabled,
    reason: exciterEnabled
      ? `Гармоники от ${(exciterToneHz / 1000).toFixed(1)} кГц (драйв ${exciterDrive}%)`
      : 'Сигнал уже насыщен гармониками',
  });

  // 8. M/S Stereo Imager + Mid focus + Low-End Mono Phase Anchor
  let stereoWidth = 100;
  let monoBassHz =
    targetId === 'club' || targetId === 'phonk' ? 135 : targetId === 'hiphop' ? 130 : 120;
  let midLevelDb = targetId === 'vocal' || targetId === 'pop' ? 0.5 : 0;
  let stereoEnabled = false;
  let stereoReason = 'Баланс стерео и фазы в норме';

  if (analysis.channels > 1) {
    if (prof.lowEndCorrelation < 0.45) {
      monoBassHz = Math.round(clamp(140 + (0.45 - prof.lowEndCorrelation) * 65, 130, 175));
      stereoEnabled = true;
    }

    if (analysis.stereoCorrelation < 0.18) {
      stereoWidth = 82;
      stereoEnabled = true;
      stereoReason = `Сужение до ${stereoWidth}% для защиты моно-совместимости`;
      summary.push(
        `Стерео: сужено до ${stereoWidth}% (корреляция была ${analysis.stereoCorrelation.toFixed(2)})`
      );
    } else if (targetId === 'podcast') {
      if (analysis.stereoWidthRatio > 0.14) {
        stereoWidth = 60;
        midLevelDb = 0.8;
        stereoEnabled = true;
        stereoReason = 'Фокус речи в центр (60%)';
      }
    } else if (targetId === 'vocal') {
      stereoWidth = Math.round(clamp(92 + (0.24 - analysis.stereoWidthRatio) * 50, 75, 108));
      stereoEnabled = true;
      stereoReason = `Вокал в центре · ширина ${stereoWidth}%`;
    } else {
      const ratioDelta = target.targetWidth - analysis.stereoWidthRatio;
      const candidateWidth = Math.round(clamp(100 + ratioDelta * 92, 88, 138));
      if (
        Math.abs(candidateWidth - 100) >= 6 ||
        prof.lowEndCorrelation < 0.45 ||
        Math.abs(midLevelDb) > 0.1
      ) {
        stereoWidth = candidateWidth;
        stereoEnabled = true;
        stereoReason = `Ширина ${stereoWidth}% · моно-бас < ${monoBassHz} Гц`;
        summary.push(`Стерео: ширина ${stereoWidth}%, моно-бас ниже ${monoBassHz} Гц`);
      }
    }
  } else {
    stereoReason = 'Исходник моно';
  }

  plugins.push({
    id: 'stereo',
    label: stereoEnabled ? `Стерео ${stereoWidth}%` : 'Стерео',
    active: stereoEnabled,
    reason: stereoReason,
  });

  // 9. Adaptive Brickwall Limiter
  const eqAverageBoost = eqGains.reduce((a, b) => a + b, 0) / eqGains.length;
  const estimatedPreLufs =
    analysis.integratedLufs +
    inputGainDb +
    compMakeupDb * (compMix / 100) +
    eqAverageBoost * 0.45 +
    (exciterEnabled ? 0.4 : 0);

  const neededGain = target.targetLufs - estimatedPreLufs;
  const limiterDriveDb = round1(clamp(neededGain, 0, 15.5));
  const limiterCeilingDb = target.ceilingDb;
  const limiterReleaseMs = Math.round(
    clamp(
      targetId === 'acoustic' || targetId === 'cinema' || targetId === 'jazz'
        ? 150 - prof.transientIndex * 35
        : targetId === 'phonk' || targetId === 'club'
          ? 75 - prof.transientIndex * 30
          : 105 - prof.transientIndex * 45,
      40,
      170
    )
  );

  plugins.push({
    id: 'limiter',
    label: `Лимитер +${limiterDriveDb.toFixed(1)} дБ`,
    active: true,
    reason: `Цель ${target.targetLufs.toFixed(1)} LUFS · потолок ${limiterCeilingDb.toFixed(1)} dBTP`,
  });

  if (limiterDriveDb > 0.3) {
    summary.push(
      `Лимитер: +${limiterDriveDb.toFixed(1)} дБ к ${target.targetLufs.toFixed(1)} LUFS (release ${limiterReleaseMs} мс)`
    );
  } else {
    summary.push(`Лимитер: защита пиков на уровне ${limiterCeilingDb.toFixed(1)} dBTP`);
  }

  return {
    params: {
      eqEnabled: eqNeeded,
      compEnabled,
      deMudEnabled: false,
      detailEnabled: false,
      deEsserEnabled: deEsserNeeded,
      exciterEnabled,
      stereoEnabled,
      limiterEnabled: true,
      intensity: 100,
      toneTiltDb,
      bassPunchDb,
      inputGainDb,
      outputGainDb: 0,
      highPassHz,
      lowPassHz,
      eqBands,
      deMudAmount,
      deMudFreqHz,
      deMudSideClean,
      detailAmount,
      detailFocusHz,
      detailMicroComp,
      deEsserFreqHz,
      deEsserAmountDb,
      deEsserQ,
      compThresholdDb,
      compRatio,
      compAttackMs,
      compReleaseMs,
      compKneeDb,
      compMakeupDb,
      compMix,
      exciterDrive,
      exciterMix,
      exciterToneHz,
      exciterAsym,
      stereoWidth,
      monoBassHz,
      midLevelDb,
      stereoBalance: 0,
      limiterDriveDb,
      limiterCeilingDb,
      limiterReleaseMs,
    },
    summary,
    plugins,
  };
}
