/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioWaveform, Download, Upload } from 'lucide-react';
import { analyzeAudioBuffer } from './audio/analyzer';
import { AutoPluginSelection, calculateAutoMaster } from './audio/autoMaster';
import { generateDemoTrack } from './audio/demoTrack';
import { audioEngine } from './audio/engine';
import {
  downloadBlob,
  encodeBufferByFormat,
  getFormatLabel,
  renderMasteredBuffer,
} from './audio/exporter';
import {
  detectInternalSilences,
  extractTrimmedBuffer,
  stitchSegmentsRaw,
} from './audio/ringtone';
import { AboutModal } from './components/AboutModal';
import { BatchView } from './components/BatchView';
import { ChainControls } from './components/ChainControls';
import { ComparisonView } from './components/ComparisonView';
import { ExportDialogConfig, ExportModal } from './components/ExportModal';
import { HistoryView } from './components/HistoryView';
import { MeterRail } from './components/MeterRail';
import { RingtoneView } from './components/RingtoneView';
import { SpectrumAnalyzer } from './components/SpectrumAnalyzer';
import { SplashScreen } from './components/SplashScreen';
import { WaveformDeck } from './components/WaveformDeck';
import {
  MasteringParams,
  MasteringPreset,
  MonitorSimMode,
  SessionHistoryItem,
  TARGET_PROFILES,
  TargetProfileId,
  TrackAnalysis,
  cloneParams,
  createNeutralParams,
} from './types/audio';
import { loadHistory, loadPresets, saveHistory, savePresets } from './utils/storage';

type ViewId = 'studio' | 'batch' | 'ringtone' | 'compare' | 'history';

