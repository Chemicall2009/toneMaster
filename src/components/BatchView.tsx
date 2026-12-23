import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Check,
  Download,
  FolderOpen,
  Pause,
  Play,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { analyzeAudioBuffer } from '../audio/analyzer';
import { calculateAutoMaster } from '../audio/autoMaster';
import { audioEngine } from '../audio/engine';
import {
  downloadBlob,
  encodeBufferByFormat,
  getFormatExtension,
  getFormatLabel,
  isWebmOpusSupported,
  renderMasteredBuffer,
} from '../audio/exporter';
import { detectInternalSilences, stitchSegmentsRaw } from '../audio/ringtone';
import {
  BUILTIN_PRESETS,
  ExportFormat,
  ExportSampleRate,
  MasteringParams,
  MasteringPreset,
  Mp3Bitrate,
  SessionHistoryItem,
  TARGET_PROFILES,
  TargetProfileId,
  cloneParams,
} from '../types/audio';
import { formatDb, formatTimeShort } from '../utils/format';
import { createZipBlob } from '../utils/zip';

type BatchMode = 'auto' | 'studio' | 'preset';
type BatchItemStatus =
  | 'queued'
  | 'decoding'
  | 'analyzing'
  | 'mastering'
  | 'encoding'
  | 'done'
  | 'error'
  | 'cancelled';

interface BatchItem {
  id: string;
  file: File;
  status: BatchItemStatus;
  progress: number;
  error?: string;
  duration?: number;
  outDuration?: number;
  removedPauses?: number;
  characterLabel?: string;
  detectedTargetName?: string;
  beforeLufs?: number;
  afterLufs?: number;
  beforePeakDb?: number;
  afterPeakDb?: number;
  outBlob?: Blob;
  outFileName?: string;
  outSizeBytes?: number;
}

interface BatchViewProps {
  presets: MasteringPreset[];
  studioParams: MasteringParams;
  hasStudioTrack: boolean;
  defaultTargetId: TargetProfileId;
  onAddHistoryItem: (item: SessionHistoryItem) => void;
  onOpenFileInStudio: (file: File) => void;
  onNotify: (msg: string) => void;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function getBaseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

const STATUS_LABELS: Record<BatchItemStatus, string> = {
  queued: 'В очереди',
  decoding: 'Декодирование',
  analyzing: 'Анализ',
  mastering: 'Обработка',
  encoding: 'Кодирование',
  done: 'Готово',
  error: 'Ошибка',
  cancelled: 'Остановлено',
};

const FORMAT_OPTIONS: { id: ExportFormat; label: string }[] = [
  { id: 'wav24', label: 'WAV 24-bit' },
  { id: 'wav16', label: 'WAV 16-bit' },
  { id: 'wav32f', label: 'WAV 32f' },
  { id: 'mp3', label: 'MP3' },
  { id: 'webm', label: 'Opus' },
];

export const BatchView: React.FC<BatchViewProps> = ({
  presets,
  studioParams,
  hasStudioTrack,
  defaultTargetId,
  onAddHistoryItem,
  onOpenFileInStudio,
  onNotify,
}) => {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const allPresets = useMemo(() => [...presets, ...BUILTIN_PRESETS], [presets]);

  // Batch processing configuration
  const [mode, setMode] = useState<BatchMode>('auto');
  const [targetId, setTargetId] = useState<'auto-detect' | TargetProfileId>('auto-detect');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(allPresets[0]?.id ?? '');
  const [format, setFormat] = useState<ExportFormat>('wav24');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(320);
  const [sampleRateOpt, setSampleRateOpt] = useState<'source' | ExportSampleRate>('source');
  const [trimSilence, setTrimSilence] = useState(true);
  const [removePauses, setRemovePauses] = useState(false);
  const [pauseThresholdDb, setPauseThresholdDb] = useState(-42);
  const [fadeEdges, setFadeEdges] = useState(false);
  const [mono, setMono] = useState(false);
  const [dither, setDither] = useState(true);
  const [suffix, setSuffix] = useState('_master');

  const [isRunning, setIsRunning] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const opusSupported = useMemo(() => isWebmOpusSupported(), []);

  useEffect(() => {
    if (!selectedPresetId && allPresets.length > 0) {
      setSelectedPresetId(allPresets[0].id);
    }
  }, [allPresets, selectedPresetId]);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const stopPreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPlayingId(null);
  };

