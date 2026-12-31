import { useEffect, useRef } from 'react';
import { FIREWORK_EVENT_NAME, type FireworkEventDetail } from '../lib/fireworkEvents';

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
  paletteIdx: number;
  scale: number;
  trail: Array<{ x: number; y: number }>;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  decay: number;
  size: number;
  color: string;
  tipColor: string;
  twinklePhase: number;
  history: Array<{ x: number; y: number }>;
  isRay: boolean;
}

interface BurstGlow {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  color: string;
}

const FIREWORK_PALETTES: ReadonlyArray<{
  colors: readonly string[];
  tip: string;
  glow: string;
}> = [
  {
    colors: ['#FFE082', '#F5C451', '#E3A43B'], // warm gold
    tip: '#FFF8DC',
    glow: '255, 214, 122',
  },
  {
    colors: ['#FFF0C2', '#ECD090', '#D4B06A'], // champagne gold
    tip: '#FFFFF0',
    glow: '245, 224, 168',
  },
  {
    colors: ['#F7CFC6', '#E59F94', '#D1837A'], // subtle rose-gold
    tip: '#FFF0EC',
    glow: '238, 174, 164',
  },
];

interface NewYearFireworksProps {
  /** Subtle mode for cart/checkout/payment pages */
  subtle?: boolean;
  /** Optional z-index class for the sky fireworks canvas; defaults behind page content (`z-[12]`) */
  zClass?: string;
}

/**
 * Realistic, interactive, lightweight Canvas2D fireworks engine for New Year 2027.
 * - Background sky canvas: opening 4s staggered celebration, occasional ambient bursts,
 *   plus event-triggered celebrations for cart opening, newly unlocked 10% discount,
 *   and server-confirmed orders.
 * - Micro-burst overlay canvas (`pointer-events-none`): draws ONLY a compact ~1-second
 *   golden burst near the tapped Add to Cart button, stopping its animation loop at 0% CPU
 *   immediately after fading.
 * - Always `pointer-events-none`, pauses when hidden, respects `prefers-reduced-motion`,
 *   and works identically on Android, iPhone, tablets, Windows, and Mac.
 */
