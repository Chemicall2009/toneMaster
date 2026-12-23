import React, { useState } from 'react';
import { Power, Save, Sparkles } from 'lucide-react';
import {
  BUILTIN_PRESETS,
  ENHANCER_MACROS,
  MasteringParams,
  MasteringPreset,
  cloneParams,
} from '../types/audio';
import { formatDb, formatFreq } from '../utils/format';

type RackTab =
  | 'macro'
  | 'presets'
  | 'clarity'
  | 'eq'
  | 'deesser'
  | 'comp'
  | 'exciter'
  | 'stereo'
  | 'limiter';

interface ChainControlsProps {
  params: MasteringParams;
  userPresets?: MasteringPreset[];
  onChange: (updater: (prev: MasteringParams) => MasteringParams) => void;
  onSavePreset: (name: string) => void;
  onApplyMacro: (macroLabel: string, updater: (prev: MasteringParams) => MasteringParams) => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  resetValue: number;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  resetValue,
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono tabular-nums text-amber-300 font-medium">{displayValue}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      onDoubleClick={() => onChange(resetValue)}
      className="studio-slider"
      title="Двойной клик возвращает значение по умолчанию"
    />
  </div>
);

export const ChainControls: React.FC<ChainControlsProps> = ({
  params,
  userPresets = [],
  onChange,
  onSavePreset,
  onApplyMacro,
}) => {
  const [activeTab, setActiveTab] = useState<RackTab>('macro');
  const [showPresetSave, setShowPresetSave] = useState(false);
  const [presetName, setPresetName] = useState('');

  const tabs: {
    id: RackTab;
    label: string;
    enabled: boolean;
    toggleKey?: keyof MasteringParams;
    hasBypassBadge?: boolean;
  }[] = [
    { id: 'macro', label: 'Быстрые фишки', enabled: true },
    { id: 'presets', label: 'Пресеты', enabled: true },
    {
      id: 'clarity',
      label: 'Чистота',
      enabled: (params.deMudEnabled ?? false) || (params.detailEnabled ?? false),
      hasBypassBadge: true,
    },
    { id: 'eq', label: 'EQ', enabled: params.eqEnabled, toggleKey: 'eqEnabled', hasBypassBadge: true },
    {
      id: 'deesser',
      label: 'Де-эссер',
      enabled: params.deEsserEnabled,
      toggleKey: 'deEsserEnabled',
      hasBypassBadge: true,
    },
    {
      id: 'comp',
      label: 'Компрессия',
      enabled: params.compEnabled,
      toggleKey: 'compEnabled',
      hasBypassBadge: true,
    },
    {
      id: 'exciter',
      label: 'Сатурация',
      enabled: params.exciterEnabled,
      toggleKey: 'exciterEnabled',
      hasBypassBadge: true,
    },
    {
      id: 'stereo',
      label: 'Стерео',
      enabled: params.stereoEnabled,
      toggleKey: 'stereoEnabled',
      hasBypassBadge: true,
    },
    {
      id: 'limiter',
      label: 'Лимитер',
      enabled: params.limiterEnabled,
      toggleKey: 'limiterEnabled',
      hasBypassBadge: true,
    },
  ];

  const currentTabMeta = tabs.find((t) => t.id === activeTab)!;

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setPresetName('');
    setShowPresetSave(false);
  };

  const formatBalance = (val: number) => {
    if (Math.abs(val) < 1) return 'Центр';
    return val < 0 ? `L ${Math.abs(Math.round(val))}%` : `R ${Math.round(val)}%`;
  };

  return (
    <section className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
      {/* Module tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Модули обработки">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-white/[0.1] text-white'
                    : tab.enabled
                      ? 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                      : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {tab.label}
                {!tab.enabled && tab.hasBypassBadge && (
                  <span className="ml-1 text-[10px] text-slate-500">(выкл)</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentTabMeta.toggleKey && (
            <button
              type="button"
              onClick={() => {
                const key = currentTabMeta.toggleKey!;
                onChange((prev) => ({
                  ...prev,
                  [key]: !prev[key],
                }));
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                currentTabMeta.enabled
                  ? 'border-amber-500/40 bg-amber-500/12 text-amber-300'
                  : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {currentTabMeta.enabled ? 'Вкл' : 'Обход'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPresetSave((s) => !s)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            Пресет
          </button>
        </div>
      </div>

      {/* Inline save preset bar */}
      {showPresetSave && (
        <form
          onSubmit={handleSavePreset}
          className="flex flex-wrap items-center gap-2 px-5 py-3 bg-[#0E1117] border-b border-white/[0.07]"
        >
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Название пресета, например: Мой трэп-мастер"
            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-[#12151C] border border-white/[0.12] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            autoFocus
          />
          <button
            type="submit"
            disabled={!presetName.trim()}
            className="px-3.5 py-1.5 text-xs font-medium bg-amber-500 text-[#0B0D11] rounded-lg hover:bg-amber-400 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            Сохранить
          </button>
          <button
            type="button"
            onClick={() => setShowPresetSave(false)}
            className="px-3 py-1.5 text-xs text-slate-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Отмена
          </button>
        </form>
      )}

      {/* Active module controls */}
      <div
        className={`p-5 transition-opacity ${
          currentTabMeta.toggleKey && !currentTabMeta.enabled ? 'opacity-45' : 'opacity-100'
        }`}
      >
        {activeTab === 'macro' && (
          <div className="space-y-5">
            {/* Global Macro Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-4">
              <SliderRow
                label="Сила мастеринга (Dry / Wet)"
                value={params.intensity}
                min={0}
                max={100}
                step={1}
                displayValue={`${Math.round(params.intensity)} %`}
                resetValue={100}
                onChange={(val) => onChange((prev) => ({ ...prev, intensity: val }))}
              />
              <SliderRow
                label="Характер (Тёплый ↔ Яркий)"
                value={params.toneTiltDb}
                min={-4}
                max={4}
                step={0.1}
                displayValue={`${formatDb(params.toneTiltDb)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, toneTiltDb: val }))}
              />
              <SliderRow
                label="Панч / Бас (65 Гц)"
                value={params.bassPunchDb}
                min={-4}
                max={6}
                step={0.1}
                displayValue={`${formatDb(params.bassPunchDb)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, bassPunchDb: val }))}
              />
            </div>

            {/* One-click Sound Enhancers */}
            <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
              <div className="text-xs text-slate-400">
                Мгновенные улучшения (аккуратно наслаиваются поверх текущих настроек):
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {ENHANCER_MACROS.map((macro) => (
                  <button
                    key={macro.id}
                    type="button"
                    onClick={() => onApplyMacro(macro.label, macro.apply)}
                    className="p-2.5 text-left rounded-lg border border-white/[0.08] bg-[#0D1016] hover:border-amber-500/45 hover:bg-amber-500/8 transition-colors"
                  >
                    <div className="text-xs font-semibold text-white">{macro.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                      {macro.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'presets' && (
          <div className="space-y-5">
            {userPresets.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-300">Мои пресеты</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {userPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onApplyMacro(`Пресет «${preset.name}»`, () => cloneParams(preset.params))
                      }
                      className="p-2.5 text-left rounded-lg border border-amber-500/25 bg-amber-500/[0.04] hover:border-amber-500/55 hover:bg-amber-500/10 transition-colors"
                    >
                      <div className="text-xs font-semibold text-amber-200 truncate">
                        {preset.name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        Потолок {preset.params.limiterCeilingDb.toFixed(1)} dBTP · Ширина{' '}
                        {Math.round(preset.params.stereoWidth)}%
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  Студийные пресеты ({BUILTIN_PRESETS.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Заменяет цепочку целиком · Ctrl+Z отменяет
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {BUILTIN_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onApplyMacro(`Пресет «${preset.name}»`, () => cloneParams(preset.params))
                    }
                    className="p-3 text-left rounded-lg border border-white/[0.08] bg-[#0D1016] hover:border-amber-500/45 hover:bg-amber-500/8 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">{preset.name}</span>
                      <span className="text-[10px] font-mono text-amber-400 shrink-0">
                        +{preset.params.limiterDriveDb.toFixed(1)} дБ
                      </span>
                    </div>
                    {preset.desc && (
                      <div className="text-[11px] text-slate-400 mt-1 leading-snug">
                        {preset.desc}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'clarity' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* De-Mud / Anti-Mush block */}
            <div
              className={`space-y-4 p-4 rounded-xl border border-white/[0.08] bg-[#0D1016] transition-opacity ${
                params.deMudEnabled ?? false ? 'opacity-100' : 'opacity-55'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Устранение «каши»</div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    Выключено по умолчанию. При включении точечно вырезает гул и маскировку 180–480 Гц и собирает стерео-низ к центру.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      deMudEnabled: !(prev.deMudEnabled ?? false),
                    }))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border shrink-0 transition-colors ${
                    params.deMudEnabled ?? false
                      ? 'border-amber-500/40 bg-amber-500/12 text-amber-300'
                      : 'border-white/[0.1] text-slate-400 hover:text-white'
                  }`}
                >
                  <Power className="w-3 h-3" />
                  {params.deMudEnabled ?? false ? 'Вкл' : 'Выкл'}
                </button>
              </div>

              <div className="space-y-4 pt-1">
                <SliderRow
                  label="Глубина очистки"
                  value={params.deMudAmount ?? 0}
                  min={0}
                  max={100}
                  step={1}
                  displayValue={`${Math.round(params.deMudAmount ?? 0)} %`}
                  resetValue={0}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, deMudEnabled: true, deMudAmount: val }))
                  }
                />
                <SliderRow
                  label="Центр очистки"
                  value={params.deMudFreqHz ?? 285}
                  min={180}
                  max={480}
                  step={5}
                  displayValue={`${Math.round(params.deMudFreqHz ?? 285)} Гц`}
                  resetValue={285}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, deMudEnabled: true, deMudFreqHz: val }))
                  }
                />
                <SliderRow
                  label="Очистка стерео-низа (Side)"
                  value={params.deMudSideClean ?? 35}
                  min={0}
                  max={100}
                  step={1}
                  displayValue={`${Math.round(params.deMudSideClean ?? 35)} %`}
                  resetValue={35}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, deMudEnabled: true, deMudSideClean: val }))
                  }
                />
              </div>
            </div>

            {/* Detail & Clarity block */}
            <div
              className={`space-y-4 p-4 rounded-xl border border-white/[0.08] bg-[#0D1016] transition-opacity ${
                params.detailEnabled ?? false ? 'opacity-100' : 'opacity-55'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Повышение детализации</div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    Выключено по умолчанию. При включении усиливает читаемость, воздух и тихие микро-нюансы в верхнем регистре.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      detailEnabled: !(prev.detailEnabled ?? false),
                    }))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border shrink-0 transition-colors ${
                    params.detailEnabled ?? false
                      ? 'border-amber-500/40 bg-amber-500/12 text-amber-300'
                      : 'border-white/[0.1] text-slate-400 hover:text-white'
                  }`}
                >
                  <Power className="w-3 h-3" />
                  {params.detailEnabled ?? false ? 'Вкл' : 'Выкл'}
                </button>
              </div>

              <div className="space-y-4 pt-1">
                <SliderRow
                  label="Уровень детализации"
                  value={params.detailAmount ?? 0}
                  min={0}
                  max={100}
                  step={1}
                  displayValue={`${Math.round(params.detailAmount ?? 0)} %`}
                  resetValue={0}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, detailEnabled: true, detailAmount: val }))
                  }
                />
                <SliderRow
                  label="Фокус артикуляции"
                  value={params.detailFocusHz ?? 3400}
                  min={2000}
                  max={6500}
                  step={100}
                  displayValue={formatFreq(params.detailFocusHz ?? 3400)}
                  resetValue={3400}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, detailEnabled: true, detailFocusHz: val }))
                  }
                />
                <SliderRow
                  label="Микродинамика (параллель)"
                  value={params.detailMicroComp ?? 30}
                  min={0}
                  max={100}
                  step={1}
                  displayValue={`${Math.round(params.detailMicroComp ?? 30)} %`}
                  resetValue={30}
                  onChange={(val) =>
                    onChange((prev) => ({ ...prev, detailEnabled: true, detailMicroComp: val }))
                  }
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'eq' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
              {params.eqBands.map((band, idx) => (
                <SliderRow
                  key={band.id}
                  label={`${band.label} · ${formatFreq(band.freq)}`}
                  value={band.gain}
                  min={-10}
                  max={10}
                  step={0.1}
                  displayValue={`${formatDb(band.gain)} дБ`}
                  resetValue={0}
                  onChange={(val) =>
                    onChange((prev) => ({
                      ...prev,
                      eqBands: prev.eqBands.map((b, i) => (i === idx ? { ...b, gain: val } : b)),
                    }))
                  }
                />
              ))}
            </div>
            <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-4">
              <SliderRow
                label="Срез низа (High-Pass)"
                value={params.highPassHz}
                min={20}
                max={120}
                step={1}
                displayValue={`${Math.round(params.highPassHz)} Гц`}
                resetValue={28}
                onChange={(val) => onChange((prev) => ({ ...prev, highPassHz: val }))}
              />
              <SliderRow
                label="Срез верха (Low-Pass)"
                value={params.lowPassHz ?? 22000}
                min={8000}
                max={22000}
                step={250}
                displayValue={
                  (params.lowPassHz ?? 22000) >= 21750
                    ? 'Выкл'
                    : formatFreq(params.lowPassHz ?? 22000)
                }
                resetValue={22000}
                onChange={(val) => onChange((prev) => ({ ...prev, lowPassHz: val }))}
              />
              <SliderRow
                label="Входной уровень (Trim)"
                value={params.inputGainDb}
                min={-12}
                max={12}
                step={0.1}
                displayValue={`${formatDb(params.inputGainDb)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, inputGainDb: val }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'deesser' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Точечно смягчает свистящие согласные (с/ц/ш) и резкие хай-хэты в диапазоне 4–10.5 кГц, не затемняя остальной верх.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-5">
              <SliderRow
                label="Целевая частота"
                value={params.deEsserFreqHz}
                min={4000}
                max={10500}
                step={100}
                displayValue={formatFreq(params.deEsserFreqHz)}
                resetValue={6800}
                onChange={(val) => onChange((prev) => ({ ...prev, deEsserFreqHz: val }))}
              />
              <SliderRow
                label="Подавление резкости"
                value={params.deEsserAmountDb}
                min={0}
                max={10}
                step={0.1}
                displayValue={`−${params.deEsserAmountDb.toFixed(1)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, deEsserAmountDb: val }))}
              />
              <SliderRow
                label="Ширина полосы (Q)"
                value={params.deEsserQ}
                min={1.2}
                max={5.0}
                step={0.1}
                displayValue={params.deEsserQ.toFixed(1)}
                resetValue={2.6}
                onChange={(val) => onChange((prev) => ({ ...prev, deEsserQ: val }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'comp' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5">
              <SliderRow
                label="Порог срабатывания"
                value={params.compThresholdDb}
                min={-36}
                max={0}
                step={0.5}
                displayValue={`${formatDb(params.compThresholdDb)} дБ`}
                resetValue={-18}
                onChange={(val) => onChange((prev) => ({ ...prev, compThresholdDb: val }))}
              />
              <SliderRow
                label="Степень сжатия (Ratio)"
                value={params.compRatio}
                min={1}
                max={8}
                step={0.1}
                displayValue={`${params.compRatio.toFixed(1)}:1`}
                resetValue={2.0}
                onChange={(val) => onChange((prev) => ({ ...prev, compRatio: val }))}
              />
              <SliderRow
                label="Атака"
                value={params.compAttackMs}
                min={5}
                max={120}
                step={1}
                displayValue={`${Math.round(params.compAttackMs)} мс`}
                resetValue={28}
                onChange={(val) => onChange((prev) => ({ ...prev, compAttackMs: val }))}
              />
              <SliderRow
                label="Восстановление (Release)"
                value={params.compReleaseMs}
                min={60}
                max={600}
                step={5}
                displayValue={`${Math.round(params.compReleaseMs)} мс`}
                resetValue={180}
                onChange={(val) => onChange((prev) => ({ ...prev, compReleaseMs: val }))}
              />
              <SliderRow
                label="Мягкое колено (Knee)"
                value={params.compKneeDb}
                min={0}
                max={30}
                step={1}
                displayValue={`${Math.round(params.compKneeDb)} дБ`}
                resetValue={14}
                onChange={(val) => onChange((prev) => ({ ...prev, compKneeDb: val }))}
              />
              <SliderRow
                label="Компенсация (Makeup)"
                value={params.compMakeupDb}
                min={0}
                max={12}
                step={0.1}
                displayValue={`+${params.compMakeupDb.toFixed(1)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, compMakeupDb: val }))}
              />
            </div>
            <div className="pt-4 border-t border-white/[0.06] max-w-sm">
              <SliderRow
                label="Параллельный подмес (NY Mix)"
                value={params.compMix ?? 100}
                min={0}
                max={100}
                step={1}
                displayValue={`${Math.round(params.compMix ?? 100)} %`}
                resetValue={100}
                onChange={(val) => onChange((prev) => ({ ...prev, compMix: val }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'exciter' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Параллельная аналоговая сатурация добавляет гармоники от ламповой симметрии до тёплой магнитной плёнки без потери прозрачности.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
              <SliderRow
                label="Насыщение (Drive)"
                value={params.exciterDrive}
                min={0}
                max={100}
                step={1}
                displayValue={`${Math.round(params.exciterDrive)} %`}
                resetValue={18}
                onChange={(val) => onChange((prev) => ({ ...prev, exciterDrive: val }))}
              />
              <SliderRow
                label="Подмес (Mix)"
                value={params.exciterMix}
                min={0}
                max={100}
                step={1}
                displayValue={`${Math.round(params.exciterMix)} %`}
                resetValue={22}
                onChange={(val) => onChange((prev) => ({ ...prev, exciterMix: val }))}
              />
              <SliderRow
                label="Частота окраски"
                value={params.exciterToneHz}
                min={1200}
                max={8000}
                step={100}
                displayValue={formatFreq(params.exciterToneHz)}
                resetValue={3200}
                onChange={(val) => onChange((prev) => ({ ...prev, exciterToneHz: val }))}
              />
              <SliderRow
                label="Лампа ↔ Лента (Чётные)"
                value={params.exciterAsym ?? 35}
                min={0}
                max={100}
                step={1}
                displayValue={`${Math.round(params.exciterAsym ?? 35)} %`}
                resetValue={35}
                onChange={(val) => onChange((prev) => ({ ...prev, exciterAsym: val }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'stereo' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Матрица Mid/Side управляет шириной и акцентом центра, кроссовер удерживает бас в моно, а баланс выравнивает каналы L/R.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
              <SliderRow
                label="Ширина стереобазы"
                value={params.stereoWidth}
                min={0}
                max={180}
                step={1}
                displayValue={`${Math.round(params.stereoWidth)} %`}
                resetValue={100}
                onChange={(val) => onChange((prev) => ({ ...prev, stereoWidth: val }))}
              />
              <SliderRow
                label="Моно-бас ниже"
                value={params.monoBassHz}
                min={60}
                max={220}
                step={5}
                displayValue={`${Math.round(params.monoBassHz)} Гц`}
                resetValue={120}
                onChange={(val) => onChange((prev) => ({ ...prev, monoBassHz: val }))}
              />
              <SliderRow
                label="Центр (Mid уровень)"
                value={params.midLevelDb ?? 0}
                min={-4}
                max={4}
                step={0.1}
                displayValue={`${formatDb(params.midLevelDb ?? 0)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, midLevelDb: val }))}
              />
              <SliderRow
                label="Баланс L / R"
                value={params.stereoBalance ?? 0}
                min={-50}
                max={50}
                step={1}
                displayValue={formatBalance(params.stereoBalance ?? 0)}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, stereoBalance: val }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'limiter' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Финальный брикволл-лимитер поднимает громкость до целевого стандарта и надёжно защищает от цифрового клиппинга и межсэмпловых перегрузок.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
              <SliderRow
                label="Усиление (Drive)"
                value={params.limiterDriveDb}
                min={0}
                max={18}
                step={0.1}
                displayValue={`+${params.limiterDriveDb.toFixed(1)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, limiterDriveDb: val }))}
              />
              <SliderRow
                label="Потолок (Ceiling)"
                value={params.limiterCeilingDb}
                min={-3.0}
                max={-0.1}
                step={0.1}
                displayValue={`${params.limiterCeilingDb.toFixed(1)} dBTP`}
                resetValue={-1.0}
                onChange={(val) => onChange((prev) => ({ ...prev, limiterCeilingDb: val }))}
              />
              <SliderRow
                label="Восстановление"
                value={params.limiterReleaseMs}
                min={30}
                max={250}
                step={5}
                displayValue={`${Math.round(params.limiterReleaseMs)} мс`}
                resetValue={90}
                onChange={(val) => onChange((prev) => ({ ...prev, limiterReleaseMs: val }))}
              />
              <SliderRow
                label="Выходной триммер"
                value={params.outputGainDb ?? 0}
                min={-6}
                max={6}
                step={0.1}
                displayValue={`${formatDb(params.outputGainDb ?? 0)} дБ`}
                resetValue={0}
                onChange={(val) => onChange((prev) => ({ ...prev, outputGainDb: val }))}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
