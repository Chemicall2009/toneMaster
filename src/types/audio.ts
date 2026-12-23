export type TargetProfileId =
  | 'streaming'
  | 'pop'
  | 'club'
  | 'hiphop'
  | 'phonk'
  | 'rock'
  | 'vocal'
  | 'acoustic'
  | 'lofi'
  | 'jazz'
  | 'podcast'
  | 'cinema';

export type MonitorSimMode = 'studio' | 'phone' | 'car' | 'club';

export interface SpectralBands {
  sub: number;      // 20–80 Hz (dB relative to overall mean)
  low: number;      // 80–250 Hz
  lowMid: number;   // 250–1000 Hz
  presence: number; // 1000–4000 Hz
  air: number;      // 4000–20000 Hz
}

export interface TargetProfile {
  id: TargetProfileId;
  name: string;
  shortDesc: string;
  platform: string;
  targetLufs: number;
  ceilingDb: number;
  targetCrestDb: number;
  targetWidth: number;
  idealSpectrum: SpectralBands;
  defaultHighPassHz: number;
  maxCompRatio: number;
  warmthBias: number;
}

export interface EqBandParams {
  id: string;
  label: string;
  freq: number;
  type: BiquadFilterType;
  gain: number;   // dB, -10..+10
  q: number;
}

export interface MasteringParams {
  // Global bypass flags per module
  eqEnabled: boolean;
  compEnabled: boolean;
  deMudEnabled: boolean;
  detailEnabled: boolean;
  deEsserEnabled: boolean;
  exciterEnabled: boolean;
  stereoEnabled: boolean;
  limiterEnabled: boolean;

  // Macro controls
  intensity: number;     // 0..100 (%) overall blend of processing
  toneTiltDb: number;    // -4..+4 (negative = warmer/darker, positive = brighter/airier)
  bassPunchDb: number;   // -4..+6 (musical sub/kick punch around 65 Hz)

  // Input/output trim & sub-sonic / ultrasonic cleanup
  inputGainDb: number;   // -12..+12
  outputGainDb: number;  // -6..+6 (post-limiter trim)
  highPassHz: number;    // 20..120
  lowPassHz: number;     // 8000..22000 (22000 = off/full bandwidth)

  // 6-band mastering EQ
  eqBands: EqBandParams[];

  // De-Mud (anti-mush / masking cleanup + side low-mid tightening) — OFF by default
  deMudAmount: number;     // 0..100 (%)
  deMudFreqHz: number;     // 180..480 (Hz center of mud cleanup)
  deMudSideClean: number;  // 0..100 (% how strongly low-mid stereo mud is centered)

  // Detail & Clarity enhancer — OFF by default
  detailAmount: number;    // 0..100 (%)
  detailFocusHz: number;   // 2000..6500 (Hz)
  detailMicroComp: number; // 0..100 (% parallel upper-band micro-detail lift)

  // Dynamic De-Esser / Harshness suppressor
  deEsserFreqHz: number;   // 4000..10500
  deEsserAmountDb: number; // 0..10 (cut depth)
  deEsserQ: number;        // 1.2..5.0

  // Bus compressor (with parallel NY mix)
  compThresholdDb: number; // -36..0
  compRatio: number;       // 1..8
  compAttackMs: number;    // 5..120
  compReleaseMs: number;   // 60..600
  compKneeDb: number;      // 0..30
  compMakeupDb: number;    // 0..12
  compMix: number;         // 0..100 (% parallel NY compression blend)

  // Harmonic exciter / analog warmth
  exciterDrive: number;    // 0..100 (%)
  exciterMix: number;      // 0..100 (%)
  exciterToneHz: number;   // 1200..8000
  exciterAsym: number;     // 0..100 (% tape even-harmonic asymmetry vs tube symmetry)

  // M/S Stereo imager + mono-bass crossover + stereo balance
  stereoWidth: number;     // 0..200 (% — 100 is unchanged)
  monoBassHz: number;      // 60..220
  midLevelDb: number;      // -4..+4 (Mid center focus gain)
  stereoBalance: number;   // -50..+50 (% L/R balance)

  // Loudness maximizer & limiter
  limiterDriveDb: number;  // 0..18
  limiterCeilingDb: number;// -3.0..-0.1
  limiterReleaseMs: number;// 30..250
}

