import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { useCallback, useEffect, useRef, useState } from 'react';
import { VirtualController } from '@/components/common/VirtualController';
import { GameProgress } from '@/components/game/GameProgress';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { syncHiDpiCanvas } from '@/hooks/useGameCanvas';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import {
  bounceOffPaddle,
  BREAKOUT,
  BREAKOUT_LEVELS,
  type BreakoutBrick,
  clampPaddleX,
  createLevelBricks,
  overlapsPaddle,
  resolveCircleRectBounce,
} from '@/lib/breakout';
import {
  createParticlePool,
  createPopupPool,
  createShakeState,
  drawParticles,
  drawPopups,
  emitParticles,
  emitPopup,
  isMotionReduced,
  stepParticles,
  stepPopups,
  stepShake,
  triggerShake,
  vibrate,
} from '@/lib/juice';

const { canvasW: W, canvasH: H, paddleH, ballR, paddleY } = BREAKOUT;

type PowerUpKind = 'multi' | 'wide' | 'slow' | 'laser' | 'life';
interface PowerUp {
  x: number;
  y: number;
  vy: number;
  kind: PowerUpKind;
}
interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  trail: Array<{ x: number; y: number }>;
}
interface Laser {
  x: number;
  y: number;
}

const POWERUP_META: Record<PowerUpKind, { color: string; label: string }> = {
  multi: { color: '#facc15', label: '×3' },
  wide: { color: '#34d399', label: 'W' },
  slow: { color: '#38bdf8', label: 'S' },
  laser: { color: '#fb7185', label: 'L' },
  life: { color: '#f472b6', label: '+1' },
};

