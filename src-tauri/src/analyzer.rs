use crate::types::*;
use rustfft::{Fft, FftPlanner};
use std::sync::Arc;

const EPS: f32 = 1e-12;

pub fn linear_to_db(v: f32) -> f32 { 20.0 * v.max(EPS).log10() }
pub fn db_to_linear(db: f32) -> f32 { 10f32.powf(db / 20.0) }

/// K-weighting biquad cascade (BS.1770-4) applied to mono signal.
fn apply_k_weighting(signal: &[f32], sr: f32) -> Vec<f32> {
    // Stage 1: high shelf
    let f0s = 1681.974450955533_f32;
    let gs = 3.999843853973347_f32;
    let qs = 0.7071752369554196_f32;
    let k1 = (std::f32::consts::PI * f0s / sr).tan();
    let vh = 10f32.powf(gs / 20.0);
    let vb = vh.powf(0.4996667741545416);
    let a0_1 = 1.0 + k1 / qs + k1 * k1;
    let b0_1 = (vh + vb * k1 / qs + k1 * k1) / a0_1;
    let b1_1 = 2.0 * (k1 * k1 - vh) / a0_1;
    let b2_1 = (vh - vb * k1 / qs + k1 * k1) / a0_1;
    let a1_1 = 2.0 * (k1 * k1 - 1.0) / a0_1;
    let a2_1 = (1.0 - k1 / qs + k1 * k1) / a0_1;

    // Stage 2: high pass
    let f0h = 38.13547087602444_f32;
    let qh = 0.5003270373238773_f32;
    let k2 = (std::f32::consts::PI * f0h / sr).tan();
    let a0_2 = 1.0 + k2 / qh + k2 * k2;
    let b0_2 = 1.0 / a0_2;
    let b1_2 = -2.0 / a0_2;
    let b2_2 = 1.0 / a0_2;
    let a1_2 = 2.0 * (k2 * k2 - 1.0) / a0_2;
    let a2_2 = (1.0 - k2 / qh + k2 * k2) / a0_2;

    let mut z1_1 = 0.0f32; let mut z2_1 = 0.0f32;
    let mut z1_2 = 0.0f32; let mut z2_2 = 0.0f32;
    let mut out = Vec::with_capacity(signal.len());
    for &x in signal {
        let y1 = b0_1 * x + z1_1;
        z1_1 = b1_1 * x - a1_1 * y1 + z2_1;
        z2_1 = b2_1 * x - a2_1 * y1;
        let y2 = b0_2 * y1 + z1_2;
        z1_2 = b1_2 * y1 - a1_2 * y2 + z2_2;
        z2_2 = b2_2 * y1 - a2_2 * y2;
        out.push(y2);
    }
    out
}

