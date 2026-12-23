import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Redo2,
  Repeat,
  RotateCcw,
  Scissors,
  Square,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { detectInternalSilences, detectSilenceBounds } from '../audio/ringtone';
import { MonitorSimMode } from '../types/audio';
import { formatSampleRate, formatTime } from '../utils/format';

interface WaveformDeckProps {
  fileName: string;
  sourceBuffer: AudioBuffer;
  duration: number;
  sampleRate: number;
  channels: number;
  originalPeaks: number[];
  masterPeaks: number[] | null;
  currentTime: number;
  isPlaying: boolean;
  mode: 'master' | 'original';
  loudnessMatch: boolean;
  loudnessDeltaDb: number;
  monoCheck: boolean;
  monitorSim: MonitorSimMode;
  canUndo: boolean;
  canRedo: boolean;
  canRestoreUncut: boolean;
  loopEnabled: boolean;
  loopRange: [number, number];
  volume: number;
  onTogglePlay: () => void;
  onStop: () => void;
  onSeek: (timeSec: number) => void;
  onModeChange: (mode: 'master' | 'original') => void;
  onLoudnessMatchChange: (enabled: boolean) => void;
  onMonoCheckChange: (enabled: boolean) => void;
  onMonitorSimChange: (sim: MonitorSimMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onLoopToggle: () => void;
  onLoopRangeChange: (range: [number, number]) => void;
  onVolumeChange: (vol: number) => void;
  onOpenNewFile: () => void;
  onOpenRingtone: () => void;
  onResetParams: () => void;
  onTrimStartEnd: (startSec: number, endSec: number) => void;
  onRemoveInternalSilence: (thresholdDb: number, minSilenceSec: number, paddingSec: number) => void;
  onRestoreUncut: () => void;
}

const MONITOR_MODES: { id: MonitorSimMode; label: string; title: string }[] = [
  { id: 'studio', label: 'Студия', title: 'Честный плоский мониторинг' },
  { id: 'phone', label: 'Телефон', title: 'Проверка звучания на маленьком динамике смартфона (не влияет на экспорт)' },
  { id: 'car', label: 'Авто', title: 'Симуляция автомобильной акустики (не влияет на экспорт)' },
  { id: 'club', label: 'Клуб', title: 'Усиленный саб-бас танцпола (не влияет на экспорт)' },
];

export const WaveformDeck: React.FC<WaveformDeckProps> = ({
  fileName,
  sourceBuffer,
  duration,
  sampleRate,
  channels,
  originalPeaks,
  masterPeaks,
  currentTime,
  isPlaying,
  mode,
  loudnessMatch,
  loudnessDeltaDb,
  monoCheck,
  monitorSim,
  canUndo,
  canRedo,
  canRestoreUncut,
  loopEnabled,
  loopRange,
  volume,
  onTogglePlay,
  onStop,
  onSeek,
  onModeChange,
  onLoudnessMatchChange,
  onMonoCheckChange,
  onMonitorSimChange,
  onUndo,
  onRedo,
  onLoopToggle,
  onLoopRangeChange,
  onVolumeChange,
  onOpenNewFile,
  onOpenRingtone,
  onResetParams,
  onTrimStartEnd,
  onRemoveInternalSilence,
  onRestoreUncut,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<'seek' | 'loopStart' | 'loopEnd' | null>(null);

  const [trimOpen, setTrimOpen] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(duration);
  const [silenceThresholdDb, setSilenceThresholdDb] = useState(-44);
  const [minPauseSec, setMinPauseSec] = useState(0.6);

  // Sync trim bounds when track or duration changes
  useEffect(() => {
    setTrimStart(0);
    setTrimEnd(duration);
  }, [sourceBuffer, duration]);

  // Live preview calculations for silence trimming
  const edgeSilence = useMemo(
    () => (trimOpen ? detectSilenceBounds(sourceBuffer, silenceThresholdDb) : null),
    [trimOpen, sourceBuffer, silenceThresholdDb]
  );

  const pauseStats = useMemo(
    () => (trimOpen ? detectInternalSilences(sourceBuffer, silenceThresholdDb, minPauseSec, 0.06) : null),
    [trimOpen, sourceBuffer, silenceThresholdDb, minPauseSec]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    const width = Math.max(200, Math.floor(rect.width));
    const height = Math.max(88, Math.floor(rect.height));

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

    const midY = height / 2;
    const maxAmp = height * 0.44;

    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.moveTo(0, midY - maxAmp * 0.5);
    ctx.lineTo(width, midY - maxAmp * 0.5);
    ctx.moveTo(0, midY + maxAmp * 0.5);
    ctx.lineTo(width, midY + maxAmp * 0.5);
    ctx.stroke();

    if (loopEnabled && duration > 0) {
      const lx0 = (loopRange[0] / duration) * width;
      const lx1 = (loopRange[1] / duration) * width;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.fillRect(lx0, 0, lx1 - lx0, height);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(lx0, 0);
      ctx.lineTo(lx0, height);
      ctx.moveTo(lx1, 0);
      ctx.lineTo(lx1, height);
      ctx.stroke();
    }

    const activePeaks = mode === 'master' && masterPeaks ? masterPeaks : originalPeaks;
    const progressRatio = duration > 0 ? currentTime / duration : 0;
    const count = activePeaks.length;
    const barGap = width / count;
    const barW = Math.max(1.5, barGap * 0.62);

    if (mode === 'master' && masterPeaks) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      for (let i = 0; i < count; i++) {
        const x = i * barGap;
        const h = Math.max(2, originalPeaks[i] * maxAmp);
        ctx.fillRect(x, midY - h, barW, h * 2);
      }
    }

    for (let i = 0; i < count; i++) {
      const x = i * barGap;
      const ratio = i / count;
      const isPlayed = ratio <= progressRatio;
      const amp = activePeaks[i];
      const h = Math.max(2, amp * maxAmp);

      if (mode === 'master') {
        ctx.fillStyle = isPlayed ? '#f59e0b' : 'rgba(245, 158, 11, 0.36)';
      } else {
        ctx.fillStyle = isPlayed ? '#38bdf8' : 'rgba(56, 189, 248, 0.34)';
      }
      ctx.fillRect(x, midY - h, barW, h * 2);
    }

    // Visual trim start/end curtains & detected internal silences when trim drawer is open
    if (trimOpen && duration > 0) {
      if (pauseStats && pauseStats.removedRanges.length > 0) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
        pauseStats.removedRanges.forEach((r) => {
          const rx0 = (r.startSec / duration) * width;
          const rx1 = (r.endSec / duration) * width;
          ctx.fillRect(rx0, 0, Math.max(1, rx1 - rx0), height);
        });
      }

      const tx0 = (trimStart / duration) * width;
      const tx1 = (trimEnd / duration) * width;
      if (tx0 > 1) {
        ctx.fillStyle = 'rgba(11, 13, 17, 0.72)';
        ctx.fillRect(0, 0, tx0, height);
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(tx0 - 2, 0, 3, height);
      }
      if (tx1 < width - 1) {
        ctx.fillStyle = 'rgba(11, 13, 17, 0.72)';
        ctx.fillRect(tx1, 0, width - tx1, height);
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(tx1 - 1, 0, 3, height);
      }
    }

    const px = progressRatio * width;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();

    ctx.fillStyle = mode === 'master' ? '#f59e0b' : '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(px - 5, 0);
    ctx.lineTo(px + 5, 0);
    ctx.lineTo(px, 7);
    ctx.closePath();
    ctx.fill();
  }, [
    originalPeaks,
    masterPeaks,
    currentTime,
    duration,
    mode,
    loopEnabled,
    loopRange,
    trimOpen,
    trimStart,
    trimEnd,
    pauseStats,
  ]);

  const timeFromClientX = (clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || duration <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const t = timeFromClientX(e.clientX);
    if (loopEnabled && duration > 0) {
      const tol = duration * 0.02;
      if (Math.abs(t - loopRange[0]) < tol) {
        dragStateRef.current = 'loopStart';
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (Math.abs(t - loopRange[1]) < tol) {
        dragStateRef.current = 'loopEnd';
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }
    dragStateRef.current = 'seek';
    onSeek(t);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    const t = timeFromClientX(e.clientX);
    if (dragStateRef.current === 'loopStart') {
      onLoopRangeChange([Math.min(t, loopRange[1] - 0.5), loopRange[1]]);
    } else if (dragStateRef.current === 'loopEnd') {
      onLoopRangeChange([loopRange[0], Math.max(t, loopRange[0] + 0.5)]);
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const hasTrimChanges = trimStart > 0.05 || trimEnd < duration - 0.05;

  return (
    <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
      {/* Track metadata & A/B control header */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-b border-white/[0.07]">
        <div className="min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-[15px] font-semibold text-white truncate max-w-[340px]">
              {fileName}
            </h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0">
              {formatSampleRate(sampleRate)} · {channels > 1 ? 'Стерео' : 'Моно'} · {formatTime(duration)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0D11] border border-white/[0.08]"
            role="group"
            aria-label="Сравнение оригинала и мастера"
          >
            <button
              type="button"
              onClick={() => onModeChange('original')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'original'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Оригинал (A)
            </button>
            <button
              type="button"
              onClick={() => onModeChange('master')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'master'
                  ? 'bg-amber-500 text-[#0B0D11]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Мастер (B)
            </button>
          </div>

          <button
            type="button"
            onClick={() => onLoudnessMatchChange(!loudnessMatch)}
            title="Сравнивать качество без обмана громкостью"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              loudnessMatch
                ? 'border-amber-500/50 bg-amber-500/12 text-amber-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            Ровная громкость{loudnessMatch && loudnessDeltaDb > 0 ? ` (−${loudnessDeltaDb.toFixed(1)})` : ''}
          </button>

          <button
            type="button"
            onClick={() => onMonoCheckChange(!monoCheck)}
            title="Проверить совместимость микса в моно (не влияет на экспорт)"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              monoCheck
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            Моно-чек
          </button>
        </div>
      </div>

      {/* Interactive waveform viewport */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-[106px] px-0 bg-[#0D1016] cursor-pointer select-none"
        title="Нажмите для перемотки. Включите повтор, чтобы перетаскивать границы фрагмента."
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>

      {/* Transport + Monitor Simulator bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-white/[0.07]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors shrink-0"
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/[0.18] transition-colors shrink-0"
            aria-label="Стоп"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onLoopToggle}
            className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors shrink-0 ${
              loopEnabled
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.08] text-slate-400 hover:text-white'
            }`}
            title="Повтор фрагмента (луп)"
            aria-label="Повтор фрагмента"
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <div className="ml-2 flex items-baseline gap-1 font-mono tabular-nums">
            <span className="text-sm sm:text-base font-semibold text-white">{formatTime(currentTime)}</span>
            <span className="text-xs text-slate-500">/</span>
            <span className="text-xs text-slate-400">{formatTime(duration)}</span>
          </div>

          <div className="hidden xl:flex items-center gap-1 ml-3 pl-3 border-l border-white/[0.08]">
            <span className="text-[11px] text-slate-500 mr-1">Акустика:</span>
            {MONITOR_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.title}
                onClick={() => onMonitorSimChange(m.id)}
                className={`px-2 py-1 text-[11px] rounded-md transition-colors whitespace-nowrap ${
                  monitorSim === m.id
                    ? 'bg-white/[0.12] text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 w-24 sm:w-28">
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.9)}
              className="text-slate-400 hover:text-white transition-colors shrink-0"
              aria-label="Громкость"
            >
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
              className="studio-slider"
              aria-label="Уровень мониторинга"
            />
          </div>

          <div className="h-5 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Отменить (Ctrl+Z)"
            aria-label="Отменить"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-30 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Повторить (Ctrl+Shift+Z)"
            aria-label="Повторить"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-30 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setTrimOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              trimOpen
                ? 'border-rose-500/50 bg-rose-500/12 text-rose-200'
                : 'border-white/[0.08] text-slate-300 hover:text-white'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            Обрезка и тишина
          </button>

          <button
            type="button"
            onClick={onOpenRingtone}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:text-amber-200 border border-amber-500/35 bg-amber-500/8 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Рингтон
          </button>

          <button
            type="button"
            onClick={onResetParams}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сброс
          </button>
          <button
            type="button"
            onClick={onOpenNewFile}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Трек
          </button>
        </div>
      </div>

      {/* Collapsible Trim Start / End & Silence Removal Panel */}
      {trimOpen && (
        <div className="px-5 py-4 border-t border-white/[0.08] bg-[#0E1117] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-white">
              Обрезка начала, конца и удаление тишины прямо в треке
            </div>
            {canRestoreUncut && (
              <button
                type="button"
                onClick={onRestoreUncut}
                className="text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
              >
                Вернуть исходный необрезанный трек
              </button>
            )}
          </div>

          {/* Start / End exact trim sliders */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Срезать в начале</span>
                <span className="font-mono tabular-nums text-rose-300">
                  {formatTime(trimStart)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.5, duration - 0.5)}
                step={0.05}
                value={trimStart}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setTrimStart(Math.min(val, trimEnd - 0.3));
                }}
                className="studio-slider"
              />
              <div className="flex gap-1">
                {[-1, -0.5, 0.5, 1].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() =>
                      setTrimStart((s) =>
                        Math.round(Math.max(0, Math.min(trimEnd - 0.3, s + d)) * 100) / 100
                      )
                    }
                    className="px-2 py-0.5 text-[10px] font-mono rounded border border-white/[0.08] bg-[#12151C] text-slate-300 hover:border-amber-500/40"
                  >
                    {d > 0 ? `+${d}с` : `${d}с`}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Срезать в конце</span>
                <span className="font-mono tabular-nums text-rose-300">
                  {formatTime(trimEnd)} (убрать {Math.max(0, duration - trimEnd).toFixed(1)} с)
                </span>
              </div>
              <input
                type="range"
                min={0.3}
                max={duration}
                step={0.05}
                value={trimEnd}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setTrimEnd(Math.max(trimStart + 0.3, val));
                }}
                className="studio-slider"
              />
              <div className="flex gap-1">
                {[-1, -0.5, 0.5, 1].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() =>
                      setTrimEnd((e) =>
                        Math.round(Math.max(trimStart + 0.3, Math.min(duration, e + d)) * 100) / 100
                      )
                    }
                    className="px-2 py-0.5 text-[10px] font-mono rounded border border-white/[0.08] bg-[#12151C] text-slate-300 hover:border-amber-500/40"
                  >
                    {d > 0 ? `+${d}с` : `${d}с`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Silence detection controls */}
          <div className="pt-3 border-t border-white/[0.06] grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Порог тишины</span>
                <span className="font-mono tabular-nums text-amber-300">{silenceThresholdDb} dBFS</span>
              </div>
              <input
                type="range"
                min={-60}
                max={-20}
                step={1}
                value={silenceThresholdDb}
                onChange={(e) => setSilenceThresholdDb(parseInt(e.target.value, 10))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Мин. длина паузы внутри</span>
                <span className="font-mono tabular-nums text-amber-300">{minPauseSec.toFixed(1)} сек</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={3.0}
                step={0.1}
                value={minPauseSec}
                onChange={(e) => setMinPauseSec(parseFloat(e.target.value))}
                className="studio-slider"
              />
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-[11px] font-mono tabular-nums text-slate-400">
              {edgeSilence && (
                <span>
                  Края: −{edgeSilence.trimmedStartSec.toFixed(1)}с / −{edgeSilence.trimmedEndSec.toFixed(1)}с
                </span>
              )}
              {pauseStats && (
                <span className="ml-3">
                  Пауз внутри: {pauseStats.removedRanges.length} (−{pauseStats.removedTotalSec.toFixed(1)}с)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!hasTrimChanges}
                onClick={() => onTrimStartEnd(trimStart, trimEnd)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-35 text-[#0B0D11] transition-colors whitespace-nowrap"
              >
                Обрезать края
              </button>
              <button
                type="button"
                disabled={
                  !edgeSilence ||
                  (edgeSilence.trimmedStartSec < 0.05 && edgeSilence.trimmedEndSec < 0.05)
                }
                onClick={() => {
                  if (edgeSilence) {
                    setTrimStart(edgeSilence.startSec);
                    setTrimEnd(edgeSilence.endSec);
                    onTrimStartEnd(edgeSilence.startSec, edgeSilence.endSec);
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/45 text-amber-300 hover:bg-amber-500/12 disabled:opacity-35 transition-colors whitespace-nowrap"
              >
                Убрать тишину по краям
              </button>
              <button
                type="button"
                disabled={!pauseStats || pauseStats.removedRanges.length === 0}
                onClick={() => onRemoveInternalSilence(silenceThresholdDb, minPauseSec, 0.06)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/45 text-rose-300 hover:bg-rose-500/12 disabled:opacity-35 transition-colors whitespace-nowrap"
              >
                Вырезать все паузы
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Responsive Monitor Sim row on smaller screens */}
      <div className="flex xl:hidden items-center justify-between gap-2 px-5 py-2 border-t border-white/[0.06] bg-[#0E1117]">
        <span className="text-[11px] text-slate-400">Симуляция акустики:</span>
        <div className="flex items-center gap-1">
          {MONITOR_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onMonitorSimChange(m.id)}
              className={`px-2 py-1 text-[11px] rounded-md transition-colors whitespace-nowrap ${
                monitorSim === m.id
                  ? 'bg-white/[0.12] text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
