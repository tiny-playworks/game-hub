import { useCallback, useEffect, useRef, useState } from 'react';
import { VirtualController } from '@/components/common/VirtualController';
import { GameProgress } from '@/components/game/GameProgress';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { useSwipeControls } from '@/hooks/useSwipeControls';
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
  canSetDir,
  placeFood as placeFoodLogic,
  SNAKE_STAGES,
  type SnakeCell,
  type SnakeDir,
  type SnakeFood,
  type SnakeFoodType,
  stepSnake,
} from '@/lib/snake';
import { cn } from '@/lib/utils';
import './snake.css';

const W = 480;
const H = 480;
const CELL = 24;
const COLS = W / CELL;
const ROWS = H / CELL;

const FOOD_COLOR: Record<SnakeFoodType, string> = {
  normal: '#ef5b4f',
  golden: '#facc15',
  slow: '#38bdf8',
  shrink: '#c084fc',
  ghost: '#34d399',
};

function createGridCache(obstacles: SnakeCell[]): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const g = off.getContext('2d');
  if (!g) return null;

  g.fillStyle = '#11292f';
  g.fillRect(0, 0, W, H);

  // Subtle alternating checker tile tint
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if ((r + c) % 2 === 0) {
        g.fillStyle = 'rgba(171, 202, 185, 0.025)';
        g.fillRect(c * CELL, r * CELL, CELL, CELL);
      }
    }
  }

  g.strokeStyle = 'rgba(171, 202, 185, 0.06)';
  g.lineWidth = 1;
  for (let i = 0; i <= W; i += CELL) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, H);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(W, i);
    g.stroke();
  }

  // Obstacles
  for (const o of obstacles) {
    const x = o.x * CELL;
    const y = o.y * CELL;
    g.fillStyle = '#334e54';
    g.beginPath();
    g.roundRect(x + 2, y + 2, CELL - 4, CELL - 4, 5);
    g.fill();
    g.strokeStyle = '#607f82';
    g.lineWidth = 1.5;
    g.stroke();
  }
  return off;
}

