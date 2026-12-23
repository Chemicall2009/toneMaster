import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, X } from 'lucide-react';
import {
  getFormatExtension,
  isWebmOpusSupported,
} from '../audio/exporter';
import {
  ExportFormat,
  ExportSampleRate,
  Mp3Bitrate,
  TrackAnalysis,
} from '../types/audio';
import { formatDb } from '../utils/format';

export interface ExportDialogConfig {
  format: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
  sampleRate: ExportSampleRate;
  mono: boolean;
  dither: boolean;
  trimSilence: boolean;
  reverse: boolean;
  fadeEdges: boolean;
  fileName: string;
}

interface ExportModalProps {
  fileName: string;
  sampleRate: number;
  channels: number;
  duration: number;
  isOpen: boolean;
  isExporting: boolean;
  progress: number;
  progressLabel?: string;
  exportedAnalysis: TrackAnalysis | null;
  onClose: () => void;
  onStartExport: (config: ExportDialogConfig) => void;
}

const SAMPLE_RATES: ExportSampleRate[] = [22050, 44100, 48000, 96000];
const MP3_BITRATES: Mp3Bitrate[] = [128, 192, 256, 320];

export const ExportModal: React.FC<ExportModalProps> = ({
  fileName,
  sampleRate: sourceSampleRate,
  channels,
  duration,
  isOpen,
  isExporting,
  progress,
  progressLabel,
  exportedAnalysis,
  onClose,
  onStartExport,
}) => {
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const opusAvailable = isWebmOpusSupported();

  const [format, setFormat] = useState<ExportFormat>('wav24');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(320);
  const [sampleRate, setSampleRate] = useState<ExportSampleRate>(
    sourceSampleRate === 48000 ? 48000 : 44100
  );
  const [mono, setMono] = useState(false);
  const [dither, setDither] = useState(true);
  const [trimSilence, setTrimSilence] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [fadeEdges, setFadeEdges] = useState(false);
  const [outBaseName, setOutBaseName] = useState(`${baseName}_master`);

  useEffect(() => {
    if (isOpen) {
      setOutBaseName(`${baseName}_master`);
    }
  }, [isOpen, baseName]);

  if (!isOpen) return null;

  const ext = getFormatExtension(format);
  const finalFileName = `${(outBaseName.trim() || `${baseName}_master`).replace(/\.[^.]+$/, '')}.${ext}`;
  const outChannels = mono ? 1 : channels;

  let estBytes = 0;
  if (format === 'mp3') {
    estBytes = Math.round((duration * mp3Bitrate * 1000) / 8);
  } else if (format === 'webm') {
    estBytes = Math.round((duration * 160 * 1000) / 8);
  } else {
    const bps = format === 'wav16' ? 2 : format === 'wav24' ? 3 : 4;
    estBytes = Math.round(duration * sampleRate * outChannels * bps);
  }
  const estMb = (estBytes / (1024 * 1024)).toFixed(2);

  const formatOptions: { id: ExportFormat; title: string; sub: string; disabled?: boolean }[] = [
    { id: 'wav24', title: 'WAV 24-bit', sub: 'Студийный мастер' },
    { id: 'wav32f', title: 'WAV 32-bit Float', sub: 'Архив для DAW' },
    { id: 'wav16', title: 'WAV 16-bit', sub: 'CD и универсальный' },
    { id: 'mp3', title: 'MP3', sub: 'Лёгкий для всех устройств' },
    {
      id: 'webm',
      title: 'OGG / WebM Opus',
      sub: opusAvailable ? 'Современное сжатие' : 'Недоступно в браузере',
      disabled: !opusAvailable,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/72 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-lg bg-[#12151C] border border-white/[0.12] rounded-xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <h2 id="export-modal-title" className="text-base font-semibold text-white">
            Экспорт готового мастера
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="text-slate-400 hover:text-white disabled:opacity-40 transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          <div>
            <label htmlFor="export-filename" className="block text-xs font-medium text-slate-300 mb-1.5">
              Имя файла
            </label>
            <div className="flex items-center bg-[#0B0D11] border border-white/[0.12] rounded-lg focus-within:border-amber-500 overflow-hidden">
              <input
                id="export-filename"
                type="text"
                value={outBaseName}
                onChange={(e) => setOutBaseName(e.target.value)}
                disabled={isExporting}
                className="flex-1 px-3 py-2 text-sm bg-transparent text-white focus:outline-none"
              />
              <span className="px-3 py-2 text-xs font-mono text-slate-400 bg-white/[0.04] border-l border-white/[0.08]">
                .{ext}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-300">Формат файла</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {formatOptions.map((opt) => {
                const active = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isExporting || opt.disabled}
                    onClick={() => setFormat(opt.id)}
                    className={`p-2.5 text-left rounded-lg border transition-colors disabled:opacity-35 ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/12 text-white'
                        : 'border-white/[0.08] bg-[#0D1016] text-slate-300 hover:border-white/[0.18]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {format === 'mp3' && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">Битрейт MP3</div>
              <div className="grid grid-cols-4 gap-2">
                {MP3_BITRATES.map((br) => (
                  <button
                    key={br}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setMp3Bitrate(br)}
                    className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                      mp3Bitrate === br
                        ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                        : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                    }`}
                  >
                    {br} kbps
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">Частота дискретизации</div>
              <div className="grid grid-cols-2 gap-1.5">
                {SAMPLE_RATES.map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setSampleRate(sr)}
                    className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                      sampleRate === sr
                        ? 'border-amber-500/60 bg-amber-500/12 text-white'
                        : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                    }`}
                  >
                    {sr === 22050 ? '22.05' : sr === 44100 ? '44.1' : sr === 48000 ? '48' : '96'} кГц
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">Каналы</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => setMono(false)}
                  className={`py-1.5 text-xs rounded-lg border transition-colors ${
                    !mono
                      ? 'border-amber-500/60 bg-amber-500/12 text-white'
                      : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                  }`}
                >
                  Стерео
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => setMono(true)}
                  className={`py-1.5 text-xs rounded-lg border transition-colors ${
                    mono
                      ? 'border-amber-500/60 bg-amber-500/12 text-white'
                      : 'border-white/[0.08] bg-[#0D1016] text-slate-400 hover:text-white'
                  }`}
                >
                  Моно
                </button>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-white/[0.07] space-y-2">
            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={trimSilence}
                onChange={(e) => setTrimSilence(e.target.checked)}
                disabled={isExporting}
                className="accent-amber-500"
              />
              <span>Автоматически обрезать тишину в начале и конце</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={fadeEdges}
                onChange={(e) => setFadeEdges(e.target.checked)}
                disabled={isExporting}
                className="accent-amber-500"
              />
              <span>Плавный вход (0.4 с) и мягкое затухание (1.5 с)</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={reverse}
                onChange={(e) => setReverse(e.target.checked)}
                disabled={isExporting}
                className="accent-amber-500"
              />
              <span>Реверс (развернуть аудио задом наперёд)</span>
            </label>
            {format === 'wav16' && (
              <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dither}
                  onChange={(e) => setDither(e.target.checked)}
                  disabled={isExporting}
                  className="accent-amber-500"
                />
                <span>Применить TPDF-дизеринг для чистых тихих хвостов</span>
              </label>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums pt-2 border-t border-white/[0.07]">
            <span>
              {format === 'mp3' && sampleRate === 96000 ? '48' : sampleRate / 1000} кГц · {mono ? 'Моно' : 'Стерео'}
            </span>
            <span>≈ {estMb} МБ</span>
          </div>

          {isExporting && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-amber-300">{progressLabel || 'Обработка и кодирование...'}</span>
                <span className="font-mono tabular-nums text-slate-300">{progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#0B0D11] overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {!isExporting && exportedAnalysis && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <div>
                <div className="font-semibold">Файл готов и скачан</div>
                <div className="font-mono tabular-nums text-[11px] text-emerald-300/90 mt-0.5">
                  {formatDb(exportedAnalysis.integratedLufs)} LUFS · True Peak {formatDb(exportedAnalysis.truePeakDb)} dBTP · DR {exportedAnalysis.crestFactorDb.toFixed(1)} дБ
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-white/[0.08] bg-[#0E1117]">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white transition-colors"
          >
            Закрыть
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() =>
              onStartExport({
                format,
                mp3Bitrate,
                sampleRate,
                mono,
                dither,
                trimSilence,
                reverse,
                fadeEdges,
                fileName: finalFileName,
              })
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[#0B0D11] transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {isExporting ? 'Экспорт...' : `Скачать .${ext.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
};