export interface TrackDiagnostic {
  level: 'ok' | 'warn' | 'issue';
  title: string;
  detail: string;
}

export interface TrackAcousticProfile {
  spectralCentroidHz: number;
  spectralTiltDbPerOct: number;
  spectralFlatness: number;
  mudPeakHz: number;
  mudScoreDb: number;
  lowMudSideRatio: number;
  harshPeakHz: number;
  harshnessDb: number;
  detailDeficitDb: number;
  detailFocusHz: number;
  subRumbleDb: number;
  lowEndCorrelation: number;
  transientIndex: number;
  loudnessRangeLu: number;
  characterLabel: string;
  suggestedTargetId: TargetProfileId;
}

export interface TrackAnalysis {
  duration: number;
  sampleRate: number;
  channels: number;
  integratedLufs: number;
  shortTermMaxLufs: number;
  peakDb: number;
  truePeakDb: number;
  rmsDb: number;
  crestFactorDb: number;
  stereoCorrelation: number;
  stereoWidthRatio: number;
  clippedSamples: number;
  dcOffset: number;
  spectrum: SpectralBands;
  spectrumCurve: number[];
  waveformPeaks: number[];
  diagnostics: TrackDiagnostic[];
  profile: TrackAcousticProfile;
}

export interface LiveMeters {
  leftPeakDb: number;
  rightPeakDb: number;
  leftRmsDb: number;
  rightRmsDb: number;
  momentaryLufs: number;
  gainReductionDb: number;
  correlation: number;
}

export interface MasteringPreset {
  id: string;
  name: string;
  desc?: string;
  targetId: TargetProfileId;
  params: MasteringParams;
  createdAt: number;
  builtin?: boolean;
}

export interface SessionHistoryItem {
  id: string;
  fileName: string;
  duration: number;
  targetId: TargetProfileId;
  targetName: string;
  beforeLufs: number;
  afterLufs: number;
  beforePeakDb: number;
  afterPeakDb: number;
  beforeDr: number;
  afterDr: number;
  date: number;
  params: MasteringParams;
}

export type ExportFormat = 'wav16' | 'wav24' | 'wav32f' | 'mp3' | 'webm';
export type Mp3Bitrate = 128 | 192 | 256 | 320;
export type ExportSampleRate = 22050 | 44100 | 48000 | 96000;
export type FadeCurveType = 'linear' | 'smooth' | 'exp';
export type CutMode = 'keep' | 'remove' | 'silence' | 'multi' | 'split';

export interface AudioSegment {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
}

export interface HookCandidate {
  id: number;
  label: string;
  startSec: number;
  endSec: number;
  energyScore: number; // relative 0..100 normalized to track max
}

export interface RingtoneExportOptions {
  segments: AudioSegment[];
  fadeInSec: number;
  fadeOutSec: number;
  fadeCurve: FadeCurveType;
  crossfadeSec: number;
  speed: number;
  reverse: boolean;
  applyMastering: boolean;
  phoneBoost: boolean;
  mono: boolean;
  normalizeDb: number;
  sampleRate: ExportSampleRate;
}

