import React from 'react';
import { Trash2, ArrowUpRight } from 'lucide-react';
import {
  BUILTIN_PRESETS,
  MasteringParams,
  MasteringPreset,
  SessionHistoryItem,
} from '../types/audio';
import { formatDateRu, formatDb, formatTimeShort } from '../utils/format';

interface HistoryViewProps {
  history: SessionHistoryItem[];
  presets: MasteringPreset[];
  hasTrackLoaded: boolean;
  onApplyParams: (params: MasteringParams, label: string) => void;
  onDeleteHistory: (id: string) => void;
  onDeletePreset: (id: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  presets,
  hasTrackLoaded,
  onApplyParams,
  onDeleteHistory,
  onDeletePreset,
}) => {
  return (
    <div className="space-y-6">
      {/* Saved user presets */}
      <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07]">
          <h2 className="text-base font-semibold text-white">Мои пресеты</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Ваши собственные настройки эквалайзера, компрессора, сатурации, стереобазы и лимитера.
          </p>
        </div>

        {presets.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-slate-400">
            Сохранённых пользовательских пресетов пока нет. Настройте звучание в студии и нажмите «Пресет» для сохранения.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {presets.map((preset) => (
              <div
                key={preset.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white truncate">{preset.name}</div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                    {formatDateRu(preset.createdAt)} · Потолок {preset.params.limiterCeilingDb.toFixed(1)} dBTP · Ширина {Math.round(preset.params.stereoWidth)}%
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!hasTrackLoaded}
                    onClick={() => onApplyParams(preset.params, `Пресет «${preset.name}»`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-500/12 disabled:opacity-35 transition-colors whitespace-nowrap"
                  >
                    Применить
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePreset(preset.id)}
                    className="p-2 text-slate-500 hover:text-rose-400 transition-colors"
                    aria-label="Удалить пресет"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Built-in studio presets */}
      <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07]">
          <h2 className="text-base font-semibold text-white">
            Встроенные студийные пресеты ({BUILTIN_PRESETS.length})
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Готовые цепочки мастеринга для разных жанров, голоса и носителей — доступны также в студии и пакетной обработке.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-white/[0.06]">
          {BUILTIN_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="flex items-center justify-between gap-4 px-5 py-3.5 bg-[#12151C] hover:bg-white/[0.02] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-white truncate">{preset.name}</div>
                {preset.desc && (
                  <div className="text-xs text-slate-400 mt-0.5 line-clamp-1">{preset.desc}</div>
                )}
              </div>
              <button
                type="button"
                disabled={!hasTrackLoaded}
                onClick={() => onApplyParams(preset.params, `Пресет «${preset.name}»`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-white/[0.12] text-slate-200 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-35 transition-colors whitespace-nowrap shrink-0"
              >
                Применить
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Processing session history */}
      <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07]">
          <h2 className="text-base font-semibold text-white">История мастеринга</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Локальный журнал обработанных треков. Файлы остаются на вашем устройстве.
          </p>
        </div>

        {history.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-400">
            История пуста. Экспортируйте первый отмастеренный трек, чтобы увидеть замеры здесь.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs text-slate-400 font-medium">
                  <th className="px-5 py-3">Трек</th>
                  <th className="px-4 py-3">Профиль</th>
                  <th className="px-4 py-3 text-right">LUFS до → после</th>
                  <th className="px-4 py-3 text-right">True Peak</th>
                  <th className="px-4 py-3 text-right">DR</th>
                  <th className="px-4 py-3 hidden md:table-cell">Дата</th>
                  <th className="px-5 py-3 text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-5 py-3 font-medium text-slate-200 max-w-[220px] truncate">
                      {item.fileName}
                      <span className="text-slate-500 font-mono ml-2">
                        {formatTimeShort(item.duration)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{item.targetName}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <span className="text-sky-400">{formatDb(item.beforeLufs)}</span>
                      <span className="text-slate-600 mx-1">→</span>
                      <span className="text-amber-300 font-semibold">{formatDb(item.afterLufs)}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                      {formatDb(item.afterPeakDb)} dBTP
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                      {item.afterDr.toFixed(1)} дБ
                    </td>
                    <td className="px-4 py-3 text-slate-400 hidden md:table-cell whitespace-nowrap">
                      {formatDateRu(item.date)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!hasTrackLoaded}
                          onClick={() => onApplyParams(item.params, `Настройки «${item.fileName}»`)}
                          className="text-amber-400 hover:text-amber-300 disabled:opacity-35 font-medium transition-colors"
                        >
                          Применить
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteHistory(item.id)}
                          className="text-slate-500 hover:text-rose-400 transition-colors"
                          aria-label="Удалить запись"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
