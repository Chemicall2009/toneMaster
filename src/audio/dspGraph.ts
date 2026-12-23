import { MasteringParams } from '../types/audio';
import { dbToLinear } from './analyzer';

/**
 * Generates an asymmetric soft-saturation waveshaper curve simulating
 * warm analog tape / transformer even+odd harmonics.
 */
export function makeSaturationCurve(
  drivePercent: number,
  asymPercent = 35
): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const amount = Math.max(0.01, (drivePercent / 100) * 6.5);
  const norm = Math.tanh(amount);
  const asym = 0.14 * (drivePercent / 100) * (asymPercent / 100);

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    const biased = x + asym * x * x;
    curve[i] = Math.tanh(biased * amount) / norm;
  }
  return curve;
}

/**
 * Generates a transparent mastering soft-knee brickwall limiter transfer curve.
 */
export function makeSafetyClipperCurve(): Float32Array<ArrayBuffer> {
  const samples = 4096;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const knee = 0.88;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    const ax = Math.abs(x);
    const sign = x < 0 ? -1 : 1;
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const over = (ax - knee) / (1 - knee);
      curve[i] = sign * (knee + (1 - knee) * Math.tanh(over));
    }
  }
  return curve;
}

export interface MasteringChainNodes {
  input: GainNode;
  output: GainNode;
  highPass: BiquadFilterNode;
  lowPass: BiquadFilterNode;
  eqFilters: BiquadFilterNode[];
  bassPunchFilter: BiquadFilterNode;
  tiltLowFilter: BiquadFilterNode;
  tiltHighFilter: BiquadFilterNode;
  deMudFilter: BiquadFilterNode;
  deBoxFilter: BiquadFilterNode;
  detailPresenceFilter: BiquadFilterNode;
  detailAirFilter: BiquadFilterNode;
  detailHp: BiquadFilterNode;
  detailComp: DynamicsCompressorNode;
  detailWet: GainNode;
  deEsserFilter: BiquadFilterNode;
  sideMudFilter: BiquadFilterNode;
  exciterDry: GainNode;
  exciterWet: GainNode;
  exciterTone: BiquadFilterNode;
  exciterShaper: WaveShaperNode;
  compressor: DynamicsCompressorNode;
  compMakeup: GainNode;
  compDry: GainNode;
  compWet: GainNode;
  stereoDry: GainNode;
  stereoWet: GainNode;
  lowSplitFilter: BiquadFilterNode;
  highSplitFilter: BiquadFilterNode;
  msMidGain: GainNode;
  msSideGainPos: GainNode;
  msSideGainNeg: GainNode;
  balancePanner: StereoPannerNode;
  limiterDrive: GainNode;
  limiterComp: DynamicsCompressorNode;
  limiterClipper: WaveShaperNode;
  limiterCeiling: GainNode;
  limiterDry: GainNode;
  limiterWet: GainNode;
  outputTrim: GainNode;
  blendDry: GainNode;
  blendWet: GainNode;
  updateParams: (params: MasteringParams, timeConstant?: number) => void;
  dispose: () => void;
}