export const TARGET_PROFILES: TargetProfile[] = [
  {
    id: 'streaming',
    name: 'Стриминг',
    shortDesc: 'Сбалансированный звук для цифровых площадок',
    platform: 'Яндекс Музыка · Spotify · Apple Music',
    targetLufs: -14.0,
    ceilingDb: -1.0,
    targetCrestDb: 9.5,
    targetWidth: 0.42,
    idealSpectrum: { sub: 1.5, low: 1.0, lowMid: -0.5, presence: -0.8, air: -1.2 },
    defaultHighPassHz: 28,
    maxCompRatio: 2.8,
    warmthBias: 0.35,
  },
  {
    id: 'pop',
    name: 'Поп / Радио',
    shortDesc: 'Открытый вокал в центре, блеск верхов и радио-плотность',
    platform: 'Радио · Поп-чарты · Клипы',
    targetLufs: -11.0,
    ceilingDb: -0.8,
    targetCrestDb: 7.8,
    targetWidth: 0.45,
    idealSpectrum: { sub: 1.8, low: 0.9, lowMid: -1.0, presence: 1.1, air: 0.8 },
    defaultHighPassHz: 30,
    maxCompRatio: 3.4,
    warmthBias: 0.4,
  },
  {
    id: 'club',
    name: 'Клуб / EDM',
    shortDesc: 'Плотный суб-бас и максимальная энергия',
    platform: 'Танцпол · DJ-сеты · Фестивали',
    targetLufs: -8.5,
    ceilingDb: -0.3,
    targetCrestDb: 6.5,
    targetWidth: 0.48,
    idealSpectrum: { sub: 3.2, low: 1.6, lowMid: -1.2, presence: 0.0, air: 0.4 },
    defaultHighPassHz: 32,
    maxCompRatio: 4.0,
    warmthBias: 0.55,
  },
  {
    id: 'hiphop',
    name: 'Хип-хоп / Трэп',
    shortDesc: 'Ударный низ, чистый центр и яркий верх',
    platform: 'Битмейкинг · Стриминг · Авто',
    targetLufs: -10.5,
    ceilingDb: -0.6,
    targetCrestDb: 7.5,
    targetWidth: 0.40,
    idealSpectrum: { sub: 3.5, low: 1.2, lowMid: -1.4, presence: 0.6, air: 0.6 },
    defaultHighPassHz: 26,
    maxCompRatio: 3.4,
    warmthBias: 0.5,
  },
  {
    id: 'phonk',
    name: 'Фонк / Бас',
    shortDesc: 'Экстремальная плотность, 808-перегруз и пробивной низ',
    platform: 'Саундклауд · Автозвук · Бит-миксы',
    targetLufs: -7.5,
    ceilingDb: -0.2,
    targetCrestDb: 5.5,
    targetWidth: 0.38,
    idealSpectrum: { sub: 4.2, low: 1.8, lowMid: -1.8, presence: 0.5, air: -0.2 },
    defaultHighPassHz: 26,
    maxCompRatio: 4.5,
    warmthBias: 0.72,
  },
  {
    id: 'rock',
    name: 'Рок / Метал',
    shortDesc: 'Агрессивная середина, плотные гитары и панч барабанов',
    platform: 'Гитарный микс · Панк · Метал',
    targetLufs: -10.0,
    ceilingDb: -0.5,
    targetCrestDb: 7.2,
    targetWidth: 0.46,
    idealSpectrum: { sub: 0.8, low: 1.4, lowMid: -0.6, presence: 1.4, air: 0.4 },
    defaultHighPassHz: 34,
    maxCompRatio: 3.6,
    warmthBias: 0.52,
  },
  {
    id: 'vocal',
    name: 'Вокал / Акапелла',
    shortDesc: 'Прозрачное присутствие голоса и бережный контроль пиков',
    platform: 'Вокальные партии · Каверы · Вокал-треки',
    targetLufs: -15.0,
    ceilingDb: -1.0,
    targetCrestDb: 10.0,
    targetWidth: 0.24,
    idealSpectrum: { sub: -4.0, low: 0.4, lowMid: -0.4, presence: 1.8, air: 0.6 },
    defaultHighPassHz: 68,
    maxCompRatio: 3.0,
    warmthBias: 0.28,
  },
  {
    id: 'acoustic',
    name: 'Акустика / Инди',
    shortDesc: 'Бережная динамика, объём и естественный воздух',
    platform: 'Живые записи · Фолк · Инди',
    targetLufs: -15.5,
    ceilingDb: -1.0,
    targetCrestDb: 12.0,
    targetWidth: 0.44,
    idealSpectrum: { sub: -0.5, low: 0.6, lowMid: 0.2, presence: 0.4, air: 0.3 },
    defaultHighPassHz: 32,
    maxCompRatio: 2.0,
    warmthBias: 0.45,
  },
  {
    id: 'lofi',
    name: 'Lo-Fi / Чилл',
    shortDesc: 'Тёплый бархатный тембр, мягкие верха и аналоговая плёнка',
    platform: 'Lo-Fi Beats · Чилл · Винил',
    targetLufs: -15.0,
    ceilingDb: -1.0,
    targetCrestDb: 9.5,
    targetWidth: 0.36,
    idealSpectrum: { sub: 1.6, low: 1.8, lowMid: 0.4, presence: -1.6, air: -3.2 },
    defaultHighPassHz: 30,
    maxCompRatio: 2.8,
    warmthBias: 0.78,
  },
  {
    id: 'jazz',
    name: 'Джаз / Классика',
    shortDesc: 'Максимальная естественная динамика и широкая сцена',
    platform: 'Концертные залы · Hi-Res · Винил',
    targetLufs: -17.5,
    ceilingDb: -1.2,
    targetCrestDb: 14.5,
    targetWidth: 0.48,
    idealSpectrum: { sub: 0.2, low: 0.6, lowMid: 0.0, presence: 0.2, air: 0.4 },
    defaultHighPassHz: 24,
    maxCompRatio: 1.6,
    warmthBias: 0.22,
  },
  {
    id: 'podcast',
    name: 'Подкаст / Голос',
    shortDesc: 'Разборчивая речь без гула и резких пиков',
    platform: 'YouTube · Подкасты · Озвучка',
    targetLufs: -16.0,
    ceilingDb: -1.0,
    targetCrestDb: 10.5,
    targetWidth: 0.12,
    idealSpectrum: { sub: -6.0, low: 0.2, lowMid: 0.4, presence: 2.2, air: -0.4 },
    defaultHighPassHz: 75,
    maxCompRatio: 3.5,
    warmthBias: 0.2,
  },
  {
    id: 'cinema',
    name: 'Кино / Ремастер',
    shortDesc: 'Широкая сцена и мягкая полировка архивных записей',
    platform: 'Саундтреки · Эмбиент · Ремастеринг',
    targetLufs: -18.0,
    ceilingDb: -1.2,
    targetCrestDb: 14.0,
    targetWidth: 0.52,
    idealSpectrum: { sub: 1.0, low: 0.5, lowMid: -0.4, presence: -0.2, air: 0.0 },
    defaultHighPassHz: 24,
    maxCompRatio: 1.8,
    warmthBias: 0.3,
  },
];

