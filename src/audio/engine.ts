import { LiveMeters, MasteringParams, MonitorSimMode, createNeutralParams } from '../types/audio';
import { dbToLinear, linearToDb } from './analyzer';
import { MasteringChainNodes, buildMasteringChain } from './dspGraph';

export class AudioMasteringEngine {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private chain: MasteringChainNodes | null = null;

  private origGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private volumeGain: GainNode | null = null;

  // Monitoring-only nodes (never baked into exported WAV!)
  private monHp: BiquadFilterNode | null = null;
  private monLp: BiquadFilterNode | null = null;
  private monBell: BiquadFilterNode | null = null;
  private monoMixDry: GainNode | null = null;
  private monoMixWet: GainNode | null = null;
  private monoMerge: ChannelMergerNode | null = null;
  private monOutGain: GainNode | null = null;

  private analyserOrig: AnalyserNode | null = null;
  private analyserMaster: AnalyserNode | null = null;
  private analyserOutL: AnalyserNode | null = null;
  private analyserOutR: AnalyserNode | null = null;
  private meterSplitter: ChannelSplitterNode | null = null;

  private params: MasteringParams = createNeutralParams();
  private mode: 'master' | 'original' = 'master';
  private loudnessMatch = false;
  private matchGainLinear = 1.0;
  private outputVolume = 0.9;
  private playbackRate = 1.0;
  private monoCheck = false;
  private monitorSim: MonitorSimMode = 'studio';

  private isPlaying = false;
  private startTimeCtx = 0;
  private pauseOffset = 0;
  private loopEnabled = false;
  private loopStart = 0;
  private loopEnd = 0;

  private freqOrigBuf = new Float32Array(2048);
  private freqMasterBuf = new Float32Array(2048);
  private timeLBuf = new Float32Array(2048);
  private timeRBuf = new Float32Array(2048);
  private onEndedCallback: (() => void) | null = null;

  public getContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  public setOnEnded(cb: () => void): void {
    this.onEndedCallback = cb;
  }

  private ensureGraph(): void {
    const ctx = this.getContext();
    if (this.chain) return;

    this.chain = buildMasteringChain(ctx, this.params);
    this.origGain = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.volumeGain = ctx.createGain();
    this.volumeGain.gain.value = this.outputVolume;

    this.analyserOrig = ctx.createAnalyser();
    this.analyserOrig.fftSize = 4096;
    this.analyserOrig.smoothingTimeConstant = 0.78;

    this.analyserMaster = ctx.createAnalyser();
    this.analyserMaster.fftSize = 4096;
    this.analyserMaster.smoothingTimeConstant = 0.78;

    // Monitor Speaker Simulator filters (applied strictly on listening bus)
    this.monHp = ctx.createBiquadFilter();
    this.monHp.type = 'highpass';
    this.monHp.Q.value = 0.7;

    this.monLp = ctx.createBiquadFilter();
    this.monLp.type = 'lowpass';
    this.monLp.Q.value = 0.7;

    this.monBell = ctx.createBiquadFilter();
    this.monBell.type = 'peaking';
    this.monBell.Q.value = 0.9;

    // Mono Check matrix on listening bus
    this.monOutGain = ctx.createGain();
    this.monoMixDry = ctx.createGain();
    this.monoMixWet = ctx.createGain();
    const monoSplitter = ctx.createChannelSplitter(2);
    const monoL = ctx.createGain();
    const monoR = ctx.createGain();
    monoL.gain.value = 0.5;
    monoR.gain.value = 0.5;
    const monoSum = ctx.createGain();
    this.monoMerge = ctx.createChannelMerger(2);

    monoSplitter.connect(monoL, 0);
    monoSplitter.connect(monoR, 1);
    monoL.connect(monoSum);
    monoR.connect(monoSum);
    monoSum.connect(this.monoMerge, 0, 0);
    monoSum.connect(this.monoMerge, 0, 1);

    this.meterSplitter = ctx.createChannelSplitter(2);
    this.analyserOutL = ctx.createAnalyser();
    this.analyserOutL.fftSize = 2048;
    this.analyserOutR = ctx.createAnalyser();
    this.analyserOutR.fftSize = 2048;

    // Master path
    this.chain.output.connect(this.analyserMaster);
    this.analyserMaster.connect(this.masterGain);
    this.masterGain.connect(this.volumeGain);

    // Original path
    this.analyserOrig.connect(this.origGain);
    this.origGain.connect(this.volumeGain);

    // Volume -> Monitor Simulator -> Mono Check -> Destination & Meters
    this.volumeGain.connect(this.monHp);
    this.monHp.connect(this.monLp);
    this.monLp.connect(this.monBell);

    this.monBell.connect(this.monoMixDry);
    this.monoMixDry.connect(this.monOutGain);

    this.monBell.connect(monoSplitter);
    this.monoMerge.connect(this.monoMixWet);
    this.monoMixWet.connect(this.monOutGain);

    this.monOutGain.connect(ctx.destination);
    this.monOutGain.connect(this.meterSplitter);
    this.meterSplitter.connect(this.analyserOutL, 0);
    this.meterSplitter.connect(this.analyserOutR, 1);

    this.freqOrigBuf = new Float32Array(this.analyserOrig.frequencyBinCount);
    this.freqMasterBuf = new Float32Array(this.analyserMaster.frequencyBinCount);
    this.timeLBuf = new Float32Array(this.analyserOutL.fftSize);
    this.timeRBuf = new Float32Array(this.analyserOutR.fftSize);

    this.applyRoutingGains(0);
    this.applyMonitorSim(0);
    this.applyMonoCheck(0);
  }

