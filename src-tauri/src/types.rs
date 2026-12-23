use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TargetProfileId {
    Streaming,
    Club,
    HipHop,
    Acoustic,
    Podcast,
    Cinema,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MonitorSimMode {
    Studio,
    Phone,
    Car,
    Club,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ExportFormat {
    Wav16,
    Wav24,
    Wav32f,
    Mp3,
    Ogg,
    Flac,
}

impl ExportFormat {
    pub fn ext(self) -> &'static str {
        match self {
            ExportFormat::Wav16 | ExportFormat::Wav24 | ExportFormat::Wav32f => "wav",
            ExportFormat::Mp3 => "mp3",
            ExportFormat::Ogg => "ogg",
            ExportFormat::Flac => "flac",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            ExportFormat::Wav16 => "WAV 16-bit",
            ExportFormat::Wav24 => "WAV 24-bit",
            ExportFormat::Wav32f => "WAV 32-float",
            ExportFormat::Mp3 => "MP3 320 kbps",
            ExportFormat::Ogg => "OGG Vorbis",
            ExportFormat::Flac => "FLAC",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FadeCurveType {
    Linear,
    Smooth,
    Exp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticLevel {
    Ok,
    Warn,
    Issue,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpectralBands {
    pub sub: f32,
    pub low: f32,
    pub low_mid: f32,
    pub presence: f32,
    pub air: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TargetProfile {
    pub id: TargetProfileId,
    pub name: String,
    pub short_desc: String,
    pub platform: String,
    pub target_lufs: f32,
    pub ceiling_db: f32,
    pub target_crest_db: f32,
    pub target_width: f32,
    pub ideal_spectrum: SpectralBands,
    pub default_high_pass_hz: f32,
    pub max_comp_ratio: f32,
    pub warmth_bias: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EqBandParams {
    pub id: String,
    pub label: String,
    pub freq: f32,
    pub kind: String, // "lowshelf" | "highshelf" | "peaking"
    pub gain: f32,
    pub q: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MasteringParams {
    pub eq_enabled: bool,
    pub comp_enabled: bool,
    pub de_esser_enabled: bool,
    pub exciter_enabled: bool,
    pub stereo_enabled: bool,
    pub limiter_enabled: bool,

    pub intensity: f32,
    pub tone_tilt_db: f32,
    pub bass_punch_db: f32,
    pub input_gain_db: f32,
    pub high_pass_hz: f32,
    pub eq_bands: Vec<EqBandParams>,

    pub de_esser_freq_hz: f32,
    pub de_esser_amount_db: f32,
    pub de_esser_q: f32,

    pub comp_threshold_db: f32,
    pub comp_ratio: f32,
    pub comp_attack_ms: f32,
    pub comp_release_ms: f32,
    pub comp_knee_db: f32,
    pub comp_makeup_db: f32,

    pub exciter_drive: f32,
    pub exciter_mix: f32,
    pub exciter_tone_hz: f32,

    pub stereo_width: f32,
    pub mono_bass_hz: f32,

    pub limiter_drive_db: f32,
    pub limiter_ceiling_db: f32,
    pub limiter_release_ms: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackDiagnostic {
    pub level: DiagnosticLevel,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAnalysis {
    pub duration: f32,
    pub sample_rate: u32,
    pub channels: u16,
    pub integrated_lufs: f32,
    pub short_term_max_lufs: f32,
    pub peak_db: f32,
    pub true_peak_db: f32,
    pub rms_db: f32,
    pub crest_factor_db: f32,
    pub stereo_correlation: f32,
    pub stereo_width_ratio: f32,
    pub clipped_samples: u32,
    pub dc_offset: f32,
    pub spectrum: SpectralBands,
    pub spectrum_curve: Vec<f32>,
    pub waveform_peaks: Vec<f32>,
    pub diagnostics: Vec<TrackDiagnostic>,
}

#[derive(Debug, Clone, Copy)]
pub struct AudioSegment {
    pub start_sec: f32,
    pub end_sec: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct HookCandidate {
    pub id: u32,
    pub label: &'static str,
    pub start_sec: f32,
    pub end_sec: f32,
    pub energy_score: u32,
}

#[derive(Debug, Clone)]
pub struct RingtoneOptions {
    pub segments: Vec<AudioSegment>,
    pub fade_in_sec: f32,
    pub fade_out_sec: f32,
    pub fade_curve: FadeCurveType,
    pub crossfade_sec: f32,
    pub speed: f32,
    pub reverse: bool,
    pub apply_mastering: bool,
    pub phone_boost: bool,
    pub mono: bool,
    pub normalize_db: f32,
    pub sample_rate: u32,
}

pub fn target_profiles() -> Vec<TargetProfile> {
    vec![
        TargetProfile {
            id: TargetProfileId::Streaming,
            name: "Стриминг".into(),
            short_desc: "Сбалансированный звук для цифровых площадок".into(),
            platform: "Яндекс Музыка · Spotify · Apple Music".into(),
            target_lufs: -14.0, ceiling_db: -1.0, target_crest_db: 9.5, target_width: 0.42,
            ideal_spectrum: SpectralBands { sub: 1.5, low: 1.0, low_mid: -0.5, presence: -0.8, air: -1.2 },
            default_high_pass_hz: 28.0, max_comp_ratio: 2.8, warmth_bias: 0.35,
        },
        TargetProfile {
            id: TargetProfileId::Club,
            name: "Клуб / EDM".into(),
            short_desc: "Плотный суб-бас и максимальная энергия".into(),
            platform: "Танцпол · DJ-сеты · Фестивали".into(),
            target_lufs: -8.5, ceiling_db: -0.3, target_crest_db: 6.5, target_width: 0.48,
            ideal_spectrum: SpectralBands { sub: 3.2, low: 1.6, low_mid: -1.2, presence: 0.0, air: 0.4 },
            default_high_pass_hz: 32.0, max_comp_ratio: 4.0, warmth_bias: 0.55,
        },
        TargetProfile {
            id: TargetProfileId::HipHop,
            name: "Хип-хоп / Трэп".into(),
            short_desc: "Ударный низ, чистый центр и яркий верх".into(),
            platform: "Битмейкинг · Стриминг · Авто".into(),
            target_lufs: -10.5, ceiling_db: -0.6, target_crest_db: 7.5, target_width: 0.40,
            ideal_spectrum: SpectralBands { sub: 3.5, low: 1.2, low_mid: -1.4, presence: 0.6, air: 0.6 },
            default_high_pass_hz: 26.0, max_comp_ratio: 3.4, warmth_bias: 0.5,
        },
        TargetProfile {
            id: TargetProfileId::Acoustic,
            name: "Акустика / Инди".into(),
            short_desc: "Бережная динамика, объём и естественный воздух".into(),
            platform: "Живые записи · Рок · Джаз".into(),
            target_lufs: -15.5, ceiling_db: -1.0, target_crest_db: 12.0, target_width: 0.44,
            ideal_spectrum: SpectralBands { sub: -0.5, low: 0.6, low_mid: 0.2, presence: 0.4, air: 0.3 },
            default_high_pass_hz: 32.0, max_comp_ratio: 2.0, warmth_bias: 0.45,
        },
        TargetProfile {
            id: TargetProfileId::Podcast,
            name: "Подкаст / Голос".into(),
            short_desc: "Разборчивая речь без гула и резких пиков".into(),
            platform: "YouTube · Подкасты · Озвучка".into(),
            target_lufs: -16.0, ceiling_db: -1.0, target_crest_db: 10.5, target_width: 0.12,
            ideal_spectrum: SpectralBands { sub: -6.0, low: 0.2, low_mid: 0.4, presence: 2.2, air: -0.4 },
            default_high_pass_hz: 75.0, max_comp_ratio: 3.5, warmth_bias: 0.2,
        },
        TargetProfile {
            id: TargetProfileId::Cinema,
            name: "Кино / Ремастер".into(),
            short_desc: "Широкая сцена и мягкая полировка архивных записей".into(),
            platform: "Саундтреки · Эмбиент · Ремастеринг".into(),
            target_lufs: -18.0, ceiling_db: -1.2, target_crest_db: 14.0, target_width: 0.52,
            ideal_spectrum: SpectralBands { sub: 1.0, low: 0.5, low_mid: -0.4, presence: -0.2, air: 0.0 },
            default_high_pass_hz: 24.0, max_comp_ratio: 1.8, warmth_bias: 0.3,
        },
    ]
}

pub fn default_eq_bands() -> Vec<EqBandParams> {
    vec![
        EqBandParams { id: "lowShelf".into(), label: "Саб / Низ".into(), freq: 80.0, kind: "lowshelf".into(), gain: 0.0, q: 0.7 },
        EqBandParams { id: "lowMud".into(), label: "Тепло".into(), freq: 220.0, kind: "peaking".into(), gain: 0.0, q: 1.1 },
        EqBandParams { id: "mid".into(), label: "Середина".into(), freq: 580.0, kind: "peaking".into(), gain: 0.0, q: 1.2 },
        EqBandParams { id: "presence".into(), label: "Присутствие".into(), freq: 2400.0, kind: "peaking".into(), gain: 0.0, q: 1.0 },
        EqBandParams { id: "clarity".into(), label: "Чёткость".into(), freq: 5600.0, kind: "peaking".into(), gain: 0.0, q: 1.1 },
        EqBandParams { id: "air".into(), label: "Воздух".into(), freq: 11500.0, kind: "highshelf".into(), gain: 0.0, q: 0.7 },
    ]
}

pub fn create_neutral_params() -> MasteringParams {
    MasteringParams {
        eq_enabled: true, comp_enabled: true, de_esser_enabled: true,
        exciter_enabled: true, stereo_enabled: true, limiter_enabled: true,
        intensity: 100.0, tone_tilt_db: 0.0, bass_punch_db: 0.0,
        input_gain_db: 0.0, high_pass_hz: 28.0,
        eq_bands: default_eq_bands(),
        de_esser_freq_hz: 6800.0, de_esser_amount_db: 0.0, de_esser_q: 2.6,
        comp_threshold_db: -18.0, comp_ratio: 2.0, comp_attack_ms: 28.0,
        comp_release_ms: 180.0, comp_knee_db: 14.0, comp_makeup_db: 0.0,
        exciter_drive: 18.0, exciter_mix: 22.0, exciter_tone_hz: 3200.0,
        stereo_width: 100.0, mono_bass_hz: 120.0,
        limiter_drive_db: 0.0, limiter_ceiling_db: -1.0, limiter_release_ms: 90.0,
    }
}