export const DEFAULT_EQ_BANDS: EqBandParams[] = [
  { id: 'lowShelf', label: 'Саб / Низ', freq: 80, type: 'lowshelf', gain: 0, q: 0.7 },
  { id: 'lowMud', label: 'Тепло', freq: 220, type: 'peaking', gain: 0, q: 1.1 },
  { id: 'mid', label: 'Середина', freq: 580, type: 'peaking', gain: 0, q: 1.2 },
  { id: 'presence', label: 'Присутствие', freq: 2400, type: 'peaking', gain: 0, q: 1.0 },
  { id: 'clarity', label: 'Чёткость', freq: 5600, type: 'peaking', gain: 0, q: 1.1 },
  { id: 'air', label: 'Воздух', freq: 11500, type: 'highshelf', gain: 0, q: 0.7 },
];

export function createNeutralParams(): MasteringParams {
  return {
    eqEnabled: true,
    compEnabled: true,
    deMudEnabled: false,
    detailEnabled: false,
    deEsserEnabled: true,
    exciterEnabled: true,
    stereoEnabled: true,
    limiterEnabled: true,
    intensity: 100,
    toneTiltDb: 0,
    bassPunchDb: 0,
    inputGainDb: 0,
    outputGainDb: 0,
    highPassHz: 28,
    lowPassHz: 22000,
    eqBands: DEFAULT_EQ_BANDS.map((b) => ({ ...b })),
    deMudAmount: 0,
    deMudFreqHz: 285,
    deMudSideClean: 35,
    detailAmount: 0,
    detailFocusHz: 3400,
    detailMicroComp: 30,
    deEsserFreqHz: 6800,
    deEsserAmountDb: 0,
    deEsserQ: 2.6,
    compThresholdDb: -18,
    compRatio: 2.0,
    compAttackMs: 28,
    compReleaseMs: 180,
    compKneeDb: 14,
    compMakeupDb: 0,
    compMix: 100,
    exciterDrive: 18,
    exciterMix: 22,
    exciterToneHz: 3200,
    exciterAsym: 35,
    stereoWidth: 100,
    monoBassHz: 120,
    midLevelDb: 0,
    stereoBalance: 0,
    limiterDriveDb: 0,
    limiterCeilingDb: -1.0,
    limiterReleaseMs: 90,
  };
}

export function cloneParams(params: MasteringParams): MasteringParams {
  return {
    ...params,
    eqBands: params.eqBands.map((b) => ({ ...b })),
  };
}

