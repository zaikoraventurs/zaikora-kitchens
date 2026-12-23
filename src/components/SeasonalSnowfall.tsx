import { useEffect, useRef } from 'react';

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  vy: number;
  vx: number;
  alpha: number;
  soft: boolean;
  phase: number;
  driftSpeed: number;
}

/**
 * Subtle, GPU-lightweight snowfall overlay for the temporary seasonal winter theme.
 * Non-blocking (`pointer-events-none`), respects `prefers-reduced-motion`, and pauses when hidden.
 */
interface SeasonalSnowfallProps {
  zClass?: string;
  densityScale?: number;
}

export function SeasonalSnowfall({
  zClass = 'z-[25]',
  densityScale = 1,
}: SeasonalSnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (motionQuery?.matches) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let flakes: Snowflake[] = [];
    let rafId: number | null = null;
    let lastTs = 0;
    let paused = document.hidden;

    const createFlake = (randomY: boolean): Snowflake => {
      const isSoft = Math.random() < 0.34;
      const radius = isSoft ? 1.8 + Math.random() * 2.4 : 0.8 + Math.random() * 1.45;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -radius - Math.random() * 24,
        radius,
        vy: isSoft ? 18 + Math.random() * 22 : 24 + Math.random() * 34,
        vx: (Math.random() - 0.5) * 14,
        alpha: isSoft ? 0.14 + Math.random() * 0.22 : 0.32 + Math.random() * 0.42,
        soft: isSoft,
        phase: Math.random() * Math.PI * 2,
        driftSpeed: 0.4 + Math.random() * 0.7,
      };
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isCompact = width < 768;
      const baseCount = isCompact ? 34 : width < 1200 ? 52 : 70;
      const targetCount = Math.max(18, Math.round(baseCount * densityScale));
      flakes = Array.from({ length: targetCount }, () => createFlake(true));
    };

    const draw = (ts: number) => {
      if (paused) {
        rafId = null;
        return;
      }
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i];
        f.phase += f.driftSpeed * dt;
        f.x += (f.vx + Math.sin(f.phase) * 9) * dt;
        f.y += f.vy * dt;

        if (f.y - f.radius > height + 12) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x < -16) f.x = width + 14;
        else if (f.x > width + 16) f.x = -14;

        if (f.soft) {
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius * 1.9);
          grad.addColorStop(0, `rgba(218, 244, 255, ${f.alpha})`);
          grad.addColorStop(0.5, `rgba(147, 227, 255, ${f.alpha * 0.45})`);
          grad.addColorStop(1, 'rgba(147, 227, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius * 1.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(240, 250, 255, ${f.alpha})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    const startLoop = () => {
      if (paused || rafId !== null) return;
      lastTs = 0;
      rafId = window.requestAnimationFrame(draw);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibility = () => {
      paused = document.hidden;
      if (paused) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) {
        stopLoop();
        ctx.clearRect(0, 0, width, height);
      } else {
        startLoop();
      }
    };

    resize();
    startLoop();

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery?.addEventListener?.('change', onMotionChange);

    return () => {
      stopLoop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="seasonal-snowfall"
      className="fixed inset-0 pointer-events-none z-[15]"
    />
  );
}
