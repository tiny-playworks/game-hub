import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ActionType,
  type Direction,
  VirtualController,
} from '@/components/common/VirtualController';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { GameProgress } from '@/components/game/GameProgress';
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
  stepParticles,
  stepPopups,
  stepShake,
  triggerHitStop,
  triggerShake,
  vibrate,
} from '@/lib/juice';
import {
  bulletHitsTank,
  cloneMap,
  countRemainingEnemies,
  createEnemyTank,
  createPlayerTank,
  DIR_DXY,
  type EnemyTankKind,
  fireBullet,
  isOffsetBlocked,
  snapTankToGrid,
  stepBullet,
  TANK,
  TANK_STAGES,
  type TankBullet,
  type TankDir,
  type TankEntity,
  tanksOverlap,
} from '@/lib/tank';

const { tile: TILE, cols: COLS, rows: ROWS, w: W, h: H, tankW: TANK_W, tankH: TANK_H } = TANK;

type TankPowerUpKind = 'helmet' | 'shovel' | 'bomb' | 'star';
interface TankPowerUp {
  x: number;
  y: number;
  kind: TankPowerUpKind;
  life: number;
}
const POWERUP_COLORS: Record<TankPowerUpKind, { color: string; label: string }> = {
  helmet: { color: '#38bdf8', label: 'H' },
  shovel: { color: '#fbbf24', label: 'S' },
  bomb: { color: '#fb7185', label: 'B' },
  star: { color: '#a3e635', label: '★' },
};

const BASE_WALL_CELLS: Array<[number, number]> = [
  [11, 5],
  [11, 6],
  [11, 7],
  [12, 5],
  [12, 7],
];