export default function App() {
  const [view, setView] = useState<ViewId>('studio');
  const [fileName, setFileName] = useState<string>('');
  const [sourceBuffer, setSourceBuffer] = useState<AudioBuffer | null>(null);
  const [uncutBuffer, setUncutBuffer] = useState<AudioBuffer | null>(null);
  const [originalAnalysis, setOriginalAnalysis] = useState<TrackAnalysis | null>(null);
  const [masterAnalysis, setMasterAnalysis] = useState<TrackAnalysis | null>(null);

  const [params, setParams] = useState<MasteringParams>(createNeutralParams);
  const [undoStack, setUndoStack] = useState<MasteringParams[]>([]);
  const [redoStack, setRedoStack] = useState<MasteringParams[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<TargetProfileId>('streaming');
  const [autoSummary, setAutoSummary] = useState<string[]>([]);
  const [autoPlugins, setAutoPlugins] = useState<AutoPluginSelection[]>([]);

  const [isLoadingTrack, setIsLoadingTrack] = useState(false);
  const [isMastering, setIsMastering] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mode, setMode] = useState<'master' | 'original'>('master');
  const [loudnessMatch, setLoudnessMatch] = useState(false);
  const [monoCheck, setMonoCheck] = useState(false);
  const [monitorSim, setMonitorSim] = useState<MonitorSimMode>('studio');
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<[number, number]>([0, 10]);
  const [volume, setVolume] = useState(0.9);

  const [exportOpen, setExportOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportProgressLabel, setExportProgressLabel] = useState('');
  const [exportedAnalysis, setExportedAnalysis] = useState<TrackAnalysis | null>(null);

  const [history, setHistory] = useState<SessionHistoryItem[]>(() => loadHistory());
  const [presets, setPresets] = useState<MasteringPreset[]>(() => loadPresets());
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const masterMeasureTimerRef = useRef<number | null>(null);
  const lastUndoPushRef = useRef<number>(0);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    audioEngine.setOnEnded(() => {
      setIsPlaying(false);
      setCurrentTime(0);
    });
    return () => {
      audioEngine.stop();
    };
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      setCurrentTime(audioEngine.getCurrentTime());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  useEffect(() => {
    if (!sourceBuffer) return;
    audioEngine.updateParams(params);
  }, [params, sourceBuffer]);

  useEffect(() => {
    audioEngine.setMonoCheck(monoCheck);
  }, [monoCheck]);

  useEffect(() => {
    audioEngine.setMonitorSim(monitorSim);
  }, [monitorSim]);

  // Pause main studio engine when entering ringtone or batch view to avoid overlapping previews
  useEffect(() => {
    if ((view === 'ringtone' || view === 'batch') && isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
    }
  }, [view, isPlaying]);

  const loudnessDeltaDb =
    originalAnalysis && masterAnalysis
      ? masterAnalysis.integratedLufs - originalAnalysis.integratedLufs
      : params.limiterDriveDb + params.compMakeupDb * 0.5;

  useEffect(() => {
    audioEngine.setLoudnessMatch(loudnessMatch, loudnessDeltaDb);
  }, [loudnessMatch, loudnessDeltaDb]);

  const runMasterMeasurement = useCallback(
    async (buf: AudioBuffer, nextParams: MasteringParams) => {
      try {
        setIsMastering(true);
        const { analysis } = await renderMasteredBuffer(buf, nextParams);
        setMasterAnalysis(analysis);
      } catch {
        // leave previous analysis untouched
      } finally {
        setIsMastering(false);
      }
    },
    []
  );

  useEffect(() => {
    if (view === 'compare' && sourceBuffer && !masterAnalysis && !isMastering) {
      void runMasterMeasurement(sourceBuffer, params);
    }
  }, [view, sourceBuffer, masterAnalysis, isMastering, params, runMasterMeasurement]);

  const pushUndoSnapshot = useCallback((snapshot: MasteringParams, force = false) => {
    const now = Date.now();
    if (!force && now - lastUndoPushRef.current < 450) return;
    lastUndoPushRef.current = now;
    setUndoStack((prev) => [...prev.slice(-24), cloneParams(snapshot)]);
    setRedoStack([]);
  }, []);

  const scheduleMeasurement = useCallback(
    (next: MasteringParams) => {
      if (!sourceBuffer) return;
      if (masterMeasureTimerRef.current) {
        window.clearTimeout(masterMeasureTimerRef.current);
      }
      masterMeasureTimerRef.current = window.setTimeout(() => {
        void runMasterMeasurement(sourceBuffer, next);
      }, 700);
    },
    [runMasterMeasurement, sourceBuffer]
  );

  const initializeTrack = useCallback(
    async (buffer: AudioBuffer, name: string, targetId: TargetProfileId) => {
      setLoadError(null);
      setFileName(name);
      setSourceBuffer(buffer);
      setUncutBuffer(buffer);
      setLoopRange([Math.min(2, buffer.duration * 0.2), Math.min(buffer.duration, Math.max(8, buffer.duration * 0.65))]);
      setLoopEnabled(false);
      setCurrentTime(0);
      setIsPlaying(false);
      setExportedAnalysis(null);
      setUndoStack([]);
      setRedoStack([]);

      const orig = analyzeAudioBuffer(buffer);
      setOriginalAnalysis(orig);

      const auto = calculateAutoMaster(orig, targetId);
      setParams(auto.params);
      setAutoSummary(auto.summary);
      setAutoPlugins(auto.plugins);
      setMode('master');
      audioEngine.loadBuffer(buffer, auto.params);
      audioEngine.setMode('master');
      audioEngine.setVolume(volume);

      setView('studio');
      await runMasterMeasurement(buffer, auto.params);
      showNotice(`Автомастеринг выполнен для «${name}»`);
    },
    [runMasterMeasurement, showNotice, volume]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      setIsLoadingTrack(true);
      setLoadError(null);
      try {
        const buffer = await audioEngine.decodeFile(file);
        await initializeTrack(buffer, file.name, selectedTarget);
      } catch {
        setLoadError('Не удалось декодировать аудиофайл. Попробуйте WAV, MP3, FLAC, OGG или M4A.');
      } finally {
        setIsLoadingTrack(false);
      }
    },
    [initializeTrack, selectedTarget]
  );

  const handleLoadDemo = useCallback(async () => {
    setIsLoadingTrack(true);
    setLoadError(null);
    try {
      const demo = await generateDemoTrack();
      await initializeTrack(demo, 'Демо_Ночной_Синт_Несведённый.wav', selectedTarget);
    } catch {
      setLoadError('Не удалось сгенерировать демо-трек в текущем браузере.');
    } finally {
      setIsLoadingTrack(false);
    }
  }, [initializeTrack, selectedTarget]);

  const handleRunAutoMaster = useCallback(
    async (targetOverride?: TargetProfileId) => {
      if (!sourceBuffer || !originalAnalysis) return;
      const targetId = targetOverride ?? selectedTarget;
      pushUndoSnapshot(params, true);
      const auto = calculateAutoMaster(originalAnalysis, targetId);
      setParams(auto.params);
      setAutoSummary(auto.summary);
      setAutoPlugins(auto.plugins);
      setMode('master');
      audioEngine.setMode('master');
      await runMasterMeasurement(sourceBuffer, auto.params);
      const profileName = TARGET_PROFILES.find((p) => p.id === targetId)?.name ?? '';
      showNotice(`Применён автомастеринг: ${profileName}`);
    },
    [originalAnalysis, params, pushUndoSnapshot, runMasterMeasurement, selectedTarget, showNotice, sourceBuffer]
  );

  const handleSelectTarget = (id: TargetProfileId) => {
    setSelectedTarget(id);
    if (sourceBuffer && originalAnalysis) {
      void handleRunAutoMaster(id);
    }
  };

  const handleParamsChange = (updater: (prev: MasteringParams) => MasteringParams) => {
    setParams((prev) => {
      pushUndoSnapshot(prev, false);
      const next = updater(prev);
      scheduleMeasurement(next);
      return next;
    });
  };

  const handleApplyMacro = (
    macroLabel: string,
    updater: (prev: MasteringParams) => MasteringParams
  ) => {
    setParams((prev) => {
      pushUndoSnapshot(prev, true);
      const next = updater(prev);
      scheduleMeasurement(next);
      return next;
    });
    setMode('master');
    audioEngine.setMode('master');
    showNotice(`Применено: ${macroLabel}`);
  };

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevParams = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-24), cloneParams(params)]);
    setParams(prevParams);
    scheduleMeasurement(prevParams);
    showNotice('Действие отменено');
  }, [params, scheduleMeasurement, showNotice, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextParams = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-24), cloneParams(params)]);
    setParams(nextParams);
    scheduleMeasurement(nextParams);
    showNotice('Действие возвращено');
  }, [params, redoStack, scheduleMeasurement, showNotice]);

  const handleTogglePlay = useCallback(async () => {
    if (!sourceBuffer) return;
    if (isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
    } else {
      await audioEngine.play();
      setIsPlaying(true);
    }
  }, [isPlaying, sourceBuffer]);

  const handleStop = () => {
    audioEngine.stop();
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const handleSeek = (t: number) => {
    audioEngine.seek(t);
    setCurrentTime(t);
  };

  const handleModeChange = (nextMode: 'master' | 'original') => {
    setMode(nextMode);
    audioEngine.setMode(nextMode);
  };

  const handleLoopToggle = () => {
    const next = !loopEnabled;
    setLoopEnabled(next);
    audioEngine.setLoop(next, loopRange[0], loopRange[1]);
  };

  const handleLoopRangeChange = (range: [number, number]) => {
    setLoopRange(range);
    if (loopEnabled) {
      audioEngine.setLoop(true, range[0], range[1]);
    }
  };

  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    audioEngine.setVolume(vol);
  };

  const handleResetParams = () => {
    pushUndoSnapshot(params, true);
    const neutral = createNeutralParams();
    setParams(neutral);
    setAutoSummary([]);
    setAutoPlugins([]);
    if (sourceBuffer) {
      void runMasterMeasurement(sourceBuffer, neutral);
    }
    showNotice('Все модули сброшены в нейтральное положение');
  };

  const replaceWorkingBuffer = useCallback(
    async (nextBuf: AudioBuffer, toastMsg: string) => {
      setSourceBuffer(nextBuf);
      setCurrentTime(0);
      setIsPlaying(false);
      setLoopRange([
        Math.min(2, nextBuf.duration * 0.2),
        Math.min(nextBuf.duration, Math.max(4, nextBuf.duration * 0.7)),
      ]);
      setLoopEnabled(false);
      const nextOrig = analyzeAudioBuffer(nextBuf);
      setOriginalAnalysis(nextOrig);
      audioEngine.loadBuffer(nextBuf, params);
      audioEngine.setMode(mode);
      audioEngine.setVolume(volume);
      await runMasterMeasurement(nextBuf, params);
      showNotice(toastMsg);
    },
    [mode, params, runMasterMeasurement, showNotice, volume]
  );

  const handleTrimStartEnd = useCallback(
    (startSec: number, endSec: number) => {
      if (!sourceBuffer) return;
      const trimmed = extractTrimmedBuffer(sourceBuffer, startSec, endSec);
      const removed = Math.max(0, sourceBuffer.duration - trimmed.duration);
      void replaceWorkingBuffer(
        trimmed,
        `Обрезано: убрано ${removed.toFixed(1)} сек (длина ${trimmed.duration.toFixed(1)} сек)`
      );
    },
    [replaceWorkingBuffer, sourceBuffer]
  );

  const handleRemoveInternalSilence = useCallback(
    (thresholdDb: number, minSilenceSec: number, paddingSec: number) => {
      if (!sourceBuffer) return;
      const res = detectInternalSilences(sourceBuffer, thresholdDb, minSilenceSec, paddingSec);
      if (res.removedRanges.length === 0) {
        showNotice('Пауз для удаления не найдено');
        return;
      }
      const cleaned = stitchSegmentsRaw(sourceBuffer, res.keptSegments, 0.035);
      void replaceWorkingBuffer(
        cleaned,
        `Удалено пауз: ${res.removedRanges.length} (−${res.removedTotalSec.toFixed(1)} сек)`
      );
    },
    [replaceWorkingBuffer, showNotice, sourceBuffer]
  );

  const handleRestoreUncut = useCallback(() => {
    if (!uncutBuffer) return;
    void replaceWorkingBuffer(uncutBuffer, 'Восстановлен полный необрезанный трек');
  }, [replaceWorkingBuffer, uncutBuffer]);

  const handleSavePreset = (name: string) => {
    const next: MasteringPreset = {
      id: `preset_${Date.now()}`,
      name,
      targetId: selectedTarget,
      params: cloneParams(params),
      createdAt: Date.now(),
    };
    const updated = [next, ...presets];
    setPresets(updated);
    savePresets(updated);
    showNotice(`Пресет «${name}» сохранён`);
  };

  const handleApplyParams = (nextParams: MasteringParams, label: string) => {
    pushUndoSnapshot(params, true);
    const cloned = cloneParams(nextParams);
    setParams(cloned);
    setMode('master');
    audioEngine.setMode('master');
    setView('studio');
    if (sourceBuffer) {
      void runMasterMeasurement(sourceBuffer, cloned);
    }
    showNotice(`Загружены настройки: ${label}`);
  };

  const handleStartExport = async (config: ExportDialogConfig) => {
    if (!sourceBuffer || !originalAnalysis) return;
    setIsExporting(true);
    setExportProgress(5);
    setExportProgressLabel('Применение мастеринга...');
    setExportedAnalysis(null);
    try {
      const { buffer: rendered, analysis } = await renderMasteredBuffer(
        sourceBuffer,
        params,
        (pct) => setExportProgress(Math.round(pct * 0.6)),
        {
          sampleRate: config.sampleRate,
          mono: config.mono,
          trimSilence: config.trimSilence,
          reverse: config.reverse,
          fadeInSec: config.fadeEdges ? 0.4 : 0,
          fadeOutSec: config.fadeEdges ? 1.5 : 0,
        }
      );
      setMasterAnalysis(analysis);
      setExportedAnalysis(analysis);

      setExportProgressLabel(`Кодирование ${getFormatLabel(config.format, config.mp3Bitrate)}...`);
      const blob = await encodeBufferByFormat(rendered, config.format, {
        dither: config.dither,
        mp3Bitrate: config.mp3Bitrate,
        onProgress: (pct) => setExportProgress(60 + Math.round(pct * 0.4)),
      });
      downloadBlob(blob, config.fileName);

      const targetName =
        TARGET_PROFILES.find((p) => p.id === selectedTarget)?.name ?? 'Стриминг';
      const item: SessionHistoryItem = {
        id: `hist_${Date.now()}`,
        fileName: config.fileName,
        duration: rendered.duration,
        targetId: selectedTarget,
        targetName,
        beforeLufs: originalAnalysis.integratedLufs,
        afterLufs: analysis.integratedLufs,
        beforePeakDb: originalAnalysis.truePeakDb,
        afterPeakDb: analysis.truePeakDb,
        beforeDr: originalAnalysis.crestFactorDb,
        afterDr: analysis.crestFactorDb,
        date: Date.now(),
        params: cloneParams(params),
      };
      const updated = [item, ...history];
      setHistory(updated);
      saveHistory(updated);
    } catch {
      showNotice('Ошибка при экспорте файла. Попробуйте другой формат.');
    } finally {
      setIsExporting(false);
      setExportProgressLabel('');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showSplash) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!sourceBuffer) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (view === 'ringtone' || view === 'batch') return;

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'a' || e.key === 'A' || e.key === 'ф' || e.key === 'Ф') {
        handleModeChange('original');
      } else if (e.key === 'b' || e.key === 'B' || e.key === 'и' || e.key === 'И') {
        handleModeChange('master');
      } else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') {
        setMonoCheck((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleTogglePlay, handleUndo, showSplash, sourceBuffer, view]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  };

  const openFilePicker = () => fileInputRef.current?.click();

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#E8ECF2] flex flex-col">
      {showSplash && <SplashScreen onComplete={() => setShowSplash(false)} />}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileSelected(f);
          e.target.value = '';
        }}
      />

      {/* Top Bar (strict 3-zone single-row contract) */}
      <header className="sticky top-0 z-30 h-16 px-5 sm:px-8 flex items-center justify-between gap-8 bg-[#0B0D11]/92 backdrop-blur-md border-b border-white/[0.08]">
        <button
          type="button"
          onClick={() => setView('studio')}
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          ТонМастер
        </button>

        <nav className="flex items-center gap-5 sm:gap-6 text-sm font-medium">
          {[
            { id: 'studio' as ViewId, label: 'Студия' },
            { id: 'batch' as ViewId, label: 'Пакет' },
            { id: 'ringtone' as ViewId, label: 'Рингтон' },
            { id: 'compare' as ViewId, label: 'Сравнение' },
            { id: 'history' as ViewId, label: 'История' },
          ].map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`relative py-2 transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-[14px] h-[2px] bg-amber-500" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          {sourceBuffer ? (
            <button
              type="button"
              onClick={() => {
                setExportedAnalysis(null);
                setExportOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Экспорт
            </button>
          ) : (
            <button
              type="button"
              onClick={openFilePicker}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Загрузить трек
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-5 sm:px-8 py-6">
        {view === 'batch' ? (
          <BatchView
            presets={presets}
            studioParams={params}
            hasStudioTrack={Boolean(sourceBuffer)}
            defaultTargetId={selectedTarget}
            onAddHistoryItem={(item) => {
              setHistory((prev) => {
                const updated = [item, ...prev];
                saveHistory(updated);
                return updated;
              });
            }}
            onOpenFileInStudio={(file) => {
              void handleFileSelected(file);
            }}
            onNotify={showNotice}
          />
        ) : view === 'history' ? (
          <HistoryView
            history={history}
            presets={presets}
            hasTrackLoaded={Boolean(sourceBuffer)}
            onApplyParams={handleApplyParams}
            onDeleteHistory={(id) => {
              const updated = history.filter((h) => h.id !== id);
              setHistory(updated);
              saveHistory(updated);
            }}
            onDeletePreset={(id) => {
              const updated = presets.filter((p) => p.id !== id);
              setPresets(updated);
              savePresets(updated);
            }}
          />
        ) : !sourceBuffer || !originalAnalysis ? (
          <div className="max-w-4xl mx-auto py-8 sm:py-14 space-y-10">
            <div className="space-y-3 text-center">
              <h1
                className="text-3xl sm:text-5xl font-semibold tracking-tight text-white"
                style={{ textWrap: 'balance' }}
              >
                Автоматический мастеринг, улучшение звука и нарезка рингтонов
              </h1>
              <p className="text-base text-slate-400 max-w-2xl mx-auto leading-relaxed">
                Загрузите микс или любимый трек: студия проанализирует громкость, спектр и динамику, настроит цепочку обработки и позволит вырезать чистый рингтон прямо в браузере.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`relative rounded-2xl border border-dashed px-6 py-14 sm:py-16 text-center transition-colors ${
                isDragging
                  ? 'border-amber-400 bg-amber-500/8'
                  : 'border-white/[0.16] bg-[#12151C] hover:border-white/[0.26]'
              }`}
            >
              <div className="mx-auto w-12 h-12 rounded-xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center text-amber-400 mb-5">
                <AudioWaveform className="w-6 h-6" />
              </div>

              <h2 className="text-lg font-semibold text-white">
                {isLoadingTrack ? 'Декодирование и анализ трека...' : 'Перетащите аудиофайл сюда'}
              </h2>
              <p className="text-xs text-slate-400 mt-1.5 font-mono">
                WAV · MP3 · FLAC · OGG · M4A · Обработка локально, без загрузки на сервер
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={isLoadingTrack}
                  onClick={openFilePicker}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#0B0D11] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  Выбрать файл
                </button>
                <button
                  type="button"
                  disabled={isLoadingTrack}
                  onClick={() => void handleLoadDemo()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-white/[0.14] text-slate-200 hover:text-white hover:border-white/[0.28] disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  Загрузить демо-трек
                </button>
              </div>

              {loadError && (
                <p className="mt-5 text-xs text-rose-400">{loadError}</p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-6 border-t border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-white">01. Полный мастеринг</h3>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  6-полосный EQ, де-эссер, компрессор, сатурация, расширение стереобазы с моно-басом и лимитер с выравниванием LUFS.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-white">02. Проверка звучания</h3>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Симуляция динамика телефона, авто и клуба, моно-чек, гониометр, осциллограф и честное A/B-сравнение с выровненной громкостью.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-white">03. Редактор рингтонов</h3>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Автопоиск яркого припева, плавные фейды, скорость и питч (Slowed / Sped Up), усиление под динамик смартфона и экспорт в WAV.
                </p>
              </div>
            </div>
          </div>
        ) : view === 'ringtone' ? (
          <RingtoneView
            fileName={fileName}
            sourceBuffer={sourceBuffer}
            waveformPeaks={originalAnalysis.waveformPeaks}
            params={params}
            onNotify={showNotice}
          />
        ) : view === 'compare' ? (
          <ComparisonView
            fileName={fileName}
            original={originalAnalysis}
            master={masterAnalysis}
            selectedTarget={selectedTarget}
            isPlaying={isPlaying}
            mode={mode}
            isRefreshing={isMastering}
            onTogglePlay={() => void handleTogglePlay()}
            onModeChange={handleModeChange}
            onRefreshAnalysis={() => void runMasterMeasurement(sourceBuffer, params)}
          />
        ) : (
          <div className="space-y-5">
            <WaveformDeck
              fileName={fileName}
              sourceBuffer={sourceBuffer}
              duration={sourceBuffer.duration}
              sampleRate={sourceBuffer.sampleRate}
              channels={sourceBuffer.numberOfChannels}
              originalPeaks={originalAnalysis.waveformPeaks}
              masterPeaks={masterAnalysis?.waveformPeaks ?? null}
              currentTime={currentTime}
              isPlaying={isPlaying}
              mode={mode}
              loudnessMatch={loudnessMatch}
              loudnessDeltaDb={loudnessDeltaDb}
              monoCheck={monoCheck}
              monitorSim={monitorSim}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              canRestoreUncut={Boolean(uncutBuffer && uncutBuffer !== sourceBuffer)}
              loopEnabled={loopEnabled}
              loopRange={loopRange}
              volume={volume}
              onTogglePlay={() => void handleTogglePlay()}
              onStop={handleStop}
              onSeek={handleSeek}
              onModeChange={handleModeChange}
              onLoudnessMatchChange={setLoudnessMatch}
              onMonoCheckChange={setMonoCheck}
              onMonitorSimChange={setMonitorSim}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onLoopToggle={handleLoopToggle}
              onLoopRangeChange={handleLoopRangeChange}
              onVolumeChange={handleVolumeChange}
              onOpenNewFile={openFilePicker}
              onOpenRingtone={() => setView('ringtone')}
              onResetParams={handleResetParams}
              onTrimStartEnd={handleTrimStartEnd}
              onRemoveInternalSilence={handleRemoveInternalSilence}
              onRestoreUncut={handleRestoreUncut}
            />

            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
              <div className="space-y-5 min-w-0">
                <SpectrumAnalyzer
                  eqBands={params.eqBands}
                  eqEnabled={params.eqEnabled}
                  highPassHz={params.highPassHz}
                  isPlaying={isPlaying}
                  mode={mode}
                  onEqBandChange={(idx, gainDb) =>
                    handleParamsChange((prev) => ({
                      ...prev,
                      eqBands: prev.eqBands.map((b, i) =>
                        i === idx ? { ...b, gain: gainDb } : b
                      ),
                    }))
                  }
                />

                <ChainControls
                  params={params}
                  userPresets={presets}
                  onChange={handleParamsChange}
                  onSavePreset={handleSavePreset}
                  onApplyMacro={handleApplyMacro}
                />
              </div>

              <MeterRail
                selectedTarget={selectedTarget}
                onSelectTarget={handleSelectTarget}
                onRunAutoMaster={() => void handleRunAutoMaster()}
                isMastering={isMastering}
                autoSummary={autoSummary}
                autoPlugins={autoPlugins}
                originalAnalysis={originalAnalysis}
                masterAnalysis={masterAnalysis}
                isPlaying={isPlaying}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="px-5 sm:px-8 py-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>ТонМастер</span>
          <span aria-hidden="true">·</span>
          <span>© 2026 Gas=Elbrus=</span>
          <span aria-hidden="true">·</span>
          <a
            href="mailto:chemicall2009@gmail.com"
            className="font-mono text-slate-400 hover:text-amber-400 transition-colors"
          >
            chemicall2009@gmail.com
          </a>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="text-slate-400 hover:text-white underline decoration-white/20 underline-offset-4 transition-colors"
          >
            О программе
          </button>
        </div>
        {sourceBuffer && (
          <span className="font-mono text-[11px]">
            Пробел — пуск · A / B — до/после · M — моно · Ctrl+Z — отмена
          </span>
        )}
      </footer>

      <AboutModal
        isOpen={aboutOpen}
        onClose={() => setAboutOpen(false)}
        onReplaySplash={() => setShowSplash(true)}
      />

      {sourceBuffer && (
        <ExportModal
          fileName={fileName}
          sampleRate={sourceBuffer.sampleRate}
          channels={sourceBuffer.numberOfChannels}
          duration={sourceBuffer.duration}
          isOpen={exportOpen}
          isExporting={isExporting}
          progress={exportProgress}
          progressLabel={exportProgressLabel}
          exportedAnalysis={exportedAnalysis}
          onClose={() => setExportOpen(false)}
          onStartExport={(config) => void handleStartExport(config)}
        />
      )}

      {notice && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 px-4 py-2.5 rounded-lg bg-[#181C26] border border-amber-500/40 text-xs font-medium text-white shadow-xl"
        >
          {notice}
        </div>
      )}
    </div>
  );
}