fn estimate_true_peak(samples: &[f32]) -> f32 {
    let mut max_abs = 0.0f32;
    for &s in samples { let a = s.abs(); if a > max_abs { max_abs = a; } }
    let threshold = max_abs * 0.85;
    let mut tp = max_abs;
    let len = samples.len();
    if len < 4 { return tp; }
    for i in 1..(len - 2) {
        if samples[i].abs() > threshold || samples[i + 1].abs() > threshold {
            let p0 = samples[i - 1]; let p1 = samples[i];
            let p2 = samples[i + 1]; let p3 = samples[i + 2];
            let mut t = 0.25f32;
            while t <= 0.7501 {
                let t2 = t * t; let t3 = t2 * t;
                let v = 0.5 * (2.0 * p1 + (-p0 + p2) * t
                    + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                    + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
                if v.abs() > tp { tp = v.abs(); }
                t += 0.25;
            }
        }
    }
    tp
}

fn build_diagnostics(
    lufs: f32, tp_db: f32, crest_db: f32, corr: f32, width: f32,
    clipped: u32, dc: f32, spec: SpectralBands,
) -> Vec<TrackDiagnostic> {
    let mut d: Vec<TrackDiagnostic> = Vec::new();

    if tp_db >= -0.05 || clipped > 12 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Issue,
            title: "Обнаружены перегрузки и клиппинг".into(),
            detail: format!("Пик достигает {:.1} dBTP (клип-отсчётов: {}). Лимитер снизит уровень до безопасного потолка.", tp_db, clipped),
        });
    } else if tp_db > -0.5 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Мало запаса по пикам".into(),
            detail: format!("True Peak {:.1} dBTP — при сжатии в MP3/AAC возможны искажения.", tp_db),
        });
    }

    if lufs < -19.0 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Заметно тихий микс".into(),
            detail: format!("Интегральная громкость {:.1} LUFS — на стримингах трек прозвучит тише референсов.", lufs),
        });
    } else if lufs > -8.5 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Высокая плотность громкости".into(),
            detail: format!("Громкость {:.1} LUFS — рекомендуется бережная динамика без лишней перекомпрессии.", lufs),
        });
    } else {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Ok,
            title: "Адекватный уровень громкости".into(),
            detail: format!("Исходная громкость {:.1} LUFS хорошо подходит для точной финальной полировки.", lufs),
        });
    }

    if crest_db < 6.0 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Пережатая динамика".into(),
            detail: format!("Crest-фактор {:.1} дБ. Применим мягкую компрессию и восстановим атаку.", crest_db),
        });
    } else if crest_db > 15.0 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Ok,
            title: "Широкий динамический диапазон".into(),
            detail: format!("Crest-фактор {:.1} дБ — есть хороший запас для аккуратного уплотнения.", crest_db),
        });
    }
    if spec.low_mid > 1.8 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Мутная нижняя середина".into(),
            detail: format!("Избыток энергии в районе 250–1000 Гц (+{:.1} дБ) снижает прозрачность.", spec.low_mid),
        });
    }
    if spec.air < -3.0 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Нехватка воздуха на верхах".into(),
            detail: format!("Диапазон 4–20 кГц провален ({:.1} дБ). Эксайтер и шельф вернут яркость.", spec.air),
        });
    }
    if spec.sub < -2.5 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Лёгкий суб-бас".into(),
            detail: format!("В полосе 20–80 Гц не хватает опоры ({:.1} дБ).", spec.sub),
        });
    }
    if corr < 0.15 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Issue,
            title: "Риск фазовых проблем".into(),
            detail: format!("Стереокорреляция {:.2} — при суммировании в моно часть звуков пропадёт.", corr),
        });
    } else if width < 0.18 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Узкая стереобаза".into(),
            detail: "Полезно аккуратно расширить стерео выше 120 Гц, сохранив бас в моно.".into(),
        });
    }
    if dc.abs() > 0.008 {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Warn,
            title: "Смещение постоянной составляющей".into(),
            detail: format!("DC-смещение {:.2}% будет убрано фильтром высоких частот.", dc * 100.0),
        });
    }
    if d.is_empty() {
        d.push(TrackDiagnostic {
            level: DiagnosticLevel::Ok,
            title: "Сбалансированный исходник".into(),
            detail: "Серьёзных дефектов не выявлено — достаточно финальной полировки.".into(),
        });
    }
    d
}