const GameTank = () => {
  const { t, locale } = useLocale();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const arcade = useArcade();
  const { difficulty, paused, finish } = arcade;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const baseEnemyCount =
    difficulty === 'easy' ? 4 : difficulty === 'hard' ? 10 : 6;
  const [status, setStatus] = useState<'idle' | 'playing' | 'win' | 'over'>(
    'idle',
  );
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    stage: 1,
    remaining: baseEnemyCount,
  });

  const statusRef = useRef(status);
  statusRef.current = status;
  const finishRef = useRef(finish);
  const arcadeStartRef = useRef(arcade.start);
  finishRef.current = finish;
  arcadeStartRef.current = arcade.start;

  const dirStackRef = useRef<TankDir[]>([]);
  const fireHeldRef = useRef(false);
  const particlesRef = useRef(createParticlePool(220));
  const popupsRef = useRef(createPopupPool(28));
  const shakeRef = useRef(createShakeState());
  const hitStopRef = useRef(createHitStop());
  const nextEnemyIdRef = useRef(1);
  const baseDamagedRef = useRef(false);

  const stateRef = useRef({
    map: cloneMap(TANK_STAGES[0]),
    stage: 1,
    player: createPlayerTank(),
    enemies: [] as TankEntity[],
    bullets: [] as TankBullet[],
    powerUps: [] as TankPowerUp[],
    playerCooldown: 0,
    muzzleFlash: 0,
    lives: 3,
    shieldMs: 2200,
    shovelMs: 0,
    starLevel: 0,
    score: 0,
    defeatedTotal: 0,
    enemySpawnQueue: baseEnemyCount,
    enemySpawnTimer: 60,
    bannerText: '',
    bannerTimer: 0,
  });

  const reset = arcade.restart;

  const syncHud = useCallback(() => {
    const s = stateRef.current;
    setHud({
      score: s.score,
      lives: s.lives,
      stage: s.stage,
      remaining: countRemainingEnemies(s.enemySpawnQueue, s.enemies),
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = syncHiDpiCanvas(canvas, W, H);
    if (!ctx) return;
    const onResize = () => syncHiDpiCanvas(canvas, W, H);
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;

    const respawnPlayer = (s: typeof stateRef.current) => {
      s.player = createPlayerTank();
      s.shieldMs = 2500;
    };

    const hitPlayer = (s: typeof stateRef.current) => {
      if (s.shieldMs > 0) return;
      s.lives -= 1;
      s.starLevel = 0;
      playArcadeSfx('explode', { intensity: 0.9 });
      triggerHitStop(hitStopRef.current, 90);
      triggerShake(shakeRef.current, 10, 320);
      vibrate([60, 40, 80]);
      emitParticles(particlesRef.current, {
        x: s.player.x + TANK_W / 2,
        y: s.player.y + TANK_H / 2,
        count: 26,
        color: ['#22c55e', '#fbbf24', '#fef3c7'],
        speedMin: 45,
        speedMax: 190,
      });
      if (s.lives <= 0) {
        s.lives = 0;
        statusRef.current = 'over';
        setStatus('over');
        playArcadeSfx('lose');
      } else {
        respawnPlayer(s);
      }
      syncHud();
    };

    const advanceOrWin = (s: typeof stateRef.current) => {
      if (s.stage < TANK_STAGES.length) {
        s.stage += 1;
        s.map = cloneMap(TANK_STAGES[s.stage - 1]);
        s.bullets = [];
        s.powerUps = [];
        s.enemySpawnQueue = baseEnemyCount + (s.stage - 1) * 2;
        s.enemySpawnTimer = 50;
        respawnPlayer(s);
        s.bannerText =
          locale === 'zh' ? `第 ${s.stage} 关` : `STAGE ${s.stage}`;
        s.bannerTimer = 1.6;
        playArcadeSfx('levelUp');
        syncHud();
      } else {
        statusRef.current = 'win';
        setStatus('win');
        playArcadeSfx('win');
      }
    };

    const drawTank = (
      tank: TankEntity,
      bodyColor: string,
      shielded = false,
      time = 0,
    ) => {
      ctx.save();
      ctx.translate(tank.x + TANK_W / 2, tank.y + TANK_H / 2);
      const angle =
        tank.dir === 'up'
          ? 0
          : tank.dir === 'down'
            ? Math.PI
            : tank.dir === 'left'
              ? -Math.PI / 2
              : Math.PI / 2;
      ctx.rotate(angle);
      ctx.translate(-TANK_W / 2, -TANK_H / 2);
      // Treads
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 2, 6, TANK_H - 4);
      ctx.fillRect(TANK_W - 6, 2, 6, TANK_H - 4);
      ctx.fillStyle = bodyColor;
      ctx.fillRect(1, 3, 4, TANK_H - 6);
      ctx.fillRect(TANK_W - 5, 3, 4, TANK_H - 6);
      // Hull
      ctx.fillStyle = bodyColor;
      ctx.beginPath();
      ctx.roundRect(5, 5, TANK_W - 10, TANK_H - 8, 3);
      ctx.fill();
      // Cannon barrel
      ctx.fillStyle = '#e5e7c2';
      ctx.fillRect(TANK_W / 2 - 2, -2, 4, TANK_H / 2 + 2);
      // Turret
      ctx.fillStyle = bodyColor;
      ctx.beginPath();
      ctx.arc(TANK_W / 2, TANK_H / 2 + 1, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#10242b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      if (shielded) {
        ctx.save();
        ctx.strokeStyle =
          Math.floor(time / 80) % 2 === 0 ? '#7dd3fc' : '#f8fafc';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          tank.x + TANK_W / 2,
          tank.y + TANK_H / 2,
          TANK_W / 2 + 4,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        ctx.restore();
      }
    };

    const loop = (time: number) => {
      rafId = requestAnimationFrame(loop);
      const rawDelta = Math.min(64, Math.max(0, time - lastTime));
      lastTime = time;
      const delta = consumeHitStop(hitStopRef.current, rawDelta);
      const s = stateRef.current;

      if (!pausedRef.current) {
        if (s.bannerTimer > 0) s.bannerTimer = Math.max(0, s.bannerTimer - rawDelta / 1000);
        if (s.muzzleFlash > 0) s.muzzleFlash = Math.max(0, s.muzzleFlash - rawDelta);
        if (s.shieldMs > 0) s.shieldMs = Math.max(0, s.shieldMs - rawDelta);
        if (s.shovelMs > 0) {
          s.shovelMs = Math.max(0, s.shovelMs - rawDelta);
          if (s.shovelMs === 0) {
            for (const [r, c] of BASE_WALL_CELLS) s.map[r][c] = 1;
          }
        }
        stepParticles(particlesRef.current, rawDelta / 1000);
        stepPopups(popupsRef.current, rawDelta / 1000);
      }

      accumulator =
        pausedRef.current || statusRef.current !== 'playing'
          ? 0
          : Math.min(64, accumulator + delta);

      const stepMs = 1000 / 60;
      while (
        statusRef.current === 'playing' &&
        !pausedRef.current &&
        accumulator >= stepMs
      ) {
        accumulator -= stepMs;

        // Player movement: single active direction (most recently pressed wins) + corner snap!
        const activeDir = dirStackRef.current.at(-1);
        if (activeDir) {
          const snapped = snapTankToGrid(s.player, activeDir);
          const [dx, dy] = DIR_DXY[activeDir];
          const spd = TANK.tankSpeed;
          const nextCandidate: TankEntity = {
            ...snapped,
            dir: activeDir,
            x: snapped.x + dx * spd,
            y: snapped.y + dy * spd,
          };
          const blockedTile = isOffsetBlocked(s.map, snapped, dx * spd, dy * spd);
          const blockedTank = s.enemies.some((e) => tanksOverlap(nextCandidate, e));
          if (!blockedTile && !blockedTank) {
            s.player = nextCandidate;
          } else {
            s.player = { ...s.player, dir: activeDir };
          }
        }

        // Player firing
        if (fireHeldRef.current && s.playerCooldown <= 0) {
          s.bullets.push(
            fireBullet(
              s.player,
              s.starLevel >= 1 ? 7.5 : TANK.bulletSpeed,
              s.starLevel >= 2,
            ),
          );
          s.playerCooldown = s.starLevel >= 1 ? 16 : 24;
          s.muzzleFlash = 90;
          playArcadeSfx('shoot', { pitch: 0, intensity: 0.4 });
        }
        if (s.playerCooldown > 0) s.playerCooldown--;

        // Spawn enemies safely (no overlapping spawns)
        s.enemySpawnTimer++;
        const maxActive = difficulty === 'easy' ? 2 : difficulty === 'hard' ? 4 : 3;
        if (
          s.enemySpawnQueue > 0 &&
          s.enemySpawnTimer >= (difficulty === 'hard' ? 110 : 150) &&
          s.enemies.length < maxActive
        ) {
          const spawnCols = [0, 6, 12];
          for (let attempt = 0; attempt < 3; attempt++) {
            const col = spawnCols[(nextEnemyIdRef.current + attempt) % 3];
            const roll = Math.random();
            let kind: EnemyTankKind = 'normal';
            if (roll > 0.8) kind = 'carrier';
            else if (roll > 0.56 && (difficulty !== 'easy' || s.stage > 1))
              kind = 'armor';
            else if (roll > 0.35) kind = 'fast';
            const candidate = createEnemyTank(col, kind, nextEnemyIdRef.current);
            const occupied =
              tanksOverlap(candidate, s.player) ||
              s.enemies.some((e) => tanksOverlap(candidate, e));
            if (!occupied) {
              nextEnemyIdRef.current += 1;
              s.enemySpawnQueue -= 1;
              s.enemySpawnTimer = 0;
              s.enemies.push(candidate);
              syncHud();
              break;
            }
          }
        }

        // Enemies move & fire (1 bullet limit per enemy, aim base more smartly)
        const baseX = 6 * TILE;
        const baseY = 12 * TILE;
        for (const enemy of s.enemies) {
          enemy.moveCounter++;
          if ((enemy.flash ?? 0) > 0) enemy.flash = (enemy.flash ?? 0) - 1;
          const decisionEvery = difficulty === 'hard' ? 22 : 34;
          if (enemy.moveCounter >= decisionEvery) {
            enemy.moveCounter = 0;
            const allDirs: TankDir[] = ['up', 'down', 'left', 'right'];
            const targetBase = Math.random() < (difficulty === 'hard' ? 0.55 : 0.35);
            const tx = targetBase ? baseX : s.player.x;
            const ty = targetBase ? baseY : s.player.y;
            const preferred: TankDir =
              Math.abs(tx - enemy.x) > Math.abs(ty - enemy.y)
                ? tx > enemy.x
                  ? 'right'
                  : 'left'
                : ty > enemy.y
                  ? 'down'
                  : 'up';
            const tryDir =
              Math.random() < 0.6
                ? preferred
                : allDirs[Math.floor(Math.random() * 4)];
            const snapped = snapTankToGrid(enemy, tryDir);
            const [tdx, tdy] = DIR_DXY[tryDir];
            if (!isOffsetBlocked(s.map, snapped, tdx * 12, tdy * 12)) {
              enemy.x = snapped.x;
              enemy.y = snapped.y;
              enemy.dir = tryDir;
            }
          }
          const eSpd = enemy.kind === 'fast' ? 2.5 : enemy.kind === 'armor' ? 1.45 : 1.8;
          const [dx, dy] = DIR_DXY[enemy.dir];
          const cand: TankEntity = {
            ...enemy,
            x: enemy.x + dx * eSpd,
            y: enemy.y + dy * eSpd,
          };
          const blockedTile = isOffsetBlocked(s.map, enemy, dx * eSpd, dy * eSpd);
          const blockedOther =
            tanksOverlap(cand, s.player) ||
            s.enemies.some((o) => o !== enemy && tanksOverlap(cand, o));
          if (!blockedTile && !blockedOther) {
            enemy.x = cand.x;
            enemy.y = cand.y;
          } else {
            // Turn immediately if stuck
            const allDirs: TankDir[] = ['up', 'down', 'left', 'right'];
            enemy.dir = allDirs[Math.floor(Math.random() * 4)];
          }

          const hasBullet = s.bullets.some((b) => !b.fromPlayer && b.ownerId === enemy.id);
          if (
            !hasBullet &&
            Math.random() < (difficulty === 'easy' ? 0.015 : difficulty === 'hard' ? 0.038 : 0.025)
          ) {
            s.bullets.push(fireBullet(enemy, 5.2));
          }
        }

        // Bullet vs Bullet cancellation
        const removedBullets = new Set<number>();
        for (let i = 0; i < s.bullets.length; i++) {
          if (removedBullets.has(i)) continue;
          for (let j = i + 1; j < s.bullets.length; j++) {
            if (removedBullets.has(j)) continue;
            const a = s.bullets[i];
            const b = s.bullets[j];
            if (a.fromPlayer === b.fromPlayer) continue;
            if (Math.abs(a.x - b.x) < 8 && Math.abs(a.y - b.y) < 8) {
              removedBullets.add(i);
              removedBullets.add(j);
              emitParticles(particlesRef.current, {
                x: (a.x + b.x) / 2,
                y: (a.y + b.y) / 2,
                count: 6,
                color: '#fef08a',
                shape: 'spark',
                speedMin: 30,
                speedMax: 110,
              });
            }
          }
        }

        // Step remaining bullets
        const nextBullets: TankBullet[] = [];
        for (let i = 0; i < s.bullets.length; i++) {
          if (removedBullets.has(i)) continue;
          const b = s.bullets[i];
          const stepped = stepBullet(s.map, b);
          if (stepped.event === 'brick' && stepped.hitCell) {
            emitParticles(particlesRef.current, {
              x: stepped.hitCell.c * TILE + TILE / 2,
              y: stepped.hitCell.r * TILE + TILE / 2,
              count: 8,
              color: ['#b45309', '#d97706'],
              shape: 'square',
              speedMin: 40,
              speedMax: 140,
            });
            playArcadeSfx('hit', { pitch: 1, intensity: 0.4 });
          } else if (stepped.event === 'steel' && stepped.hitCell) {
            playArcadeSfx('hit', { pitch: 5, intensity: 0.4 });
          } else if (stepped.event === 'base') {
            baseDamagedRef.current = true;
            statusRef.current = 'over';
            setStatus('over');
            playArcadeSfx('explode', { intensity: 1.1 });
            triggerShake(shakeRef.current, 12, 420);
            emitParticles(particlesRef.current, {
              x: 6 * TILE + TILE / 2,
              y: 12 * TILE + TILE / 2,
              count: 34,
              color: ['#facc15', '#ef4444', '#fff7ed'],
              speedMin: 40,
              speedMax: 210,
            });
            accumulator = 0;
            continue;
          }
          if (!stepped.bullet) continue;

          const bullet = stepped.bullet;
          if (bullet.fromPlayer) {
            const hit = s.enemies.find((e) => bulletHitsTank(bullet, e));
            if (hit) {
              hit.hp = (hit.hp ?? 1) - 1;
              hit.flash = 6;
              if (hit.hp <= 0) {
                s.enemies = s.enemies.filter((e) => e !== hit);
                s.defeatedTotal += 1;
                const pts =
                  hit.kind === 'armor' ? 200 : hit.kind === 'carrier' ? 150 : 100;
                s.score += pts;
                playArcadeSfx('explode', { intensity: 0.75 });
                triggerShake(shakeRef.current, 5, 180);
                vibrate(25);
                emitParticles(particlesRef.current, {
                  x: hit.x + TANK_W / 2,
                  y: hit.y + TANK_H / 2,
                  count: 20,
                  color: ['#ef4444', '#fbbf24', '#fff5d6'],
                  speedMin: 45,
                  speedMax: 165,
                });
                emitPopup(popupsRef.current, {
                  x: hit.x + TANK_W / 2,
                  y: hit.y + TANK_H / 2,
                  text: `+${pts}`,
                  color: '#fde68a',
                  size: 14,
                });
                if (hit.kind === 'carrier') {
                  const kinds: TankPowerUpKind[] = ['helmet', 'shovel', 'bomb', 'star'];
                  const kind = kinds[Math.floor(Math.random() * kinds.length)];
                  s.powerUps.push({
                    x: Math.max(24, Math.min(W - 24, hit.x + TANK_W / 2)),
                    y: Math.max(24, Math.min(H - 24, hit.y + TANK_H / 2)),
                    kind,
                    life: 12000,
                  });
                }
                syncHud();
              } else {
                playArcadeSfx('hit', { pitch: 3, intensity: 0.55 });
              }
              continue;
            }
          } else if (bulletHitsTank(bullet, s.player)) {
            hitPlayer(s);
            continue;
          }
          nextBullets.push(bullet);
        }
        s.bullets = nextBullets;

        // Power-up pickups
        for (let i = s.powerUps.length - 1; i >= 0; i--) {
          const p = s.powerUps[i];
          p.life -= stepMs;
          if (p.life <= 0) {
            s.powerUps.splice(i, 1);
            continue;
          }
          if (
            Math.abs(s.player.x + TANK_W / 2 - p.x) < 22 &&
            Math.abs(s.player.y + TANK_H / 2 - p.y) < 22
          ) {
            playArcadeSfx('pickup');
            vibrate(20);
            s.score += 100;
            emitPopup(popupsRef.current, {
              x: p.x,
              y: p.y - 10,
              text: POWERUP_COLORS[p.kind].label + '!',
              color: POWERUP_COLORS[p.kind].color,
              size: 16,
            });
            if (p.kind === 'helmet') s.shieldMs = 8000;
            if (p.kind === 'star') s.starLevel = Math.min(2, s.starLevel + 1);
            if (p.kind === 'shovel') {
              s.shovelMs = 12000;
              for (const [r, c] of BASE_WALL_CELLS) s.map[r][c] = 2;
            }
            if (p.kind === 'bomb') {
              for (const e of s.enemies) {
                s.score += 100;
                emitParticles(particlesRef.current, {
                  x: e.x + TANK_W / 2,
                  y: e.y + TANK_H / 2,
                  count: 18,
                  color: ['#fb7185', '#fde68a'],
                });
              }
              s.enemies = [];
              triggerShake(shakeRef.current, 9, 280);
            }
            s.powerUps.splice(i, 1);
            syncHud();
          }
        }

        if (s.enemies.length === 0 && s.enemySpawnQueue <= 0) {
          advanceOrWin(s);
          accumulator = 0;
        }
      }

      // Render
      const off = stepShake(shakeRef.current, rawDelta);
      ctx.save();
      ctx.translate(off.x, off.y);

      ctx.fillStyle = '#141e2a';
      ctx.fillRect(0, 0, W, H);
      // Subtle tactical floor grid
      ctx.strokeStyle = 'rgba(148, 184, 198, 0.045)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= W; i += TILE) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, H);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(W, i);
        ctx.stroke();
      }

      // Terrain (under tanks) with masonry bricks, riveted steel, rippling water, fortress crest
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const v = s.map[r][c];
          const x = c * TILE;
          const y = r * TILE;
          if (v === 1) {
            ctx.fillStyle = '#7c2d12';
            ctx.fillRect(x, y, TILE, TILE);
            const bw = TILE / 2 - 2;
            const bh = TILE / 2 - 2;
            ctx.fillStyle = '#c2571a';
            ctx.fillRect(x + 1, y + 1, bw, bh);
            ctx.fillRect(x + TILE / 2 + 1, y + 1, bw, bh);
            ctx.fillRect(x + 1, y + TILE / 2 + 1, bw, bh);
            ctx.fillRect(x + TILE / 2 + 1, y + TILE / 2 + 1, bw, bh);
            ctx.fillStyle = 'rgba(255, 220, 170, 0.2)';
            ctx.fillRect(x + 1, y + 1, bw, 2);
            ctx.fillRect(x + TILE / 2 + 1, y + 1, bw, 2);
            ctx.fillRect(x + 1, y + TILE / 2 + 1, bw, 2);
            ctx.fillRect(x + TILE / 2 + 1, y + TILE / 2 + 1, bw, 2);
          } else if (v === 2) {
            const sg = ctx.createLinearGradient(x, y, x + TILE, y + TILE);
            sg.addColorStop(0, '#cbd5e1');
            sg.addColorStop(1, '#64748b');
            ctx.fillStyle = sg;
            ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(x + 6, y + 6, TILE - 12, TILE - 12);
            ctx.fillStyle = '#475569';
            for (const [rx, ry] of [
              [x + 4, y + 4],
              [x + TILE - 4, y + 4],
              [x + 4, y + TILE - 4],
              [x + TILE - 4, y + TILE - 4],
            ]) {
              ctx.fillRect(rx - 1, ry - 1, 2, 2);
            }
          } else if (v === 3) {
            ctx.save();
            ctx.shadowBlur = baseDamagedRef.current ? 0 : 14;
            ctx.shadowColor = '#facc15';
            ctx.fillStyle = baseDamagedRef.current ? '#7f1d1d' : '#eab308';
            ctx.beginPath();
            ctx.roundRect(x + 2, y + 2, TILE - 4, TILE - 4, 6);
            ctx.fill();
            ctx.shadowBlur = 0;
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#192432';
            ctx.font = '800 17px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(baseDamagedRef.current ? '✕' : '★', x + TILE / 2, y + TILE / 2 + 1);
            ctx.restore();
          } else if (v === 4) {
            ctx.fillStyle = '#1e40af';
            ctx.fillRect(x, y, TILE, TILE);
            const wave = Math.sin(time / 260 + c + r * 0.5) * 3;
            ctx.strokeStyle = '#93c5fd';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(x + 4, y + 10 + wave);
            ctx.lineTo(x + TILE - 4, y + 10 + wave);
            ctx.moveTo(x + 6, y + 22 - wave);
            ctx.lineTo(x + TILE - 6, y + 22 - wave);
            ctx.stroke();
          }
        }
      }

      // Tanks
      drawTank(s.player, s.starLevel >= 2 ? '#a3e635' : '#22c55e', s.shieldMs > 0, time);
      for (const e of s.enemies) {
        const col =
          (e.flash ?? 0) > 0
            ? '#ffffff'
            : e.kind === 'carrier' && Math.floor(time / 180) % 2 === 0
              ? '#facc15'
              : e.kind === 'armor'
                ? (e.hp ?? 1) >= 3
                  ? '#94a3b8'
                  : (e.hp ?? 1) === 2
                    ? '#fb923c'
                    : '#ef4444'
                : e.kind === 'fast'
                  ? '#f472b6'
                  : '#ef4444';
        drawTank(e, col, false, time);
      }

      // Bullets
      for (const b of s.bullets) {
        ctx.fillStyle = b.fromPlayer ? '#fde047' : '#fda4af';
        ctx.fillRect(b.x, b.y, TANK.bulletSize, TANK.bulletSize);
      }

      // Grass overlay (drawn above tanks for ambush feel)
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (s.map[r][c] !== 5) continue;
          ctx.fillStyle = 'rgba(22, 163, 74, 0.72)';
          ctx.fillRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE - 2);
          ctx.fillStyle = 'rgba(134, 239, 172, 0.45)';
          ctx.fillRect(c * TILE + 5, r * TILE + 6, 5, 10);
          ctx.fillRect(c * TILE + 18, r * TILE + 12, 6, 12);
        }
      }

      // Power-ups
      for (const p of s.powerUps) {
        if (p.life < 2500 && Math.floor(time / 120) % 2 === 0) continue;
        const meta = POWERUP_COLORS[p.kind];
        ctx.fillStyle = meta.color;
        ctx.beginPath();
        ctx.roundRect(p.x - 11, p.y - 11, 22, 22, 5);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.label, p.x, p.y + 0.5);
      }

      drawParticles(ctx, particlesRef.current);
      drawPopups(ctx, popupsRef.current);

      if (s.bannerTimer > 0 && s.bannerText) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, s.bannerTimer);
        ctx.fillStyle = '#f5f3eb';
        ctx.font = '700 30px "Noto Serif SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.bannerText, W / 2, H / 2 - 20);
        ctx.restore();
      }
      ctx.restore();
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [baseEnemyCount, difficulty, locale, syncHud]);

  useEffect(() => {
    const mapKey = (code: string): TankDir | null =>
      code === 'ArrowUp' || code === 'KeyW'
        ? 'up'
        : code === 'ArrowDown' || code === 'KeyS'
          ? 'down'
          : code === 'ArrowLeft' || code === 'KeyA'
            ? 'left'
            : code === 'ArrowRight' || code === 'KeyD'
              ? 'right'
              : null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || arcade.result) return;
      if (blocksArcadeShortcut(e)) return;
      const dir = mapKey(e.code);
      if (dir) {
        e.preventDefault();
        if (!dirStackRef.current.includes(dir)) dirStackRef.current.push(dir);
      } else if (e.code === 'Space') {
        e.preventDefault();
        fireHeldRef.current = true;
        if (statusRef.current === 'idle') {
          statusRef.current = 'playing';
          setStatus('playing');
          arcadeStartRef.current();
        }
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      const dir = mapKey(e.code);
      if (dir) dirStackRef.current = dirStackRef.current.filter((d) => d !== dir);
      if (e.code === 'Space') fireHeldRef.current = false;
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [arcade.result]);

  const start = useCallback(() => {
    if (pausedRef.current || statusRef.current !== 'idle') return;
    statusRef.current = 'playing';
    setStatus('playing');
    stateRef.current.bannerText =
      locale === 'zh' ? '第 1 关' : 'STAGE 1';
    stateRef.current.bannerTimer = 1.2;
    arcadeStartRef.current();
  }, [locale]);

  const setVirtualDirection = useCallback((dir: Direction, active: boolean) => {
    const map: Record<Direction, TankDir> = {
      UP: 'up',
      DOWN: 'down',
      LEFT: 'left',
      RIGHT: 'right',
    };
    const d = map[dir];
    if (active) {
      if (!dirStackRef.current.includes(d)) dirStackRef.current.push(d);
    } else {
      dirStackRef.current = dirStackRef.current.filter((x) => x !== d);
    }
  }, []);

  const setVirtualAction = useCallback(
    (_action: ActionType, active: boolean) => {
      fireHeldRef.current = active;
      if (active) start();
    },
    [start],
  );

  useArcadeSnapshot(() => ({
    ...stateRef.current,
    status,
    remainingEnemies: hud.remaining,
    enemyCount: baseEnemyCount,
    baseDamaged: baseDamagedRef.current,
  }));

  useEffect(() => {
    if (paused) {
      dirStackRef.current = [];
      fireHeldRef.current = false;
    }
  }, [paused]);

  useEffect(() => {
    if (status === 'win' || status === 'over') {
      finishRef.current(status === 'win' ? 'win' : 'lose', stateRef.current.score, {
        baseDamaged: baseDamagedRef.current,
        enemies: baseEnemyCount,
        stage: stateRef.current.stage,
      });
    }
  }, [status, baseEnemyCount]);

  return (
    <GameShell
      autoStart={false}
      title={t('game.tank.name')}
      subtitle={t('game.tank.description')}
      status={
        <>
          <StatPill label={t('arcade.score')} value={hud.score} />
          <StatPill label={t('arcade.enemies')} value={hud.remaining} />
          <StatPill
            label={t('arcade.lives')}
            value={hud.lives}
            tone={hud.lives <= 1 ? 'danger' : 'default'}
          />
          <StatPill
            label={locale === 'zh' ? '关卡' : 'Stage'}
            value={`${hud.stage}/${TANK_STAGES.length}`}
          />
        </>
      }
      toolbar={
        <Button variant="outline" size="sm" onClick={reset}>
          {t('common.restart')}
        </Button>
      }
    >
      <GameProgress
        label={t('arcade.defeated')}
        current={Math.max(0, baseEnemyCount - hud.remaining)}
        target={baseEnemyCount}
      />
      <div className="flex w-full flex-col items-center justify-center">
        <div
          className="arcade-canvas-frame relative"
          style={{ width: 'min(100%, 76dvh, 720px)' }}
        >
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            aria-label={t('game.tank.name')}
            className="block w-full h-auto"
          />
          {status === 'idle' && (
            <GameReadyOverlay
              title={t('game.tank.name')}
              description={t('tank.descriptionPrompt')}
              onStart={start}
            />
          )}
          <GameResultOverlay
            open={status === 'over' || status === 'win'}
            delayMs={720}
            tone={status === 'win' ? 'win' : 'lose'}
            title={status === 'win' ? t('common.youWin') : t('common.youLose')}
            description={`${hud.score} ${t('arcade.unit.points')}`}
            onRestart={reset}
          />
        </div>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {t('tank.footerControls')}
        </p>
        <VirtualController
          tone="dark"
          actions={['A']}
          actionLabels={{ A: t('arcade.fire') }}
          onDirection={(dir) => setVirtualDirection(dir, true)}
          onDirectionEnd={(dir) => setVirtualDirection(dir, false)}
          onAction={(action) => setVirtualAction(action, true)}
          onActionEnd={(action) => setVirtualAction(action, false)}
        />
      </div>
    </GameShell>
  );
};

export default GameTank;