const GameBreakout = () => {
  const { t, locale } = useLocale();
  const arcade = useArcade();
  const { difficulty, paused, finish } = arcade;
  const basePaddleW =
    difficulty === 'easy' ? 150 : difficulty === 'hard' ? 74 : 104;
  const baseSpeed =
    difficulty === 'easy' ? 0.8 : difficulty === 'hard' ? 1.28 : 1.0;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    level: 1,
    broken: 0,
    totalBricks: BREAKOUT_LEVELS[0].flat().filter((c) => c > 0 && c !== 9).length,
    combo: 0,
  });
  const [status, setStatus] = useState<'idle' | 'playing' | 'win' | 'lose'>(
    'idle',
  );
  const statusRef = useRef(status);
  statusRef.current = status;

  const worldRef = useRef<{
    paddleX: number;
    paddleSquash: number;
    balls: Ball[];
    bricks: BreakoutBrick[];
    powerUps: PowerUp[];
    lasers: Laser[];
    launched: boolean;
    lives: number;
    score: number;
    level: number;
    combo: number;
    wideMs: number;
    slowMs: number;
    laserMs: number;
    laserCooldown: number;
    bannerText: string;
    bannerTimer: number;
  }>({
    paddleX: (W - basePaddleW) / 2,
    paddleSquash: 0,
    balls: [{ x: W / 2, y: paddleY - ballR - 2, vx: 0, vy: 0, trail: [] }],
    bricks: createLevelBricks(0),
    powerUps: [],
    lasers: [],
    launched: false,
    lives: 3,
    score: 0,
    level: 1,
    combo: 0,
    wideMs: 0,
    slowMs: 0,
    laserMs: 0,
    laserCooldown: 0,
    bannerText: '',
    bannerTimer: 0,
  });

  const keys = useRef({ left: false, right: false });
  const dragRef = useRef<{ id: number; lastX: number } | null>(null);
  const particlesRef = useRef(createParticlePool(200));
  const popupsRef = useRef(createPopupPool(28));
  const shakeRef = useRef(createShakeState());
  const finishRef = useRef(finish);
  const arcadeStartRef = useRef(arcade.start);
  finishRef.current = finish;
  arcadeStartRef.current = arcade.start;

  const currentPaddleW = () =>
    Math.min(200, basePaddleW * (worldRef.current.wideMs > 0 ? 1.45 : 1));

  const syncHud = useCallback(() => {
    const w = worldRef.current;
    const breakable = w.bricks.filter((b) => !b.unbreakable);
    setHud({
      score: w.score,
      lives: w.lives,
      level: w.level,
      broken: breakable.filter((b) => !b.alive).length,
      totalBricks: Math.max(1, breakable.length),
      combo: w.combo,
    });
  }, []);

  const launch = useCallback(() => {
    const w = worldRef.current;
    if (pausedRef.current || statusRef.current !== 'idle') return;
    w.launched = true;
    w.balls = [
      {
        x: w.paddleX + currentPaddleW() / 2,
        y: paddleY - ballR - 2,
        vx: 3.9 * baseSpeed,
        vy: -5.9 * baseSpeed,
        trail: [],
      },
    ];
    statusRef.current = 'playing';
    setStatus('playing');
    playArcadeSfx('bounce', { pitch: 2 });
    arcadeStartRef.current();
  }, [baseSpeed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = syncHiDpiCanvas(canvas, W, H);
    if (!ctx) return;

    const onResize = () => syncHiDpiCanvas(canvas, W, H);
    window.addEventListener('resize', onResize);

    let frame = 0;
    let last = performance.now();

    const destroyBrick = (idx: number, w: typeof worldRef.current) => {
      const b = w.bricks[idx];
      if (!b || !b.alive) return;
      if (b.unbreakable) {
        playArcadeSfx('hit', { pitch: 6, intensity: 0.45 });
        emitParticles(particlesRef.current, {
          x: b.x + b.w / 2,
          y: b.y + b.h / 2,
          count: 5,
          color: '#cbd5e1',
          speedMin: 40,
          speedMax: 110,
          shape: 'spark',
        });
        return;
      }
      b.hp = (b.hp ?? 1) - 1;
      if (b.hp > 0) {
        playArcadeSfx('hit', { pitch: 3, intensity: 0.7 });
        emitParticles(particlesRef.current, {
          x: b.x + b.w / 2,
          y: b.y + b.h / 2,
          count: 6,
          color: b.color,
          shape: 'square',
          speedMin: 40,
          speedMax: 120,
        });
        return;
      }
      b.alive = false;
      w.combo++;
      const gain = 10 + Math.min(20, (w.combo - 1) * 2);
      w.score += gain;
      playArcadeSfx('bounce', { pitch: Math.min(12, w.combo) });
      vibrate(8);
      if (w.combo >= 4) triggerShake(shakeRef.current, Math.min(6, 2 + w.combo * 0.4), 130);
      emitParticles(particlesRef.current, {
        x: b.x + b.w / 2,
        y: b.y + b.h / 2,
        count: 10,
        color: [b.color, '#fef3c7'],
        shape: 'square',
        speedMin: 55,
        speedMax: 170,
        sizeMin: 3,
        sizeMax: 6,
      });
      if (w.combo >= 2 || gain >= 14) {
        emitPopup(popupsRef.current, {
          x: b.x + b.w / 2,
          y: b.y + b.h / 2,
          text: w.combo >= 3 ? `+${gain} ×${w.combo}` : `+${gain}`,
          color: '#fde68a',
          size: 13,
        });
      }
      // Power-up drop chance
      if (Math.random() < 0.2) {
        const pool: PowerUpKind[] = ['multi', 'wide', 'slow', 'laser', 'life'];
        const kind = pool[Math.floor(Math.random() * pool.length)];
        w.powerUps.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, vy: 2.6, kind });
      }
      syncHud();
    };

    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      const rawDtMs = Math.min(50, Math.max(0, time - last));
      last = time;
      const dt = rawDtMs / (1000 / 60);
      const dtSec = rawDtMs / 1000;
      const w = worldRef.current;
      const pw = currentPaddleW();

      if (!pausedRef.current) {
        if (w.bannerTimer > 0) w.bannerTimer = Math.max(0, w.bannerTimer - dtSec);
        if (w.paddleSquash > 0) w.paddleSquash = Math.max(0, w.paddleSquash - dtSec * 5);
        if (w.wideMs > 0) w.wideMs = Math.max(0, w.wideMs - rawDtMs);
        if (w.slowMs > 0) w.slowMs = Math.max(0, w.slowMs - rawDtMs);
        if (w.laserMs > 0) w.laserMs = Math.max(0, w.laserMs - rawDtMs);
        if (w.laserCooldown > 0) w.laserCooldown = Math.max(0, w.laserCooldown - rawDtMs);

        if (statusRef.current === 'playing' || statusRef.current === 'idle') {
          const dir = Number(keys.current.right) - Number(keys.current.left);
          w.paddleX = clampPaddleX(w.paddleX + dir * 9.2 * dt, pw);
          if (!w.launched && w.balls[0]) {
            w.balls[0].x = w.paddleX + pw / 2;
            w.balls[0].y = paddleY - ballR - 2;
          }
        }

        if (statusRef.current === 'playing') {
          // Auto-fire laser when power-up active
          if (w.laserMs > 0 && w.laserCooldown <= 0) {
            w.laserCooldown = 340;
            w.lasers.push({ x: w.paddleX + 10, y: paddleY - 6 });
            w.lasers.push({ x: w.paddleX + pw - 10, y: paddleY - 6 });
            playArcadeSfx('shoot', { pitch: 2, intensity: 0.45 });
          }

          // Update lasers
          for (let i = w.lasers.length - 1; i >= 0; i--) {
            const l = w.lasers[i];
            l.y -= 10 * dt;
            let hit = false;
            for (let bi = 0; bi < w.bricks.length; bi++) {
              const b = w.bricks[bi];
              if (!b.alive) continue;
              if (l.x >= b.x && l.x <= b.x + b.w && l.y >= b.y && l.y <= b.y + b.h) {
                destroyBrick(bi, w);
                hit = true;
                break;
              }
            }
            if (hit || l.y < 0) w.lasers.splice(i, 1);
          }

          // Power-ups falling
          for (let i = w.powerUps.length - 1; i >= 0; i--) {
            const p = w.powerUps[i];
            p.y += p.vy * dt;
            if (
              p.y + 10 >= paddleY &&
              p.y - 10 <= paddleY + paddleH &&
              p.x + 12 >= w.paddleX &&
              p.x - 12 <= w.paddleX + pw
            ) {
              playArcadeSfx('pickup');
              vibrate(20);
              emitPopup(popupsRef.current, {
                x: p.x,
                y: paddleY - 12,
                text: POWERUP_META[p.kind].label,
                color: POWERUP_META[p.kind].color,
                size: 16,
              });
              if (p.kind === 'wide') w.wideMs = 12000;
              if (p.kind === 'slow') w.slowMs = 10000;
              if (p.kind === 'laser') w.laserMs = 9000;
              if (p.kind === 'life') {
                w.lives = Math.min(5, w.lives + 1);
                syncHud();
              }
              if (p.kind === 'multi' && w.balls.length > 0 && w.balls.length < 4) {
                const src = w.balls[0];
                const spd = Math.max(5.5, Math.hypot(src.vx, src.vy));
                for (const ang of [-0.45, 0.45]) {
                  if (w.balls.length >= 4) break;
                  const baseAng = Math.atan2(src.vy, src.vx) + ang;
                  w.balls.push({
                    x: src.x,
                    y: src.y,
                    vx: Math.cos(baseAng) * spd,
                    vy: Math.sin(baseAng) * spd,
                    trail: [],
                  });
                }
              }
              w.powerUps.splice(i, 1);
            } else if (p.y > H + 20) {
              w.powerUps.splice(i, 1);
            }
          }

          // Ball sub-steps
          const speedScale = w.slowMs > 0 ? 0.72 : 1;
          const breakableCount = w.bricks.filter((b) => !b.unbreakable).length;
          const aliveCount = w.bricks.filter((b) => !b.unbreakable && b.alive).length;
          const ramp = 1 + (1 - aliveCount / Math.max(1, breakableCount)) * 0.28;
          let remaining = dt * speedScale;
          while (remaining > 0) {
            const step = Math.min(0.45, remaining);
            remaining -= step;
            for (let bi = w.balls.length - 1; bi >= 0; bi--) {
              const ball = w.balls[bi];
              const desiredSpeed = Math.min(10.5, 7.1 * baseSpeed * ramp);
              const curSpeed = Math.hypot(ball.vx, ball.vy);
              if (curSpeed > 0.1 && Math.abs(curSpeed - desiredSpeed) > 0.4) {
                const f = desiredSpeed / curSpeed;
                ball.vx *= f;
                ball.vy *= f;
              }
              ball.x += ball.vx * step;
              ball.y += ball.vy * step;

              if (ball.x - ballR <= 0) {
                ball.vx = Math.abs(ball.vx);
                ball.x = ballR;
                playArcadeSfx('bounce', { pitch: 0, intensity: 0.4 });
              } else if (ball.x + ballR >= W) {
                ball.vx = -Math.abs(ball.vx);
                ball.x = W - ballR;
                playArcadeSfx('bounce', { pitch: 0, intensity: 0.4 });
              }
              if (ball.y - ballR <= 0) {
                ball.vy = Math.abs(ball.vy);
                ball.y = ballR;
                playArcadeSfx('bounce', { pitch: 1, intensity: 0.4 });
              }

              if (ball.vy > 0 && overlapsPaddle(ball.x, ball.y, w.paddleX, pw)) {
                const bounced = bounceOffPaddle(
                  ball.x,
                  ball.y,
                  ball.vx,
                  ball.vy,
                  w.paddleX,
                  pw,
                );
                ball.vx = bounced.ballVx;
                ball.vy = bounced.ballVy;
                ball.y = paddleY - ballR;
                w.combo = 0;
                w.paddleSquash = 1;
                playArcadeSfx('place', { pitch: 1, intensity: 0.65 });
                syncHud();
              }

              for (let k = 0; k < w.bricks.length; k++) {
                const brick = w.bricks[k];
                if (!brick.alive) continue;
                const resolved = resolveCircleRectBounce(
                  ball.x,
                  ball.y,
                  ball.vx,
                  ball.vy,
                  ballR,
                  brick.x,
                  brick.y,
                  brick.w,
                  brick.h,
                );
                if (!resolved) continue;
                ball.x = resolved.ballX;
                ball.y = resolved.ballY;
                ball.vx = resolved.ballVx;
                ball.vy = resolved.ballVy;
                destroyBrick(k, w);
                break;
              }

              if (ball.y - ballR > H) {
                w.balls.splice(bi, 1);
              }
            }
          }

          // Update trails
          if (!isMotionReduced()) {
            for (const ball of w.balls) {
              ball.trail.push({ x: ball.x, y: ball.y });
              if (ball.trail.length > 10) ball.trail.shift();
            }
          }

          // Lose life if no balls remain
          if (w.balls.length === 0) {
            w.lives -= 1;
            w.combo = 0;
            w.powerUps = [];
            w.lasers = [];
            w.launched = false;
            triggerShake(shakeRef.current, 9, 300);
            vibrate([50, 30, 50]);
            if (w.lives <= 0) {
              w.lives = 0;
              statusRef.current = 'lose';
              setStatus('lose');
              playArcadeSfx('lose');
            } else {
              statusRef.current = 'idle';
              setStatus('idle');
              w.balls = [
                {
                  x: w.paddleX + pw / 2,
                  y: paddleY - ballR - 2,
                  vx: 0,
                  vy: 0,
                  trail: [],
                },
              ];
              playArcadeSfx('miss');
            }
            syncHud();
          } else if (w.bricks.every((b) => !b.alive || b.unbreakable)) {
            if (w.level < BREAKOUT_LEVELS.length) {
              w.level += 1;
              w.bricks = createLevelBricks(w.level - 1);
              w.powerUps = [];
              w.lasers = [];
              w.launched = false;
              w.balls = [
                {
                  x: w.paddleX + pw / 2,
                  y: paddleY - ballR - 2,
                  vx: 0,
                  vy: 0,
                  trail: [],
                },
              ];
              w.bannerText =
                locale === 'zh' ? `第 ${w.level} 关` : `STAGE ${w.level}`;
              w.bannerTimer = 1.6;
              statusRef.current = 'idle';
              setStatus('idle');
              playArcadeSfx('levelUp');
              syncHud();
            } else {
              statusRef.current = 'win';
              setStatus('win');
              playArcadeSfx('win');
            }
          }
        }

        stepParticles(particlesRef.current, dtSec);
        stepPopups(popupsRef.current, dtSec);
      }

      // Render rich arcade cabinet stage
      const off = stepShake(shakeRef.current, rawDtMs);
      ctx.save();
      ctx.translate(off.x, off.y);

      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.32, 40, W * 0.5, H * 0.5, W * 0.72);
      bgGrad.addColorStop(0, '#183b43');
      bgGrad.addColorStop(0.65, '#102830');
      bgGrad.addColorStop(1, '#09181e');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(198, 224, 214, 0.04)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = 0; y <= H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // Active power-up HUD strip
      let hudX = 14;
      const drawBuff = (label: string, ms: number, maxMs: number, color: string) => {
        if (ms <= 0) return;
        ctx.fillStyle = 'rgba(10, 22, 29, 0.75)';
        ctx.beginPath();
        ctx.roundRect(hudX, 12, 92, 24, 6);
        ctx.fill();
        ctx.fillStyle = color;
        ctx.fillRect(hudX + 5, 31, 82 * Math.max(0, ms / maxMs), 3);
        ctx.font = '700 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, hudX + 9, 22);
        hudX += 100;
      };
      drawBuff('WIDE', w.wideMs, 12000, '#34d399');
      drawBuff('SLOW', w.slowMs, 10000, '#38bdf8');
      drawBuff('LASER', w.laserMs, 9000, '#fb7185');

      // Bricks with 3D bevel, glossy top edge, rivets & fracture cracks
      for (const brick of w.bricks) {
        if (!brick.alive) continue;
        ctx.fillStyle = 'rgba(4, 12, 16, 0.35)';
        ctx.beginPath();
        ctx.roundRect(brick.x + 1, brick.y + 3, brick.w, brick.h, 6);
        ctx.fill();

        ctx.fillStyle = brick.color;
        ctx.beginPath();
        ctx.roundRect(brick.x, brick.y, brick.w, brick.h, 6);
        ctx.fill();
        // Top specular bevel + bottom dark bevel
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(brick.x + 4, brick.y + 2, brick.w - 8, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.24)';
        ctx.fillRect(brick.x + 4, brick.y + brick.h - 4, brick.w - 8, 3);

        if (brick.unbreakable) {
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(brick.x + 3, brick.y + 3, brick.w - 6, brick.h - 6);
          ctx.fillStyle = '#e2e8f0';
          for (const [rx, ry] of [
            [brick.x + 7, brick.y + 7],
            [brick.x + brick.w - 7, brick.y + 7],
            [brick.x + 7, brick.y + brick.h - 7],
            [brick.x + brick.w - 7, brick.y + brick.h - 7],
          ]) {
            ctx.beginPath();
            ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if ((brick.maxHp ?? 1) > 1 && (brick.hp ?? 1) === brick.maxHp) {
          ctx.strokeStyle = 'rgba(255,250,235,0.75)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.roundRect(brick.x + 1, brick.y + 1, brick.w - 2, brick.h - 2, 5);
          ctx.stroke();
        } else if ((brick.maxHp ?? 1) > 1 && (brick.hp ?? 1) === 1) {
          ctx.strokeStyle = 'rgba(15,23,42,0.68)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(brick.x + 16, brick.y + 2);
          ctx.lineTo(brick.x + 30, brick.y + 13);
          ctx.lineTo(brick.x + 22, brick.y + brick.h - 2);
          ctx.stroke();
        }
      }

      // Falling power-ups with glowing pill capsule
      for (const p of w.powerUps) {
        const meta = POWERUP_META[p.kind];
        ctx.save();
        ctx.shadowBlur = 12;
        ctx.shadowColor = meta.color;
        ctx.fillStyle = meta.color;
        ctx.beginPath();
        ctx.roundRect(p.x - 18, p.y - 11, 36, 22, 11);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.label, p.x, p.y + 0.5);
        ctx.restore();
      }

      // Glowing Lasers
      ctx.save();
      ctx.shadowBlur = 10;
      ctx.shadowColor = '#fb7185';
      ctx.fillStyle = '#fda4af';
      for (const l of w.lasers) {
        ctx.fillRect(l.x - 2, l.y - 12, 4, 16);
      }
      ctx.restore();

      // Radiant Balls + smooth trails
      for (const ball of w.balls) {
        ball.trail.forEach((pt, idx) => {
          ctx.globalAlpha = (idx / ball.trail.length) * 0.42;
          ctx.fillStyle = '#f5d47a';
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (ballR * (idx + 2)) / (ball.trail.length + 2), 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.shadowBlur = 14;
        ctx.shadowColor = '#f5d47a';
        ctx.fillStyle = '#fde68a';
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, ballR, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(ball.x - 2.5, ball.y - 2.5, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Metallic sculpted paddle with glowing end-caps & squash
      const squashY = w.paddleSquash * 3;
      const squashX = w.paddleSquash * 7;
      const px0 = w.paddleX - squashX / 2;
      const py0 = paddleY + squashY;
      const pWidth = pw + squashX;
      const pHeight = paddleH - squashY / 2;
      const pGrad = ctx.createLinearGradient(px0, py0, px0, py0 + pHeight);
      pGrad.addColorStop(
        0,
        w.laserMs > 0 ? '#fecdd3' : w.wideMs > 0 ? '#a7f3d0' : '#e2f1e5',
      );
      pGrad.addColorStop(
        1,
        w.laserMs > 0 ? '#e11d48' : w.wideMs > 0 ? '#059669' : '#6f9f85',
      );
      ctx.save();
      ctx.shadowBlur = 12;
      ctx.shadowColor =
        w.laserMs > 0 ? '#fb7185' : w.wideMs > 0 ? '#34d399' : '#8fd4b2';
      ctx.fillStyle = pGrad;
      ctx.beginPath();
      ctx.roundRect(px0, py0, pWidth, pHeight, 6);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f5d47a';
      ctx.fillRect(px0 + 4, py0 + 2, 8, pHeight - 4);
      ctx.fillRect(px0 + pWidth - 12, py0 + 2, 8, pHeight - 4);
      if (w.laserMs > 0) {
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(px0 + 8, py0 - 6, 4, 6);
        ctx.fillRect(px0 + pWidth - 12, py0 - 6, 4, 6);
      }
      ctx.restore();

      drawParticles(ctx, particlesRef.current);
      drawPopups(ctx, popupsRef.current);

      if (w.bannerTimer > 0 && w.bannerText) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, w.bannerTimer);
        ctx.fillStyle = '#f5f3eb';
        ctx.font = '700 34px "Noto Serif SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.bannerText, W / 2, H / 2 - 20);
        ctx.restore();
      }
      ctx.restore();
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, [baseSpeed, locale, syncHud]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (pausedRef.current || arcade.result) return;
      if (blocksArcadeShortcut(event)) return;
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        event.preventDefault();
        keys.current.left = true;
      }
      if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        event.preventDefault();
        keys.current.right = true;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        launch();
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'ArrowLeft' || event.code === 'KeyA')
        keys.current.left = false;
      if (event.code === 'ArrowRight' || event.code === 'KeyD')
        keys.current.right = false;
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
    };
  }, [launch, arcade.result]);

  useEffect(() => {
    if (paused) keys.current = { left: false, right: false };
  }, [paused]);

  useEffect(() => {
    if (status === 'win' || status === 'lose')
      finishRef.current(status, worldRef.current.score, {
        lives: worldRef.current.lives,
        level: worldRef.current.level,
      });
  }, [status]);

  useArcadeSnapshot(() => ({
    ...worldRef.current,
    paddleWidth: currentPaddleW(),
    ballSpeed: baseSpeed,
    status,
  }));

  return (
    <GameShell
      autoStart={false}
      title={t('game.breakout.name')}
      subtitle={t('game.breakout.description')}
      status={
        <>
          <StatPill label={t('arcade.score')} value={hud.score} />
          <StatPill
            label={t('arcade.lives')}
            value={hud.lives}
            tone={hud.lives <= 1 ? 'danger' : 'default'}
          />
          <StatPill
            label={locale === 'zh' ? '关卡' : 'Stage'}
            value={`${hud.level}/${BREAKOUT_LEVELS.length}`}
          />
        </>
      }
      toolbar={
        <Button variant="outline" size="sm" onClick={arcade.restart}>
          {t('common.restart')}
        </Button>
      }
    >
      <GameProgress
        label={t('arcade.bricks')}
        current={hud.broken}
        target={hud.totalBricks}
        feedback={hud.combo >= 2 ? `${t('arcade.combo')} ×${hud.combo}` : undefined}
      />
      <div className="arcade-canvas-frame" style={{ width: 'min(100%, 102dvh, 980px)' }}>
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          style={{ width: '100%' }}
          aria-label={t('game.breakout.name')}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { id: event.pointerId, lastX: event.clientX };
            launch();
          }}
          onPointerMove={(event) => {
            if (pausedRef.current || arcade.result) return;
            const rect = canvasRef.current?.getBoundingClientRect();
            if (!rect) return;
            const pw = currentPaddleW();
            if (dragRef.current && dragRef.current.id === event.pointerId) {
              const dx = ((event.clientX - dragRef.current.lastX) * W) / rect.width;
              dragRef.current.lastX = event.clientX;
              worldRef.current.paddleX = clampPaddleX(worldRef.current.paddleX + dx, pw);
            } else if (event.pointerType === 'mouse') {
              worldRef.current.paddleX = clampPaddleX(
                ((event.clientX - rect.left) * W) / rect.width - pw / 2,
                pw,
              );
            }
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onLostPointerCapture={() => {
            dragRef.current = null;
          }}
        />
        {status === 'idle' && (
          <GameReadyOverlay
            title={
              hud.lives < 3 ? t('breakout.launchTip') : t('game.breakout.name')
            }
            description={t('arcade.breakoutReady')}
            onStart={launch}
            label={hud.lives < 3 ? t('common.startOrContinue') : undefined}
          />
        )}
        <GameResultOverlay
          open={status === 'win' || status === 'lose'}
          delayMs={720}
          tone={status === 'win' ? 'win' : 'lose'}
          title={status === 'win' ? t('breakout.win') : t('breakout.gameOver')}
          description={`${hud.score} ${t('arcade.unit.points')} · ${locale === 'zh' ? `第 ${hud.level} 关` : `Stage ${hud.level}`}`}
          onRestart={arcade.restart}
        />
      </div>
      <VirtualController
        horizontalOnly
        showActions={false}
        onDirection={(direction) => {
          if (direction === 'LEFT') keys.current.left = true;
          if (direction === 'RIGHT') keys.current.right = true;
        }}
        onDirectionEnd={(direction) => {
          if (direction === 'LEFT') keys.current.left = false;
          if (direction === 'RIGHT') keys.current.right = false;
        }}
      />
    </GameShell>
  );
};
export default GameBreakout;
