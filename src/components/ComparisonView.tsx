import React from 'react';
import { Play, Pause, RefreshCw } from 'lucide-react';
import { TARGET_PROFILES, TargetProfileId, TrackAnalysis } from '../types/audio';
import { formatDb } from '../utils/format';

interface ComparisonViewProps {
  fileName: string;
  original: TrackAnalysis;
  master: TrackAnalysis | null;
  selectedTarget: TargetProfileId;
  isPlaying: boolean;
  mode: 'master' | 'original';
  isRefreshing: boolean;
  onTogglePlay: () => void;
  onModeChange: (mode: 'master' | 'original') => void;
  onRefreshAnalysis: () => void;
}

const BAND_LABELS: { key: keyof TrackAnalysis['spectrum']; label: string; range: string }[] = [
  { key: 'sub', label: 'Саб-бас', range: '20–80 Гц' },
  { key: 'low', label: 'Низ', range: '80–250 Гц' },
  { key: 'lowMid', label: 'Ниж. середина', range: '250–1000 Гц' },
  { key: 'presence', label: 'Присутствие', range: '1–4 кГц' },
  { key: 'air', label: 'Воздух', range: '4–20 кГц' },
];

export const ComparisonView: React.FC<ComparisonViewProps> = ({
  fileName,
  original,
  master,
  selectedTarget,
  isPlaying,
  mode,
  isRefreshing,
  onTogglePlay,
  onModeChange,
  onRefreshAnalysis,
}) => {
  const target = TARGET_PROFILES.find((p) => p.id === selectedTarget) ?? TARGET_PROFILES[0];

  const rows: {
    label: string;
    unit: string;
    orig: string;
    mast: string;
    delta: string;
    note: string;
  }[] = [
    {
      label: 'Интегральная громкость',
      unit: 'LUFS',
      orig: formatDb(original.integratedLufs),
      mast: master ? formatDb(master.integratedLufs) : '—',
      delta: master ? `${formatDb(master.integratedLufs - original.integratedLufs)} дБ` : '—',
      note: `Цель профиля: ${target.targetLufs.toFixed(1)} LUFS`,
    },
    {
      label: 'True Peak (межсэмпловый пик)',
      unit: 'dBTP',
      orig: formatDb(original.truePeakDb),
      mast: master ? formatDb(master.truePeakDb) : '—',
      delta: master ? `${formatDb(master.truePeakDb - original.truePeakDb)} дБ` : '—',
      note: `Потолок лимитера: ${target.ceilingDb.toFixed(1)} dBTP`,
    },
    {
      label: 'Средняя мощность (RMS)',
      unit: 'dBFS',
      orig: formatDb(original.rmsDb),
      mast: master ? formatDb(master.rmsDb) : '—',
      delta: master ? `${formatDb(master.rmsDb - original.rmsDb)} дБ` : '—',
      note: 'Воспринимаемая плотность сигнала',
    },
    {
      label: 'Динамический диапазон (Crest / DR)',
      unit: 'дБ',
      orig: original.crestFactorDb.toFixed(1),
      mast: master ? master.crestFactorDb.toFixed(1) : '—',
      delta: master ? formatDb(master.crestFactorDb - original.crestFactorDb) : '—',
      note: 'Баланс атаки и плотности',
    },
    {
      label: 'Динамика фрагментов (LRA)',
      unit: 'LU',
      orig: original.profile.loudnessRangeLu.toFixed(1),
      mast: master ? master.profile.loudnessRangeLu.toFixed(1) : '—',
      delta: master
        ? formatDb(master.profile.loudnessRangeLu - original.profile.loudnessRangeLu)
        : '—',
      note: 'Перепад громкости между тихими и громкими частями',
    },
    {
      label: 'Спектральный центр яркости',
      unit: 'Гц',
      orig: String(original.profile.spectralCentroidHz),
      mast: master ? String(master.profile.spectralCentroidHz) : '—',
      delta: master
        ? `${master.profile.spectralCentroidHz >= original.profile.spectralCentroidHz ? '+' : ''}${
            master.profile.spectralCentroidHz - original.profile.spectralCentroidHz
          }`
        : '—',
      note: 'Тональный баланс (тёплый < 1500 Гц · яркий > 2200 Гц)',
    },
    {
      label: 'Ширина стереобазы (Side / Mid)',
      unit: '%',
      orig: `${Math.round(original.stereoWidthRatio * 100)}`,
      mast: master ? `${Math.round(master.stereoWidthRatio * 100)}` : '—',
      delta: master
        ? `${formatDb((master.stereoWidthRatio - original.stereoWidthRatio) * 100, 0)}%`
        : '—',
      note: 'Отношение бокового сигнала к центру',
    },
    {
      label: 'Стереокорреляция (фаза)',
      unit: '',
      orig: original.stereoCorrelation.toFixed(2),
      mast: master ? master.stereoCorrelation.toFixed(2) : '—',
      delta: master ? formatDb(master.stereoCorrelation - original.stereoCorrelation, 2) : '—',
      note: 'Безопасно для моно при значениях > +0.20',
    },
    {
      label: 'Клиппированные отсчёты',
      unit: 'шт',
      orig: String(original.clippedSamples),
      mast: master ? String(master.clippedSamples) : '—',
      delta: master ? String(master.clippedSamples - original.clippedSamples) : '—',
      note: 'Пики на уровне 0 dBFS',
    },
  ];

  // SVG spectrum overlay paths
  const svgW = 760;
  const svgH = 220;
  const mapCurve = (curve: number[]) =>
    curve
      .map((db, i) => {
        const x = (i / (curve.length - 1)) * svgW;
        const y = ((12 - Math.max(-16, Math.min(12, db))) / 28) * (svgH - 26) + 10;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  return (
    <div className="space-y-5">
      {/* Header strip with quick A/B audition */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#12151C] border border-white/[0.08] rounded-xl px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Сравнение до и после</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {fileName} · Профиль «{target.name}» ({target.targetLufs.toFixed(1)} LUFS)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onTogglePlay}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            {isPlaying ? 'Пауза' : 'Прослушать'}
          </button>

          <div className="inline-flex p-0.5 rounded-lg bg-[#0B0D11] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => onModeChange('original')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'original' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              До (A)
            </button>
            <button
              type="button"
              onClick={() => onModeChange('master')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'master' ? 'bg-amber-500 text-[#0B0D11]' : 'text-slate-400 hover:text-white'
              }`}
            >
              После (B)
            </button>
          </div>

          <button
            type="button"
            onClick={onRefreshAnalysis}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Расчёт...' : 'Пересчитать замер'}
          </button>
        </div>
      </div>

      {/* Metrics table */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs text-slate-400 font-medium">
                <th className="px-5 py-3">Параметр</th>
                <th className="px-4 py-3 text-right text-sky-400">Оригинал</th>
                <th className="px-4 py-3 text-right text-amber-400">Мастер</th>
                <th className="px-4 py-3 text-right">Изменение</th>
                <th className="px-5 py-3 hidden md:table-cell">Пояснение</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {rows.map((r) => (
                <tr key={r.label} className="hover:bg-white/[0.02] transition-colors">
                  <td className="px-5 py-3 font-medium text-slate-200">{r.label}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-sky-300">
                    {r.orig}
                    {r.unit && <span className="text-[11px] text-slate-500 ml-1">{r.unit}</span>}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-300 font-semibold">
                    {r.mast}
                    {master && r.unit && (
                      <span className="text-[11px] text-slate-500 font-normal ml-1">{r.unit}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                    {r.delta}
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-400 hidden md:table-cell">
                    {r.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Spectral Balance Overlay */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Спектральная кривая до и после</h3>
            <div className="flex items-center gap-4 text-xs">
              <span className="text-sky-400">Оригинал</span>
              <span className="text-amber-400">Мастер</span>
            </div>
          </div>
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full h-[210px] bg-[#0D1016] rounded-lg border border-white/[0.06]"
            preserveAspectRatio="none"
          >
            {[-12, -6, 0, 6].map((db) => {
              const y = ((12 - db) / 28) * (svgH - 26) + 10;
              return (
                <line
                  key={db}
                  x1={0}
                  y1={y}
                  x2={svgW}
                  y2={y}
                  stroke={db === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)'}
                />
              );
            })}
            <path
              d={mapCurve(original.spectrumCurve)}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2"
              strokeOpacity="0.8"
            />
            {master && (
              <path
                d={mapCurve(master.spectrumCurve)}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.4"
              />
            )}
          </svg>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 px-1">
            <span>30 Гц</span>
            <span>120 Гц</span>
            <span>500 Гц</span>
            <span>2 кГц</span>
            <span>8 кГц</span>
            <span>18 кГц</span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Баланс по полосам</h3>
          <div className="space-y-3.5">
            {BAND_LABELS.map(({ key, label, range }) => {
              const oVal = original.spectrum[key];
              const mVal = master ? master.spectrum[key] : null;
              const toPct = (v: number) => Math.max(4, Math.min(100, ((v + 10) / 18) * 100));
              return (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200">
                      {label} <span className="text-slate-500 text-[11px]">{range}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px]">
                      <span className="text-sky-400">{formatDb(oVal)}</span>
                      {mVal !== null && (
                        <>
                          <span className="text-slate-600 mx-1">→</span>
                          <span className="text-amber-400">{formatDb(mVal)}</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 rounded-full bg-[#0B0D11] overflow-hidden">
                      <div
                        className="h-full bg-sky-400/70 rounded-full"
                        style={{ width: `${toPct(oVal)}%` }}
                      />
                    </div>
                    {mVal !== null && (
                      <div className="h-1.5 rounded-full bg-[#0B0D11] overflow-hidden">
                        <div
                          className="h-full bg-amber-500 rounded-full"
                          style={{ width: `${toPct(mVal)}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