  public async decodeFile(file: File): Promise<AudioBuffer> {
    const ctx = this.getContext();
    const arrayBuffer = await file.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
  }

  public loadBuffer(buffer: AudioBuffer, params?: MasteringParams): void {
    this.stop();
    this.buffer = buffer;
    this.pauseOffset = 0;
    this.loopStart = 0;
    this.loopEnd = buffer.duration;
    if (params) {
      this.params = params;
    }
    this.ensureGraph();
    this.chain?.updateParams(this.params, 0);
  }

  public updateParams(params: MasteringParams): void {
    this.params = params;
    this.chain?.updateParams(params, 0.025);
  }

  public setMode(mode: 'master' | 'original'): void {
    this.mode = mode;
    this.applyRoutingGains(0.015);
  }

  public setLoudnessMatch(enabled: boolean, deltaDb: number): void {
    this.loudnessMatch = enabled;
    this.matchGainLinear = enabled && deltaDb > 0 ? dbToLinear(-deltaDb) : 1.0;
    this.applyRoutingGains(0.02);
  }

  public setVolume(vol: number): void {
    this.outputVolume = Math.max(0, Math.min(1.2, vol));
    if (this.volumeGain && this.ctx) {
      this.volumeGain.gain.setTargetAtTime(this.outputVolume, this.ctx.currentTime, 0.015);
    }
  }

  public setMonoCheck(enabled: boolean): void {
    this.monoCheck = enabled;
    this.applyMonoCheck(0.015);
  }

  public setMonitorSim(sim: MonitorSimMode): void {
    this.monitorSim = sim;
    this.applyMonitorSim(0.025);
  }

