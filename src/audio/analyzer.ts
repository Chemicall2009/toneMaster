import { invoke } from '@tauri-apps/api/core';
import {
    analyzeAudioBuffer as analyzeAudioBufferJs,
    linearToDb,
    dbToLinear,
} from './analyzer-impl';
import type { TrackAnalysis } from '../types/audio';

export { linearToDb, dbToLinear };

// ─── Caches ──────────────────────────────────────────────────────────────────
const jsCache = new WeakMap<AudioBuffer, TrackAnalysis>();
const rustCache = new WeakMap<AudioBuffer, TrackAnalysis>();
const rustInFlight = new WeakMap<AudioBuffer, Promise<void>>();

let lastRustResult: TrackAnalysis | null = null;
export function getLastRustAnalysis(): TrackAnalysis | null {
    return lastRustResult;
}

// Debounce: coalesce rapid-fire calls with different buffers (e.g., batch)
let pendingRustBuffer: AudioBuffer | null = null;
let pendingRustTimer: number | null = null;

// ─── Public ──────────────────────────────────────────────────────────────────
export function analyzeAudioBuffer(buffer: AudioBuffer): TrackAnalysis {
    const cached = jsCache.get(buffer);
    if (cached) return cached;

    const result = analyzeAudioBufferJs(buffer);
    jsCache.set(buffer, result);

    scheduleRust(buffer);
    return result;
}

function scheduleRust(buffer: AudioBuffer) {
    if (rustCache.has(buffer) || rustInFlight.has(buffer)) return;

    if (pendingRustTimer !== null) {
        clearTimeout(pendingRustTimer);
    }
    pendingRustBuffer = buffer;
    pendingRustTimer = window.setTimeout(async () => {
        const target = pendingRustBuffer;
        pendingRustBuffer = null;
        pendingRustTimer = null;
        if (!target || rustCache.has(target) || rustInFlight.has(target)) return;

        const p = analyzeWithRust(target)
            .then(r => {
                rustCache.set(target, r);
                lastRustResult = r;
                (window as any).__RUST_ANALYSIS__ = r;
                console.log(
                    '[analyzer/RUST] LUFS=%s peak=%s diagnostics=%d',
                    r.integratedLufs.toFixed(2),
                    r.truePeakDb.toFixed(2),
                    r.diagnostics.length,
                );
            })
            .catch(e => console.warn('[analyzer/RUST] failed:', e))
            .finally(() => rustInFlight.delete(target));
        rustInFlight.set(target, p.then(() => undefined, () => undefined));
    }, 300);
}

// ─── Rust payload ────────────────────────────────────────────────────────────
async function analyzeWithRust(buffer: AudioBuffer): Promise<TrackAnalysis> {
    // Downsample to 30s (enough for LUFS/spectrum, 4× smaller than full track)
    const maxSamples = 44100 * 30;
    let left: Float32Array = buffer.getChannelData(0);
    let right: Float32Array = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    let sr = buffer.sampleRate;

    if (left.length > maxSamples) {
        const step = Math.ceil(left.length / maxSamples);
        const n = Math.floor(left.length / step);
        const nl = new Float32Array(n);
        const nr = new Float32Array(n);
        for (let i = 0, j = 0; j < n; i += step, j++) {
            nl[j] = left[i];
            nr[j] = right[i];
        }
        left = nl;
        right = nr;
        sr = Math.floor(buffer.sampleRate / step);
    }

    // 16-bit PCM → base64 (half the size of f32)
    const leftB64 = float32ToInt16Base64(left);
    const rightB64 = float32ToInt16Base64(right);

    return await invoke<TrackAnalysis>('analyze_pcm', {
        leftB64,
        rightB64,
        sampleRate: sr,
        channels: buffer.numberOfChannels,
        bits: 16,
    });
}

function float32ToInt16Base64(f32: Float32Array): string {
    const i16 = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
        const s = f32[i];
        const c = s < -1 ? -1 : s > 1 ? 1 : s;
        i16[i] = c < 0 ? Math.round(c * 32768) : Math.round(c * 32767);
    }
    const bytes = new Uint8Array(i16.buffer);
    const CHUNK = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
        // @ts-ignore
        chunks.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(chunks.join(''));
}
