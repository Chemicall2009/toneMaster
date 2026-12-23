import React, { useEffect, useRef, useState } from 'react';

interface SplashScreenProps {
  onComplete: () => void;
}

const SPLASH_DURATION_MS = 2200;
const EXIT_DURATION_MS = 450;

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [exiting, setExiting] = useState(false);
  const doneRef = useRef(false);

  const dismiss = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setExiting(true);
    window.setTimeout(onComplete, EXIT_DURATION_MS);
  };

  useEffect(() => {
    const autoTimer = window.setTimeout(dismiss, SPLASH_DURATION_MS);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(autoTimer);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Animated dual-layer harmonic spectrum bloom (original cyan -> mastered amber)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startTs = performance.now();
    const numBars = 56;

    const renderFrame = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const width = 460;
      const height = 104;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const elapsed = prefersReduced ? 1200 : now - startTs;
      const progress = Math.min(1, elapsed / SPLASH_DURATION_MS);
      const t = elapsed * 0.0042;
      const midY = height / 2;
      const maxAmp = height * 0.44;
      const gap = width / numBars;
      const barW = Math.max(2, gap * 0.46);

      // Subtle center baseline
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();

      for (let i = 0; i < numBars; i++) {
        const norm = (i / (numBars - 1)) * 2 - 1; // -1..1
        const centerWeight = Math.exp(-norm * norm * 2.6);
        const reveal = Math.max(0, Math.min(1, (progress * 1.65 - Math.abs(norm) * 0.45) * 1.35));

        const waveOrig =
          0.32 +
          0.32 * Math.sin(i * 0.42 - t * 1.1) +
          0.16 * Math.cos(i * 0.9 + t * 0.7);
        const waveMaster =
          0.42 +
          0.36 * Math.sin(i * 0.42 - t * 1.35 + 0.2) +
          0.2 * Math.cos(i * 0.78 - t * 0.95);

        const hOrig = Math.max(2, Math.abs(waveOrig) * maxAmp * centerWeight * reveal * 0.72);
        const hMaster = Math.max(2, Math.abs(waveMaster) * maxAmp * centerWeight * reveal);

        const x = i * gap + (gap - barW) / 2;

        // Subtle cyan reference bar behind
        ctx.fillStyle = `rgba(56, 189, 248, ${0.28 * reveal})`;
        ctx.fillRect(x, midY - hOrig, barW, hOrig * 2);

        // Crisp amber mastered bar foreground
        ctx.fillStyle = `rgba(245, 158, 11, ${0.88 * reveal})`;
        ctx.fillRect(x, midY - hMaster, barW, hMaster * 2);
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div
      onClick={dismiss}
      role="presentation"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#080A0E] overflow-hidden cursor-pointer select-none transition-all duration-[450ms] ease-out ${
        exiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Subtle warm mastering lamp ambient glow */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 56% 42% at 50% 48%, rgba(245, 158, 11, 0.11), rgba(56, 189, 248, 0.03) 48%, transparent 74%)',
        }}
      />

      {/* Concentric acoustic wave rings */}
      <div className="pointer-events-none absolute w-[360px] h-[360px] rounded-full border border-amber-500/15 splash-ring" />
      <div className="pointer-events-none absolute w-[360px] h-[360px] rounded-full border border-sky-400/10 splash-ring-delay" />

      {/* Center console lockup */}
      <div className="relative z-10 flex flex-col items-center px-6 max-w-full">
        <div className="max-w-[90vw] overflow-hidden mb-5">
          <canvas ref={canvasRef} className="max-w-full h-auto block" />
        </div>

        <h1 className="splash-wordmark text-4xl sm:text-6xl font-bold tracking-[-0.03em] text-white text-center">
          Тон<span className="text-amber-500">Мастер</span>
        </h1>

        <p className="splash-sub mt-3 text-xs sm:text-sm text-slate-400 tracking-wide text-center">
          Автоматический мастеринг · Улучшение звука · Редактор рингтонов
        </p>

        {/* Minimal hairline sweep progress */}
        <div className="mt-8 w-56 h-[2px] rounded-full bg-white/[0.08] overflow-hidden">
          <div className="h-full w-full bg-amber-500 splash-progress" />
        </div>
      </div>

      {/* Quiet bottom authorship & skip hint */}
      <div className="absolute bottom-7 left-0 right-0 px-6 flex flex-col items-center gap-1.5 text-[11px] font-mono text-slate-500">
        <span>© 2026 Gas=Elbrus= · chemicall2009@gmail.com</span>
        <span className="text-slate-600">Нажмите в любом месте, чтобы пропустить</span>
      </div>
    </div>
  );
};