export function NewYearFireworks({
  subtle = false,
  zClass = 'z-[12]',
}: NewYearFireworksProps) {
  const skyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const microCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const subtleRef = useRef(subtle);

  useEffect(() => {
    subtleRef.current = subtle;
  }, [subtle]);

  useEffect(() => {
    const skyCanvas = skyCanvasRef.current;
    const microCanvas = microCanvasRef.current;
    if (!skyCanvas || !microCanvas || typeof window === 'undefined') return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (motionQuery?.matches) return;

    const skyCtx = skyCanvas.getContext('2d', { alpha: true });
    const microCtx = microCanvas.getContext('2d', { alpha: true });
    if (!skyCtx || !microCtx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let skyRafId: number | null = null;
    let microRafId: number | null = null;
    let skyLastTs = 0;
    let microLastTs = 0;
    let paused = document.hidden;
    let isCompact = false;
    let rockets: Rocket[] = [];
    let sparks: Spark[] = [];
    let glows: BurstGlow[] = [];
    let microSparks: Spark[] = [];
    let microGlows: BurstGlow[] = [];
    let timers: number[] = [];
    let nextAmbientAt = 0;

    // Remember last user pointer/click coordinates for Add to Cart micro-bursts
    let lastPointer: { x: number; y: number; ts: number } | null = null;

    const clearTimers = () => {
      for (const id of timers) window.clearTimeout(id);
      timers = [];
    };

    const resize = () => {
      width = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 360);
      height = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 640);
      isCompact = width < 768;
      dpr = Math.min(window.devicePixelRatio || 1, isCompact ? 1.5 : 2);
      for (const [c, ctx] of [
        [skyCanvas, skyCtx],
        [microCanvas, microCtx],
      ] as const) {
        c.width = Math.max(1, Math.floor(width * dpr));
        c.height = Math.max(1, Math.floor(height * dpr));
        c.style.width = `${width}px`;
        c.style.height = `${height}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const spawnSkyBurst = (cx: number, cy: number, paletteIdx: number, scale = 1) => {
      const quiet = subtleRef.current;
      const palette = FIREWORK_PALETTES[paletteIdx % FIREWORK_PALETTES.length];
      // Performance cap for smooth continuous 60 FPS on mobile & desktop
      const maxSparks = isCompact ? 240 : 420;
      if (sparks.length >= maxSparks) return;

      const rayCount = quiet
        ? isCompact
          ? 20
          : 28
        : Math.round((isCompact ? 30 : 46) * Math.max(0.85, scale));

      if (glows.length < 8) {
        glows.push({
          x: cx,
          y: cy,
          radius: (isCompact ? 76 : 112) * scale,
          alpha: quiet ? 0.24 : 0.4,
          color: palette.glow,
        });
      }

      for (let i = 0; i < rayCount; i += 1) {
        const angle = (Math.PI * 2 * i) / rayCount + (Math.random() - 0.5) * 0.14;
        const speed = (isCompact ? 96 : 138) + Math.random() * (isCompact ? 72 : 112);
        const color = palette.colors[i % palette.colors.length];
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed * scale,
          vy: Math.sin(angle) * speed * scale,
          alpha: quiet ? 0.58 : 0.92 + Math.random() * 0.08,
          decay: 0.42 + Math.random() * 0.3,
          size: (isCompact ? 1.5 : 1.9) + Math.random() * 1.1,
          color,
          tipColor: palette.tip,
          twinklePhase: Math.random() * Math.PI * 2,
          history: [{ x: cx, y: cy }],
          isRay: true,
        });
      }

      const innerCount = Math.round((quiet ? 10 : isCompact ? 18 : 26) * scale);
      for (let i = 0; i < innerCount; i += 1) {
        const angle = (Math.PI * 2 * i) / innerCount + Math.random() * 0.2;
        const speed = (isCompact ? 42 : 62) + Math.random() * (isCompact ? 38 : 54);
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed * scale,
          vy: Math.sin(angle) * speed * scale,
          alpha: quiet ? 0.45 : 0.88,
          decay: 0.55 + Math.random() * 0.34,
          size: isCompact ? 1.15 : 1.4,
          color: palette.colors[0],
          tipColor: '#FFFFFF',
          twinklePhase: Math.random() * Math.PI * 2,
          history: [{ x: cx, y: cy }],
          isRay: false,
        });
      }
    };

    const launchRocket = (
      side: 'left' | 'right' | 'center' | 'upper-left' | 'upper-right',
      paletteIdx: number,
      scale = 1,
      fast = false
    ) => {
      if (paused || width <= 0 || height <= 0) return;
      if (rockets.length >= 6) return;

      let targetX = width * (0.2 + Math.random() * 0.6);
      if (side === 'left') targetX = width * (isCompact ? 0.22 : 0.17 + Math.random() * 0.1);
      if (side === 'upper-left') targetX = width * (isCompact ? 0.3 : 0.24 + Math.random() * 0.12);
      if (side === 'right') targetX = width * (isCompact ? 0.78 : 0.76 + Math.random() * 0.12);
      if (side === 'upper-right') targetX = width * (isCompact ? 0.7 : 0.66 + Math.random() * 0.12);
      if (side === 'center') targetX = width * (0.44 + Math.random() * 0.12);

      const minY = Math.max(92, height * 0.14);
      const maxY = Math.max(minY + 40, height * (isCompact ? 0.36 : 0.38));
      const targetY = minY + Math.random() * (maxY - minY);

      const startY = Math.min(height * 0.86, targetY + (isCompact ? 260 : 320));
      const startX = targetX + (Math.random() - 0.5) * 44;
      const flightTime = fast ? 0.44 + Math.random() * 0.1 : 0.62 + Math.random() * 0.2;
      const gravity = 220;
      const vy = (targetY - startY - 0.5 * gravity * flightTime * flightTime) / flightTime;
      const vx = (targetX - startX) / flightTime;
      const palette = FIREWORK_PALETTES[paletteIdx % FIREWORK_PALETTES.length];

      rockets.push({
        x: startX,
        y: startY,
        vx,
        vy,
        targetY,
        color: palette.tip,
        paletteIdx,
        scale,
        trail: [{ x: startX, y: startY }],
      });
    };

    const drawMicroLoop = (ts: number) => {
      if (paused) {
        microRafId = null;
        return;
      }
      const dt = microLastTs ? Math.min(0.05, (ts - microLastTs) / 1000) : 0.016;
      microLastTs = ts;

      microCtx.clearRect(0, 0, width, height);
      microCtx.globalCompositeOperation = 'lighter';

      for (let i = microGlows.length - 1; i >= 0; i -= 1) {
        const g = microGlows[i];
        g.alpha -= 1.45 * dt;
        if (g.alpha <= 0.01) {
          microGlows.splice(i, 1);
          continue;
        }
        const grad = microCtx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.radius);
        grad.addColorStop(0, `rgba(${g.color}, ${g.alpha * 0.55})`);
        grad.addColorStop(1, `rgba(${g.color}, 0)`);
        microCtx.fillStyle = grad;
        microCtx.beginPath();
        microCtx.arc(g.x, g.y, g.radius, 0, Math.PI * 2);
        microCtx.fill();
      }

      for (let i = microSparks.length - 1; i >= 0; i -= 1) {
        const s = microSparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const drag = Math.pow(0.18, dt);
        s.vx *= drag;
        s.vy = s.vy * drag + 42 * dt;
        s.alpha -= s.decay * dt;
        s.twinklePhase += 16 * dt;
        s.history.push({ x: s.x, y: s.y });
        if (s.history.length > 6) s.history.shift();

        if (s.alpha <= 0.02) {
          microSparks.splice(i, 1);
          continue;
        }
        const twinkle = 0.78 + 0.22 * Math.sin(s.twinklePhase);
        const a = Math.max(0, Math.min(1, s.alpha * twinkle));

        if (s.history.length > 1) {
          for (let j = 1; j < s.history.length; j += 1) {
            const p0 = s.history[j - 1];
            const p1 = s.history[j];
            const frac = j / s.history.length;
            microCtx.globalAlpha = a * frac * 0.85;
            microCtx.strokeStyle = s.color;
            microCtx.lineWidth = s.size * (0.45 + 0.55 * frac);
            microCtx.beginPath();
            microCtx.moveTo(p0.x, p0.y);
            microCtx.lineTo(p1.x, p1.y);
            microCtx.stroke();
          }
        }
        microCtx.globalAlpha = a;
        microCtx.fillStyle = s.tipColor;
        microCtx.beginPath();
        microCtx.arc(s.x, s.y, s.size * 0.75, 0, Math.PI * 2);
        microCtx.fill();
      }

      microCtx.globalAlpha = 1;
      microCtx.globalCompositeOperation = 'source-over';

      if (microSparks.length > 0 || microGlows.length > 0) {
        microRafId = window.requestAnimationFrame(drawMicroLoop);
      } else {
        microRafId = null;
        microLastTs = 0;
        microCtx.clearRect(0, 0, width, height);
      }
    };

    const spawnAddToCartBurst = (rawX?: number, rawY?: number) => {
      if (paused || width <= 0 || height <= 0) return;
      const now = performance.now();
      const usePointer = lastPointer && now - lastPointer.ts < 2500;
      const cx = Math.max(
        48,
        Math.min(
          width - 48,
          typeof rawX === 'number'
            ? rawX
            : usePointer
            ? lastPointer!.x
            : width * 0.5
        )
      );
      const cy = Math.max(
        72,
        Math.min(
          height - 72,
          typeof rawY === 'number'
            ? rawY
            : usePointer
            ? lastPointer!.y
            : height * 0.65
        )
      );

      // Soft ~1s localized golden spark burst near the Add to Cart button
      microGlows.push({
        x: cx,
        y: cy,
        radius: isCompact ? 50 : 62,
        alpha: 0.45,
        color: '255, 222, 138',
      });

      const count = isCompact ? 20 : 26;
      const palette = FIREWORK_PALETTES[0];
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.2;
        const speed = (isCompact ? 58 : 74) + Math.random() * (isCompact ? 48 : 64);
        microSparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 18,
          alpha: 0.95,
          decay: 1.0 + Math.random() * 0.45, // fades completely in ~0.85–1.05 seconds
          size: isCompact ? 1.5 : 1.75,
          color: i % 5 === 0 ? '#E8ABA1' : palette.colors[i % palette.colors.length],
          tipColor: '#FFFDF0',
          twinklePhase: Math.random() * Math.PI * 2,
          history: [{ x: cx, y: cy }],
          isRay: true,
        });
      }

      if (microRafId === null) {
        microLastTs = 0;
        microRafId = window.requestAnimationFrame(drawMicroLoop);
      }
    };

    let sideCursor = 0;
    const SIDE_CYCLE: ReadonlyArray<'left' | 'right' | 'center' | 'upper-left' | 'upper-right'> = [
      'left',
      'right',
      'upper-left',
      'center',
      'upper-right',
    ];
    let paletteCursor = 0;

    const getNextAmbientDelay = () =>
      subtleRef.current
        ? 1600 + Math.random() * 800 // calm continuous ~1.6–2.4s on cart/checkout
        : 1000 + Math.random() * 900; // non-stop continuous ~1.0–1.9s on all other pages

    const scheduleOpeningVolley = () => {
      clearTimers();
      const shots: Array<{
        delay: number;
        side: 'left' | 'right' | 'center' | 'upper-left' | 'upper-right';
        palette: number;
        scale: number;
        fast: boolean;
      }> = subtleRef.current
        ? [
            { delay: 80, side: 'left', palette: 0, scale: 0.72, fast: true },
            { delay: 780, side: 'right', palette: 1, scale: 0.74, fast: true },
          ]
        : [
            { delay: 40, side: 'left', palette: 0, scale: 1.0, fast: true },
            { delay: 380, side: 'right', palette: 2, scale: 1.04, fast: true },
            { delay: 980, side: 'center', palette: 1, scale: 0.98, fast: false },
            { delay: 1620, side: 'upper-left', palette: 2, scale: 0.9, fast: false },
            { delay: 2300, side: 'upper-right', palette: 0, scale: 0.96, fast: false },
          ];

      for (const shot of shots) {
        timers.push(
          window.setTimeout(() => {
            launchRocket(shot.side, shot.palette, shot.scale, shot.fast);
          }, shot.delay)
        );
      }
      // Seamlessly continue non-stop every 1–2 seconds right after the opening volley
      nextAmbientAt = performance.now() + (subtleRef.current ? 1500 : 2100);
    };

    const drawSkyLoop = (ts: number) => {
      if (paused) {
        skyRafId = null;
        return;
      }
      const dt = skyLastTs ? Math.min(0.05, (ts - skyLastTs) / 1000) : 0.016;
      skyLastTs = ts;

      skyCtx.clearRect(0, 0, width, height);
      skyCtx.globalCompositeOperation = 'lighter';

      if (ts >= nextAmbientAt) {
        const quiet = subtleRef.current;
        const side = SIDE_CYCLE[sideCursor % SIDE_CYCLE.length];
        sideCursor += 1;
        const palette = paletteCursor % FIREWORK_PALETTES.length;
        paletteCursor += 1;
        launchRocket(
          side,
          palette,
          quiet ? 0.66 + Math.random() * 0.14 : 0.84 + Math.random() * 0.22,
          false
        );
        nextAmbientAt = ts + getNextAmbientDelay();
      }

      for (let i = glows.length - 1; i >= 0; i -= 1) {
        const g = glows[i];
        g.alpha -= 0.9 * dt;
        if (g.alpha <= 0.01) {
          glows.splice(i, 1);
          continue;
        }
        const grad = skyCtx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.radius);
        grad.addColorStop(0, `rgba(${g.color}, ${g.alpha * 0.6})`);
        grad.addColorStop(0.45, `rgba(${g.color}, ${g.alpha * 0.18})`);
        grad.addColorStop(1, `rgba(${g.color}, 0)`);
        skyCtx.fillStyle = grad;
        skyCtx.beginPath();
        skyCtx.arc(g.x, g.y, g.radius, 0, Math.PI * 2);
        skyCtx.fill();
      }

      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const r = rockets[i];
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > 14) r.trail.shift();
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.vy += 220 * dt;

        if (r.trail.length > 1) {
          for (let j = 1; j < r.trail.length; j += 1) {
            const p0 = r.trail[j - 1];
            const p1 = r.trail[j];
            const frac = j / r.trail.length;
            skyCtx.beginPath();
            skyCtx.moveTo(p0.x, p0.y);
            skyCtx.lineTo(p1.x, p1.y);
            skyCtx.strokeStyle = subtleRef.current
              ? `rgba(255, 224, 138, ${frac * 0.42})`
              : `rgba(255, 224, 138, ${frac * 0.85})`;
            skyCtx.lineWidth = 1.2 + frac * 1.8;
            skyCtx.stroke();
          }
        }

        skyCtx.fillStyle = r.color;
        skyCtx.beginPath();
        skyCtx.arc(r.x, r.y, subtleRef.current ? 1.8 : 2.6, 0, Math.PI * 2);
        skyCtx.fill();

        if (r.y <= r.targetY || r.vy >= -8) {
          spawnSkyBurst(r.x, r.y, r.paletteIdx, r.scale);
          rockets.splice(i, 1);
        }
      }

      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const s = sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const drag = Math.pow(s.isRay ? 0.24 : 0.3, dt);
        s.vx *= drag;
        s.vy = s.vy * drag + (s.isRay ? 52 : 38) * dt;
        s.alpha -= s.decay * dt;
        s.twinklePhase += 14 * dt;

        s.history.push({ x: s.x, y: s.y });
        const maxHist = s.isRay ? (isCompact ? 7 : 10) : 4;
        if (s.history.length > maxHist) s.history.shift();

        if (s.alpha <= 0.02) {
          sparks.splice(i, 1);
          continue;
        }

        const twinkle = 0.78 + 0.22 * Math.sin(s.twinklePhase);
        const a = Math.max(0, Math.min(1, s.alpha * twinkle));

        if (s.history.length > 1) {
          for (let j = 1; j < s.history.length; j += 1) {
            const h0 = s.history[j - 1];
            const h1 = s.history[j];
            const frac = j / s.history.length;
            skyCtx.globalAlpha = a * frac * (s.isRay ? 0.85 : 0.5);
            skyCtx.strokeStyle = s.color;
            skyCtx.lineWidth = s.size * (0.4 + 0.6 * frac);
            skyCtx.beginPath();
            skyCtx.moveTo(h0.x, h0.y);
            skyCtx.lineTo(h1.x, h1.y);
            skyCtx.stroke();
          }
        }

        skyCtx.globalAlpha = a;
        skyCtx.fillStyle = s.tipColor;
        skyCtx.beginPath();
        skyCtx.arc(s.x, s.y, s.isRay ? s.size * 0.85 : s.size * 0.75, 0, Math.PI * 2);
        skyCtx.fill();
      }

      skyCtx.globalAlpha = 1;
      skyCtx.globalCompositeOperation = 'source-over';
      skyRafId = window.requestAnimationFrame(drawSkyLoop);
    };

    const startSkyLoop = () => {
      if (paused || skyRafId !== null) return;
      skyLastTs = 0;
      skyRafId = window.requestAnimationFrame(drawSkyLoop);
    };

    const stopLoops = () => {
      if (skyRafId !== null) {
        window.cancelAnimationFrame(skyRafId);
        skyRafId = null;
      }
      if (microRafId !== null) {
        window.cancelAnimationFrame(microRafId);
        microRafId = null;
      }
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (typeof ev.clientX === 'number' && typeof ev.clientY === 'number') {
        lastPointer = { x: ev.clientX, y: ev.clientY, ts: performance.now() };
      }
    };

    const onFireworkEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<FireworkEventDetail>).detail;
      if (!detail || paused) return;

      if (detail.kind === 'add-to-cart') {
        spawnAddToCartBurst(detail.x, detail.y);
        return;
      }

      if (detail.kind === 'cart-open') {
        timers.push(window.setTimeout(() => launchRocket('left', 0, 0.86, true), 40));
        timers.push(window.setTimeout(() => launchRocket('right', 1, 0.88, true), 460));
        return;
      }

      if (detail.kind === 'discount-unlocked') {
        timers.push(window.setTimeout(() => launchRocket('left', 0, 0.98, true), 30));
        timers.push(window.setTimeout(() => launchRocket('right', 2, 1.0, true), 300));
        timers.push(window.setTimeout(() => launchRocket('center', 1, 1.06, false), 760));
        return;
      }

      if (detail.kind === 'order-confirmed') {
        const finale: Array<{
          delay: number;
          side: 'left' | 'right' | 'center' | 'upper-left' | 'upper-right';
          palette: number;
          scale: number;
          fast: boolean;
        }> = [
          { delay: 40, side: 'left', palette: 0, scale: 1.08, fast: true },
          { delay: 320, side: 'right', palette: 2, scale: 1.1, fast: true },
          { delay: 800, side: 'center', palette: 1, scale: 1.12, fast: false },
          { delay: 1420, side: 'upper-left', palette: 0, scale: 1.0, fast: false },
          { delay: 2050, side: 'upper-right', palette: 2, scale: 1.04, fast: false },
          { delay: 2700, side: 'center', palette: 0, scale: 1.06, fast: false },
        ];
        for (const shot of finale) {
          timers.push(
            window.setTimeout(
              () => launchRocket(shot.side, shot.palette, shot.scale, shot.fast),
              shot.delay
            )
          );
        }
      }
    };

    const onVisibility = () => {
      paused = document.hidden;
      if (paused) {
        stopLoops();
        clearTimers();
      } else {
        // Resume continuous fireworks immediately when tab becomes visible
        nextAmbientAt = performance.now() + 80;
        startSkyLoop();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) {
        stopLoops();
        clearTimers();
        rockets = [];
        sparks = [];
        glows = [];
        microSparks = [];
        microGlows = [];
        skyCtx.clearRect(0, 0, width, height);
        microCtx.clearRect(0, 0, width, height);
      } else {
        scheduleOpeningVolley();
        startSkyLoop();
      }
    };

    resize();
    scheduleOpeningVolley();
    startSkyLoop();

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    window.addEventListener(FIREWORK_EVENT_NAME, onFireworkEvent);
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery?.addEventListener?.('change', onMotionChange);

    return () => {
      stopLoops();
      clearTimers();
      window.removeEventListener('resize', resize);
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener(FIREWORK_EVENT_NAME, onFireworkEvent);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  return (
    <>
      <canvas
        ref={skyCanvasRef}
        aria-hidden="true"
        data-testid="new-year-fireworks-canvas"
        className={`fixed inset-0 pointer-events-none select-none ${zClass}`}
      />
      <canvas
        ref={microCanvasRef}
        aria-hidden="true"
        data-testid="new-year-fireworks-micro-canvas"
        className="fixed inset-0 pointer-events-none select-none z-[46]"
      />
    </>
  );
}
