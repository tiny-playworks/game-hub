import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { useCallback, useEffect, useRef, useState } from 'react';
import flightSprites from '@/assets/arcade/flight-sprites.png';
import {
  type Direction,
  VirtualController,
} from '@/components/common/VirtualController';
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
  consumeHitStop,
  createHitStop,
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
  triggerHitStop,
  triggerShake,
  vibrate,
} from '@/lib/juice';
import {
  aabbOverlap,
  type EnemyKind,
  playerY,
  type PowerUpType,
  SHOOTER,
  type ShooterBullet,
  type ShooterEnemy,
  type ShooterPickup,
} from '@/lib/shooter';

const BOSS_W = 86;
const BOSS_H = 56;
const PICKUP_COLOR: Record<PowerUpType, { color: string; label: string }> = {
  spread: { color: '#fbbf24', label: 'S' },
  rapid: { color: '#38bdf8', label: 'R' },
  shield: { color: '#34d399', label: '+' },
  bomb: { color: '#f472b6', label: 'B' },
};

const GameShooter = () => {
  const { t, locale } = useLocale();
  const arcade = useArcade();
  const { difficulty, paused, finish } = arcade;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [hud, setHud] = useState({
    score: 0,
    shields: 3,
    seconds: 0,
    wave: 1,
    kills: 0,
    weaponLevel: 1,
    bossHp: 0,
    bossMaxHp: 0,
  });
  const [status, setStatus] = useState<'idle' | 'playing' | 'over'>('idle');
  const statusRef = useRef(status);
  statusRef.current = status;

  const worldRef = useRef<{
    playerX: number;
    bullets: ShooterBullet[];
    enemies: ShooterEnemy[];
    pickups: ShooterPickup[];
    spawnCounter: number;
    fireCooldown: number;
    score: number;
    kills: number;
    wave: number;
    lastBossWave: number;
    shields: number;
    invulnerableFrames: number;
    spreadMs: number;
    rapidMs: number;
    muzzleFlash: number;
    hitFlashEdge: number;
    bannerText: string;
    bannerTimer: number;
    elapsed: number;
  }>({
    playerX: (SHOOTER.w - SHOOTER.playerW) / 2,
    bullets: [],
    enemies: [],
    pickups: [],
    spawnCounter: 0,
    fireCooldown: 0,
    score: 0,
    kills: 0,
    wave: 1,
    lastBossWave: 0,
    shields: 3,
    invulnerableFrames: 0,
    spreadMs: 0,
    rapidMs: 0,
    muzzleFlash: 0,
    hitFlashEdge: 0,
    bannerText: '',
    bannerTimer: 0,
    elapsed: 0,
  });

  const keys = useRef({ left: false, right: false, fire: false });
  const dragRef = useRef<{ id: number; startX: number; shipX: number } | null>(
    null,
  );
  const particlesRef = useRef(createParticlePool(240));
  const popupsRef = useRef(createPopupPool(32));
  const shakeRef = useRef(createShakeState());
  const hitStopRef = useRef(createHitStop());
  const finishRef = useRef(finish);
  const arcadeStartRef = useRef(arcade.start);
  finishRef.current = finish;
  arcadeStartRef.current = arcade.start;

  const start = useCallback(() => {
    if (pausedRef.current || statusRef.current !== 'idle') return;
    statusRef.current = 'playing';
    setStatus('playing');
    worldRef.current.bannerText =
      locale === 'zh' ? '第 1 波来袭' : 'WAVE 1';
    worldRef.current.bannerTimer = 1.3;
    arcadeStartRef.current();
  }, [locale]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = syncHiDpiCanvas(canvas, SHOOTER.w, SHOOTER.h);
    if (!ctx) return;
    const onResize = () => syncHiDpiCanvas(canvas, SHOOTER.w, SHOOTER.h);
    window.addEventListener('resize', onResize);

    const sprite = new Image();
    sprite.src = flightSprites;

    let frame = 0;
    let last = performance.now();
    let lastHud = '';

    const enemySize = (e: ShooterEnemy) =>
      e.type === 'boss'
        ? { w: BOSS_W, h: BOSS_H }
        : e.type === 'tank'
          ? { w: 40, h: 42 }
          : { w: SHOOTER.enemyW, h: SHOOTER.enemyH };

    const damagePlayer = (w: typeof worldRef.current) => {
      if (w.invulnerableFrames > 0 || statusRef.current !== 'playing') return;
      w.shields -= 1;
      w.invulnerableFrames = 95;
      w.hitFlashEdge = 1;
      playArcadeSfx('explode', { intensity: 0.8 });
      triggerHitStop(hitStopRef.current, 75);
      triggerShake(shakeRef.current, 10, 320);
      vibrate([50, 30, 70]);
      emitParticles(particlesRef.current, {
        x: w.playerX + SHOOTER.playerW / 2,
        y: playerY() + SHOOTER.playerH / 2,
        count: 18,
        color: ['#fb7185', '#fbbf24', '#fff5d6'],
        speedMin: 60,
        speedMax: 210,
      });
      if (w.shields <= 0) {
        w.shields = 0;
        statusRef.current = 'over';
        setStatus('over');
        keys.current = { left: false, right: false, fire: false };
        playArcadeSfx('lose');
      }
    };

    const spawnEnemy = (w: typeof worldRef.current) => {
      const hasBoss = w.enemies.some((e) => e.type === 'boss');
      if (hasBoss) return;
      const roll = Math.random();
      let type: EnemyKind = 'basic';
      if (w.wave >= 3 && roll > 0.82) type = 'tank';
      else if (w.wave >= 2 && roll > 0.58) type = 'shooter';
      else if (roll > 0.38) type = 'zigzag';

      const hp = type === 'tank' ? 3 : type === 'shooter' ? 2 : 1;
      const ew = type === 'tank' ? 40 : SHOOTER.enemyW;
      w.enemies.push({
        x: Math.random() * (SHOOTER.w - ew),
        y: -42,
        type,
        hp,
        maxHp: hp,
        phase: Math.random() * Math.PI * 2,
        fireTimer: 50 + Math.random() * 65,
        hitFlash: 0,
      });
    };

    const maybeDropPickup = (w: typeof worldRef.current, x: number, y: number, guaranteed = false) => {
      if (!guaranteed && Math.random() > 0.16) return;
      const types: PowerUpType[] = ['spread', 'rapid', 'shield', 'bomb'];
      const type = types[Math.floor(Math.random() * types.length)];
      w.pickups.push({ x, y, type });
    };

    const drawFallbackShip = (
      x: number,
      y: number,
      w: number,
      h: number,
      color: string,
      enemy: boolean,
    ) => {
      ctx.save();
      ctx.translate(x + w / 2, y + h / 2);
      if (enemy) ctx.rotate(Math.PI);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(w / 2, h / 3);
      ctx.lineTo(w / 5, h / 2);
      ctx.lineTo(0, h / 4);
      ctx.lineTo(-w / 5, h / 2);
      ctx.lineTo(-w / 2, h / 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = enemy ? '#fecaca' : '#bae6fd';
      ctx.beginPath();
      ctx.ellipse(0, -h / 10, w * 0.14, h * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawEnemy = (e: ShooterEnemy) => {
      const { w, h } = enemySize(e);
      if (e.type === 'boss') {
        ctx.save();
        ctx.translate(e.x + w / 2, e.y + h / 2);
        ctx.fillStyle = (e.hitFlash ?? 0) > 0 ? '#ffffff' : '#9f1239';
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w / 2, 0);
        ctx.lineTo(w * 0.36, -h / 2);
        ctx.lineTo(-w * 0.36, -h / 2);
        ctx.lineTo(-w / 2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#fda4af';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(0, 4, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      if ((e.hitFlash ?? 0) > 0) {
        drawFallbackShip(e.x, e.y, w, h, '#ffffff', true);
      } else if (sprite.complete && sprite.naturalWidth) {
        ctx.save();
        ctx.translate(e.x + w / 2, e.y + h / 2);
        ctx.rotate(Math.PI);
        const sw = sprite.naturalWidth;
        const sh = sprite.naturalHeight;
        ctx.drawImage(
          sprite,
          sw * 0.516,
          sh * 0.085,
          sw * 0.47,
          sh * 0.79,
          -w / 2,
          -h / 2,
          w,
          h,
        );
        // Tint overlay per enemy class
        if (e.type === 'tank' || e.type === 'shooter' || e.type === 'zigzag') {
          ctx.globalCompositeOperation = 'source-atop';
          ctx.fillStyle =
            e.type === 'tank'
              ? 'rgba(239, 68, 68, 0.35)'
              : e.type === 'shooter'
                ? 'rgba(168, 85, 247, 0.35)'
                : 'rgba(250, 204, 21, 0.25)';
          ctx.fillRect(-w / 2, -h / 2, w, h);
        }
        ctx.restore();
      } else {
        const col =
          e.type === 'tank'
            ? '#ef4444'
            : e.type === 'shooter'
              ? '#c084fc'
              : e.type === 'zigzag'
                ? '#facc15'
                : '#f97316';
        drawFallbackShip(e.x, e.y, w, h, col, true);
      }

      // Small HP bar for multi-HP enemies
      if ((e.maxHp ?? 1) > 1 && (e.hp ?? 1) < (e.maxHp ?? 1)) {
        const ratio = Math.max(0, (e.hp ?? 0) / (e.maxHp ?? 1));
        ctx.fillStyle = 'rgba(15,23,42,0.75)';
        ctx.fillRect(e.x, e.y - 7, w, 4);
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(e.x, e.y - 7, w * ratio, 4);
      }
    };

    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      const rawDtMs = Math.min(50, Math.max(0, time - last));
      last = time;
      const dtMs = consumeHitStop(hitStopRef.current, rawDtMs);
      const dt = dtMs / (1000 / 60);
      const dtSec = dtMs / 1000;
      const w = worldRef.current;

      if (!pausedRef.current) {
        if (w.bannerTimer > 0) w.bannerTimer = Math.max(0, w.bannerTimer - rawDtMs / 1000);
        if (w.hitFlashEdge > 0) w.hitFlashEdge = Math.max(0, w.hitFlashEdge - rawDtMs / 280);
        if (w.muzzleFlash > 0) w.muzzleFlash = Math.max(0, w.muzzleFlash - dt);

        if (statusRef.current === 'playing' && dt > 0) {
          w.elapsed += dtSec;
          if (w.invulnerableFrames > 0)
            w.invulnerableFrames = Math.max(0, w.invulnerableFrames - dt);
          if (w.spreadMs > 0) w.spreadMs = Math.max(0, w.spreadMs - dtMs);
          if (w.rapidMs > 0) w.rapidMs = Math.max(0, w.rapidMs - dtMs);

          const moveSpeed = SHOOTER.playerSpeed * 1.15;
          if (keys.current.left) {
            w.playerX = Math.max(0, w.playerX - moveSpeed * dt);
          }
          if (keys.current.right) {
            w.playerX = Math.min(
              SHOOTER.w - SHOOTER.playerW,
              w.playerX + moveSpeed * dt,
            );
          }

          // Wave check & Boss spawn every 4 waves
          const nextWave = Math.floor(w.score / 180) + 1;
          if (nextWave > w.wave) {
            w.wave = nextWave;
            w.bannerText =
              locale === 'zh' ? `第 ${w.wave} 波` : `WAVE ${w.wave}`;
            w.bannerTimer = 1.4;
            playArcadeSfx('levelUp', { intensity: 0.7 });
            if (w.wave % 4 === 0 && w.wave > w.lastBossWave) {
              w.lastBossWave = w.wave;
              const bossHp = 18 + w.wave * 4;
              w.enemies.push({
                x: (SHOOTER.w - BOSS_W) / 2,
                y: -BOSS_H,
                type: 'boss',
                hp: bossHp,
                maxHp: bossHp,
                vx: 1.8,
                fireTimer: 55,
                phase: 0,
                hitFlash: 0,
              });
              w.bannerText =
                locale === 'zh' ? '⚠ 首领来袭！' : '⚠ BOSS APPROACHING!';
              w.bannerTimer = 2.0;
            }
          }

          // Player shooting
          if (keys.current.fire && w.fireCooldown <= 0) {
            const cx = w.playerX + SHOOTER.playerW / 2 - SHOOTER.bulletW / 2;
            const py = playerY();
            if (w.spreadMs > 0) {
              w.bullets.push(
                { x: cx, y: py, vx: 0, vy: -11 },
                { x: cx - 6, y: py + 4, vx: -2.2, vy: -10.5 },
                { x: cx + 6, y: py + 4, vx: 2.2, vy: -10.5 },
              );
            } else {
              w.bullets.push({ x: cx, y: py, vx: 0, vy: -11 });
            }
            w.fireCooldown = w.rapidMs > 0 ? 4.5 : SHOOTER.fireCooldownFrames;
            w.muzzleFlash = 3;
            playArcadeSfx('shoot', { pitch: w.spreadMs > 0 ? 2 : 0, intensity: 0.45 });
          }
          if (w.fireCooldown > 0) w.fireCooldown = Math.max(0, w.fireCooldown - dt);

          // Spawn enemies
          const spawnInterval = Math.max(
            24,
            (difficulty === 'easy' ? 115 : difficulty === 'hard' ? 46 : 78) -
              (w.wave - 1) * 4,
          );
          w.spawnCounter += dt;
          if (w.spawnCounter >= spawnInterval) {
            w.spawnCounter -= spawnInterval;
            spawnEnemy(w);
          }

          // Move bullets
          for (let i = w.bullets.length - 1; i >= 0; i--) {
            const b = w.bullets[i];
            b.x += (b.vx ?? 0) * dt;
            b.y += (b.vy ?? SHOOTER.bulletSpeed) * dt;
            if (b.y < -20 || b.y > SHOOTER.h + 20 || b.x < -20 || b.x > SHOOTER.w + 20) {
              w.bullets.splice(i, 1);
            }
          }

          // Move enemies & enemy firing
          const baseSpd =
            SHOOTER.enemySpeed *
            (difficulty === 'easy' ? 0.78 : difficulty === 'hard' ? 1.32 : 1) *
            (1 + Math.min(w.wave - 1, 10) * 0.06);
          for (let i = w.enemies.length - 1; i >= 0; i--) {
            const e = w.enemies[i];
            if ((e.hitFlash ?? 0) > 0) e.hitFlash = Math.max(0, (e.hitFlash ?? 0) - dt);

            if (e.type === 'boss') {
              if (e.y < 42) e.y += 1.4 * dt;
              else {
                e.x += (e.vx ?? 1.8) * dt;
                if (e.x <= 10 || e.x + BOSS_W >= SHOOTER.w - 10) {
                  e.vx = -(e.vx ?? 1.8);
                }
              }
              e.fireTimer = (e.fireTimer ?? 60) - dt;
              if (e.fireTimer <= 0) {
                e.fireTimer = difficulty === 'hard' ? 38 : 54;
                const bx = e.x + BOSS_W / 2;
                const by = e.y + BOSS_H;
                for (const vx of [-2.4, -1.1, 0, 1.1, 2.4]) {
                  w.bullets.push({ x: bx, y: by, vx, vy: 4.1, enemy: true });
                }
              }
            } else {
              const spdMul = e.type === 'tank' ? 0.65 : e.type === 'zigzag' ? 1.05 : 1;
              e.y += baseSpd * spdMul * dt;
              if (e.type === 'zigzag') {
                e.phase = (e.phase ?? 0) + dt * 0.09;
                e.x = Math.max(
                  0,
                  Math.min(
                    SHOOTER.w - SHOOTER.enemyW,
                    e.x + Math.sin(e.phase) * 2.2 * dt,
                  ),
                );
              }
              if (e.type === 'shooter') {
                e.fireTimer = (e.fireTimer ?? 70) - dt;
                if (e.fireTimer <= 0 && e.y > 0 && e.y < SHOOTER.h * 0.65) {
                  e.fireTimer = difficulty === 'hard' ? 68 : 96;
                  const dx = w.playerX + SHOOTER.playerW / 2 - (e.x + SHOOTER.enemyW / 2);
                  const dy = playerY() - e.y;
                  const dist = Math.max(1, Math.hypot(dx, dy));
                  w.bullets.push({
                    x: e.x + SHOOTER.enemyW / 2,
                    y: e.y + SHOOTER.enemyH,
                    vx: (dx / dist) * 3.8,
                    vy: (dy / dist) * 3.8,
                    enemy: true,
                  });
                }
              }
            }

            // Bullet hit enemy
            const { w: ew, h: eh } = enemySize(e);
            let destroyed = false;
            for (let bi = w.bullets.length - 1; bi >= 0; bi--) {
              const b = w.bullets[bi];
              if (b.enemy) continue;
              if (aabbOverlap(b.x, b.y, SHOOTER.bulletW, SHOOTER.bulletH, e.x, e.y, ew, eh)) {
                w.bullets.splice(bi, 1);
                e.hp = (e.hp ?? 1) - 1;
                e.hitFlash = 4;
                if (e.hp <= 0) {
                  destroyed = true;
                  const pts =
                    e.type === 'boss' ? 250 : e.type === 'tank' ? 40 : e.type === 'shooter' ? 25 : 10;
                  w.score += pts;
                  w.kills += 1;
                  playArcadeSfx('explode', {
                    intensity: e.type === 'boss' ? 1.2 : 0.65,
                  });
                  if (e.type === 'boss') {
                    triggerHitStop(hitStopRef.current, 100);
                    triggerShake(shakeRef.current, 11, 420);
                    vibrate([60, 40, 80]);
                    maybeDropPickup(w, e.x + ew / 2, e.y + eh / 2, true);
                  } else {
                    if (e.type === 'tank') triggerShake(shakeRef.current, 4, 150);
                    maybeDropPickup(w, e.x + ew / 2, e.y + eh / 2);
                  }
                  emitParticles(particlesRef.current, {
                    x: e.x + ew / 2,
                    y: e.y + eh / 2,
                    count: e.type === 'boss' ? 44 : e.type === 'tank' ? 20 : 12,
                    color: ['#facc15', '#fb923c', '#ef4444', '#fff5d6'],
                    speedMin: 45,
                    speedMax: e.type === 'boss' ? 260 : 155,
                    gravity: 40,
                  });
                  emitPopup(popupsRef.current, {
                    x: e.x + ew / 2,
                    y: e.y + eh / 2,
                    text: `+${pts}`,
                    color: e.type === 'boss' ? '#fde047' : '#fcd34d',
                    size: e.type === 'boss' ? 20 : 13,
                  });
                  break;
                } else {
                  playArcadeSfx('hit', { pitch: 3, intensity: 0.45 });
                  emitParticles(particlesRef.current, {
                    x: b.x,
                    y: b.y,
                    count: 4,
                    color: '#fef3c7',
                    shape: 'spark',
                    speedMin: 40,
                    speedMax: 120,
                  });
                }
              }
            }

            if (destroyed) {
              w.enemies.splice(i, 1);
              continue;
            }

            // Player collision or escaped
            if (
              aabbOverlap(
                e.x,
                e.y,
                ew,
                eh,
                w.playerX + 4,
                playerY() + 4,
                SHOOTER.playerW - 8,
                SHOOTER.playerH - 8,
              )
            ) {
              damagePlayer(w);
              if (e.type !== 'boss') w.enemies.splice(i, 1);
              continue;
            }
            if (e.type !== 'boss' && e.y > SHOOTER.h + 10) {
              w.enemies.splice(i, 1);
            }
          }

          // Enemy bullets hit player
          for (let bi = w.bullets.length - 1; bi >= 0; bi--) {
            const b = w.bullets[bi];
            if (!b.enemy) continue;
            if (
              aabbOverlap(
                b.x - 3,
                b.y - 3,
                6,
                6,
                w.playerX + 6,
                playerY() + 6,
                SHOOTER.playerW - 12,
                SHOOTER.playerH - 12,
              )
            ) {
              w.bullets.splice(bi, 1);
              damagePlayer(w);
            }
          }

          // Pickups
          for (let i = w.pickups.length - 1; i >= 0; i--) {
            const p = w.pickups[i];
            p.y += 2.1 * dt;
            if (
              aabbOverlap(
                p.x - 12,
                p.y - 12,
                24,
                24,
                w.playerX,
                playerY(),
                SHOOTER.playerW,
                SHOOTER.playerH,
              )
            ) {
              playArcadeSfx('pickup');
              vibrate(18);
              emitPopup(popupsRef.current, {
                x: p.x,
                y: p.y - 10,
                text:
                  p.type === 'spread'
                    ? 'SPREAD'
                    : p.type === 'rapid'
                      ? 'RAPID'
                      : p.type === 'shield'
                        ? '+SHIELD'
                        : 'EMP!',
                color: PICKUP_COLOR[p.type].color,
                size: 14,
              });
              if (p.type === 'spread') w.spreadMs = 10000;
              if (p.type === 'rapid') w.rapidMs = 10000;
              if (p.type === 'shield') w.shields = Math.min(5, w.shields + 1);
              if (p.type === 'bomb') {
                w.bullets = w.bullets.filter((b) => !b.enemy);
                for (const e of w.enemies) {
                  e.hp = (e.hp ?? 1) - 4;
                  e.hitFlash = 6;
                }
                w.enemies = w.enemies.filter((e) => {
                  if ((e.hp ?? 1) <= 0) {
                    w.score += 15;
                    w.kills += 1;
                    emitParticles(particlesRef.current, {
                      x: e.x + 16,
                      y: e.y + 18,
                      count: 14,
                      color: ['#f472b6', '#fde68a'],
                    });
                    return false;
                  }
                  return true;
                });
                triggerShake(shakeRef.current, 8, 280);
              }
              w.pickups.splice(i, 1);
            } else if (p.y > SHOOTER.h + 24) {
              w.pickups.splice(i, 1);
            }
          }
        }

        stepParticles(particlesRef.current, rawDtMs / 1000);
        stepPopups(popupsRef.current, rawDtMs / 1000);
      }

      // Sync HUD when changed
      const boss = w.enemies.find((e) => e.type === 'boss');
      const nextHud = {
        score: w.score,
        shields: w.shields,
        seconds: Math.floor(w.elapsed),
        wave: w.wave,
        kills: w.kills,
        weaponLevel: 1 + (w.spreadMs > 0 ? 1 : 0) + (w.rapidMs > 0 ? 1 : 0),
        bossHp: boss?.hp ?? 0,
        bossMaxHp: boss?.maxHp ?? 0,
      };
      const fp = `${nextHud.score}:${nextHud.shields}:${nextHud.seconds}:${nextHud.wave}:${nextHud.weaponLevel}:${nextHud.bossHp}`;
      if (fp !== lastHud) {
        lastHud = fp;
        setHud(nextHud);
      }

      // Render
      const off = stepShake(shakeRef.current, rawDtMs);
      ctx.save();
      ctx.translate(off.x, off.y);

      // Deep cosmic nebula backdrop + 3-layer parallax starfield
      const spaceGrad = ctx.createLinearGradient(0, 0, 0, SHOOTER.h);
      spaceGrad.addColorStop(0, '#07121b');
      spaceGrad.addColorStop(0.5, '#0d2230');
      spaceGrad.addColorStop(1, '#091822');
      ctx.fillStyle = spaceGrad;
      ctx.fillRect(0, 0, SHOOTER.w, SHOOTER.h);

      const nebula1 = ctx.createRadialGradient(90, 140, 10, 90, 140, 170);
      nebula1.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
      nebula1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = nebula1;
      ctx.fillRect(0, 0, SHOOTER.w, SHOOTER.h);

      const nebula2 = ctx.createRadialGradient(320, 390, 10, 320, 390, 190);
      nebula2.addColorStop(0, 'rgba(200, 85, 66, 0.12)');
      nebula2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = nebula2;
      ctx.fillRect(0, 0, SHOOTER.w, SHOOTER.h);

      for (let i = 0; i < 72; i++) {
        const layer = (i % 3) + 1;
        const x = (i * 97 + 31) % SHOOTER.w;
        const spd = layer * 18;
        const y =
          (i * 71 + (isMotionReduced() ? 0 : w.elapsed * spd)) % SHOOTER.h;
        ctx.fillStyle =
          layer === 3 ? '#f0d88b' : layer === 2 ? '#8bb3be' : '#3d5a68';
        const sz = layer === 3 ? 2.2 : layer === 2 ? 1.5 : 1;
        ctx.fillRect(x, y, sz, layer === 3 ? sz * 2.2 : sz);
      }

      // Active weapon timer badges inside stage
      let buffX = 12;
      if (w.spreadMs > 0) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        ctx.roundRect(buffX, 32, 74, 20, 6);
        ctx.fill();
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(buffX + 4, 48, 66 * (w.spreadMs / 10000), 2.5);
        ctx.font = '700 10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SPREAD', buffX + 7, 43);
        buffX += 82;
      }
      if (w.rapidMs > 0) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        ctx.roundRect(buffX, 32, 68, 20, 6);
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(buffX + 4, 48, 60 * (w.rapidMs / 10000), 2.5);
        ctx.font = '700 10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('RAPID', buffX + 7, 43);
      }

      // Pickups
      for (const p of w.pickups) {
        const meta = PICKUP_COLOR[p.type];
        ctx.save();
        ctx.fillStyle = meta.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.label, p.x, p.y + 0.5);
        ctx.restore();
      }

      // Player ship
      const blinking =
        w.invulnerableFrames > 0 &&
        !isMotionReduced() &&
        Math.floor(time / 85) % 2 === 0;
      if (!blinking) {
        const px = w.playerX;
        const py = playerY();
        // Engine glow
        ctx.fillStyle = 'rgba(56, 189, 248, 0.7)';
        ctx.beginPath();
        ctx.moveTo(px + SHOOTER.playerW / 2 - 5, py + SHOOTER.playerH - 2);
        ctx.lineTo(
          px + SHOOTER.playerW / 2,
          py + SHOOTER.playerH + 8 + Math.random() * 5,
        );
        ctx.lineTo(px + SHOOTER.playerW / 2 + 5, py + SHOOTER.playerH - 2);
        ctx.fill();

        if (sprite.complete && sprite.naturalWidth) {
          const sw = sprite.naturalWidth;
          const sh = sprite.naturalHeight;
          ctx.drawImage(
            sprite,
            sw * 0.014,
            sh * 0.085,
            sw * 0.51,
            sh * 0.79,
            px,
            py,
            SHOOTER.playerW,
            SHOOTER.playerH,
          );
        } else {
          drawFallbackShip(px, py, SHOOTER.playerW, SHOOTER.playerH, '#74b8a6', false);
        }

        if (w.muzzleFlash > 0) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.beginPath();
          ctx.arc(px + SHOOTER.playerW / 2, py - 2, 6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Glowing Plasma Bullets
      ctx.save();
      for (const b of w.bullets) {
        if (b.enemy) {
          ctx.shadowBlur = 10;
          ctx.shadowColor = '#fb7185';
          ctx.fillStyle = '#fb7185';
          ctx.beginPath();
          ctx.arc(b.x, b.y, 4.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#fff1f2';
          ctx.beginPath();
          ctx.arc(b.x, b.y, 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.shadowBlur = 10;
          ctx.shadowColor = w.spreadMs > 0 ? '#fde047' : '#38bdf8';
          ctx.fillStyle = w.spreadMs > 0 ? '#fde047' : '#bae6fd';
          ctx.beginPath();
          ctx.roundRect(b.x, b.y, SHOOTER.bulletW, SHOOTER.bulletH + 2, 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
      ctx.restore();

      for (const e of w.enemies) drawEnemy(e);

      // Boss HP bar
      if (boss && (boss.maxHp ?? 0) > 0) {
        const bw = SHOOTER.w - 48;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.fillRect(24, 14, bw, 10);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(24, 14, bw * Math.max(0, (boss.hp ?? 0) / boss.maxHp!), 10);
        ctx.strokeStyle = '#fda4af';
        ctx.lineWidth = 1;
        ctx.strokeRect(24, 14, bw, 10);
      }

      drawParticles(ctx, particlesRef.current);
      drawPopups(ctx, popupsRef.current);

      // Red edge flash on hit
      if (w.hitFlashEdge > 0) {
        ctx.strokeStyle = `rgba(244, 63, 94, ${w.hitFlashEdge * 0.75})`;
        ctx.lineWidth = 18;
        ctx.strokeRect(0, 0, SHOOTER.w, SHOOTER.h);
      }

      if (w.bannerTimer > 0 && w.bannerText) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, w.bannerTimer);
        ctx.fillStyle = w.bannerText.includes('BOSS') || w.bannerText.includes('首领')
          ? '#fda4af'
          : '#f5f3eb';
        ctx.font = '700 26px "Noto Serif SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.bannerText, SHOOTER.w / 2, SHOOTER.h / 2 - 40);
        ctx.restore();
      }

      ctx.restore();
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      sprite.onload = null;
    };
  }, [difficulty, locale]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (blocksArcadeShortcut(event)) return;
      if (pausedRef.current || statusRef.current === 'over') return;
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
        keys.current.fire = true;
        start();
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'ArrowLeft' || event.code === 'KeyA')
        keys.current.left = false;
      if (event.code === 'ArrowRight' || event.code === 'KeyD')
        keys.current.right = false;
      if (event.code === 'Space') keys.current.fire = false;
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
    };
  }, [start]);

  useEffect(() => {
    if (paused) {
      keys.current = { left: false, right: false, fire: false };
      dragRef.current = null;
    }
  }, [paused]);

  useEffect(() => {
    if (status === 'over') {
      finishRef.current('lose', worldRef.current.score, {
        kills: worldRef.current.kills,
        wave: worldRef.current.wave,
        survivalSeconds: worldRef.current.elapsed,
      });
    }
  }, [status]);

  useArcadeSnapshot(() => ({
    ...worldRef.current,
    status,
  }));

  const setDirection = (direction: Direction, active: boolean) => {
    if (direction === 'LEFT') keys.current.left = active;
    if (direction === 'RIGHT') keys.current.right = active;
  };

  return (
    <GameShell
      autoStart={false}
      title={t('game.shooter.name')}
      subtitle={t('game.shooter.description')}
      status={
        <>
          <StatPill label={t('arcade.score')} value={hud.score} />
          <StatPill
            label={t('arcade.shooterShield')}
            value={`${hud.shields}`}
            tone={hud.shields <= 1 ? 'danger' : 'default'}
          />
          <StatPill label={t('arcade.wave')} value={hud.wave} />
        </>
      }
      toolbar={
        <Button variant="outline" size="sm" onClick={arcade.restart}>
          {t('common.restart')}
        </Button>
      }
    >
      <GameProgress
        label={`${t('arcade.wave')} ${hud.wave}`}
        current={hud.score % 180}
        target={180}
        value={`${hud.kills} ${locale === 'zh' ? '击坠' : 'kills'}`}
        feedback={`${t('arcade.survival')} ${hud.seconds}s`}
      />
      <div className="arcade-canvas-frame" style={{ width: 'min(100%, 60dvh, 540px)' }}>
        <canvas
          ref={canvasRef}
          width={SHOOTER.w}
          height={SHOOTER.h}
          style={{ width: '100%' }}
          aria-label={t('game.shooter.name')}
          onPointerDown={(event) => {
            if (pausedRef.current || statusRef.current !== 'playing') return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            // Relative drag keeps the ship visible above the player's finger!
            dragRef.current = {
              id: event.pointerId,
              startX: event.clientX,
              shipX: worldRef.current.playerX,
            };
            keys.current.fire = true;
          }}
          onPointerMove={(event) => {
            if (dragRef.current?.id === event.pointerId && !pausedRef.current) {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (!rect) return;
              const dx = ((event.clientX - dragRef.current.startX) * SHOOTER.w) / rect.width;
              worldRef.current.playerX = Math.max(
                0,
                Math.min(
                  SHOOTER.w - SHOOTER.playerW,
                  dragRef.current.shipX + dx,
                ),
              );
            }
          }}
          onPointerUp={() => {
            dragRef.current = null;
            keys.current.fire = false;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            keys.current.fire = false;
          }}
          onLostPointerCapture={() => {
            dragRef.current = null;
            keys.current.fire = false;
          }}
        />
        {status === 'idle' && (
          <GameReadyOverlay
            title={t('game.shooter.name')}
            description={t('arcade.shooterReady')}
            onStart={start}
          />
        )}
        <GameResultOverlay
          open={status === 'over'}
          delayMs={720}
          tone="lose"
          title={t('2048.gameOver')}
          description={`${hud.score} ${t('arcade.unit.points')} · ${t('arcade.wave')} ${hud.wave}`}
          onRestart={arcade.restart}
        />
      </div>
      <p className="arcade-session-note">
        {locale === 'zh'
          ? 'S 散射 · R 速射 · + 护盾 · B 清屏炸弹'
          : 'S Spread · R Rapid · + Shield · B EMP Bomb'}
      </p>
      <VirtualController
        horizontalOnly
        actions={['A']}
        actionLabels={{ A: t('arcade.fire') }}
        onDirection={(direction) => setDirection(direction, true)}
        onDirectionEnd={(direction) => setDirection(direction, false)}
        onAction={() => {
          keys.current.fire = true;
          start();
        }}
        onActionEnd={() => {
          keys.current.fire = false;
        }}
      />
    </GameShell>
  );
};
export default GameShooter;
