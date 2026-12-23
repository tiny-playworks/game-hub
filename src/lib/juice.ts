import { getPlayerProfile } from './playerProfile';

export function isMotionReduced(): boolean {
  if (typeof window === 'undefined') return false;
  if (getPlayerProfile().riichiSettings.presentation === 'off') return true;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function vibrate(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || isMotionReduced()) return;
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch {
    // Ignore unsupported vibration APIs.
  }
}

export function shakeElement(
  el: HTMLElement | null | undefined,
  intensity = 6,
  durationMs = 220,
): void {
  if (!el || isMotionReduced()) return;
  try {
    if (typeof el.animate === 'function') {
      const i = Math.max(1, Math.min(20, intensity));
      el.animate(
        [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: `translate3d(${-i}px, ${i * 0.4}px, 0)` },
          { transform: `translate3d(${i * 0.85}px, ${-i * 0.5}px, 0)` },
          { transform: `translate3d(${-i * 0.55}px, ${i * 0.25}px, 0)` },
          { transform: `translate3d(${i * 0.3}px, ${-i * 0.15}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: durationMs, easing: 'ease-out' },
      );
      return;
    }
  } catch {
    // Fallback to class toggle
  }
  el.classList.remove('juice-shake');
  void el.offsetWidth;
  el.classList.add('juice-shake');
  window.setTimeout(() => el.classList.remove('juice-shake'), durationMs);
}

export function triggerFlash(
  el: HTMLElement | null | undefined,
  color = 'rgba(220, 72, 60, 0.32)',
  durationMs = 200,
): void {
  if (!el || isMotionReduced()) return;
  try {
    if (typeof el.animate === 'function') {
      el.animate(
        [
          { boxShadow: `inset 0 0 0 999px ${color}` },
          { boxShadow: 'inset 0 0 0 999px rgba(0,0,0,0)' },
        ],
        { duration: durationMs, easing: 'ease-out' },
      );
    }
  } catch {
    // Ignore unsupported WAAPI environments.
  }
}

/* ── Canvas / Three.js shake state ─────────────────────────────────────── */

export interface ShakeState {
  intensity: number;
  duration: number;
  remaining: number;
}

export function createShakeState(): ShakeState {
  return { intensity: 0, duration: 1, remaining: 0 };
}

export function triggerShake(
  state: ShakeState,
  intensity: number,
  durationMs = 220,
): void {
  if (isMotionReduced()) return;
  state.intensity = Math.max(state.remaining > 0 ? state.intensity : 0, intensity);
  state.duration = Math.max(1, durationMs);
  state.remaining = Math.max(state.remaining, durationMs);
}

export function stepShake(
  state: ShakeState,
  dtMs: number,
): { x: number; y: number } {
  if (state.remaining <= 0) return { x: 0, y: 0 };
  state.remaining = Math.max(0, state.remaining - dtMs);
  const ratio = state.remaining / state.duration;
  const amp = state.intensity * ratio;
  return {
    x: (Math.random() * 2 - 1) * amp,
    y: (Math.random() * 2 - 1) * amp,
  };
}

/* ── Hit-stop (freeze frame) ───────────────────────────────────────────── */

export interface HitStopState {
  remainingMs: number;
}

export function createHitStop(): HitStopState {
  return { remainingMs: 0 };
}

export function triggerHitStop(state: HitStopState, ms: number): void {
  if (isMotionReduced()) return;
  state.remainingMs = Math.max(state.remainingMs, Math.min(200, ms));
}

export function consumeHitStop(state: HitStopState, dtMs: number): number {
  if (state.remainingMs <= 0) return dtMs;
  const used = Math.min(state.remainingMs, dtMs);
  state.remainingMs -= used;
  return Math.max(0, dtMs - used);
}

/* ── Dt-scaled Canvas 2D particle pool ─────────────────────────────────── */

export type ParticleShape = 'circle' | 'square' | 'spark' | 'ring';

export interface JuiceParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  shape: ParticleShape;
  rotation: number;
  spin: number;
}

export interface ParticlePool {
  items: JuiceParticle[];
  max: number;
}

export function createParticlePool(max = 220): ParticlePool {
  return { items: [], max };
}

export function emitParticles(
  pool: ParticlePool,
  opts: {
    x: number;
    y: number;
    count: number;
    color: string | string[];
    speedMin?: number;
    speedMax?: number;
    sizeMin?: number;
    sizeMax?: number;
    lifeMin?: number;
    lifeMax?: number;
    gravity?: number;
    drag?: number;
    shape?: ParticleShape;
    angleCenter?: number;
    spread?: number;
  },
): void {
  if (isMotionReduced()) return;
  const colors = Array.isArray(opts.color) ? opts.color : [opts.color];
  const speedMin = opts.speedMin ?? 45;
  const speedMax = opts.speedMax ?? 180;
  const sizeMin = opts.sizeMin ?? 2;
  const sizeMax = opts.sizeMax ?? 5;
  const lifeMin = opts.lifeMin ?? 0.28;
  const lifeMax = opts.lifeMax ?? 0.6;
  const center = opts.angleCenter ?? 0;
  const spread = opts.spread ?? Math.PI * 2;
  const shape = opts.shape ?? 'circle';

  for (let i = 0; i < opts.count; i++) {
    if (pool.items.length >= pool.max) pool.items.shift();
    const angle = center + (Math.random() - 0.5) * spread;
    const speed = speedMin + Math.random() * (speedMax - speedMin);
    const maxLife = lifeMin + Math.random() * (lifeMax - lifeMin);
    pool.items.push({
      x: opts.x,
      y: opts.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: sizeMin + Math.random() * (sizeMax - sizeMin),
      color: colors[i % colors.length],
      alpha: 1,
      life: maxLife,
      maxLife,
      gravity: opts.gravity ?? 260,
      drag: opts.drag ?? 0.96,
      shape,
      rotation: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 10,
    });
  }
}

export function stepParticles(pool: ParticlePool, dtSec: number): void {
  const dt = Math.min(0.05, Math.max(0, dtSec));
  for (let i = pool.items.length - 1; i >= 0; i--) {
    const p = pool.items[i];
    p.life -= dt;
    if (p.life <= 0) {
      pool.items.splice(i, 1);
      continue;
    }
    p.vy += p.gravity * dt;
    const damp = Math.pow(p.drag, dt * 60);
    p.vx *= damp;
    p.vy *= damp;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rotation += p.spin * dt;
    p.alpha = Math.max(0, p.life / p.maxLife);
  }
}

export function drawParticles(
  ctx: CanvasRenderingContext2D,
  pool: ParticlePool,
): void {
  if (pool.items.length === 0) return;
  ctx.save();
  for (const p of pool.items) {
    ctx.globalAlpha = p.alpha;
    if (p.shape === 'ring') {
      const progress = 1 - p.life / p.maxLife;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, 3 * (1 - progress));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + progress * 2.2), 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.shape === 'square') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    } else if (p.shape === 'spark') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.2, p.size * 0.45);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * p.alpha), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/* ── Floating score / combo popups on Canvas 2D ────────────────────────── */

export interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export interface PopupPool {
  items: FloatingPopup[];
  max: number;
}

export function createPopupPool(max = 36): PopupPool {
  return { items: [], max };
}

export function emitPopup(
  pool: PopupPool,
  opts: {
    x: number;
    y: number;
    text: string;
    color?: string;
    size?: number;
    duration?: number;
    vy?: number;
  },
): void {
  if (pool.items.length >= pool.max) pool.items.shift();
  const maxLife = opts.duration ?? 0.78;
  pool.items.push({
    x: opts.x,
    y: opts.y,
    vy: opts.vy ?? -52,
    text: opts.text,
    color: opts.color ?? '#fde68a',
    size: opts.size ?? 14,
    life: maxLife,
    maxLife,
  });
}

export function stepPopups(pool: PopupPool, dtSec: number): void {
  const dt = Math.min(0.05, Math.max(0, dtSec));
  for (let i = pool.items.length - 1; i >= 0; i--) {
    const p = pool.items[i];
    p.life -= dt;
    if (p.life <= 0) {
      pool.items.splice(i, 1);
      continue;
    }
    p.y += p.vy * dt;
    p.vy *= Math.pow(0.94, dt * 60);
  }
}

export function drawPopups(
  ctx: CanvasRenderingContext2D,
  pool: PopupPool,
): void {
  if (pool.items.length === 0) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const p of pool.items) {
    const t = 1 - p.life / p.maxLife;
    const scale = t < 0.16 ? 0.7 + (t / 0.16) * 0.45 : 1.15 - t * 0.15;
    ctx.globalAlpha = t > 0.65 ? Math.max(0, (1 - t) / 0.35) : 1;
    ctx.font = `700 ${Math.round(p.size * scale)}px "Noto Sans SC", system-ui, sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.strokeText(p.text, p.x, p.y);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.restore();
}