pub fn analyze_audio_buffer(
    left: &[f32], right: &[f32], sample_rate: u32, channels: u16,
) -> TrackAnalysis {
    let sr = sample_rate as f32;
    let length = left.len();
    let duration = length as f32 / sr;

    // 1. Sample stats
    let stride: usize = if length > (sr as usize) * 180 { 2 } else { 1 };
    let mut sum_sq = 0.0f64;
    let mut sum_l = 0.0f64;
    let mut sum_r = 0.0f64;
    let mut sum_lr = 0.0f64;
    let mut sum_l2 = 0.0f64;
    let mut sum_r2 = 0.0f64;
    let mut sum_mid2 = 0.0f64;
    let mut sum_side2 = 0.0f64;
    let mut clipped: u32 = 0;
    let mut count: u64 = 0;
    let mut raw_peak = 0.0f32;

    let mut i = 0usize;
    while i < length {
        let l = left[i];
        let r = if channels > 1 { right[i] } else { l };
        let al = l.abs(); let ar = r.abs();
        if al >= 0.999 { clipped += 1; }
        if channels > 1 && ar >= 0.999 { clipped += 1; }
        sum_l += l as f64; sum_r += r as f64;
        sum_lr += (l as f64) * (r as f64);
        sum_l2 += (l as f64) * (l as f64);
        sum_r2 += (r as f64) * (r as f64);
        sum_sq += 0.5 * ((l as f64) * (l as f64) + (r as f64) * (r as f64));
        let mid = 0.5 * (l + r);
        let side = 0.5 * (l - r);
        sum_mid2 += (mid as f64) * (mid as f64);
        sum_side2 += (side as f64) * (side as f64);
        let p = al.max(ar);
        if p > raw_peak { raw_peak = p; }
        count += 1;
        i += stride;
    }

    let pk_l = estimate_true_peak(left);
    let pk_r = if channels > 1 { estimate_true_peak(right) } else { pk_l };
    let true_peak = pk_l.max(pk_r).max(raw_peak);

    let count_f = count.max(1) as f64;
    let rms = (sum_sq / count_f).sqrt() as f32;
    let peak_db = linear_to_db(raw_peak);
    let true_peak_db = linear_to_db(true_peak);
    let rms_db = linear_to_db(rms);
    let crest_factor_db = (peak_db - rms_db).max(0.0);
    let dc_offset = (0.5 * (sum_l / count_f + sum_r / count_f)) as f32;

    let denom = (sum_l2 * sum_r2).sqrt();
    let stereo_correlation = if channels > 1 && denom > 1e-12 { (sum_lr / denom) as f32 } else { 1.0 };
    let stereo_width_ratio = if channels > 1 && sum_mid2 > 1e-12 {
        (sum_side2 / sum_mid2).sqrt() as f32
    } else { 0.0 };

    // 2. K-weighted LUFS
    let mono_len = length.min((sr as usize) * 240);
    let offset_start = if length > mono_len { (length - mono_len) / 2 } else { 0 };
    let mut mono = Vec::with_capacity(mono_len);
    for k in 0..mono_len {
        let l = left[offset_start + k];
        let r = if channels > 1 { right[offset_start + k] } else { l };
        mono.push(0.5 * (l + r));
    }
    let k_weighted = apply_k_weighting(&mono, sr);
    let block_size = (sr * 0.4) as usize;
    let hop_size = (sr * 0.1) as usize;
    let mut block_powers: Vec<f32> = Vec::new();
    let mut start = 0usize;
    while start + block_size <= k_weighted.len() {
        let mut bp = 0.0f64;
        for k in start..(start + block_size) {
            bp += (k_weighted[k] as f64) * (k_weighted[k] as f64);
        }
        let mean_power = (bp / block_size as f64) as f32;
        let block_power = if channels > 1 { mean_power * 2.0 } else { mean_power };
        let block_lufs = -0.691 + 10.0 * block_power.max(EPS).log10();
        if block_lufs > -70.0 { block_powers.push(block_power); }
        start += hop_size;
    }
    let integrated_lufs: f32;
    if !block_powers.is_empty() {
        let abs_mean = block_powers.iter().sum::<f32>() / block_powers.len() as f32;
        let rel_gate_db = -0.691 + 10.0 * abs_mean.max(EPS).log10() - 10.0;
        let rel_gate_pow = 10f32.powf((rel_gate_db + 0.691) / 10.0);
        let gated: Vec<f32> = block_powers.iter().copied().filter(|p| *p >= rel_gate_pow).collect();
        let final_pow = if !gated.is_empty() {
            gated.iter().sum::<f32>() / gated.len() as f32
        } else { abs_mean };
        integrated_lufs = -0.691 + 10.0 * final_pow.max(EPS).log10();
    } else {
        integrated_lufs = rms_db - 0.691;
    }
    let st_win = block_powers.len().min(30);
    let mut short_term_max_lufs = integrated_lufs;
    if st_win > 0 {
        let mut max_pow = 0.0f32;
        for i in 0..=(block_powers.len() - st_win) {
            let mut s = 0.0f32;
            for k in 0..st_win { s += block_powers[i + k]; }
            let avg = s / st_win as f32;
            if avg > max_pow { max_pow = avg; }
        }
        short_term_max_lufs = -0.691 + 10.0 * max_pow.max(EPS).log10();
    }

    // 3. FFT spectral analysis
    let fft_size = 4096usize;
    let num_windows = ((length / fft_size).max(4)).min(28);
    let mut hann = vec![0.0f32; fft_size];
    for k in 0..fft_size {
        hann[k] = 0.5 * (1.0 - (2.0 * std::f32::consts::PI * k as f32 / (fft_size as f32 - 1.0)).cos());
    }
    let bin_count = fft_size / 2;
    let mut avg_mag = vec![0.0f64; bin_count];

    let mut planner = FftPlanner::<f32>::new();
    let fft: Arc<dyn Fft<f32>> = planner.plan_fft_forward(fft_size);
    let mut buffer = vec![rustfft::num_complex::Complex::<f32>::new(0.0, 0.0); fft_size];

    let usable_span = (length.saturating_sub(fft_size)).max(1);
    let mut active_windows = 0usize;
    for w in 0..num_windows {
        let s = ((w as f64 / (num_windows as f64 - 1.0).max(1.0)) * usable_span as f64) as usize;
        let mut win_energy = 0.0f64;
        for k in 0..fft_size {
            let l = left[s + k];
            let r = if channels > 1 { right[s + k] } else { l };
            let m = 0.5 * (l + r);
            win_energy += (m as f64) * (m as f64);
            buffer[k].re = m * hann[k];
            buffer[k].im = 0.0;
        }
        if (win_energy / fft_size as f64) < 1e-7 { continue; }
        fft.process(&mut buffer);
        for b in 0..bin_count {
            avg_mag[b] += (buffer[b].re as f64).powi(2) + (buffer[b].im as f64).powi(2);
        }
        active_windows += 1;
    }
    let freq_res = sr / fft_size as f32;
    let band_energy = |f_min: f32, f_max: f32| -> f32 {
        let b0 = ((f_min / freq_res).floor() as usize).max(1);
        let b1 = ((f_max / freq_res).ceil() as usize).min(bin_count - 1);
        let mut sum = 0.0f64;
        let mut n = 0usize;
        for b in b0..=b1 { sum += avg_mag[b] / (active_windows.max(1) as f64); n += 1; }
        let center = (f_min * f_max).sqrt();
        let tilt_db = 3.0 * (center / 1000.0).log2();
        10.0 * (sum / n.max(1) as f64).max(1e-12).log10() as f32 + tilt_db
    };

    let raw_sub = band_energy(28.0, 80.0);
    let raw_low = band_energy(80.0, 250.0);
    let raw_low_mid = band_energy(250.0, 1000.0);
    let raw_presence = band_energy(1000.0, 4000.0);
    let raw_air = band_energy(4000.0, 16000.0);
    let mean_band = (raw_sub + raw_low + raw_low_mid + raw_presence + raw_air) / 5.0;
    let spectrum = SpectralBands {
        sub: raw_sub - mean_band,
        low: raw_low - mean_band,
        low_mid: raw_low_mid - mean_band,
        presence: raw_presence - mean_band,
        air: raw_air - mean_band,
    };

    // 64 log-spaced curve
    let curve_points = 64usize;
    let f_start = 28.0f32;
    let f_end = (sr * 0.45).min(18000.0);
    let mut raw_curve = Vec::with_capacity(curve_points);
    for k in 0..curve_points {
        let t0 = k as f32 / curve_points as f32;
        let t1 = (k + 1) as f32 / curve_points as f32;
        let fl = f_start * (f_end / f_start).powf(t0);
        let fh = f_start * (f_end / f_start).powf(t1);
        raw_curve.push(band_energy(fl, (fl + freq_res).max(fh)));
    }
    let curve_mean = raw_curve.iter().sum::<f32>() / raw_curve.len() as f32;
    let spectrum_curve: Vec<f32> = raw_curve.iter().map(|v| (v - curve_mean).clamp(-24.0, 18.0)).collect();

    // 4. Waveform peaks (240 buckets)
    let peak_buckets = 240usize;
    let mut waveform_peaks = Vec::with_capacity(peak_buckets);
    let bucket_size = (length / peak_buckets).max(1);
    for b in 0..peak_buckets {
        let s = b * bucket_size;
        if s >= length { waveform_peaks.push(0.0); continue; }
        let e = (s + bucket_size).min(length);
        let step = ((e - s) / 64).max(1);
        let mut max_v = 0.0f32;
        let mut i = s;
        while i < e {
            let l = left[i].abs();
            let r = if channels > 1 { right[i].abs() } else { l };
            let v = l.max(r);
            if v > max_v { max_v = v; }
            i += step;
        }
        waveform_peaks.push(max_v.min(1.0));
    }

    let diagnostics = build_diagnostics(
        integrated_lufs, true_peak_db, crest_factor_db,
        stereo_correlation, stereo_width_ratio, clipped, dc_offset, spectrum,
    );

    TrackAnalysis {
        duration, sample_rate, channels,
        integrated_lufs, short_term_max_lufs,
        peak_db, true_peak_db, rms_db, crest_factor_db,
        stereo_correlation, stereo_width_ratio,
        clipped_samples: clipped, dc_offset,
        spectrum, spectrum_curve, waveform_peaks, diagnostics,
    }
}