function buildPresetParams(
  patch: Partial<MasteringParams>,
  eqOverrides?: Partial<Record<string, number>>
): MasteringParams {
  const base = createNeutralParams();
  const next: MasteringParams = {
    ...base,
    ...patch,
    // Keep deMud and detail disabled by default unless explicitly specified
    deMudEnabled: patch.deMudEnabled ?? false,
    detailEnabled: patch.detailEnabled ?? false,
    eqBands: base.eqBands.map((b) => ({
      ...b,
      gain: eqOverrides?.[b.id] ?? b.gain,
    })),
  };
  return next;
}

export const BUILTIN_PRESETS: MasteringPreset[] = [
  {
    id: 'builtin_clean_stream',
    name: 'Кристальный стрим',
    desc: 'Универсальный баланс под Яндекс Музыку, Spotify и Apple Music (−14 LUFS)',
    targetId: 'streaming',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 28,
        bassPunchDb: 0.6,
        toneTiltDb: 0.3,
        compThresholdDb: -19,
        compRatio: 2.2,
        compAttackMs: 30,
        compReleaseMs: 170,
        compMakeupDb: 1.4,
        compMix: 85,
        exciterDrive: 18,
        exciterMix: 20,
        stereoWidth: 112,
        monoBassHz: 120,
        limiterDriveDb: 3.5,
        limiterCeilingDb: -1.0,
      },
      { lowShelf: 0.8, lowMud: -0.9, presence: 0.7, air: 1.0 }
    ),
  },
  {
    id: 'builtin_club_sub',
    name: 'Клубный бустер',
    desc: 'Мощный саб-низ, быстрая атака, ширина 125% и громкий лимитер',
    targetId: 'club',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 32,
        bassPunchDb: 2.4,
        toneTiltDb: 0.4,
        compThresholdDb: -17,
        compRatio: 3.4,
        compAttackMs: 24,
        compReleaseMs: 105,
        compMakeupDb: 2.2,
        compMix: 100,
        exciterDrive: 34,
        exciterMix: 28,
        exciterToneHz: 3800,
        stereoWidth: 124,
        monoBassHz: 135,
        limiterDriveDb: 6.5,
        limiterCeilingDb: -0.3,
        limiterReleaseMs: 65,
      },
      { lowShelf: 2.0, lowMud: -1.4, mid: -0.6, clarity: 1.0, air: 1.4 }
    ),
  },
  {
    id: 'builtin_analog_tape',
    name: 'Аналоговая лента',
    desc: 'Мягкие чётные гармоники, округлый низ и бархатный верх без резкости',
    targetId: 'acoustic',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 26,
        lowPassHz: 17500,
        toneTiltDb: -0.7,
        bassPunchDb: 0.8,
        deEsserAmountDb: 2.2,
        deEsserFreqHz: 6800,
        compThresholdDb: -20,
        compRatio: 2.0,
        compAttackMs: 36,
        compReleaseMs: 220,
        compKneeDb: 20,
        compMakeupDb: 1.2,
        compMix: 75,
        exciterDrive: 44,
        exciterMix: 34,
        exciterToneHz: 1800,
        exciterAsym: 82,
        stereoWidth: 108,
        limiterDriveDb: 2.5,
        limiterCeilingDb: -1.0,
      },
      { lowShelf: 1.0, lowMud: 0.6, clarity: -0.8, air: -0.6 }
    ),
  },
  {
    id: 'builtin_ny_hiphop',
    name: 'Панчовый хип-хоп / NY',
    desc: 'Параллельная NY-компрессия для жирной бочки и плотной середины',
    targetId: 'hiphop',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 28,
        bassPunchDb: 2.2,
        compThresholdDb: -24,
        compRatio: 4.5,
        compAttackMs: 18,
        compReleaseMs: 115,
        compMakeupDb: 3.4,
        compMix: 52,
        exciterDrive: 30,
        exciterMix: 24,
        stereoWidth: 114,
        monoBassHz: 130,
        midLevelDb: 0.6,
        limiterDriveDb: 5.0,
        limiterCeilingDb: -0.6,
        limiterReleaseMs: 75,
      },
      { lowShelf: 2.2, lowMud: -1.5, presence: 1.2, air: 1.0 }
    ),
  },
  {
    id: 'builtin_pop_sparkle',
    name: 'Яркий поп-блеск',
    desc: 'Выразительный голос по центру, шёлковый верх и защита от сибилянтов',
    targetId: 'pop',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 30,
        toneTiltDb: 0.8,
        bassPunchDb: 0.8,
        deEsserAmountDb: 2.6,
        deEsserFreqHz: 7000,
        compThresholdDb: -18,
        compRatio: 2.8,
        compAttackMs: 22,
        compReleaseMs: 145,
        compMakeupDb: 2.0,
        compMix: 90,
        exciterDrive: 26,
        exciterMix: 26,
        exciterToneHz: 4200,
        stereoWidth: 118,
        midLevelDb: 0.5,
        limiterDriveDb: 4.5,
        limiterCeilingDb: -0.8,
      },
      { lowShelf: 0.8, lowMud: -1.2, presence: 1.4, clarity: 1.0, air: 2.0 }
    ),
  },
  {
    id: 'builtin_lofi_vinyl',
    name: 'Мягкий Lo-Fi / Винил',
    desc: 'Срезанный ультраверх, винтажная теплота и мягкая динамика',
    targetId: 'lofi',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 34,
        lowPassHz: 11800,
        toneTiltDb: -1.8,
        bassPunchDb: 1.4,
        compThresholdDb: -21,
        compRatio: 2.6,
        compAttackMs: 26,
        compReleaseMs: 210,
        compMakeupDb: 1.8,
        compMix: 80,
        exciterDrive: 52,
        exciterMix: 38,
        exciterToneHz: 1500,
        exciterAsym: 90,
        stereoWidth: 94,
        limiterDriveDb: 2.4,
        limiterCeilingDb: -1.0,
      },
      { lowShelf: 1.6, lowMud: 1.2, presence: -1.4, air: -3.0 }
    ),
  },
  {
    id: 'builtin_phonk_drive',
    name: 'Фонк-перегруз',
    desc: 'Экстремальный саб, агрессивная сатурация и плотный прессинг лимитера',
    targetId: 'phonk',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 26,
        bassPunchDb: 3.4,
        toneTiltDb: -0.2,
        deEsserAmountDb: 2.0,
        compThresholdDb: -16,
        compRatio: 4.2,
        compAttackMs: 16,
        compReleaseMs: 90,
        compMakeupDb: 3.2,
        compMix: 100,
        exciterDrive: 68,
        exciterMix: 46,
        exciterToneHz: 2200,
        exciterAsym: 60,
        stereoWidth: 115,
        monoBassHz: 140,
        limiterDriveDb: 8.5,
        limiterCeilingDb: -0.2,
        limiterReleaseMs: 55,
      },
      { lowShelf: 3.0, lowMud: -1.8, presence: 1.2, clarity: 0.6 }
    ),
  },
  {
    id: 'builtin_rock_stage',
    name: 'Рок-сцена и гитары',
    desc: 'Хрустящая верхняя середина, плотная атака ударных и широкие гитары',
    targetId: 'rock',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 36,
        bassPunchDb: 1.2,
        toneTiltDb: 0.4,
        deEsserAmountDb: 1.8,
        compThresholdDb: -17,
        compRatio: 3.0,
        compAttackMs: 32,
        compReleaseMs: 130,
        compMakeupDb: 2.2,
        compMix: 85,
        exciterDrive: 36,
        exciterMix: 28,
        exciterToneHz: 2600,
        stereoWidth: 122,
        monoBassHz: 125,
        limiterDriveDb: 5.2,
        limiterCeilingDb: -0.5,
      },
      { lowShelf: 0.6, lowMud: -1.2, mid: 0.8, presence: 1.6, clarity: 1.2 }
    ),
  },
  {
    id: 'builtin_podcast_voice',
    name: 'Диктор / Подкаст',
    desc: 'Убирает гул ниже 80 Гц, выравнивает громкость речи и смягчает «с/ц»',
    targetId: 'podcast',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 82,
        lowPassHz: 16500,
        deEsserAmountDb: 3.6,
        deEsserFreqHz: 6200,
        deEsserQ: 2.8,
        compThresholdDb: -22,
        compRatio: 3.4,
        compAttackMs: 12,
        compReleaseMs: 145,
        compMakeupDb: 3.0,
        compMix: 100,
        exciterDrive: 14,
        exciterMix: 14,
        stereoWidth: 45,
        monoBassHz: 180,
        midLevelDb: 1.0,
        limiterDriveDb: 4.0,
        limiterCeilingDb: -1.0,
      },
      { lowShelf: -2.2, lowMud: -1.0, presence: 2.4, air: 0.6 }
    ),
  },
  {
    id: 'builtin_ringtone_punch',
    name: 'Рингтон — громко и чётко',
    desc: 'Пробивная верхняя середина и плотность для динамика смартфона',
    targetId: 'pop',
    createdAt: 1767225600000,
    builtin: true,
    params: buildPresetParams(
      {
        highPassHz: 95,
        toneTiltDb: 0.9,
        compThresholdDb: -17,
        compRatio: 3.6,
        compAttackMs: 18,
        compReleaseMs: 100,
        compMakeupDb: 2.6,
        exciterDrive: 32,
        exciterMix: 30,
        exciterToneHz: 2400,
        stereoWidth: 85,
        limiterDriveDb: 6.5,
        limiterCeilingDb: -0.4,
        limiterReleaseMs: 60,
      },
      { lowShelf: -1.8, mid: 1.2, presence: 2.6, clarity: 1.4 }
    ),
  },
];