  public setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.5, Math.min(1.5, rate));
    if (this.source && this.ctx) {
      this.source.playbackRate.setTargetAtTime(this.playbackRate, this.ctx.currentTime, 0.02);
    }
  }

  private applyMonoCheck(tc: number): void {
    if (!this.ctx || !this.monoMixDry || !this.monoMixWet) return;
    const now = this.ctx.currentTime;
    const dry = this.monoCheck ? 0 : 1;
    const wet = this.monoCheck ? 1 : 0;
    if (tc <= 0) {
      this.monoMixDry.gain.setValueAtTime(dry, now);
      this.monoMixWet.gain.setValueAtTime(wet, now);
    } else {
      this.monoMixDry.gain.setTargetAtTime(dry, now, tc);
      this.monoMixWet.gain.setTargetAtTime(wet, now, tc);
    }
  }

  private applyMonitorSim(tc: number): void {
    if (!this.ctx || !this.monHp || !this.monLp || !this.monBell) return;
    let hp = 15;
    let lp = 20000;
    let bellFreq = 1000;
    let bellGain = 0;

    if (this.monitorSim === 'phone') {
      hp = 340;
      lp = 5400;
      bellFreq = 1900;
      bellGain = 4.5;
    } else if (this.monitorSim === 'car') {
      hp = 38;
      lp = 13500;
      bellFreq = 110;
      bellGain = 4.8;
    } else if (this.monitorSim === 'club') {
      hp = 26;
      lp = 16000;
      bellFreq = 65;
      bellGain = 6.2;
    }

    const now = this.ctx.currentTime;
    if (tc <= 0) {
      this.monHp.frequency.setValueAtTime(hp, now);
      this.monLp.frequency.setValueAtTime(lp, now);
      this.monBell.frequency.setValueAtTime(bellFreq, now);
      this.monBell.gain.setValueAtTime(bellGain, now);
    } else {
      this.monHp.frequency.setTargetAtTime(hp, now, tc);
      this.monLp.frequency.setTargetAtTime(lp, now, tc);
      this.monBell.frequency.setTargetAtTime(bellFreq, now, tc);
      this.monBell.gain.setTargetAtTime(bellGain, now, tc);
    }
  }

  public setLoop(enabled: boolean, startSec: number, endSec: number): void {
    this.loopEnabled = enabled;
    if (!this.buffer) return;
    this.loopStart = Math.max(0, Math.min(this.buffer.duration - 0.5, startSec));
    this.loopEnd = Math.max(this.loopStart + 0.5, Math.min(this.buffer.duration, endSec));
    if (this.source) {
      this.source.loop = enabled;
      this.source.loopStart = this.loopStart;
      this.source.loopEnd = this.loopEnd;
    }
  }

  private applyRoutingGains(tc: number): void {
    if (!this.ctx || !this.origGain || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.mode === 'master' ? (this.loudnessMatch ? this.matchGainLinear : 1) : 0;
    const origTarget = this.mode === 'original' ? 1 : 0;
    if (tc <= 0) {
      this.masterGain.gain.setValueAtTime(masterTarget, now);
      this.origGain.gain.setValueAtTime(origTarget, now);
    } else {
      this.masterGain.gain.setTargetAtTime(masterTarget, now, tc);
      this.origGain.gain.setTargetAtTime(origTarget, now, tc);
    }
  }

  public async play(offsetSec?: number): Promise<void> {
    if (!this.buffer) return;
    const ctx = this.getContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.ensureGraph();
    this.stopSourceOnly();

    const startOffset =
      offsetSec !== undefined
        ? Math.max(0, Math.min(this.buffer.duration - 0.01, offsetSec))
        : this.pauseOffset >= this.buffer.duration - 0.05
          ? 0
          : this.pauseOffset;

    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.value = this.playbackRate;
    src.loop = this.loopEnabled;
    src.loopStart = this.loopStart;
    src.loopEnd = this.loopEnd;

    src.connect(this.chain!.input);
    src.connect(this.analyserOrig!);

    src.onended = () => {
      if (this.source === src && !this.loopEnabled) {
        this.isPlaying = false;
        this.pauseOffset = 0;
        this.source = null;
        this.onEndedCallback?.();
      }
    };

    this.source = src;
    this.startTimeCtx = ctx.currentTime - startOffset;
    this.pauseOffset = startOffset;
    this.isPlaying = true;
    src.start(0, startOffset);
  }

  public pause(): void {
    if (!this.isPlaying || !this.ctx) return;
    this.pauseOffset = this.getCurrentTime();
    this.stopSourceOnly();
    this.isPlaying = false;
  }

  public stop(): void {
    this.stopSourceOnly();
    this.isPlaying = false;
    this.pauseOffset = 0;
  }

  public seek(timeSec: number): void {
    if (!this.buffer) return;
    const clamped = Math.max(0, Math.min(this.buffer.duration - 0.02, timeSec));
    this.pauseOffset = clamped;
    if (this.isPlaying) {
      void this.play(clamped);
    }
  }

  private stopSourceOnly(): void {
    if (this.source) {
      const s = this.source;
      this.source = null;
      s.onended = null;
      try {
        s.stop();
        s.disconnect();
      } catch {
        // already stopped
      }
    }
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getCurrentTime(): number {
    if (!this.buffer) return 0;
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    let t = (this.ctx.currentTime - this.startTimeCtx) * this.playbackRate;
    if (this.loopEnabled && this.loopEnd > this.loopStart && t >= this.loopEnd) {
      const span = this.loopEnd - this.loopStart;
      t = this.loopStart + ((t - this.loopStart) % span);
    }
    return Math.max(0, Math.min(this.buffer.duration, t));
  }

  public getSpectrumData(): { orig: Float32Array; master: Float32Array; sampleRate: number } | null {
    if (!this.analyserOrig || !this.analyserMaster || !this.ctx) return null;
    this.analyserOrig.getFloatFrequencyData(this.freqOrigBuf);
    this.analyserMaster.getFloatFrequencyData(this.freqMasterBuf);
    return {
      orig: this.freqOrigBuf,
      master: this.freqMasterBuf,
      sampleRate: this.ctx.sampleRate,
    };
  }

  public getStereoTimeData(): { left: Float32Array; right: Float32Array } | null {
    if (!this.analyserOutL || !this.analyserOutR) return null;
    this.analyserOutL.getFloatTimeDomainData(this.timeLBuf);
    this.analyserOutR.getFloatTimeDomainData(this.timeRBuf);
    return { left: this.timeLBuf, right: this.timeRBuf };
  }

  public getLiveMeters(): LiveMeters {
    if (!this.analyserOutL || !this.analyserOutR || !this.isPlaying) {
      return {
        leftPeakDb: -60,
        rightPeakDb: -60,
        leftRmsDb: -60,
        rightRmsDb: -60,
        momentaryLufs: -60,
        gainReductionDb: 0,
        correlation: 1,
      };
    }

    this.analyserOutL.getFloatTimeDomainData(this.timeLBuf);
    this.analyserOutR.getFloatTimeDomainData(this.timeRBuf);

    let peakL = 0;
    let peakR = 0;
    let sumL2 = 0;
    let sumR2 = 0;
    let sumLR = 0;
    const n = this.timeLBuf.length;

    for (let i = 0; i < n; i++) {
      const l = this.timeLBuf[i];
      const r = this.timeRBuf[i];
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
      sumL2 += l * l;
      sumR2 += r * r;
      sumLR += l * r;
    }

    const rmsL = Math.sqrt(sumL2 / n);
    const rmsR = Math.sqrt(sumR2 / n);
    const rmsMean = Math.sqrt(0.5 * (sumL2 + sumR2) / n);
    const denom = Math.sqrt(sumL2 * sumR2);
    const correlation = denom > 1e-10 ? Math.max(-1, Math.min(1, sumLR / denom)) : 1;

    let gr = 0;
    if (this.chain && this.mode === 'master') {
      const compRed = this.params.compEnabled ? Math.abs(Math.min(0, this.chain.compressor.reduction)) : 0;
      const limRed = this.params.limiterEnabled ? Math.abs(Math.min(0, this.chain.limiterComp.reduction)) : 0;
      gr = compRed + limRed;
    }

    return {
      leftPeakDb: Math.max(-60, linearToDb(peakL)),
      rightPeakDb: Math.max(-60, linearToDb(peakR)),
      leftRmsDb: Math.max(-60, linearToDb(rmsL)),
      rightRmsDb: Math.max(-60, linearToDb(rmsR)),
      momentaryLufs: Math.max(-60, linearToDb(rmsMean) - 0.691),
      gainReductionDb: gr,
      correlation,
    };
  }

  public getEqResponseCurve(frequencies: Float32Array<ArrayBuffer>): Float32Array {
    const out = new Float32Array(frequencies.length);
    if (!this.chain) return out;

    const mag = new Float32Array(frequencies.length);
    const phase = new Float32Array(frequencies.length);

    if (this.params.eqEnabled) {
      this.chain.highPass.getFrequencyResponse(frequencies, mag, phase);
      for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);

      for (const f of this.chain.eqFilters) {
        f.getFrequencyResponse(frequencies, mag, phase);
        for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);
      }

      this.chain.bassPunchFilter.getFrequencyResponse(frequencies, mag, phase);
      for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);

      this.chain.tiltLowFilter.getFrequencyResponse(frequencies, mag, phase);
      for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);

      this.chain.tiltHighFilter.getFrequencyResponse(frequencies, mag, phase);
      for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);
    }

    if (this.params.deEsserEnabled && this.params.deEsserAmountDb > 0.1) {
      this.chain.deEsserFilter.getFrequencyResponse(frequencies, mag, phase);
      for (let i = 0; i < frequencies.length; i++) out[i] += linearToDb(mag[i]);
    }

    return out;
  }

  public dispose(): void {
    this.stop();
    this.chain?.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export const audioEngine = new AudioMasteringEngine();
