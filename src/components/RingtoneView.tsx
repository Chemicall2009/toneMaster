import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  Plus,
  Scissors,
  Square,
  Trash2,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  downloadBlob,
  encodeBufferByFormat,
  getFormatExtension,
  isWebmOpusSupported,
} from '../audio/exporter';
import {
  buildCutOutMiddleSegments,
  buildEqualSplitSegments,
  detectInternalSilences,
  detectSilenceBounds,
  evalFadeCurve,
  findBestHooks,
  renderRingtoneBuffer,
} from '../audio/ringtone';
import {
  AudioSegment,
  CutMode,
  ExportFormat,
  ExportSampleRate,
  FadeCurveType,
  MasteringParams,
  Mp3Bitrate,
} from '../types/audio';
import { formatTime } from '../utils/format';

interface RingtoneViewProps {
  fileName: string;
  sourceBuffer: AudioBuffer;
  waveformPeaks: number[];
  params: MasteringParams;
  onNotify: (msg: string) => void;
}

const DURATION_PRESETS = [
  { sec: 5, hint: 'SMS' },
  { sec: 10, hint: 'Будильник' },
  { sec: 15, hint: 'Reels' },
  { sec: 20, hint: '' },
  { sec: 30, hint: 'Рингтон' },
  { sec: 40, hint: 'iPhone' },
  { sec: 60, hint: 'Shorts' },
];

const SPLIT_SIZES = [10, 15, 30, 60];