export interface EnhancerMacro {
  id: string;
  label: string;
  desc: string;
  apply: (prev: MasteringParams) => MasteringParams;
}

export const ENHANCER_MACROS: EnhancerMacro[] = [
  {
    id: 'demud',
    label: 'Убрать муть',
    desc: 'Подрезает гул 220–580 Гц и очищает середину',
    apply: (prev) => ({
      ...prev,
      eqEnabled: true,
      highPassHz: Math.max(prev.highPassHz, 34),
      eqBands: prev.eqBands.map((b) => {
        if (b.id === 'lowMud') return { ...b, gain: Math.max(-8, +(b.gain - 2.2).toFixed(1)) };
        if (b.id === 'mid') return { ...b, gain: Math.max(-8, +(b.gain - 1.4).toFixed(1)) };
        return b;
      }),
    }),
  },
  {
    id: 'bassBoost',
    label: 'Панч и бас',
    desc: 'Плотный низ и собранная атака бочки',
    apply: (prev) => ({
      ...prev,
      eqEnabled: true,
      stereoEnabled: true,
      bassPunchDb: Math.min(6, +(prev.bassPunchDb + 1.8).toFixed(1)),
      monoBassHz: Math.max(prev.monoBassHz, 125),
    }),
  },
  {
    id: 'airSparkle',
    label: 'Воздух и блеск',
    desc: 'Деликатная яркость на верхах и лёгкий эксайтер',
    apply: (prev) => ({
      ...prev,
      eqEnabled: true,
      exciterEnabled: true,
      toneTiltDb: Math.min(4, +(prev.toneTiltDb + 1.0).toFixed(1)),
      exciterMix: Math.min(80, prev.exciterMix + 12),
      eqBands: prev.eqBands.map((b) =>
        b.id === 'air' ? { ...b, gain: Math.min(9, +(b.gain + 1.8).toFixed(1)) } : b
      ),
    }),
  },
  {
    id: 'analogTape',
    label: 'Тёплая плёнка',
    desc: 'Смягчает резкость и добавляет чётные гармоники',
    apply: (prev) => ({
      ...prev,
      exciterEnabled: true,
      deEsserEnabled: true,
      toneTiltDb: Math.max(-4, +(prev.toneTiltDb - 0.8).toFixed(1)),
      exciterDrive: Math.min(85, prev.exciterDrive + 18),
      exciterMix: Math.min(75, prev.exciterMix + 14),
      exciterAsym: Math.min(100, (prev.exciterAsym ?? 35) + 35),
      deEsserAmountDb: Math.min(8, +(prev.deEsserAmountDb + 1.8).toFixed(1)),
    }),
  },
  {
    id: 'wideStage',
    label: 'Широкая сцена',
    desc: 'Расширяет стереополе с защитой баса в моно',
    apply: (prev) => ({
      ...prev,
      stereoEnabled: true,
      stereoWidth: Math.min(165, prev.stereoWidth + 18),
      monoBassHz: Math.max(prev.monoBassHz, 125),
    }),
  },
  {
    id: 'softHarsh',
    label: 'Смягчить резкость',
    desc: 'Включает де-эссер и успокаивает яркие сибилянты',
    apply: (prev) => ({
      ...prev,
      deEsserEnabled: true,
      deEsserFreqHz: 6600,
      deEsserAmountDb: Math.min(9, +(prev.deEsserAmountDb + 2.8).toFixed(1)),
      eqBands: prev.eqBands.map((b) =>
        b.id === 'clarity' ? { ...b, gain: Math.max(-8, +(b.gain - 1.2).toFixed(1)) } : b
      ),
    }),
  },
  {
    id: 'nyPunch',
    label: 'NY-компрессия',
    desc: 'Параллельное уплотнение ударов без потери атаки',
    apply: (prev) => ({
      ...prev,
      compEnabled: true,
      compRatio: Math.max(prev.compRatio, 4.2),
      compThresholdDb: Math.min(prev.compThresholdDb, -22),
      compMakeupDb: Math.min(10, +(prev.compMakeupDb + 2.2).toFixed(1)),
      compMix: 50,
    }),
  },
  {
    id: 'vocalForward',
    label: 'Вокал вперёд',
    desc: 'Выводит центр (Mid) и читаемость 2.4 кГц',
    apply: (prev) => ({
      ...prev,
      eqEnabled: true,
      stereoEnabled: true,
      midLevelDb: Math.min(4, +((prev.midLevelDb ?? 0) + 1.2).toFixed(1)),
      eqBands: prev.eqBands.map((b) =>
        b.id === 'presence' ? { ...b, gain: Math.min(8, +(b.gain + 1.5).toFixed(1)) } : b
      ),
    }),
  },
  {
    id: 'vintageLofi',
    label: 'Винтажный Lo-Fi',
    desc: 'Срезает ультраверх до 12.5 кГц и добавляет лампового тепла',
    apply: (prev) => ({
      ...prev,
      eqEnabled: true,
      exciterEnabled: true,
      lowPassHz: 12500,
      toneTiltDb: Math.max(-4, +(prev.toneTiltDb - 1.4).toFixed(1)),
      exciterDrive: Math.min(85, prev.exciterDrive + 24),
      exciterMix: Math.min(80, prev.exciterMix + 18),
    }),
  },
  {
    id: 'antiMud',
    label: 'Анти-каша',
    desc: 'Включает очистку маскировки 200–500 Гц и стерео-низа',
    apply: (prev) => ({
      ...prev,
      deMudEnabled: true,
      deMudAmount: Math.min(100, Math.max(45, (prev.deMudAmount ?? 0) + 30)),
      deMudSideClean: Math.min(100, Math.max(55, (prev.deMudSideClean ?? 35) + 20)),
      highPassHz: Math.max(prev.highPassHz, 34),
    }),
  },
  {
    id: 'maxDetail',
    label: 'Больше деталей',
    desc: 'Включает артикуляцию, воздух и параллельную микродинамику',
    apply: (prev) => ({
      ...prev,
      detailEnabled: true,
      detailAmount: Math.min(100, Math.max(42, (prev.detailAmount ?? 0) + 28)),
      detailMicroComp: Math.min(100, Math.max(50, (prev.detailMicroComp ?? 30) + 20)),
    }),
  },
  {
    id: 'crystalMix',
    label: 'Кристальный микс',
    desc: 'Включает очистку каши, детализацию и мягкий де-эссер',
    apply: (prev) => ({
      ...prev,
      deMudEnabled: true,
      detailEnabled: true,
      deEsserEnabled: true,
      deMudAmount: Math.min(85, Math.max(40, (prev.deMudAmount ?? 0) + 24)),
      deMudSideClean: Math.min(85, Math.max(50, (prev.deMudSideClean ?? 35) + 15)),
      detailAmount: Math.min(85, Math.max(38, (prev.detailAmount ?? 0) + 22)),
      detailMicroComp: Math.min(80, Math.max(45, (prev.detailMicroComp ?? 30) + 15)),
      deEsserAmountDb: Math.min(6, Math.max(1.8, prev.deEsserAmountDb)),
    }),
  },
];