const GameSnake = () => {
  const { t, locale } = useLocale();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const arcade = useArcade();
  const { difficulty, paused, finish } = arcade;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [score, setScore] = useState(0);
  const [length, setLength] = useState(3);
  const [combo, setCombo] = useState(0);
  const [wrapOption, setWrapOption] = useState(false);
  const [stageIdx, setStageIdx] = useState(() =>
    difficulty === 'hard' ? 2 : difficulty === 'normal' ? 1 : 0,
  );
  const [status, setStatus] = useState<'idle' | 'playing' | 'over' | 'win'>(
    'idle',
  );

  const statusRef = useRef(status);
  const scoreRef = useRef(score);
  const comboRef = useRef(combo);
  const wrapRef = useRef(wrapOption);
  const stageIdxRef = useRef(stageIdx);
  const finishRef = useRef(finish);
  const arcadeStartRef = useRef(arcade.start);

  statusRef.current = status;
  scoreRef.current = score;
  comboRef.current = combo;
  wrapRef.current = wrapOption;
  stageIdxRef.current = stageIdx;
  finishRef.current = finish;
  arcadeStartRef.current = arcade.start;

  const turns = useRef<SnakeDir[]>([]);
  const gridCacheRef = useRef<HTMLCanvasElement | null>(null);
  const shakeRef = useRef(createShakeState());
  const hitStopRef = useRef(createHitStop());
  const particlesRef = useRef(createParticlePool(180));
  const popupsRef = useRef(createPopupPool(24));

  const stateRef = useRef({
    snake: [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ] as SnakeCell[],
    prevSnake: [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ] as SnakeCell[],
    dir: 'right' as SnakeDir,
    nextDir: 'right' as SnakeDir,
    food: { x: 15, y: 10, type: 'normal', timer: 0 } as SnakeFood,
    lastTick: 0,
    lastEatAt: 0,
    eatPulse: 0,
    slowRemainingMs: 0,
    ghostRemainingMs: 0,
    currentSpeed: 150,
    obstacles: SNAKE_STAGES[stageIdx].obstacles,
  });

  const placeFood = useCallback(() => {
    const s = stateRef.current;
    s.food = placeFoodLogic(s.snake, COLS, ROWS, Math.random, {
      obstacles: s.obstacles,
      allowSpecial: true,
    });
  }, []);

  useEffect(() => {
    stateRef.current.obstacles = SNAKE_STAGES[stageIdx].obstacles;
    gridCacheRef.current = createGridCache(SNAKE_STAGES[stageIdx].obstacles);
    if (statusRef.current === 'idle') {
      placeFood();
    }
  }, [stageIdx, placeFood]);

  const reset = arcade.restart;

  const start = useCallback(() => {
    if (pausedRef.current || statusRef.current !== 'idle') return;
    placeFood();
    statusRef.current = 'playing';
    setStatus('playing');
    stateRef.current.lastTick = performance.now();
    arcadeStartRef.current();
  }, [placeFood]);

  // Single persistent rAF loop (reads refs so it never tears down on score/eat!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = syncHiDpiCanvas(canvas, W, H);
    if (!ctx) return;

    const onResize = () => syncHiDpiCanvas(canvas, W, H);
    window.addEventListener('resize', onResize);

    if (!gridCacheRef.current) {
      gridCacheRef.current = createGridCache(stateRef.current.obstacles);
    }

    let reqId = 0;
    let lastTime = performance.now();

    const loop = (timestamp: number) => {
      reqId = requestAnimationFrame(loop);

      const rawDtMs = Math.min(50, Math.max(0, timestamp - lastTime));
      lastTime = timestamp;
      const dtMs = consumeHitStop(hitStopRef.current, rawDtMs);
      const dtSec = dtMs / 1000;
      const state = stateRef.current;
      const playing = statusRef.current === 'playing' && !pausedRef.current;

      if (playing && dtMs > 0) {
        if (state.slowRemainingMs > 0) {
          state.slowRemainingMs = Math.max(0, state.slowRemainingMs - dtMs);
        }
        if (state.ghostRemainingMs > 0) {
          state.ghostRemainingMs = Math.max(0, state.ghostRemainingMs - dtMs);
        }
        if (state.eatPulse > 0) {
          state.eatPulse = Math.max(0, state.eatPulse - dtSec * 4.5);
        }

        // Timed food decay
        if (state.food.type !== 'normal') {
          state.food.timer -= dtMs;
          if (state.food.timer <= 0) placeFood();
        }

        const baseSpeed =
          difficulty === 'easy' ? 200 : difficulty === 'hard' ? 92 : 145;
        const speedFloor = difficulty === 'hard' ? 58 : 72;
        const scaled = Math.max(
          speedFloor,
          baseSpeed - Math.floor(scoreRef.current / 60) * 5,
        );
        state.currentSpeed = state.slowRemainingMs > 0 ? scaled * 1.48 : scaled;

        if (timestamp - state.lastTick >= state.currentSpeed) {
          state.lastTick = timestamp;
          state.prevSnake = state.snake.map((c) => ({ ...c }));
          state.nextDir = turns.current.shift() ?? state.dir;

          const activeWrap = wrapRef.current || state.ghostRemainingMs > 0;
          const result = stepSnake(
            {
              snake: state.snake,
              dir: state.dir,
              nextDir: state.nextDir,
              food: state.food,
              cols: COLS,
              rows: ROWS,
              wrapWalls: activeWrap,
              obstacles: state.obstacles,
            },
            Math.random,
            { allowSpecial: true },
          );

          if (result.kind === 'dead') {
            statusRef.current = 'over';
            setStatus('over');
            playArcadeSfx('explode', { intensity: 0.75 });
            triggerHitStop(hitStopRef.current, 90);
            triggerShake(shakeRef.current, 9, 320);
            vibrate([50, 30, 80]);
            const head = state.snake[0];
            emitParticles(particlesRef.current, {
              x: head.x * CELL + CELL / 2,
              y: head.y * CELL + CELL / 2,
              count: 26,
              color: ['#ef5b4f', '#facc15', '#fff5d6'],
              speedMin: 40,
              speedMax: 180,
              gravity: 140,
            });
            return;
          }

          state.snake = result.state.snake;
          state.dir = result.state.dir;
          state.nextDir = result.state.nextDir;
          state.food = result.state.food;

          if (result.ate) {
            const sinceLast = timestamp - state.lastEatAt;
            const nextCombo =
              state.lastEatAt > 0 && sinceLast < 3600 ? comboRef.current + 1 : 1;
            state.lastEatAt = timestamp;
            comboRef.current = nextCombo;
            setCombo(nextCombo);

            const bonus = nextCombo >= 2 ? (nextCombo - 1) * 5 : 0;
            const gained = result.scoreDelta + bonus;
            scoreRef.current += gained;
            setScore(scoreRef.current);
            setLength(result.state.snake.length);
            state.eatPulse = 1;

            if (result.foodType === 'slow') state.slowRemainingMs = 7000;
            if (result.foodType === 'ghost') state.ghostRemainingMs = 6000;

            const head = result.state.snake[0];
            const px = head.x * CELL + CELL / 2;
            const py = head.y * CELL + CELL / 2;
            const fColor = FOOD_COLOR[result.foodType];

            playArcadeSfx(
              result.foodType === 'normal' ? 'eat' : 'pickup',
              { pitch: Math.min(8, nextCombo - 1) },
            );
            vibrate(result.foodType === 'golden' ? 22 : 10);
            emitParticles(particlesRef.current, {
              x: px,
              y: py,
              count: result.foodType === 'golden' ? 24 : 14,
              color: [fColor, '#fef3c7'],
              speedMin: 45,
              speedMax: 145,
              gravity: 90,
            });
            emitPopup(popupsRef.current, {
              x: px,
              y: py - 8,
              text: nextCombo >= 2 ? `+${gained} ×${nextCombo}` : `+${gained}`,
              color: fColor,
              size: result.foodType === 'golden' ? 16 : 13,
            });
            if (result.foodType === 'golden') {
              triggerShake(shakeRef.current, 4, 150);
            }
            if (result.state.food.x < 0) {
              statusRef.current = 'win';
              setStatus('win');
            }
          }
        }
      }

      if (!pausedRef.current) {
        stepParticles(particlesRef.current, rawDtMs / 1000);
        stepPopups(popupsRef.current, rawDtMs / 1000);
      }

      const offset = stepShake(shakeRef.current, rawDtMs);
      ctx.save();
      ctx.translate(offset.x, offset.y);

      // Cached background grid & obstacles
      if (gridCacheRef.current) {
        ctx.drawImage(gridCacheRef.current, 0, 0);
      } else {
        ctx.fillStyle = '#11292f';
        ctx.fillRect(0, 0, W, H);
      }

      // Active status border glow (ghost / slow)
      if (state.ghostRemainingMs > 0) {
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, W - 4, H - 4);
      } else if (state.slowRemainingMs > 0) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, W - 4, H - 4);
      }

      // Draw Food
      const food = state.food;
      if (food.x >= 0 && food.y >= 0) {
        const fx = food.x * CELL + CELL / 2;
        const fy = food.y * CELL + CELL / 2;
        const color = FOOD_COLOR[food.type];
        const pulse = isMotionReduced()
          ? 0
          : Math.sin(timestamp / (food.type === 'normal' ? 220 : 110)) * 1.6;
        ctx.save();
        ctx.shadowBlur = food.type === 'normal' ? 10 : 16;
        ctx.shadowColor = color;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(fx, fy, CELL / 2 - 3 + pulse, 0, Math.PI * 2);
        ctx.fill();
        // Gloss highlight
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.arc(fx - 3, fy - 3, 2.4, 0, Math.PI * 2);
        ctx.fill();

        if (food.type !== 'normal') {
          const maxTimer = food.type === 'golden' ? 6000 : 8000;
          const pct = Math.max(0, food.timer / maxTimer);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(
            fx,
            fy,
            CELL / 2 + 3,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * pct,
          );
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw smooth interpolated continuous snake body
      const lerpT =
        playing && !isMotionReduced()
          ? Math.max(0, Math.min(1, (timestamp - state.lastTick) / state.currentSpeed))
          : 1;
      const points = state.snake.map((curr, i) => {
        const prev = state.prevSnake[Math.min(i, state.prevSnake.length - 1)] ?? curr;
        // Skip wrapping jump interpolation across opposite edges
        if (Math.abs(curr.x - prev.x) > 1 || Math.abs(curr.y - prev.y) > 1) {
          return { x: curr.x * CELL + CELL / 2, y: curr.y * CELL + CELL / 2 };
        }
        return {
          x: (prev.x + (curr.x - prev.x) * lerpT) * CELL + CELL / 2,
          y: (prev.y + (curr.y - prev.y) * lerpT) * CELL + CELL / 2,
        };
      });

      const ghostAlpha = state.ghostRemainingMs > 0 ? 0.72 : 1;
      ctx.save();
      ctx.globalAlpha = ghostAlpha;
      // Draw connected segments from tail to head so seams never break even on wraps
      for (let i = points.length - 1; i >= 0; i--) {
        const pct = i / Math.max(1, points.length - 1);
        const r = Math.floor(124 - pct * 60);
        const g = Math.floor(204 - pct * 78);
        const b = Math.floor(160 - pct * 48);
        const segColor =
          state.ghostRemainingMs > 0
            ? `rgb(${Math.floor(80 + (1 - pct) * 40)}, ${Math.floor(215 - pct * 55)}, ${Math.floor(175 - pct * 40)})`
            : `rgb(${r}, ${g}, ${b})`;
        const radius =
          (i === 0 ? CELL * 0.48 + state.eatPulse * 2.6 : CELL * (0.44 - pct * 0.1));

        if (i < points.length - 1) {
          const next = points[i + 1];
          if (Math.hypot(points[i].x - next.x, points[i].y - next.y) < CELL * 1.8) {
            ctx.strokeStyle = segColor;
            ctx.lineWidth = radius * 1.9;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(points[i].x, points[i].y);
            ctx.lineTo(next.x, next.y);
            ctx.stroke();
          }
        }
        ctx.fillStyle = segColor;
        ctx.beginPath();
        ctx.arc(points[i].x, points[i].y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Expressive eyes on head
      const headPt = points[0];
      const horizontal = state.dir === 'left' || state.dir === 'right';
      const fwd = state.dir === 'right' || state.dir === 'down' ? 4.5 : -4.5;
      for (const side of [-4.5, 4.5]) {
        const ex = headPt.x + (horizontal ? fwd : side);
        const ey = headPt.y + (horizontal ? side : fwd);
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(ex, ey, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f2329';
        ctx.beginPath();
        ctx.arc(
          ex + (horizontal ? Math.sign(fwd) * 1.1 : 0),
          ey + (horizontal ? 0 : Math.sign(fwd) * 1.1),
          1.6,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.restore();

      drawParticles(ctx, particlesRef.current);
      drawPopups(ctx, popupsRef.current);
      ctx.restore();
    };

    reqId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(reqId);
      window.removeEventListener('resize', onResize);
    };
  }, [difficulty, placeFood]);

  const handleDirection = useCallback(
    (dir: SnakeDir) => {
      if (
        pausedRef.current ||
        arcade.result ||
        (statusRef.current !== 'idle' && statusRef.current !== 'playing')
      )
        return;
      const state = stateRef.current;
      if (statusRef.current === 'idle') start();
      const previous = turns.current.at(-1) ?? state.dir;
      if (
        dir !== previous &&
        canSetDir(previous, dir) &&
        turns.current.length < 2
      )
        turns.current.push(dir);
    },
    [start, arcade.result],
  );

  const swipe = useSwipeControls(handleDirection, true);
  useEffect(() => {
    stateRef.current.lastTick = performance.now();
  }, [paused]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || arcade.result) return;
      switch (e.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          e.preventDefault();
          handleDirection('up');
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          handleDirection('down');
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          handleDirection('left');
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          handleDirection('right');
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDirection, arcade.result]);

  useArcadeSnapshot(() => ({
    status,
    score,
    snake: stateRef.current.snake,
    direction: stateRef.current.dir,
    food: stateRef.current.food,
    grid: [COLS, ROWS],
    stage: stageIdx,
    wrapWalls: wrapOption,
  }));

  useEffect(() => {
    if (status === 'over' || status === 'win') {
      finishRef.current(status === 'win' ? 'win' : 'lose', scoreRef.current);
    }
  }, [status]);

  return (
    <GameShell
      autoStart={false}
      title={t('game.snake.name')}
      subtitle={t('game.snake.description')}
      status={
        <>
          <StatPill label={t('arcade.score')} value={score} />
          <StatPill label={t('arcade.snakeLength')} value={length} />
          {combo >= 2 && (
            <StatPill
              label={t('arcade.combo')}
              value={`×${combo}`}
              tone="active"
            />
          )}
        </>
      }
      toolbar={
        <>
          <Button
            variant={wrapOption ? 'default' : 'outline'}
            size="sm"
            aria-pressed={wrapOption}
            onClick={() => setWrapOption((v) => !v)}
          >
            {locale === 'zh' ? '穿墙模式' : 'Wrap'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={status === 'playing'}
            onClick={() => setStageIdx((i) => (i + 1) % SNAKE_STAGES.length)}
          >
            {locale === 'zh'
              ? `地图：${SNAKE_STAGES[stageIdx].nameZh}`
              : `Map: ${SNAKE_STAGES[stageIdx].nameEn}`}
          </Button>
          <Button variant="outline" size="sm" onClick={reset}>
            {t('common.restart')}
          </Button>
        </>
      }
    >
      <GameProgress
        label={t('arcade.nextTarget')}
        current={score}
        target={(Math.floor(score / 100) + 1) * 100}
      />
      <div className="flex w-full flex-col items-center justify-center">
        <div
          className={cn(
            'responsive-canvas-wrapper snake-canvas-container arcade-canvas-frame',
            status === 'over' && 'game-over border-red-500',
          )}
          {...swipe}
        >
          <canvas ref={canvasRef} width={W} height={H} className="block" />

          <GameResultOverlay
            open={status === 'over' || status === 'win'}
            delayMs={680}
            tone={status === 'win' ? 'win' : 'lose'}
            title={status === 'win' ? t('common.youWin') : t('snake.gameOver')}
            description={String(score) + ' ' + t('arcade.unit.points')}
            onRestart={reset}
          />
          {status === 'idle' && (
            <GameReadyOverlay
              title={t('game.snake.name')}
              description={t('arcade.snakeReady')}
              onStart={start}
            />
          )}
        </div>

        <p className="arcade-session-note">
          {locale === 'zh'
            ? '金果+50 · 蓝冰减速 · 紫果缩短 · 绿灵穿墙'
            : 'Gold +50 · Cyan Slow · Purple Shrink · Green Ghost'}
        </p>
        <VirtualController
          showActions={false}
          onDirection={(d) => handleDirection(d.toLowerCase() as SnakeDir)}
        />
      </div>
    </GameShell>
  );
};

export default GameSnake;