export function buildMasteringChain(
  ctx: BaseAudioContext,
  initialParams: MasteringParams
): MasteringChainNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // Global Dry/Wet parallel mastering blend for Intensity macro
  const blendDry = ctx.createGain();
  const blendWet = ctx.createGain();
  input.connect(blendDry);
  blendDry.connect(output);

  const preTrim = ctx.createGain();
  input.connect(preTrim);

  // 1. Sub-sonic high-pass & ultrasonic low-pass filters
  const highPass = ctx.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.Q.value = 0.707;

  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.Q.value = 0.707;
  lowPass.frequency.value = Math.min(ctx.sampleRate * 0.48, initialParams.lowPassHz ?? 22000);

  // 2. 6-Band Mastering EQ
  const eqFilters = initialParams.eqBands.map((band) => {
    const filter = ctx.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.freq;
    filter.Q.value = band.q;
    filter.gain.value = initialParams.eqEnabled ? band.gain : 0;
    return filter;
  });

  // 2b. Musical Bass Punch + Broad Tone Tilt shelves
  const bassPunchFilter = ctx.createBiquadFilter();
  bassPunchFilter.type = 'peaking';
  bassPunchFilter.frequency.value = 65;
  bassPunchFilter.Q.value = 0.9;

  const tiltLowFilter = ctx.createBiquadFilter();
  tiltLowFilter.type = 'lowshelf';
  tiltLowFilter.frequency.value = 420;

  const tiltHighFilter = ctx.createBiquadFilter();
  tiltHighFilter.type = 'highshelf';
  tiltHighFilter.frequency.value = 1800;

  // 2c. De-Mud / Anti-Boxiness (clears 180-480 Hz masking & hollow box resonance)
  const deMudFilter = ctx.createBiquadFilter();
  deMudFilter.type = 'peaking';
  deMudFilter.frequency.value = initialParams.deMudFreqHz ?? 285;
  deMudFilter.Q.value = 1.45;

  const deBoxFilter = ctx.createBiquadFilter();
  deBoxFilter.type = 'peaking';
  deBoxFilter.frequency.value = (initialParams.deMudFreqHz ?? 285) * 1.9;
  deBoxFilter.Q.value = 1.9;

  // 2d. Detail & Clarity Enhancer (articulation peaking + micro-air shelf)
  const detailPresenceFilter = ctx.createBiquadFilter();
  detailPresenceFilter.type = 'peaking';
  detailPresenceFilter.frequency.value = initialParams.detailFocusHz ?? 3400;
  detailPresenceFilter.Q.value = 1.05;

  const detailAirFilter = ctx.createBiquadFilter();
  detailAirFilter.type = 'highshelf';
  detailAirFilter.frequency.value = 10500;

  // 2e. Parallel Upper-Band Micro-Detail Lifter (brings up quiet textures & articulation)
  const detailSum = ctx.createGain();
  const detailDry = ctx.createGain();
  detailDry.gain.value = 1;
  const detailWet = ctx.createGain();
  const detailHp = ctx.createBiquadFilter();
  detailHp.type = 'highpass';
  detailHp.frequency.value = 950;
  detailHp.Q.value = 0.7;
  const detailComp = ctx.createDynamicsCompressor();
  detailComp.threshold.value = -34;
  detailComp.ratio.value = 3.5;
  detailComp.knee.value = 18;
  detailComp.attack.value = 0.024;
  detailComp.release.value = 0.13;
  const detailMakeup = ctx.createGain();
  detailMakeup.gain.value = dbToLinear(7.5);

  // 2f. De-Esser / harsh sibilance suppressor
  const deEsserFilter = ctx.createBiquadFilter();
  deEsserFilter.type = 'peaking';
  deEsserFilter.frequency.value = initialParams.deEsserFreqHz;
  deEsserFilter.Q.value = initialParams.deEsserQ;

  preTrim.connect(highPass);
  highPass.connect(lowPass);
  let prev: AudioNode = lowPass;
  for (const f of eqFilters) {
    prev.connect(f);
    prev = f;
  }
  prev.connect(bassPunchFilter);
  bassPunchFilter.connect(tiltLowFilter);
  tiltLowFilter.connect(tiltHighFilter);
  tiltHighFilter.connect(deMudFilter);
  deMudFilter.connect(deBoxFilter);
  deBoxFilter.connect(detailPresenceFilter);
  detailPresenceFilter.connect(detailAirFilter);

  detailAirFilter.connect(detailDry);
  detailDry.connect(detailSum);

  detailAirFilter.connect(detailHp);
  detailHp.connect(detailComp);
  detailComp.connect(detailMakeup);
  detailMakeup.connect(detailWet);
  detailWet.connect(detailSum);

  detailSum.connect(deEsserFilter);
  prev = deEsserFilter;

  // 3. Harmonic Exciter / Tape Warmth (parallel blend)
  const exciterSum = ctx.createGain();
  const exciterDry = ctx.createGain();
  const exciterWet = ctx.createGain();
  const exciterTone = ctx.createBiquadFilter();
  exciterTone.type = 'highpass';
  exciterTone.Q.value = 0.6;
  const exciterShaper = ctx.createWaveShaper();
  exciterShaper.oversample = '4x';

  prev.connect(exciterDry);
  exciterDry.connect(exciterSum);

  prev.connect(exciterTone);
  exciterTone.connect(exciterShaper);
  exciterShaper.connect(exciterWet);
  exciterWet.connect(exciterSum);

  // 4. Glue Bus Compressor
  const compSum = ctx.createGain();
  const compDry = ctx.createGain();
  const compWet = ctx.createGain();
  const compressor = ctx.createDynamicsCompressor();
  const compMakeup = ctx.createGain();

  exciterSum.connect(compDry);
  compDry.connect(compSum);

  exciterSum.connect(compressor);
  compressor.connect(compMakeup);
  compMakeup.connect(compWet);
  compWet.connect(compSum);

  // 5. M/S Stereo Imager with Mono-Bass Crossover
  const stereoSum = ctx.createGain();
  const stereoDry = ctx.createGain();
  const stereoWet = ctx.createGain();

  const lowSplitFilter = ctx.createBiquadFilter();
  lowSplitFilter.type = 'lowpass';
  lowSplitFilter.Q.value = 0.707;
  const lowMonoL = ctx.createGain();
  const lowMonoR = ctx.createGain();
  lowMonoL.gain.value = 0.5;
  lowMonoR.gain.value = 0.5;
  const lowSplitter = ctx.createChannelSplitter(2);
  const lowMonoSum = ctx.createGain();
  const lowMerger = ctx.createChannelMerger(2);

  lowSplitFilter.connect(lowSplitter);
  lowSplitter.connect(lowMonoL, 0);
  lowSplitter.connect(lowMonoR, 1);
  lowMonoL.connect(lowMonoSum);
  lowMonoR.connect(lowMonoSum);
  lowMonoSum.connect(lowMerger, 0, 0);
  lowMonoSum.connect(lowMerger, 0, 1);

  const highSplitFilter = ctx.createBiquadFilter();
  highSplitFilter.type = 'highpass';
  highSplitFilter.Q.value = 0.707;
  const highSplitter = ctx.createChannelSplitter(2);
  const midNode = ctx.createGain();
  const sideNode = ctx.createGain();
  const invR = ctx.createGain();
  invR.gain.value = -1;
  const halfML = ctx.createGain();
  const halfMR = ctx.createGain();
  const halfSL = ctx.createGain();
  const halfSR = ctx.createGain();
  halfML.gain.value = 0.5;
  halfMR.gain.value = 0.5;
  halfSL.gain.value = 0.5;
  halfSR.gain.value = 0.5;

  // Side-channel low-mid high-pass to eliminate stereo mud without thinning center
  const sideMudFilter = ctx.createBiquadFilter();
  sideMudFilter.type = 'highpass';
  sideMudFilter.Q.value = 0.707;
  sideMudFilter.frequency.value = 60;

  const msMidGain = ctx.createGain();
  const msSideGainPos = ctx.createGain();
  const msSideGainNeg = ctx.createGain();
  const highMerger = ctx.createChannelMerger(2);

  highSplitFilter.connect(highSplitter);
  highSplitter.connect(halfML, 0);
  highSplitter.connect(halfMR, 1);
  halfML.connect(midNode);
  halfMR.connect(midNode);

  highSplitter.connect(halfSL, 0);
  highSplitter.connect(invR, 1);
  invR.connect(halfSR);
  halfSL.connect(sideNode);
  halfSR.connect(sideNode);

  midNode.connect(msMidGain);
  sideNode.connect(sideMudFilter);
  sideMudFilter.connect(msSideGainPos);
  sideMudFilter.connect(msSideGainNeg);

  msMidGain.connect(highMerger, 0, 0);
  msSideGainPos.connect(highMerger, 0, 0);
  msMidGain.connect(highMerger, 0, 1);
  msSideGainNeg.connect(highMerger, 0, 1);

  compSum.connect(stereoDry);
  stereoDry.connect(stereoSum);

  compSum.connect(lowSplitFilter);
  compSum.connect(highSplitFilter);
  lowMerger.connect(stereoWet);
  highMerger.connect(stereoWet);
  stereoWet.connect(stereoSum);

  // 6. Brickwall Loudness Maximizer & True-Peak Limiter
  const limiterDry = ctx.createGain();
  const limiterWet = ctx.createGain();
  const limiterDrive = ctx.createGain();
  const limiterComp = ctx.createDynamicsCompressor();
  limiterComp.ratio.value = 20;
  limiterComp.knee.value = 0;
  limiterComp.attack.value = 0.002;

  const limiterClipper = ctx.createWaveShaper();
  limiterClipper.curve = makeSafetyClipperCurve();
  limiterClipper.oversample = '4x';

  const limiterCeiling = ctx.createGain();

  const balancePanner = ctx.createStereoPanner();
  const outputTrim = ctx.createGain();

  stereoSum.connect(balancePanner);

  balancePanner.connect(limiterDry);
  limiterDry.connect(outputTrim);

  balancePanner.connect(limiterDrive);
  limiterDrive.connect(limiterComp);
  limiterComp.connect(limiterClipper);
  limiterClipper.connect(limiterCeiling);
  limiterCeiling.connect(limiterWet);
  limiterWet.connect(outputTrim);

  outputTrim.connect(blendWet);
  blendWet.connect(output);

  const setSmooth = (param: AudioParam, value: number, timeConstant: number) => {
    const now = ctx.currentTime;
    if (timeConstant <= 0) {
      param.setValueAtTime(value, now);
    } else {
      param.setTargetAtTime(value, now, timeConstant);
    }
  };

  let lastExciterDrive = -1;
  let lastExciterAsym = -1;

  const updateParams = (params: MasteringParams, timeConstant = 0.025) => {
    const wet = Math.max(0, Math.min(1, params.intensity / 100));
    setSmooth(blendWet.gain, wet, timeConstant);
    setSmooth(blendDry.gain, 1 - wet, timeConstant);

    setSmooth(preTrim.gain, dbToLinear(params.inputGainDb), timeConstant);
    setSmooth(highPass.frequency, params.eqEnabled ? params.highPassHz : 12, timeConstant);
    const maxLp = Math.min(22000, ctx.sampleRate * 0.48);
    const targetLp = params.eqEnabled ? Math.min(maxLp, params.lowPassHz ?? 22000) : maxLp;
    setSmooth(lowPass.frequency, targetLp, timeConstant);

    params.eqBands.forEach((band, idx) => {
      const f = eqFilters[idx];
      if (!f) return;
      setSmooth(f.frequency, band.freq, timeConstant);
      setSmooth(f.Q, band.q, timeConstant);
      setSmooth(f.gain, params.eqEnabled ? band.gain : 0, timeConstant);
    });

    // Macro Bass Punch & Tone Tilt
    setSmooth(bassPunchFilter.gain, params.eqEnabled ? params.bassPunchDb : 0, timeConstant);
    const tiltHalf = params.eqEnabled ? params.toneTiltDb * 0.65 : 0;
    setSmooth(tiltLowFilter.gain, -tiltHalf, timeConstant);
    setSmooth(tiltHighFilter.gain, tiltHalf, timeConstant);

    // De-Mud (anti-mush low-mid & boxiness surgical dips) — off by default
    const deMudOn = params.deMudEnabled ?? false;
    const deMudAmt = deMudOn ? Math.max(0, Math.min(100, params.deMudAmount ?? 0)) / 100 : 0;
    const deMudFreq = Math.max(180, Math.min(480, params.deMudFreqHz ?? 285));
    setSmooth(deMudFilter.frequency, deMudFreq, timeConstant);
    setSmooth(deMudFilter.gain, -deMudAmt * 6.5, timeConstant);
    setSmooth(deBoxFilter.frequency, Math.min(950, deMudFreq * 1.9), timeConstant);
    setSmooth(deBoxFilter.gain, -deMudAmt * 3.0, timeConstant);

    // Side-channel low-mid cleanup (completely bypassed at 12 Hz when De-Mud is off)
    const sideCleanAmt = deMudOn ? Math.max(0, Math.min(100, params.deMudSideClean ?? 35)) / 100 : 0;
    const sideMudHz = deMudOn && deMudAmt > 0 ? 45 + deMudAmt * sideCleanAmt * 340 : 12;
    setSmooth(sideMudFilter.frequency, sideMudHz, timeConstant);

    // Detail & Clarity Enhancer — off by default
    const detailOn = params.detailEnabled ?? false;
    const detailAmt = detailOn ? Math.max(0, Math.min(100, params.detailAmount ?? 0)) / 100 : 0;
    const detailFocus = Math.max(2000, Math.min(6500, params.detailFocusHz ?? 3400));
    const microCompAmt = detailOn ? Math.max(0, Math.min(100, params.detailMicroComp ?? 30)) / 100 : 0;
    setSmooth(detailPresenceFilter.frequency, detailFocus, timeConstant);
    setSmooth(detailPresenceFilter.gain, detailAmt * 4.2, timeConstant);
    setSmooth(detailAirFilter.gain, detailAmt * 2.8, timeConstant);
    setSmooth(detailWet.gain, detailAmt * microCompAmt * 0.36, timeConstant);

    // De-Esser / harshness cut
    setSmooth(deEsserFilter.frequency, params.deEsserFreqHz, timeConstant);
    setSmooth(deEsserFilter.Q, params.deEsserQ, timeConstant);
    setSmooth(
      deEsserFilter.gain,
      params.deEsserEnabled ? -Math.abs(params.deEsserAmountDb) : 0,
      timeConstant
    );

    // Exciter (supports tape asymmetry / tube symmetry control)
    const asymVal = params.exciterAsym ?? 35;
    if (
      Math.abs(params.exciterDrive - lastExciterDrive) > 0.5 ||
      Math.abs(asymVal - lastExciterAsym) > 1
    ) {
      exciterShaper.curve = makeSaturationCurve(params.exciterDrive, asymVal);
      lastExciterDrive = params.exciterDrive;
      lastExciterAsym = asymVal;
    }
    setSmooth(exciterTone.frequency, params.exciterToneHz, timeConstant);
    const wetMix = params.exciterEnabled ? (params.exciterMix / 100) * 0.42 : 0;
    setSmooth(exciterDry.gain, 1 - wetMix * 0.35, timeConstant);
    setSmooth(exciterWet.gain, wetMix, timeConstant);

    // Compressor (with NY parallel Mix)
    setSmooth(compressor.threshold, params.compThresholdDb, timeConstant);
    setSmooth(compressor.ratio, params.compRatio, timeConstant);
    setSmooth(compressor.attack, params.compAttackMs / 1000, timeConstant);
    setSmooth(compressor.release, params.compReleaseMs / 1000, timeConstant);
    setSmooth(compressor.knee, params.compKneeDb, timeConstant);
    setSmooth(compMakeup.gain, dbToLinear(params.compMakeupDb), timeConstant);
    const compWetRatio = params.compEnabled
      ? Math.max(0, Math.min(1, (params.compMix ?? 100) / 100))
      : 0;
    setSmooth(compDry.gain, 1 - compWetRatio, timeConstant);
    setSmooth(compWet.gain, compWetRatio, timeConstant);

    // Stereo M/S imager + Mid focus + L/R Balance
    const width = params.stereoWidth / 100;
    const midGainLin = dbToLinear(params.midLevelDb ?? 0);
    setSmooth(lowSplitFilter.frequency, params.monoBassHz, timeConstant);
    setSmooth(highSplitFilter.frequency, params.monoBassHz, timeConstant);
    const midCompensation = (width > 1 ? 1 / (1 + (width - 1) * 0.14) : 1) * midGainLin;
    setSmooth(msMidGain.gain, midCompensation, timeConstant);
    setSmooth(msSideGainPos.gain, width, timeConstant);
    setSmooth(msSideGainNeg.gain, -width, timeConstant);
    setSmooth(stereoDry.gain, params.stereoEnabled ? 0 : 1, timeConstant);
    setSmooth(stereoWet.gain, params.stereoEnabled ? 1 : 0, timeConstant);
    setSmooth(
      balancePanner.pan,
      params.stereoEnabled ? Math.max(-0.5, Math.min(0.5, (params.stereoBalance ?? 0) / 100)) : 0,
      timeConstant
    );

    // Limiter + Output Trim
    setSmooth(limiterDrive.gain, dbToLinear(params.limiterDriveDb), timeConstant);
    setSmooth(limiterComp.threshold, Math.min(-0.8, params.limiterCeilingDb - 0.6), timeConstant);
    setSmooth(limiterComp.release, params.limiterReleaseMs / 1000, timeConstant);
    setSmooth(limiterCeiling.gain, dbToLinear(params.limiterCeilingDb), timeConstant);
    setSmooth(limiterDry.gain, params.limiterEnabled ? 0 : 1, timeConstant);
    setSmooth(limiterWet.gain, params.limiterEnabled ? 1 : 0, timeConstant);
    setSmooth(outputTrim.gain, dbToLinear(params.outputGainDb ?? 0), timeConstant);
  };

  updateParams(initialParams, 0);

  return {
    input,
    output,
    highPass,
    lowPass,
    eqFilters,
    bassPunchFilter,
    tiltLowFilter,
    tiltHighFilter,
    deMudFilter,
    deBoxFilter,
    detailPresenceFilter,
    detailAirFilter,
    detailHp,
    detailComp,
    detailWet,
    deEsserFilter,
    sideMudFilter,
    exciterDry,
    exciterWet,
    exciterTone,
    exciterShaper,
    compressor,
    compMakeup,
    compDry,
    compWet,
    stereoDry,
    stereoWet,
    lowSplitFilter,
    highSplitFilter,
    msMidGain,
    msSideGainPos,
    msSideGainNeg,
    balancePanner,
    limiterDrive,
    limiterComp,
    limiterClipper,
    limiterCeiling,
    limiterDry,
    limiterWet,
    outputTrim,
    blendDry,
    blendWet,
    updateParams,
    dispose: () => {
      try {
        input.disconnect();
        output.disconnect();
      } catch {
        // ignore already disconnected nodes
      }
    },
  };
}
