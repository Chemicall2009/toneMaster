use crate::analyzer;
use crate::types::TrackAnalysis;
use base64::{engine::general_purpose::STANDARD, Engine};

#[tauri::command]
pub fn analyze_pcm(
    left_b64: String,
    right_b64: String,
    sample_rate: u32,
    channels: u16,
    bits: Option<u16>,
) -> Result<TrackAnalysis, String> {
    let bits = bits.unwrap_or(32);
    let left_bytes = STANDARD.decode(&left_b64).map_err(|e| format!("left: {}", e))?;
    let right_bytes = STANDARD.decode(&right_b64).map_err(|e| format!("right: {}", e))?;

    let (left, right): (Vec<f32>, Vec<f32>) = match bits {
        16 => {
            if left_bytes.len() % 2 != 0 || right_bytes.len() % 2 != 0 {
                return Err("invalid i16 byte length".into());
            }
            let l = left_bytes.chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect();
            let r = right_bytes.chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect();
            (l, r)
        }
        32 => {
            if left_bytes.len() % 4 != 0 || right_bytes.len() % 4 != 0 {
                return Err("invalid f32 byte length".into());
            }
            let l = left_bytes.chunks_exact(4)
                .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect();
            let r = right_bytes.chunks_exact(4)
                .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect();
            (l, r)
        }
        _ => return Err(format!("unsupported bits: {}", bits)),
    };

    eprintln!("[analyze_pcm] samples={} sr={} ch={} bits={}",
        left.len(), sample_rate, channels, bits);
    let result = analyzer::analyze_audio_buffer(&left, &right, sample_rate, channels);
    eprintln!("[analyze_pcm] LUFS={:.2} peak={:.2} diagnostics={}",
        result.integrated_lufs, result.true_peak_db, result.diagnostics.len());
    Ok(result)
}