  const togglePreview = (item: BatchItem) => {
    if (!item.outBlob) return;
    if (playingId === item.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const url = URL.createObjectURL(item.outBlob);
    previewUrlRef.current = url;
    const audio = new Audio(url);
    previewAudioRef.current = audio;
    audio.onended = () => {
      stopPreview();
    };
    setPlayingId(item.id);
    void audio.play().catch(() => {
      stopPreview();
      onNotify('Не удалось воспроизвести предпросмотр');
    });
  };

  const addFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      const ext = f.name.toLowerCase();
      return (
        f.type.startsWith('audio/') ||
        /\.(wav|mp3|flac|ogg|m4a|aac|opus|webm)$/.test(ext)
      );
    });
    if (incoming.length === 0) {
      onNotify('Не найдено поддерживаемых аудиофайлов');
      return;
    }
    const newItems: BatchItem[] = incoming.map((file, i) => ({
      id: `batch_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      status: 'queued',
      progress: 0,
    }));
    setItems((prev) => [...prev, ...newItems]);
    onNotify(`Добавлено файлов: ${newItems.length}`);
  };

  const updateItem = (id: string, patch: Partial<BatchItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const removeItem = (id: string) => {
    if (playingId === id) stopPreview();
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const clearQueue = () => {
    if (isRunning) return;
    stopPreview();
    setItems([]);
  };

  const resetStatuses = () => {
    if (isRunning) return;
    stopPreview();
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        status: 'queued',
        progress: 0,
        error: undefined,
        outBlob: undefined,
        outFileName: undefined,
        outSizeBytes: undefined,
      }))
    );
  };

  const doneItems = items.filter((it) => it.status === 'done' && it.outBlob && it.outFileName);
  const errorCount = items.filter((it) => it.status === 'error').length;
  const completedCount = doneItems.length + errorCount;
  const overallProgress =
    items.length === 0
      ? 0
      : Math.round(
          items.reduce((acc, it) => acc + (it.status === 'done' ? 100 : it.progress), 0) /
            items.length
        );

  const handleRunBatch = async () => {
    if (items.length === 0 || isRunning) return;

    const chosenPreset = allPresets.find((p) => p.id === selectedPresetId);
    if (mode === 'preset' && !chosenPreset) {
      onNotify('Выберите пресет');
      return;
    }

    stopPreview();
    cancelRef.current = false;
    setIsRunning(true);

    const ext = getFormatExtension(format);
    const cleanSuffix = suffix.trim() || '_master';

    // Determine which items to process: queued/error/cancelled, or all if everything was already done
    const allDone = items.every((it) => it.status === 'done');
    const queue = allDone
      ? items.map((it) => it.id)
      : items
          .filter((it) => it.status !== 'done')
          .map((it) => it.id);

    if (allDone) {
      setItems((prev) =>
        prev.map((it) => ({
          ...it,
          status: 'queued',
          progress: 0,
          error: undefined,
          outBlob: undefined,
          outFileName: undefined,
          outSizeBytes: undefined,
        }))
      );
    }

    let okCount = 0;
    const fileMap = new Map(items.map((it) => [it.id, it.file]));

    for (const id of queue) {
      if (cancelRef.current) {
        updateItem(id, { status: 'cancelled', progress: 0 });
        continue;
      }

      const file = fileMap.get(id);
      if (!file) continue;

      try {
        updateItem(id, { status: 'decoding', progress: 8, error: undefined });
        const decoded = await audioEngine.decodeFile(file);

        if (cancelRef.current) {
          updateItem(id, { status: 'cancelled', progress: 0 });
          continue;
        }

        let workBuffer = decoded;
        let removedPauses = 0;

        if (removePauses) {
          const sil = detectInternalSilences(workBuffer, pauseThresholdDb, 0.55, 0.06);
          if (sil.removedRanges.length > 0 && sil.keptSegments.length > 0) {
            workBuffer = stitchSegmentsRaw(workBuffer, sil.keptSegments, 0.035);
            removedPauses = sil.removedRanges.length;
          }
        }

        updateItem(id, {
          status: 'analyzing',
          progress: 22,
          duration: decoded.duration,
          removedPauses,
        });
        const origAnalysis = analyzeAudioBuffer(workBuffer);
        const effectiveTargetId: TargetProfileId =
          targetId === 'auto-detect'
            ? origAnalysis.profile.suggestedTargetId
            : targetId;
        const effectiveTargetName =
          TARGET_PROFILES.find((p) => p.id === effectiveTargetId)?.name ?? 'Стриминг';

        let activeParams: MasteringParams;
        if (mode === 'auto') {
          activeParams = calculateAutoMaster(origAnalysis, effectiveTargetId).params;
        } else if (mode === 'preset' && chosenPreset) {
          activeParams = cloneParams(chosenPreset.params);
        } else {
          activeParams = cloneParams(studioParams);
        }

        updateItem(id, {
          status: 'mastering',
          progress: 30,
          characterLabel: origAnalysis.profile.characterLabel,
          detectedTargetName: mode === 'auto' ? effectiveTargetName : undefined,
          beforeLufs: origAnalysis.integratedLufs,
          beforePeakDb: origAnalysis.truePeakDb,
        });

        const { buffer: rendered, analysis: masterAnalysis } = await renderMasteredBuffer(
          workBuffer,
          activeParams,
          (pct) => {
            updateItem(id, { progress: 30 + Math.round(pct * 0.35) });
          },
          {
            sampleRate: sampleRateOpt === 'source' ? undefined : sampleRateOpt,
            mono,
            trimSilence,
            fadeInSec: fadeEdges ? 0.35 : 0,
            fadeOutSec: fadeEdges ? 1.2 : 0,
          }
        );

        if (cancelRef.current) {
          updateItem(id, { status: 'cancelled', progress: 0 });
          continue;
        }

        updateItem(id, { status: 'encoding', progress: 68 });
        const blob = await encodeBufferByFormat(rendered, format, {
          dither,
          mp3Bitrate,
          onProgress: (pct) => {
            updateItem(id, { progress: 68 + Math.round(pct * 0.31) });
          },
        });

        const outFileName = `${getBaseName(file.name)}${cleanSuffix}.${ext}`;
        updateItem(id, {
          status: 'done',
          progress: 100,
          outDuration: rendered.duration,
          afterLufs: masterAnalysis.integratedLufs,
          afterPeakDb: masterAnalysis.truePeakDb,
          outBlob: blob,
          outFileName,
          outSizeBytes: blob.size,
        });

        onAddHistoryItem({
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          fileName: outFileName,
          duration: rendered.duration,
          targetId:
            mode === 'auto' ? effectiveTargetId : chosenPreset?.targetId ?? defaultTargetId,
          targetName:
            mode === 'auto'
              ? `${effectiveTargetName} (пакет)`
              : mode === 'preset' && chosenPreset
                ? `Пресет: ${chosenPreset.name}`
                : 'Настройки студии (пакет)',
          beforeLufs: origAnalysis.integratedLufs,
          afterLufs: masterAnalysis.integratedLufs,
          beforePeakDb: origAnalysis.truePeakDb,
          afterPeakDb: masterAnalysis.truePeakDb,
          beforeDr: origAnalysis.crestFactorDb,
          afterDr: masterAnalysis.crestFactorDb,
          date: Date.now(),
          params: cloneParams(activeParams),
        });

        okCount++;
        // Brief yield so UI repaints smoothly between tracks
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        updateItem(id, {
          status: 'error',
          progress: 0,
          error: 'Не удалось декодировать или обработать файл',
        });
      }
    }

    setIsRunning(false);
    if (cancelRef.current) {
      onNotify(`Пакетная обработка остановлена (готово: ${okCount})`);
    } else if (okCount > 0) {
      onNotify(`Пакетная обработка завершена: ${okCount} из ${queue.length}`);
    }
  };

  const handleStopBatch = () => {
    cancelRef.current = true;
  };

  const handleDownloadZip = async () => {
    if (doneItems.length === 0 || isZipping) return;
    setIsZipping(true);
    try {
      const zipBlob = await createZipBlob(
        doneItems.map((it) => ({
          name: it.outFileName!,
          blob: it.outBlob!,
        }))
      );
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(zipBlob, `TonMaster_batch_${stamp}.zip`);
      onNotify(`ZIP-архив создан (${doneItems.length} файлов)`);
    } catch {
      onNotify('Не удалось собрать ZIP-архив');
    } finally {
      setIsZipping(false);
    }
  };

  const handleDownloadSequential = async () => {
    for (const it of doneItems) {
      downloadBlob(it.outBlob!, it.outFileName!);
      await new Promise((r) => setTimeout(r, 240));
    }
    onNotify(`Запущено скачивание файлов: ${doneItems.length}`);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const exampleName = `${
    items[0] ? getBaseName(items[0].file.name) : 'Track_01'
  }${suffix.trim() || '_master'}.${getFormatExtension(format)}`;

  const totalOutSize = doneItems.reduce((acc, it) => acc + (it.outSizeBytes ?? 0), 0);

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.opus"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Header bar */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Пакетная обработка
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Обработайте сразу целый альбом, подкаст или подборку треков локально в браузере и скачайте одним ZIP-архивом.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-white/[0.14] text-slate-100 hover:text-white hover:border-white/[0.28] disabled:opacity-50 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Добавить файлы
          </button>
          {items.length > 0 && (
            <>
              <button
                type="button"
                disabled={isRunning}
                onClick={resetStatuses}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white disabled:opacity-50 transition-colors"
              >
                Сбросить статусы
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={clearQueue}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-rose-400 disabled:opacity-50 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Очистить
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main 2-column studio layout matching Studio MeterRail */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        {/* Queue panel */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border transition-colors min-h-[420px] flex flex-col overflow-hidden ${
            isDragging
              ? 'border-amber-400 bg-amber-500/[0.06]'
              : 'border-white/[0.08] bg-[#12151C]'
          }`}
        >
          {items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="w-12 h-12 rounded-xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center text-amber-400 mb-4">
                <FolderOpen className="w-6 h-6" />
              </div>
              <h2 className="text-base font-semibold text-white">
                Перетащите сюда несколько аудиофайлов
              </h2>
              <p className="text-xs text-slate-400 mt-1.5 font-mono">
                WAV · MP3 · FLAC · OGG · M4A · Последовательная локальная обработка без лимита сервера
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors"
              >
                <Upload className="w-4 h-4" />
                Выбрать файлы
              </button>
            </div>
          ) : (
            <>
              {/* Summary strip */}
              <div className="px-5 py-3 border-b border-white/[0.08] bg-[#0E1117] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-300">
                  <span>Файлов: {items.length}</span>
                  <span className="text-amber-400">Готово: {doneItems.length}</span>
                  {errorCount > 0 && <span className="text-rose-400">Ошибок: {errorCount}</span>}
                  {totalOutSize > 0 && (
                    <span className="text-slate-400">Объём: {formatFileSize(totalOutSize)}</span>
                  )}
                </div>
                {(isRunning || completedCount > 0) && (
                  <div className="flex items-center gap-3 min-w-[160px]">
                    <div className="flex-1 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-[width] duration-200"
                        style={{ width: `${overallProgress}%` }}
                      />
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-300 w-9 text-right">
                      {overallProgress}%
                    </span>
                  </div>
                )}
              </div>

              {/* Table */}
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[11px] text-slate-500 uppercase tracking-wider">
                      <th className="py-2.5 pl-5 pr-3 font-medium">Файл</th>
                      <th className="py-2.5 px-3 font-medium whitespace-nowrap">Длит.</th>
                      <th className="py-2.5 px-3 font-medium whitespace-nowrap">LUFS до → после</th>
                      <th className="py-2.5 px-3 font-medium whitespace-nowrap">Пик</th>
                      <th className="py-2.5 px-3 font-medium whitespace-nowrap">Статус</th>
                      <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">
                        Действия
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {items.map((it) => {
                      const active =
                        it.status === 'decoding' ||
                        it.status === 'analyzing' ||
                        it.status === 'mastering' ||
                        it.status === 'encoding';
                      return (
                        <tr
                          key={it.id}
                          className="hover:bg-white/[0.02] transition-colors align-middle"
                        >
                          <td className="py-3 pl-5 pr-3 min-w-[200px] max-w-[320px]">
                            <div className="font-medium text-slate-100 truncate" title={it.file.name}>
                              {it.file.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                              <span>{formatFileSize(it.file.size)}</span>
                              {it.outSizeBytes ? (
                                <>
                                  <span>→</span>
                                  <span className="text-slate-400">
                                    {formatFileSize(it.outSizeBytes)}
                                  </span>
                                </>
                              ) : null}
                              {it.removedPauses ? (
                                <span className="text-amber-400/90">
                                  −{it.removedPauses} пауз
                                </span>
                              ) : null}
                            </div>
                            {it.characterLabel && (
                              <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                {it.detectedTargetName ? `${it.detectedTargetName} · ` : ''}
                                {it.characterLabel}
                              </div>
                            )}
                            {active && (
                              <div className="mt-1.5 h-1 w-full bg-white/[0.08] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-amber-500 transition-[width] duration-150"
                                  style={{ width: `${it.progress}%` }}
                                />
                              </div>
                            )}
                            {it.error && (
                              <div className="text-[11px] text-rose-400 mt-1">{it.error}</div>
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                            {it.outDuration != null
                              ? formatTimeShort(it.outDuration)
                              : it.duration != null
                                ? formatTimeShort(it.duration)
                                : '—'}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                            {it.beforeLufs != null && it.afterLufs != null ? (
                              <span>
                                <span className="text-sky-400">{it.beforeLufs.toFixed(1)}</span>
                                <span className="text-slate-600 mx-1.5">→</span>
                                <span className="text-amber-400 font-medium">
                                  {it.afterLufs.toFixed(1)}
                                </span>
                              </span>
                            ) : it.beforeLufs != null ? (
                              <span className="text-sky-400">{it.beforeLufs.toFixed(1)}</span>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                            {it.afterPeakDb != null ? (
                              <span>{formatDb(it.afterPeakDb)} дБ</span>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-medium ${
                                it.status === 'done'
                                  ? 'text-emerald-400'
                                  : it.status === 'error'
                                    ? 'text-rose-400'
                                    : active
                                      ? 'text-amber-400'
                                      : 'text-slate-500'
                              }`}
                            >
                              {it.status === 'done' && (
                                <Check className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" />
                              )}
                              {STATUS_LABELS[it.status]}
                              {active ? ` ${it.progress}%` : ''}
                            </span>
                          </td>

                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {it.outBlob && it.outFileName && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => togglePreview(it)}
                                    title={playingId === it.id ? 'Остановить' : 'Прослушать результат'}
                                    className="p-1.5 rounded text-slate-400 hover:text-amber-400 hover:bg-white/[0.05] transition-colors"
                                  >
                                    {playingId === it.id ? (
                                      <Pause className="w-3.5 h-3.5" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => downloadBlob(it.outBlob!, it.outFileName!)}
                                    title="Скачать файл"
                                    className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={isRunning}
                                onClick={() => onOpenFileInStudio(it.file)}
                                title="Открыть в студии для ручной настройки"
                                className="p-1.5 rounded text-slate-500 hover:text-sky-400 hover:bg-white/[0.05] disabled:opacity-40 transition-colors"
                              >
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isRunning && active}
                                onClick={() => removeItem(it.id)}
                                title="Убрать из очереди"
                                className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-white/[0.05] disabled:opacity-40 transition-colors"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Drop hint footer */}
              <div className="px-5 py-2.5 border-t border-white/[0.06] bg-[#0E1117] text-[11px] text-slate-500 flex items-center justify-between gap-2">
                <span>Можно докинуть ещё файлы перетаскиванием прямо в список</span>
                <span className="font-mono text-slate-400 truncate max-w-[220px]" title={exampleName}>
                  {exampleName}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Right settings rail */}
        <aside className="rounded-xl border border-white/[0.08] bg-[#12151C] p-5 space-y-5 lg:sticky lg:top-20">
          {/* Mode */}
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
              Режим обработки
            </div>
            <div className="space-y-1.5">
              {[
                {
                  id: 'auto' as BatchMode,
                  title: 'Автомастеринг',
                  desc: 'Индивидуальный расчёт под каждый трек',
                },
                {
                  id: 'studio' as BatchMode,
                  title: 'Настройки студии',
                  desc: hasStudioTrack
                    ? 'Применить текущую цепочку из студии'
                    : 'Текущие параметры модулей',
                },
                {
                  id: 'preset' as BatchMode,
                  title: 'Пресет студии',
                  desc: `Готовые или свои пресеты (${allPresets.length})`,
                  disabled: allPresets.length === 0,
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isRunning || opt.disabled}
                  onClick={() => setMode(opt.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors disabled:opacity-45 ${
                    mode === opt.id
                      ? 'border-amber-500/60 bg-amber-500/[0.08] text-white'
                      : 'border-white/[0.08] bg-[#0E1117] text-slate-300 hover:border-white/[0.18]'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Target profile selector */}
          {mode === 'auto' && (
            <div className="space-y-1.5">
              <label
                htmlFor="batch-target"
                className="block text-[11px] font-medium text-slate-400 uppercase tracking-wider"
              >
                Целевой профиль
              </label>
              <select
                id="batch-target"
                disabled={isRunning}
                value={targetId}
                onChange={(e) =>
                  setTargetId(e.target.value as 'auto-detect' | TargetProfileId)
                }
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#0E1117] border border-white/[0.12] text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="auto-detect">Автовыбор под каждый трек</option>
                {TARGET_PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.targetLufs} LUFS)
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Preset selector */}
          {mode === 'preset' && allPresets.length > 0 && (
            <div className="space-y-1.5">
              <label
                htmlFor="batch-preset"
                className="block text-[11px] font-medium text-slate-400 uppercase tracking-wider"
              >
                Пресет
              </label>
              <select
                id="batch-preset"
                disabled={isRunning}
                value={selectedPresetId}
                onChange={(e) => setSelectedPresetId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#0E1117] border border-white/[0.12] text-slate-100 focus:outline-none focus:border-amber-500"
              >
                {allPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.builtin ? `★ ${p.name}` : p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Format selector */}
          <div className="space-y-2 pt-3 border-t border-white/[0.08]">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
              Формат экспорта
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {FORMAT_OPTIONS.map((opt) => {
                const disabled = opt.id === 'webm' && !opusSupported;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isRunning || disabled}
                    onClick={() => setFormat(opt.id)}
                    className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors disabled:opacity-40 ${
                      format === opt.id
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-white/[0.08] bg-[#0E1117] text-slate-300 hover:border-white/[0.2]'
                    }`}
                  >
                    {opt.id === 'webm'
                      ? getFormatLabel('webm')
                      : opt.label}
                  </button>
                );
              })}
            </div>

            {format === 'mp3' && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-400">Битрейт</span>
                <div className="flex items-center gap-1">
                  {([128, 192, 256, 320] as Mp3Bitrate[]).map((br) => (
                    <button
                      key={br}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setMp3Bitrate(br)}
                      className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                        mp3Bitrate === br
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {br}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <label htmlFor="batch-sr" className="text-xs text-slate-400">
                Частота
              </label>
              <select
                id="batch-sr"
                disabled={isRunning}
                value={String(sampleRateOpt)}
                onChange={(e) =>
                  setSampleRateOpt(
                    e.target.value === 'source'
                      ? 'source'
                      : (Number(e.target.value) as ExportSampleRate)
                  )
                }
                className="px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#0E1117] border border-white/[0.12] text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="source">Исходная</option>
                <option value="44100">44.1 кГц</option>
                <option value="48000">48 кГц</option>
                <option value="96000">96 кГц</option>
              </select>
            </div>
          </div>

          {/* Options */}
          <div className="space-y-2.5 pt-3 border-t border-white/[0.08] text-xs">
            <label className="flex items-center justify-between gap-3 cursor-pointer text-slate-300">
              <span>Обрезать тишину по краям</span>
              <input
                type="checkbox"
                disabled={isRunning}
                checked={trimSilence}
                onChange={(e) => setTrimSilence(e.target.checked)}
                className="accent-amber-500 w-3.5 h-3.5"
              />
            </label>
            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer text-slate-300">
                <span>Убирать паузы внутри</span>
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={removePauses}
                  onChange={(e) => setRemovePauses(e.target.checked)}
                  className="accent-amber-500 w-3.5 h-3.5"
                />
              </label>
              {removePauses && (
                <div className="flex items-center gap-2 pl-1">
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">Порог</span>
                  <input
                    type="range"
                    min={-54}
                    max={-28}
                    step={1}
                    disabled={isRunning}
                    value={pauseThresholdDb}
                    onChange={(e) => setPauseThresholdDb(Number(e.target.value))}
                    className="flex-1 accent-amber-500 h-1"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-slate-300 w-10 text-right">
                    {pauseThresholdDb} дБ
                  </span>
                </div>
              )}
            </div>
            <label className="flex items-center justify-between gap-3 cursor-pointer text-slate-300">
              <span>Плавный вход и выход</span>
              <input
                type="checkbox"
                disabled={isRunning}
                checked={fadeEdges}
                onChange={(e) => setFadeEdges(e.target.checked)}
                className="accent-amber-500 w-3.5 h-3.5"
              />
            </label>
            <label className="flex items-center justify-between gap-3 cursor-pointer text-slate-300">
              <span>Свести в моно</span>
              <input
                type="checkbox"
                disabled={isRunning}
                checked={mono}
                onChange={(e) => setMono(e.target.checked)}
                className="accent-amber-500 w-3.5 h-3.5"
              />
            </label>
            {format === 'wav16' && (
              <label className="flex items-center justify-between gap-3 cursor-pointer text-slate-300">
                <span>TPDF-дизеринг</span>
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={dither}
                  onChange={(e) => setDither(e.target.checked)}
                  className="accent-amber-500 w-3.5 h-3.5"
                />
              </label>
            )}
          </div>

          {/* Suffix */}
          <div className="space-y-1.5 pt-3 border-t border-white/[0.08]">
            <label
              htmlFor="batch-suffix"
              className="block text-[11px] font-medium text-slate-400 uppercase tracking-wider"
            >
              Суффикс имени файла
            </label>
            <input
              id="batch-suffix"
              type="text"
              disabled={isRunning}
              value={suffix}
              onChange={(e) => setSuffix(e.target.value)}
              placeholder="_master"
              className="w-full px-3 py-1.5 text-xs font-mono rounded-lg bg-[#0E1117] border border-white/[0.12] text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Primary actions */}
          <div className="space-y-2 pt-3 border-t border-white/[0.08]">
            {isRunning ? (
              <button
                type="button"
                onClick={handleStopBatch}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-rose-500/90 hover:bg-rose-500 text-white transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Остановить
              </button>
            ) : (
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => void handleRunBatch()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#0B0D11] transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {items.length > 0 && items.every((it) => it.status === 'done')
                  ? `Обработать снова (${items.length})`
                  : `Обработать все (${items.length})`}
              </button>
            )}

            {doneItems.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={isRunning || isZipping}
                  onClick={() => void handleDownloadZip()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 disabled:opacity-45 transition-colors"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {isZipping
                    ? 'Сборка архива...'
                    : `Скачать ZIP (${doneItems.length})`}
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleDownloadSequential()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-1.5 text-xs text-slate-400 hover:text-white disabled:opacity-45 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Скачать по одному
                </button>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
