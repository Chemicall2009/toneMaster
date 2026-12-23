import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/engine';
import { EqBandParams } from '../types/audio';
import { formatFreq } from '../utils/format';

interface SpectrumAnalyzerProps {
  eqBands: EqBandParams[];
  eqEnabled: boolean;
  highPassHz: number;
  isPlaying: boolean;
  mode: 'master' | 'original';
  onEqBandChange: (bandIndex: number, gainDb: number) => void;
}

const MIN_FREQ = 25;
const MAX_FREQ = 18000;
const MIN_DB = -12;
const MAX_DB = 12;
const FREQ_LABELS = [30, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const DB_LABELS = [-9, -6, -3, 0, 3, 6, 9];

function freqToX(freq: number, width: number): number {
  const ratio = Math.log(freq / MIN_FREQ) / Math.log(MAX_FREQ / MIN_FREQ);
  return Math.max(0, Math.min(width, ratio * width));
}

function gainToY(gainDb: number, height: number): number {
  const ratio = (MAX_DB - gainDb) / (MAX_DB - MIN_DB);
  return Math.max(0, Math.min(height, ratio * height));
}

function yToGain(y: number, height: number): number {
  const ratio = y / height;
  const gain = MAX_DB - ratio * (MAX_DB - MIN_DB);
  return Math.max(-10, Math.min(10, Math.round(gain * 2) / 2));
}

export const SpectrumAnalyzer: React.FC<SpectrumAnalyzerProps> = ({
  eqBands,
  eqEnabled,
  highPassHz,
  isPlaying,
  mode,
  onEqBandChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragBandRef = useRef<number | null>(null);
  const [hoveredBand, setHoveredBand] = useState<number | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ freq: number; db: number } | null>(null);

  const propsRef = useRef({ eqBands, eqEnabled, highPassHz, isPlaying, mode, hoveredBand });
  propsRef.current = { eqBands, eqEnabled, highPassHz, isPlaying, mode, hoveredBand };

  useEffect(() => {
    let rafId = 0;
    const freqBuffer = new ArrayBuffer(180 * 4);
    const freqArray = new Float32Array(freqBuffer);
    for (let i = 0; i < 180; i++) {
      freqArray[i] = MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, i / 179);
    }

    const draw = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(200, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const { eqBands: bands, eqEnabled: enabled, isPlaying: playing, mode: activeMode, hoveredBand: hov } = propsRef.current;

      // Grid lines
      ctx.strokeStyle = 'rgba(255,255,255,0.055)';
      ctx.lineWidth = 1;
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(148,163,184,0.65)';

      for (const f of FREQ_LABELS) {
        const x = freqToX(f, width);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height - 20);
        ctx.stroke();
        const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
        ctx.fillText(label, x + 3, height - 6);
      }

      for (const db of DB_LABELS) {
        const y = gainToY(db, height - 22);
        ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.045)';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.fillStyle = db === 0 ? 'rgba(226,232,240,0.6)' : 'rgba(148,163,184,0.45)';
        ctx.fillText(`${db > 0 ? '+' : ''}${db}`, 6, y - 3);
      }

      const plotH = height - 22;

      // Live FFT Spectrum (Before in cyan, After in amber)
      if (playing) {
        const spec = audioEngine.getSpectrumData();
        if (spec) {
          const { orig, master, sampleRate } = spec;
          const drawFftCurve = (data: Float32Array, stroke: string, fill: string | null) => {
            ctx.beginPath();
            const nyquist = sampleRate / 2;
            let started = false;
            for (let i = 0; i < 180; i++) {
              const f = freqArray[i];
              const bin = Math.round((f / nyquist) * (data.length - 1));
              const rawDb = data[Math.max(1, Math.min(data.length - 1, bin))];
              // Map FFT -95..-10 dB to plot height
              const norm = Math.max(0, Math.min(1, (rawDb + 92) / 76));
              const x = freqToX(f, width);
              const y = plotH - norm * (plotH * 0.94);
              if (!started) {
                ctx.moveTo(x, y);
                started = true;
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1.4;
            ctx.stroke();
            if (fill) {
              ctx.lineTo(width, plotH);
              ctx.lineTo(0, plotH);
              ctx.closePath();
              ctx.fillStyle = fill;
              ctx.fill();
            }
          };

          drawFftCurve(orig, 'rgba(56, 189, 248, 0.5)', activeMode === 'original' ? 'rgba(56, 189, 248, 0.14)' : null);
          if (activeMode === 'master') {
            drawFftCurve(master, 'rgba(245, 158, 11, 0.78)', 'rgba(245, 158, 11, 0.14)');
          }
        }
      }

      // Live EQ frequency response curve from real BiquadFilterNodes
      const eqResp = audioEngine.getEqResponseCurve(freqArray);
      ctx.beginPath();
      for (let i = 0; i < 180; i++) {
        const x = freqToX(freqArray[i], width);
        const y = gainToY(Math.max(-12, Math.min(12, eqResp[i])), plotH);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = enabled ? '#f59e0b' : 'rgba(148,163,184,0.35)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Subtle shaded area around 0dB for EQ curve
      const zeroY = gainToY(0, plotH);
      ctx.lineTo(width, zeroY);
      ctx.lineTo(0, zeroY);
      ctx.closePath();
      ctx.fillStyle = enabled ? 'rgba(245, 158, 11, 0.08)' : 'rgba(148,163,184,0.03)';
      ctx.fill();

      // Interactive EQ band handles
      bands.forEach((band, idx) => {
        const bx = freqToX(band.freq, width);
        const by = gainToY(enabled ? band.gain : 0, plotH);
        const isActive = hov === idx || dragBandRef.current === idx;

        ctx.beginPath();
        ctx.arc(bx, by, isActive ? 7.5 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = enabled ? (isActive ? '#fbbf24' : '#f59e0b') : '#475569';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#0B0D11';
        ctx.stroke();

        if (isActive) {
          ctx.fillStyle = '#E8ECF2';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const tag = `${band.gain > 0 ? '+' : ''}${band.gain.toFixed(1)} дБ`;
          const tx = Math.min(width - 60, Math.max(8, bx - 22));
          const ty = by < 24 ? by + 18 : by - 12;
          ctx.fillText(tag, tx, ty);
        }
      });

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const findNearestBand = (x: number, y: number): number | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const plotH = rect.height - 22;
    let bestIdx: number | null = null;
    let bestDist = 24;
    eqBands.forEach((band, idx) => {
      const bx = freqToX(band.freq, rect.width);
      const by = gainToY(eqEnabled ? band.gain : 0, plotH);
      const dist = Math.hypot(x - bx, y - by);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    return bestIdx;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const idx = findNearestBand(e.clientX - rect.left, e.clientY - rect.top);
    if (idx !== null) {
      dragBandRef.current = idx;
      setHoveredBand(idx);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plotH = rect.height - 22;

    const ratio = Math.max(0, Math.min(1, x / rect.width));
    const freq = MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, ratio);
    const db = yToGain(y, plotH);
    setHoverInfo({ freq, db });

    if (dragBandRef.current !== null) {
      onEqBandChange(dragBandRef.current, db);
    } else {
      setHoveredBand(findNearestBand(x, y));
    }
  };

  const handlePointerUp = () => {
    dragBandRef.current = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const idx = findNearestBand(e.clientX - rect.left, e.clientY - rect.top);
    if (idx !== null) {
      onEqBandChange(idx, 0);
    }
  };

  return (
    <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-2.5 border-b border-white/[0.07]">
        <div className="flex items-center gap-4 text-xs">
          <span className="font-semibold text-slate-200">Спектральный анализатор и EQ</span>
          <span className="hidden sm:inline text-slate-500">·</span>
          <span className="hidden sm:inline text-sky-400">Оригинал</span>
          <span className="hidden sm:inline text-amber-400">Мастер и кривая EQ</span>
        </div>
        <div className="text-[11px] font-mono tabular-nums text-slate-400">
          {hoverInfo
            ? `${formatFreq(hoverInfo.freq)} · ${hoverInfo.db > 0 ? '+' : ''}${hoverInfo.db.toFixed(1)} дБ`
            : 'Тяните точки EQ · двойной клик сбрасывает полосу'}
        </div>
      </div>

      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (dragBandRef.current === null) setHoveredBand(null);
          setHoverInfo(null);
        }}
        onDoubleClick={handleDoubleClick}
        className={`relative h-[220px] bg-[#0D1016] select-none ${
          hoveredBand !== null ? 'cursor-ns-resize' : 'cursor-crosshair'
        }`}
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
        {!isPlaying && (
          <div className="pointer-events-none absolute top-3 right-4 text-[11px] text-slate-500">
            Нажмите воспроизведение для живого спектра
          </div>
        )}
      </div>
    </div>
  );
};
