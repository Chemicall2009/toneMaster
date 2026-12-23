import React from 'react';
import { Mail, X } from 'lucide-react';

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReplaySplash?: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({
  isOpen,
  onClose,
  onReplaySplash,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/72 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[#12151C] border border-white/[0.12] rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <h2 id="about-modal-title" className="text-base font-semibold text-white">
            О программе
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div>
            <div className="text-xl font-bold tracking-tight text-white">ТонМастер</div>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Студия автоматического мастеринга, улучшения качества звука, удаления тишины и нарезки рингтонов прямо в браузере.
            </p>
          </div>

          <div className="space-y-2.5 pt-4 border-t border-white/[0.08] text-xs">
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">Автор</span>
              <span className="font-semibold text-white">Gas=Elbrus=</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">Контакт</span>
              <a
                href="mailto:chemicall2009@gmail.com"
                className="inline-flex items-center gap-1.5 font-mono text-amber-400 hover:text-amber-300 transition-colors"
              >
                <Mail className="w-3.5 h-3.5" />
                chemicall2009@gmail.com
              </a>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-400">Год выпуска</span>
              <span className="font-mono tabular-nums text-slate-200">2026</span>
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] space-y-1.5 text-xs text-slate-400 leading-relaxed">
            <div className="font-medium text-slate-200">Основные возможности</div>
            <p>
              Анализ LUFS, True Peak, динамики и стереополя · 6-полосный EQ, устранение «каши» (анти-маскировка и очистка стерео-низа), повышение детализации, де-эссер, компрессор, сатурация, M/S-стерео и лимитер · симулятор акустики и моно-чек · обрезка начала, конца и пауз · пакетная обработка файлов с выгрузкой в ZIP · редактор рингтонов · экспорт в MP3, WAV (16/24/32-bit Float) и Opus.
            </p>
          </div>

          <p className="text-[11px] text-slate-500">
            Вся обработка аудио выполняется локально на вашем устройстве — файлы не передаются на внешние серверы.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-white/[0.08] bg-[#0E1117]">
          {onReplaySplash ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onReplaySplash();
              }}
              className="text-xs text-slate-400 hover:text-amber-300 transition-colors"
            >
              Показать заставку
            </button>
          ) : (
            <span className="text-[11px] font-mono text-slate-500">© 2026 Gas=Elbrus=</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] transition-colors"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
};
