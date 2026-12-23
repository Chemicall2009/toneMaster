import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Sliders } from 'lucide-react';
import { AutoPluginSelection } from '../audio/autoMaster';
import { audioEngine } from '../audio/engine';
import {
  LiveMeters,
  TARGET_PROFILES,
  TargetProfileId,
  TrackAnalysis,
} from '../types/audio';
import { formatDb, formatFreq } from '../utils/format';

interface MeterRailProps {
  selectedTarget: TargetProfileId;
  onSelectTarget: (id: TargetProfileId) => void;
  onRunAutoMaster: () => void;
  isMastering: boolean;
  autoSummary: string[];
  autoPlugins: AutoPluginSelection[];
  originalAnalysis: TrackAnalysis;
  masterAnalysis: TrackAnalysis | null;
  isPlaying: boolean;
}

export const MeterRail: React.FC<MeterRailProps> = ({
  selectedTarget,
  onSelectTarget,
  onRunAutoMaster,
  isMastering,
  autoSummary,
  autoPlugins,
  originalAnalysis,
  masterAnalysis,
  isPlaying,
}) => {
  const [meters, setMeters] = useState<LiveMeters>({
    leftPeakDb: -60,
    rightPeakDb: -60,
    leftRmsDb: -60,
    rightRmsDb: -60,
    momentaryLufs: -60,
    gainReductionDb: 0,
    correlation: 1,
  });

  const [scopeMode, setScopeMode] = useState<'goniometer' | 'osc'>('goniometer');
  const vectorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const scopeModeRef = useRef(scopeMode);
  scopeModeRef.current = scopeMode;

  useEffect(() => {
    let rafId = 0;
    let lastUiUpdate = 0;

    const tick = (now: number) => {
      if (now - lastUiUpdate > 55) {
        const live = audioEngine.getLiveMeters();
        setMeters(live);
        lastUiUpdate = now;
      }

      const canvas = vectorCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const cx = w / 2;
          const cy = h / 2;
          const radius = Math.min(w, h) * 0.44;

          if (scopeModeRef.current === 'osc') {
            ctx.fillStyle = '#0D1016';
            ctx.fillRect(0, 0, w, h);

            ctx.strokeStyle = 'rgba(255,255,255,0.08)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, cy);
            ctx.lineTo(w, cy);
            ctx.stroke();

            if (playingRef.current) {
              const data = audioEngine.getStereoTimeData();
              if (data) {
                const len = Math.min(512, data.left.length);
                // Left (cyan)
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                for (let i = 0; i < len; i++) {
                  const x = (i / (len - 1)) * w;
                  const y = cy - data.left[i] * (h * 0.44);
                  if (i === 0) ctx.moveTo(x, y);
                  else ctx.lineTo(x, y);
                }
                ctx.stroke();
                // Right (amber)
                ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
                ctx.lineWidth = 1.3;
                ctx.beginPath();
                for (let i = 0; i < len; i++) {
                  const x = (i / (len - 1)) * w;
                  const y = cy - data.right[i] * (h * 0.44);
                  if (i === 0) ctx.moveTo(x, y);
                  else ctx.lineTo(x, y);
                }
                ctx.stroke();
              }
            }
          } else {
            ctx.fillStyle = 'rgba(13, 16, 22, 0.36)';
            ctx.fillRect(0, 0, w, h);

            ctx.strokeStyle = 'rgba(255,255,255,0.07)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(cx, cy - radius);
            ctx.lineTo(cx, cy + radius);
            ctx.moveTo(cx - radius, cy);
            ctx.lineTo(cx + radius, cy);
            ctx.moveTo(cx - radius * 0.7, cy - radius * 0.7);
            ctx.lineTo(cx + radius * 0.7, cy + radius * 0.7);
            ctx.moveTo(cx + radius * 0.7, cy - radius * 0.7);
            ctx.lineTo(cx - radius * 0.7, cy + radius * 0.7);
            ctx.stroke();

            if (playingRef.current) {
              const data = audioEngine.getStereoTimeData();
              if (data) {
                ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                const step = 4;
                for (let i = 0; i < data.left.length; i += step) {
                  const l = data.left[i];
                  const r = data.right[i];
                  const x = cx + (r - l) * 0.65 * radius * 1.4;
                  const y = cy - (l + r) * 0.5 * radius * 1.4;
                  if (i === 0) ctx.moveTo(x, y);
                  else ctx.lineTo(x, y);
                }
                ctx.stroke();
              }
            }
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const targetProfile =
    TARGET_PROFILES.find((p) => p.id === selectedTarget) ?? TARGET_PROFILES[0];
  const suggestedProfile =
    TARGET_PROFILES.find((p) => p.id === originalAnalysis.profile.suggestedTargetId) ??
    targetProfile;
  const displayAnalysis = masterAnalysis ?? originalAnalysis;

  const dbToPct = (db: number) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  const peakL = isPlaying ? meters.leftPeakDb : displayAnalysis.peakDb;
  const peakR = isPlaying ? meters.rightPeakDb : displayAnalysis.peakDb;
  const isClip = peakL >= -0.05 || peakR >= -0.05;
  const corr = isPlaying ? meters.correlation : displayAnalysis.stereoCorrelation;
  const corrPct = ((corr + 1) / 2) * 100;

  return (
    <aside className="space-y-4">
      {/* Target profile & Auto-Master trigger */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">Целевой профиль</h3>
          <span className="font-mono tabular-nums text-xs text-slate-400">
            {targetProfile.targetLufs.toFixed(1)} LUFS
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 max-h-[246px] overflow-y-auto pr-0.5">
          {TARGET_PROFILES.map((profile) => {
            const active = profile.id === selectedTarget;
            const recommended = profile.id === originalAnalysis.profile.suggestedTargetId;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => onSelectTarget(profile.id)}
                className={`px-2.5 py-1.5 text-left rounded-lg border transition-colors ${
                  active
                    ? 'border-amber-500/60 bg-amber-500/12 text-white'
                    : 'border-white/[0.07] bg-[#0D1016] text-slate-300 hover:border-white/[0.16] hover:text-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium truncate">{profile.name}</span>
                  {recommended && !active && (
                    <span className="text-[9px] font-mono uppercase text-amber-400 shrink-0">
                      рек.
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-400">
                  {profile.targetLufs.toFixed(1)} LUFS
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          {targetProfile.shortDesc} · {targetProfile.platform}
        </p>

        {originalAnalysis.profile.suggestedTargetId !== selectedTarget && (
          <button
            type="button"
            onClick={() => onSelectTarget(suggestedProfile.id)}
            className="w-full px-3 py-1.5 text-[11px] text-left rounded-lg border border-amber-500/30 bg-amber-500/[0.06] text-amber-200 hover:bg-amber-500/12 transition-colors flex items-center justify-between gap-2"
          >
            <span className="truncate">
              Под трек подходит: <strong>{suggestedProfile.name}</strong>
            </span>
            <span className="font-mono text-[10px] text-amber-400 shrink-0">Выбрать</span>
          </button>
        )}

        <button
          type="button"
          onClick={onRunAutoMaster}
          disabled={isMastering}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#0B0D11] text-sm font-semibold transition-colors"
        >
          <Sliders className="w-4 h-4" />
          {isMastering ? 'Анализ и настройка...' : 'Автомастеринг'}
        </button>

        {/* Track character & Auto-selected plugins */}
        <div className="pt-2.5 border-t border-white/[0.07] space-y-2.5">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Профиль трека
            </div>
            <div className="text-xs font-medium text-slate-100 mt-0.5">
              {originalAnalysis.profile.characterLabel}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-400">
              <span>Центр {formatFreq(originalAnalysis.profile.spectralCentroidHz)}</span>
              <span>LRA {originalAnalysis.profile.loudnessRangeLu.toFixed(1)} LU</span>
              <span>Атака {Math.round(originalAnalysis.profile.transientIndex * 100)}%</span>
            </div>
          </div>

          {autoPlugins.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                Подобранные модули
              </div>
              <div className="flex flex-wrap gap-1.5">
                {autoPlugins.map((pl) => (
                  <span
                    key={pl.id}
                    title={pl.reason}
                    className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                      pl.active
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-white/[0.06] bg-[#0B0D11] text-slate-500 line-through'
                    }`}
                  >
                    {pl.label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {autoSummary.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-white/[0.05]">
              {autoSummary.map((line, i) => (
                <div key={i} className="text-[11px] text-slate-300 leading-snug">
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live precision metering */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Индикаторы</h3>
          <span
            className={`text-[11px] font-mono font-medium ${
              isClip ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {isClip ? 'ПЕРЕГРУЗ' : 'НОРМА'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 pb-3 border-b border-white/[0.07]">
          <div>
            <div className="text-[11px] text-slate-400">
              {isPlaying ? 'Момент. громкость' : 'Итог. громкость'}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-xl font-semibold text-white">
                {isPlaying ? formatDb(meters.momentaryLufs) : formatDb(displayAnalysis.integratedLufs)}
              </span>
              <span className="text-[10px] text-slate-500">LUFS</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">True Peak</div>
            <div className="mt-0.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span
                className={`text-xl font-semibold ${
                  displayAnalysis.truePeakDb > -0.1 ? 'text-rose-400' : 'text-white'
                }`}
              >
                {formatDb(displayAnalysis.truePeakDb)}
              </span>
              <span className="text-[10px] text-slate-500">dBTP</span>
            </div>
          </div>
        </div>

        {/* Stereo L/R bars */}
        <div className="space-y-2">
          {[
            { label: 'L', db: peakL },
            { label: 'R', db: peakR },
          ].map((ch) => (
            <div key={ch.label} className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-400 w-3">{ch.label}</span>
              <div className="relative flex-1 h-2 rounded-full bg-[#0B0D11] overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-75 ${
                    ch.db >= -0.1 ? 'bg-rose-500' : ch.db >= -3 ? 'bg-amber-400' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${dbToPct(ch.db)}%` }}
                />
              </div>
              <span className="text-[10px] font-mono tabular-nums text-slate-300 w-10 text-right">
                {formatDb(ch.db)}
              </span>
            </div>
          ))}

          {/* Gain Reduction bar */}
          <div className="flex items-center gap-2 pt-1">
            <span className="text-[10px] font-mono text-slate-400 w-5">GR</span>
            <div className="relative flex-1 h-1.5 rounded-full bg-[#0B0D11] overflow-hidden flex justify-end">
              <div
                className="h-full bg-sky-400 transition-[width] duration-75"
                style={{ width: `${Math.min(100, (meters.gainReductionDb / 12) * 100)}%` }}
              />
            </div>
            <span className="text-[10px] font-mono tabular-nums text-sky-300 w-10 text-right">
              −{meters.gainReductionDb.toFixed(1)}
            </span>
          </div>
        </div>

        {/* Vectorscope / Oscilloscope + Correlation */}
        <div className="pt-2 border-t border-white/[0.07] space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#0B0D11] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setScopeMode('goniometer')}
                className={`px-2 py-0.5 text-[10px] rounded transition-colors ${
                  scopeMode === 'goniometer' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Стерео
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('osc')}
                className={`px-2 py-0.5 text-[10px] rounded transition-colors ${
                  scopeMode === 'osc' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Осцилл.
              </button>
            </div>
            <span className="font-mono tabular-nums text-slate-300">
              DR {displayAnalysis.crestFactorDb.toFixed(1)} дБ
            </span>
          </div>
          <canvas
            ref={vectorCanvasRef}
            width={280}
            height={110}
            className="w-full h-[110px] rounded-lg bg-[#0D1016] border border-white/[0.06] block"
          />
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
              <span>−1</span>
              <span className={corr < 0 ? 'text-rose-400' : 'text-slate-300'}>
                Корреляция {corr.toFixed(2)}
              </span>
              <span>+1</span>
            </div>
            <div className="relative h-1.5 rounded-full bg-[#0B0D11]">
              <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/20" />
              <div
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ${
                  corr < 0 ? 'bg-rose-500' : corr < 0.25 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ left: `${corrPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Acoustic diagnostics */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4 space-y-3">
        <h3 className="text-sm font-semibold text-white">Диагностика исходника</h3>
        <div className="space-y-2.5">
          {originalAnalysis.diagnostics.slice(0, 4).map((diag, idx) => {
            const Icon =
              diag.level === 'issue'
                ? AlertTriangle
                : diag.level === 'warn'
                  ? Info
                  : CheckCircle2;
            const iconColor =
              diag.level === 'issue'
                ? 'text-rose-400'
                : diag.level === 'warn'
                  ? 'text-amber-400'
                  : 'text-emerald-400';
            return (
              <div key={idx} className="flex items-start gap-2.5 text-xs">
                <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0">
                  <div className="font-medium text-slate-200">{diag.title}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                    {diag.detail}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