export const RingtoneView: React.FC<RingtoneViewProps> = ({
  fileName,
  sourceBuffer,
  waveformPeaks,
  params,
  onNotify,
}) => {
  const duration = sourceBuffer.duration;
  const opusAvailable = isWebmOpusSupported();

  const [cutMode, setCutMode] = useState<CutMode>('keep');
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(Math.min(30, duration));

  // Multi-segment stitch list
  const [multiSegments, setMultiSegments] = useState<AudioSegment[]>(() => [
    { id: 'seg_1', label: 'Фрагмент 1', startSec: 0, endSec: Math.min(8, duration) },
    ...(duration > 14
      ? [
          {
            id: 'seg_2',
            label: 'Фрагмент 2',
            startSec: Math.round(duration * 0.5 * 10) / 10,
            endSec: Math.round(Math.min(duration, duration * 0.5 + 8) * 10) / 10,
          },
        ]
      : []),
  ]);

  // Equal split chunk length
  const [splitChunkSec, setSplitChunkSec] = useState(15);

  // Silence / pause removal settings
  const [silenceThresholdDb, setSilenceThresholdDb] = useState(-42);
  const [minPauseSec, setMinPauseSec] = useState(0.5);
  const [silencePaddingSec, setSilencePaddingSec] = useState(0.06);

  // Audio polish & fade controls
  const [fadeInSec, setFadeInSec] = useState(0.5);
  const [fadeOutSec, setFadeOutSec] = useState(1.2);
  const [fadeCurve, setFadeCurve] = useState<FadeCurveType>('smooth');
  const [crossfadeSec, setCrossfadeSec] = useState(0.25);
  const [speed, setSpeed] = useState(1.0);
  const [reverse, setReverse] = useState(false);
  const [applyMastering, setApplyMastering] = useState(true);
  const [phoneBoost, setPhoneBoost] = useState(true);
  const [mono, setMono] = useState(false);
  const [normalizeDb, setNormalizeDb] = useState(-0.5);

  // Export format settings
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(320);
  const [sampleRate, setSampleRate] = useState<ExportSampleRate>(44100);
  const [loopPreview, setLoopPreview] = useState(true);

  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string>('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<{
    type: 'start' | 'end' | 'move';
    originX: number;
    initStart: number;
    initEnd: number;
  } | null>(null);

  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const previewStartTimeRef = useRef(0);
  const previewDurRef = useRef(0);

  const clipLength = Math.max(0.5, endSec - startSec);
  const hooks = useMemo(
    () => findBestHooks(sourceBuffer, Math.min(Math.max(clipLength, 5), Math.min(60, duration))),
    [sourceBuffer, duration, Math.round(clipLength)]
  );

  const splitParts = useMemo(
    () => buildEqualSplitSegments(duration, splitChunkSec),
    [duration, splitChunkSec]
  );

  const silenceAnalysis = useMemo(
    () =>
      detectInternalSilences(sourceBuffer, silenceThresholdDb, minPauseSec, silencePaddingSec),
    [sourceBuffer, silenceThresholdDb, minPauseSec, silencePaddingSec]
  );

  // Compute active segments for rendering/preview based on selected cut mode
  const activeSegments = useMemo<AudioSegment[]>(() => {
    if (cutMode === 'remove') {
      return buildCutOutMiddleSegments(duration, startSec, endSec);
    }
    if (cutMode === 'silence') {
      return silenceAnalysis.keptSegments;
    }
    if (cutMode === 'multi') {
      return multiSegments;
    }
    return [{ id: 'single', label: 'Фрагмент', startSec, endSec }];
  }, [cutMode, duration, startSec, endSec, multiSegments, silenceAnalysis]);

  const rawOutputDuration = useMemo(() => {
    if (cutMode === 'split') return Math.min(splitChunkSec, duration);
    let sum = 0;
    activeSegments.forEach((s, i) => {
      const len = Math.max(0, s.endSec - s.startSec);
      sum += len;
      if (i > 0) sum -= Math.min(crossfadeSec, len * 0.4);
    });
    return Math.max(0.2, sum);
  }, [activeSegments, cutMode, crossfadeSec, duration, splitChunkSec]);

  const finalOutDuration = Math.max(0.25, rawOutputDuration / speed);

  useEffect(() => {
    const first = findBestHooks(sourceBuffer, Math.min(30, duration))[0];
    if (first) {
      setStartSec(first.startSec);
      setEndSec(first.endSec);
    }
    return () => {
      stopPreview();
      if (previewCtxRef.current) {
        void previewCtxRef.current.close();
        previewCtxRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceBuffer]);

  const stopPreview = () => {
    if (previewSrcRef.current) {
      try {
        previewSrcRef.current.onended = null;
        previewSrcRef.current.stop();
        previewSrcRef.current.disconnect();
      } catch {
        // already stopped
      }
      previewSrcRef.current = null;
    }
    setIsPreviewPlaying(false);
    setPreviewProgress(0);
  };

  const playPreview = async (segmentsOverride?: AudioSegment[]) => {
    stopPreview();
    const targetSegs = segmentsOverride ?? activeSegments;
    if (targetSegs.length === 0) {
      onNotify('Выберите хотя бы один фрагмент');
      return;
    }

    const ctx =
      previewCtxRef.current ??
      new (window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    previewCtxRef.current = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const previewBuf = await renderRingtoneBuffer(sourceBuffer, params, {
      segments: targetSegs,
      fadeInSec,
      fadeOutSec,
      fadeCurve,
      crossfadeSec,
      speed,
      reverse,
      applyMastering,
      phoneBoost,
      mono,
      normalizeDb,
      sampleRate: 44100,
    });

    const src = ctx.createBufferSource();
    src.buffer = previewBuf;
    src.loop = loopPreview;
    src.connect(ctx.destination);
    src.onended = () => {
      if (previewSrcRef.current === src) {
        setIsPreviewPlaying(false);
        setPreviewProgress(0);
      }
    };
    previewSrcRef.current = src;
    previewStartTimeRef.current = ctx.currentTime;
    previewDurRef.current = previewBuf.duration;
    setIsPreviewPlaying(true);
    src.start(0);
  };

  useEffect(() => {
    if (!isPreviewPlaying) return;
    let rafId = 0;
    const tick = () => {
      const ctx = previewCtxRef.current;
      if (!ctx || previewDurRef.current <= 0) return;
      const elapsed = ctx.currentTime - previewStartTimeRef.current;
      const norm = loopPreview
        ? (elapsed % previewDurRef.current) / previewDurRef.current
        : Math.min(1, elapsed / previewDurRef.current);
      setPreviewProgress(norm);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPreviewPlaying, loopPreview]);

  // Draw interactive waveform with mode-aware highlights (keep / remove-middle / multi / split)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(130, Math.floor(rect.height));

    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const midY = h / 2;
    const maxAmp = h * 0.41;
    const count = waveformPeaks.length;
    const barGap = w / count;
    const barW = Math.max(1.5, barGap * 0.62);

    const isTimeHighlighted = (t: number) => {
      if (cutMode === 'keep') return t >= startSec && t <= endSec;
      if (cutMode === 'remove') return t < startSec || t > endSec;
      if (cutMode === 'silence') {
        return !silenceAnalysis.removedRanges.some((r) => t >= r.startSec && t <= r.endSec);
      }
      if (cutMode === 'multi') return multiSegments.some((s) => t >= s.startSec && t <= s.endSec);
      return true;
    };

    if (cutMode === 'silence') {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
      silenceAnalysis.removedRanges.forEach((r) => {
        const rx0 = (r.startSec / duration) * w;
        const rx1 = (r.endSec / duration) * w;
        ctx.fillRect(rx0, 0, Math.max(1.5, rx1 - rx0), h);
      });
    }

    for (let i = 0; i < count; i++) {
      const x = i * barGap;
      const t = (i / count) * duration;
      const kept = isTimeHighlighted(t);
      const amp = waveformPeaks[i];
      const bh = Math.max(2, amp * maxAmp);

      if ((cutMode === 'remove' || cutMode === 'silence') && !kept) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.42)';
      } else {
        ctx.fillStyle = kept ? '#f59e0b' : 'rgba(148, 163, 184, 0.22)';
      }
      ctx.fillRect(x, midY - bh, barW, bh * 2);
    }

    if (cutMode === 'keep' || cutMode === 'remove') {
      const selX0 = (startSec / duration) * w;
      const selX1 = (endSec / duration) * w;
      const selW = Math.max(2, selX1 - selX0);

      if (cutMode === 'keep') {
        ctx.fillStyle = 'rgba(11, 13, 17, 0.56)';
        ctx.fillRect(0, 0, selX0, h);
        ctx.fillRect(selX1, 0, w - selX1, h);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
        ctx.fillRect(selX0, 0, selW, h);

        // Shaped Fade-In / Fade-Out curve
        const fiPx = Math.min(
          selW * 0.48,
          (Math.min(fadeInSec, finalOutDuration * 0.48) / finalOutDuration) * selW
        );
        const foPx = Math.min(
          selW * 0.48,
          (Math.min(fadeOutSec, finalOutDuration * 0.48) / finalOutDuration) * selW
        );
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.9)';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        const steps = 24;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = selX0 + t * fiPx;
          const g = evalFadeCurve(t, fadeCurve);
          const y = h - 8 - g * (h - 18);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineTo(selX1 - foPx, 10);
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = selX1 - foPx + t * foPx;
          const g = evalFadeCurve(1 - t, fadeCurve);
          const y = h - 8 - g * (h - 18);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        // Highlight cut-out middle section in crimson
        ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
        ctx.fillRect(selX0, 0, selW, h);
      }

      const handleColor = cutMode === 'remove' ? '#fb7185' : '#fbbf24';
      ctx.fillStyle = handleColor;
      ctx.fillRect(selX0 - 3, 0, 6, h);
      ctx.fillRect(selX1 - 3, 0, 6, h);
      ctx.fillStyle = '#0B0D11';
      ctx.fillRect(selX0 - 1, midY - 12, 2, 24);
      ctx.fillRect(selX1 - 1, midY - 12, 2, 24);

      if (isPreviewPlaying && cutMode === 'keep') {
        const px = selX0 + previewProgress * selW;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
        ctx.stroke();
      }
    } else if (cutMode === 'split') {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      splitParts.forEach((p, idx) => {
        if (idx === 0) return;
        const px = (p.startSec / duration) * w;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }
  }, [
    waveformPeaks,
    cutMode,
    startSec,
    endSec,
    multiSegments,
    splitParts,
    silenceAnalysis,
    duration,
    fadeInSec,
    fadeOutSec,
    fadeCurve,
    finalOutDuration,
    isPreviewPlaying,
    previewProgress,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (cutMode !== 'keep' && cutMode !== 'remove') return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const selX0 = (startSec / duration) * rect.width;
    const selX1 = (endSec / duration) * rect.width;

    if (Math.abs(x - selX0) < 14) {
      dragModeRef.current = { type: 'start', originX: x, initStart: startSec, initEnd: endSec };
    } else if (Math.abs(x - selX1) < 14) {
      dragModeRef.current = { type: 'end', originX: x, initStart: startSec, initEnd: endSec };
    } else if (x > selX0 && x < selX1) {
      dragModeRef.current = { type: 'move', originX: x, initStart: startSec, initEnd: endSec };
    } else {
      const len = endSec - startSec;
      const clickedSec = (x / rect.width) * duration;
      const ns = Math.max(0, Math.min(duration - len, clickedSec - len / 2));
      setStartSec(Math.round(ns * 10) / 10);
      setEndSec(Math.round((ns + len) * 10) / 10);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragModeRef.current;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!d || !rect) return;
    const dxSec = ((e.clientX - rect.left - d.originX) / rect.width) * duration;

    if (d.type === 'start') {
      const ns = Math.max(0, Math.min(d.initEnd - 0.5, d.initStart + dxSec));
      setStartSec(Math.round(ns * 10) / 10);
    } else if (d.type === 'end') {
      const ne = Math.max(d.initStart + 0.5, Math.min(duration, d.initEnd + dxSec));
      setEndSec(Math.round(ne * 10) / 10);
    } else {
      const len = d.initEnd - d.initStart;
      const ns = Math.max(0, Math.min(duration - len, d.initStart + dxSec));
      setStartSec(Math.round(ns * 10) / 10);
      setEndSec(Math.round((ns + len) * 10) / 10);
    }
  };

  const handlePointerUp = () => {
    dragModeRef.current = null;
  };

  const nudgeBound = (which: 'start' | 'end', delta: number) => {
    if (which === 'start') {
      setStartSec((s) => Math.round(Math.max(0, Math.min(endSec - 0.5, s + delta)) * 10) / 10);
    } else {
      setEndSec((e) => Math.round(Math.max(startSec + 0.5, Math.min(duration, e + delta)) * 10) / 10);
    }
  };

  const applyDurationPreset = (sec: number) => {
    const targetLen = Math.min(sec, duration);
    const ns = Math.max(0, Math.min(duration - targetLen, startSec));
    setStartSec(Math.round(ns * 10) / 10);
    setEndSec(Math.round((ns + targetLen) * 10) / 10);
  };

  const handleExportSingle = async (segmentsOverride?: AudioSegment[], customSuffix?: string) => {
    const targetSegs = segmentsOverride ?? activeSegments;
    if (targetSegs.length === 0) return;

    setIsExporting(true);
    setExportStatus('Рендеринг аудио...');
    try {
      const rendered = await renderRingtoneBuffer(sourceBuffer, params, {
        segments: targetSegs,
        fadeInSec,
        fadeOutSec,
        fadeCurve,
        crossfadeSec,
        speed,
        reverse,
        applyMastering,
        phoneBoost,
        mono,
        normalizeDb,
        sampleRate,
      });

      const ext = getFormatExtension(exportFormat);
      setExportStatus(`Кодирование ${ext.toUpperCase()}...`);
      const blob = await encodeBufferByFormat(rendered, exportFormat, {
        dither: exportFormat === 'wav16',
        mp3Bitrate,
        onProgress: (pct) => setExportStatus(`Кодирование ${ext.toUpperCase()} (${pct}%)`),
      });

      const base = fileName.replace(/\.[^.]+$/, '');
      const suffix =
        customSuffix ??
        (cutMode === 'remove'
          ? 'cut'
          : cutMode === 'silence'
            ? 'no_silence'
            : cutMode === 'multi'
              ? 'mix'
              : `ringtone_${Math.round(rendered.duration)}s`);
      const outFileName = `${base}_${suffix}.${ext}`;
      downloadBlob(blob, outFileName);
      onNotify(`Файл «${outFileName}» готов и скачан`);
    } catch {
      onNotify('Не удалось экспортировать фрагмент. Попробуйте другой формат.');
    } finally {
      setIsExporting(false);
      setExportStatus('');
    }
  };

  const handleExportAllSplits = async () => {
    setIsExporting(true);
    const ext = getFormatExtension(exportFormat);
    const base = fileName.replace(/\.[^.]+$/, '');
    try {
      for (let i = 0; i < splitParts.length; i++) {
        const part = splitParts[i];
        setExportStatus(`Экспорт части ${i + 1} из ${splitParts.length}...`);
        const rendered = await renderRingtoneBuffer(sourceBuffer, params, {
          segments: [part],
          fadeInSec,
          fadeOutSec,
          fadeCurve,
          crossfadeSec: 0,
          speed,
          reverse,
          applyMastering,
          phoneBoost,
          mono,
          normalizeDb,
          sampleRate,
        });
        const blob = await encodeBufferByFormat(rendered, exportFormat, {
          dither: exportFormat === 'wav16',
          mp3Bitrate,
        });
        downloadBlob(blob, `${base}_part${String(i + 1).padStart(2, '0')}.${ext}`);
        await new Promise((r) => setTimeout(r, 260));
      }
      onNotify(`Сохранено частей: ${splitParts.length}`);
    } catch {
      onNotify('Ошибка при пакетном экспорте частей');
    } finally {
      setIsExporting(false);
      setExportStatus('');
    }
  };

  const ext = getFormatExtension(exportFormat);
  const outChannels = mono ? 1 : sourceBuffer.numberOfChannels;
  const estBytes =
    exportFormat === 'mp3'
      ? Math.round((finalOutDuration * mp3Bitrate * 1000) / 8)
      : exportFormat === 'webm'
        ? Math.round((finalOutDuration * 160 * 1000) / 8)
        : Math.round(
            finalOutDuration *
              sampleRate *
              outChannels *
              (exportFormat === 'wav16' ? 2 : exportFormat === 'wav24' ? 3 : 4)
          );
  const estMb = (estBytes / (1024 * 1024)).toFixed(2);

  const cutModes: { id: CutMode; label: string }[] = [
    { id: 'keep', label: 'Оставить фрагмент' },
    { id: 'remove', label: 'Вырезать середину' },
    { id: 'silence', label: 'Убрать паузы' },
    { id: 'multi', label: 'Склейка отрезков' },
    { id: 'split', label: 'Разбить на части' },
  ];

  return (
    <div className="space-y-5">
      {/* Header + Cut mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#12151C] border border-white/[0.08] rounded-xl px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Обрезка и рингтоны</h2>
          <p className="text-xs text-slate-400 mt-0.5">{fileName}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/[0.08]">
          {cutModes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                stopPreview();
                setCutMode(m.id);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                cutMode === m.id
                  ? 'bg-amber-500 text-[#0B0D11]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Waveform Trimmer */}
      <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-white/[0.07]">
          {cutMode === 'keep' || cutMode === 'remove' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {cutMode === 'keep' ? (
                DURATION_PRESETS.map((p) => {
                  const active = Math.abs(clipLength - p.sec) < 0.7;
                  return (
                    <button
                      key={p.sec}
                      type="button"
                      disabled={p.sec > duration}
                      onClick={() => applyDurationPreset(p.sec)}
                      className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded-md border transition-colors whitespace-nowrap disabled:opacity-30 ${
                        active
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                          : 'border-white/[0.08] text-slate-300 hover:border-white/[0.2]'
                      }`}
                    >
                      {p.sec}с{p.hint ? ` · ${p.hint}` : ''}
                    </button>
                  );
                })
              ) : (
                <span className="text-xs text-rose-300">
                  Выделенная красная область будет удалена, а края склеены с кроссфейдом
                </span>
              )}
            </div>
          ) : cutMode === 'split' ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Размер одной части:</span>
              {SPLIT_SIZES.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSplitChunkSec(sec)}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                    splitChunkSec === sec
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] text-slate-300 hover:border-white/[0.2]'
                  }`}
                >
                  {sec} сек
                </button>
              ))}
            </div>
          ) : cutMode === 'silence' ? (
            <span className="text-xs text-rose-300">
              Найдено тихих участков: {silenceAnalysis.removedRanges.length} (будет удалено {silenceAnalysis.removedTotalSec.toFixed(1)} сек)
            </span>
          ) : (
            <span className="text-xs text-slate-300">
              Склейка выбранных фрагментов по порядку с плавным переходом (Crossfade)
            </span>
          )}

          <div className="flex items-center gap-2">
            {(cutMode === 'keep' || cutMode === 'remove') && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const b = detectSilenceBounds(sourceBuffer);
                    setStartSec(b.startSec);
                    setEndSec(b.endSec);
                    onNotify(`Тишина обрезана: ${formatTime(b.startSec)} — ${formatTime(b.endSec)}`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white border border-white/[0.1] rounded-md transition-colors whitespace-nowrap"
                >
                  <Scissors className="w-3 h-3" />
                  Без тишины
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const best = findBestHooks(sourceBuffer, Math.min(30, duration))[0];
                    if (best) {
                      setStartSec(best.startSec);
                      setEndSec(best.endSec);
                      onNotify(`Найден яркий момент: ${formatTime(best.startSec)}`);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-300 border border-amber-500/45 bg-amber-500/12 rounded-md transition-colors whitespace-nowrap"
                >
                  <Wand2 className="w-3 h-3" />
                  Лучший момент
                </button>
              </>
            )}
          </div>
        </div>

        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`relative h-[146px] bg-[#0D1016] select-none ${
            cutMode === 'keep' || cutMode === 'remove' ? 'cursor-ew-resize' : 'cursor-default'
          }`}
        >
          <canvas ref={canvasRef} className="w-full h-full block" />
        </div>

        {/* Audition bar + Hooks / Multi-segment / Split controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-t border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            {cutMode !== 'split' && (
              <>
                <button
                  type="button"
                  onClick={() => (isPreviewPlaying ? stopPreview() : void playPreview())}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  {isPreviewPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5 fill-current" />
                      Стоп превью
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Прослушать итог
                    </>
                  )}
                </button>
                {isPreviewPlaying && (
                  <button
                    type="button"
                    onClick={stopPreview}
                    className="p-2 rounded-lg border border-white/[0.1] text-slate-300 hover:text-white"
                    aria-label="Стоп"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={loopPreview}
                    onChange={(e) => setLoopPreview(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Повтор
                </label>
              </>
            )}
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {cutMode === 'split'
                ? `Найдено частей: ${splitParts.length}`
                : `Итоговая длина: ${finalOutDuration.toFixed(1)} сек`}
            </span>
          </div>

          {cutMode === 'keep' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 mr-1">Автопоиск:</span>
              {hooks.map((hook) => (
                <button
                  key={hook.id}
                  type="button"
                  onClick={() => {
                    setStartSec(hook.startSec);
                    setEndSec(hook.endSec);
                  }}
                  className={`px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap font-mono tabular-nums ${
                    Math.abs(startSec - hook.startSec) < 0.7
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {hook.label} · {formatTime(hook.startSec)}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Silence removal settings panel */}
      {cutMode === 'silence' && (
        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Настройки удаления тишины и пауз</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              Было {duration.toFixed(1)} с → станет {rawOutputDuration.toFixed(1)} с
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-4">
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Порог тишины</span>
                <span className="font-mono tabular-nums text-amber-300">{silenceThresholdDb} dBFS</span>
              </div>
              <input
                type="range"
                min={-60}
                max={-18}
                step={1}
                value={silenceThresholdDb}
                onChange={(e) => setSilenceThresholdDb(parseInt(e.target.value, 10))}
                className="studio-slider"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Мин. длина паузы</span>
                <span className="font-mono tabular-nums text-amber-300">{minPauseSec.toFixed(1)} с</span>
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
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Запас вокруг звука</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {Math.round(silencePaddingSec * 1000)} мс
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.4}
                step={0.02}
                value={silencePaddingSec}
                onChange={(e) => setSilencePaddingSec(parseFloat(e.target.value))}
                className="studio-slider"
              />
            </div>
          </div>
          <p className="text-xs text-slate-400">
            Удаляются тишина в начале, в конце и все паузы длиннее указанного значения. Оставшиеся фрагменты склеиваются с мягким кроссфейдом без щелчков.
          </p>
        </section>
      )}

      {/* Mode-specific segment list for Multi / Split */}
      {cutMode === 'multi' && (
        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Отрезки для склейки</h3>
            <button
              type="button"
              onClick={() => {
                const lastEnd = multiSegments[multiSegments.length - 1]?.endSec ?? 0;
                const s = Math.min(duration - 1, Math.max(0, lastEnd));
                const e = Math.min(duration, s + 6);
                setMultiSegments((prev) => [
                  ...prev,
                  {
                    id: `seg_${Date.now()}`,
                    label: `Фрагмент ${prev.length + 1}`,
                    startSec: Math.round(s * 10) / 10,
                    endSec: Math.round(e * 10) / 10,
                  },
                ]);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/45 text-amber-300 hover:bg-amber-500/12 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить отрезок
            </button>
          </div>

          <div className="space-y-2">
            {multiSegments.map((seg, idx) => (
              <div
                key={seg.id}
                className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-[#0D1016] border border-white/[0.07]"
              >
                <span className="text-xs font-medium text-slate-200 w-24 shrink-0">
                  {idx + 1}. {seg.label}
                </span>
                <label className="flex items-center gap-1.5 text-xs text-slate-400">
                  Начало:
                  <input
                    type="number"
                    min={0}
                    max={duration}
                    step={0.1}
                    value={seg.startSec}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(seg.endSec - 0.2, parseFloat(e.target.value) || 0));
                      setMultiSegments((prev) =>
                        prev.map((x) => (x.id === seg.id ? { ...x, startSec: +val.toFixed(1) } : x))
                      );
                    }}
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums bg-[#12151C] border border-white/[0.12] rounded text-white"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-400">
                  Конец:
                  <input
                    type="number"
                    min={0}
                    max={duration}
                    step={0.1}
                    value={seg.endSec}
                    onChange={(e) => {
                      const val = Math.min(duration, Math.max(seg.startSec + 0.2, parseFloat(e.target.value) || 0));
                      setMultiSegments((prev) =>
                        prev.map((x) => (x.id === seg.id ? { ...x, endSec: +val.toFixed(1) } : x))
                      );
                    }}
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums bg-[#12151C] border border-white/[0.12] rounded text-white"
                  />
                </label>
                <span className="text-xs font-mono tabular-nums text-amber-300">
                  {(seg.endSec - seg.startSec).toFixed(1)} с
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void playPreview([seg])}
                    className="p-1.5 text-slate-300 hover:text-amber-300 transition-colors"
                    title="Прослушать этот отрезок"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={multiSegments.length <= 1}
                    onClick={() => setMultiSegments((prev) => prev.filter((x) => x.id !== seg.id))}
                    className="p-1.5 text-slate-500 hover:text-rose-400 disabled:opacity-25 transition-colors"
                    title="Удалить отрезок"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {cutMode === 'split' && (
        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">
              Части по {splitChunkSec} сек ({splitParts.length} шт.)
            </h3>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleExportAllSplits()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[#0B0D11] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать все части (.{ext.toUpperCase()})
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {splitParts.map((part, idx) => (
              <div
                key={part.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[#0D1016] border border-white/[0.07]"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white">{part.label}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    {formatTime(part.startSec)} — {formatTime(part.endSec)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void playPreview([part])}
                    className="p-1.5 text-slate-300 hover:text-amber-300 transition-colors"
                    title="Прослушать часть"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => void handleExportSingle([part], `part${String(idx + 1).padStart(2, '0')}`)}
                    className="p-1.5 text-slate-300 hover:text-amber-300 disabled:opacity-35 transition-colors"
                    title="Скачать эту часть"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Fine Controls & Export Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-5">
          <h3 className="text-sm font-semibold text-white">Точная настройка и обработка</h3>

          {(cutMode === 'keep' || cutMode === 'remove') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Начало</span>
                  <span className="font-mono tabular-nums text-amber-300">{formatTime(startSec)}</span>
                </div>
                <div className="flex items-center gap-1">
                  {[-0.5, -0.1, 0.1, 0.5].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => nudgeBound('start', d)}
                      className="flex-1 py-1 text-[11px] font-mono rounded border border-white/[0.08] bg-[#0D1016] text-slate-300 hover:border-amber-500/40"
                    >
                      {d > 0 ? `+${d}` : d}с
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Конец</span>
                  <span className="font-mono tabular-nums text-amber-300">{formatTime(endSec)}</span>
                </div>
                <div className="flex items-center gap-1">
                  {[-0.5, -0.1, 0.1, 0.5].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => nudgeBound('end', d)}
                      className="flex-1 py-1 text-[11px] font-mono rounded border border-white/[0.08] bg-[#0D1016] text-slate-300 hover:border-amber-500/40"
                    >
                      {d > 0 ? `+${d}` : d}с
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Плавный вход (Fade In)</span>
                <span className="font-mono tabular-nums text-amber-300">{fadeInSec.toFixed(1)} с</span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={fadeInSec}
                onChange={(e) => setFadeInSec(parseFloat(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Плавное затухание (Fade Out)</span>
                <span className="font-mono tabular-nums text-amber-300">{fadeOutSec.toFixed(1)} с</span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={fadeOutSec}
                onChange={(e) => setFadeOutSec(parseFloat(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <div className="text-xs text-slate-300">Форма огибающей затухания</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'linear' as FadeCurveType, label: 'Линейная' },
                  { id: 'smooth' as FadeCurveType, label: 'Плавная (S-кривая)' },
                  { id: 'exp' as FadeCurveType, label: 'Экспонента' },
                ].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setFadeCurve(c.id)}
                    className={`py-1.5 text-xs rounded-lg border transition-colors ${
                      fadeCurve === c.id
                        ? 'border-amber-500/60 bg-amber-500/12 text-white'
                        : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {(cutMode === 'remove' || cutMode === 'multi') && (
              <div className="space-y-1 sm:col-span-2">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">Кроссфейд на стыках (Crossfade)</span>
                  <span className="font-mono tabular-nums text-amber-300">{crossfadeSec.toFixed(2)} с</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={crossfadeSec}
                  onChange={(e) => setCrossfadeSec(parseFloat(e.target.value))}
                  className="studio-slider"
                />
              </div>
            )}

            <div className="space-y-1 sm:col-span-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Скорость / Тональность (Speed / Pitch)</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {speed.toFixed(2)}× {speed < 0.98 ? '(Slowed)' : speed > 1.02 ? '(Sped Up)' : '(Оригинал)'}
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.35}
                step={0.01}
                value={speed}
                onChange={(e) => setSpeed(parseFloat(e.target.value))}
                onDoubleClick={() => setSpeed(1.0)}
                className="studio-slider"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-200">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={applyMastering}
                onChange={(e) => setApplyMastering(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Применить текущий мастеринг</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={phoneBoost}
                onChange={(e) => setPhoneBoost(e.target.checked)}
                className="accent-amber-500"
              />
              <span className="inline-flex items-center gap-1">
                <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                Буст для динамика телефона
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={mono}
                onChange={(e) => setMono(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Экспорт в моно</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={reverse}
                onChange={(e) => setReverse(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Реверс (задом наперёд)</span>
            </label>
          </div>
        </div>

        {/* Export options panel */}
        <div className="lg:col-span-5 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-white">Формат экспорта</h3>

            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'mp3' as ExportFormat, label: 'MP3 (универсальный)' },
                { id: 'wav16' as ExportFormat, label: 'WAV 16-bit PCM' },
                { id: 'wav24' as ExportFormat, label: 'WAV 24-bit PCM' },
                { id: 'wav32f' as ExportFormat, label: 'WAV 32-bit Float' },
                {
                  id: 'webm' as ExportFormat,
                  label: opusAvailable ? 'OGG / WebM Opus' : 'Opus (недоступен)',
                  disabled: !opusAvailable,
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setExportFormat(opt.id)}
                  className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors text-left disabled:opacity-35 ${
                    exportFormat === opt.id
                      ? 'border-amber-500/60 bg-amber-500/12 text-white'
                      : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {exportFormat === 'mp3' && (
              <div className="space-y-1.5">
                <div className="text-xs text-slate-400">Битрейт MP3</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([128, 192, 256, 320] as Mp3Bitrate[]).map((br) => (
                    <button
                      key={br}
                      type="button"
                      onClick={() => setMp3Bitrate(br)}
                      className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                        mp3Bitrate === br
                          ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                          : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                      }`}
                    >
                      {br}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-xs text-slate-400">Частота дискретизации</div>
              <div className="grid grid-cols-4 gap-1.5">
                {([22050, 44100, 48000, 96000] as ExportSampleRate[]).map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    onClick={() => setSampleRate(sr)}
                    className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                      sampleRate === sr
                        ? 'border-amber-500/60 bg-amber-500/12 text-white'
                        : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                    }`}
                  >
                    {sr === 22050 ? '22.05' : sr === 44100 ? '44.1' : sr === 48000 ? '48' : '96'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Нормализация громкости</span>
                <span className="font-mono tabular-nums text-amber-300">{normalizeDb.toFixed(1)} dBTP</span>
              </div>
              <input
                type="range"
                min={-6.0}
                max={-0.1}
                step={0.1}
                value={normalizeDb}
                onChange={(e) => setNormalizeDb(parseFloat(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="pt-3 border-t border-white/[0.07] space-y-1 text-xs font-mono tabular-nums text-slate-400">
              <div className="flex justify-between">
                <span>Итоговая длина</span>
                <span className="text-slate-200">{finalOutDuration.toFixed(1)} сек</span>
              </div>
              <div className="flex justify-between">
                <span>Размер</span>
                <span className="text-slate-200">≈ {estMb} МБ</span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {exportStatus && (
              <div className="text-xs text-amber-300 text-center font-mono">{exportStatus}</div>
            )}
            <button
              type="button"
              disabled={isExporting}
              onClick={() =>
                cutMode === 'split'
                  ? void handleExportAllSplits()
                  : void handleExportSingle()
              }
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#0B0D11] text-sm font-semibold transition-colors"
            >
              <Download className="w-4 h-4" />
              {isExporting
                ? 'Экспортируем...'
                : cutMode === 'split'
                  ? `Скачать все части (.${ext.toUpperCase()})`
                  : `Скачать .${ext.toUpperCase()}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
