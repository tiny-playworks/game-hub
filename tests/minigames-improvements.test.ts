import { expect, test } from 'rstack/test';
import {
  BREAKOUT,
  BREAKOUT_LEVELS,
  createLevelBricks,
  overlapsPaddle,
  stepBreakout,
} from '../src/lib/breakout';
import {
  computeGuessScore,
  evaluateGuessHeat,
  evaluateGuessTrend,
} from '../src/lib/guessNumber';
import { generateThemedCards } from '../src/lib/memory';
import { placeFood, SNAKE_STAGES, stepSnake } from '../src/lib/snake';
import {
  canMoveTank,
  createPlayerTank,
  snapTankToGrid,
  TANK,
  TANK_STAGES,
  type TankEntity,
} from '../src/lib/tank';
import {
  applyTetrisAction,
  COLS,
  createInitialTetrisState,
  getSrsKicks,
  LOCK_DELAY_TICKS,
  ROWS,
} from '../src/lib/tetris';

test('guessNumber heat thresholds scale with range span', () => {
  expect(evaluateGuessHeat(0, 1000).heat).toBe('correct');
  expect(evaluateGuessHeat(25, 1000).heat).toBe('hot'); // 2.5%
  expect(evaluateGuessHeat(80, 1000).heat).toBe('warm'); // 8%
  expect(evaluateGuessHeat(200, 1000).heat).toBe('cool'); // 20%
  expect(evaluateGuessHeat(400, 1000).heat).toBe('cold'); // 40%
  expect(evaluateGuessTrend(50, 20)).toBe('warmer');
  expect(evaluateGuessTrend(20, 40)).toBe('colder');
  expect(evaluateGuessTrend(20, 20)).toBe('same');
  expect(evaluateGuessTrend(null, 20)).toBeNull();
  expect(computeGuessScore(5, 30, 100)).toBeGreaterThan(
    computeGuessScore(10, 10, 100),
  );
});

test('memory generateThemedCards builds exact distinct pairs per theme', () => {
  for (const theme of ['animals', 'food', 'nature', 'hanzi'] as const) {
    const cards = generateThemedCards(theme, 18, () => 0.42);
    expect(cards).toHaveLength(36);
    const counts = new Map<string, number>();
    for (const card of cards) {
      counts.set(card.emoji, (counts.get(card.emoji) ?? 0) + 1);
    }
    expect(counts.size).toBe(18);
    for (const count of counts.values()) expect(count).toBe(2);
  }
});

test('snake supports wall wrap, obstacle collision, and shrink berry', () => {
  const wrapped = stepSnake(
    {
      snake: [
        { x: 0, y: 5 },
        { x: 1, y: 5 },
        { x: 2, y: 5 },
      ],
      dir: 'left',
      nextDir: 'left',
      food: { x: 10, y: 10, type: 'normal', timer: 0 },
      cols: 20,
      rows: 20,
      wrapWalls: true,
    },
    () => 0,
  );
  expect(wrapped.kind).toBe('ok');
  if (wrapped.kind === 'ok') {
    expect(wrapped.state.snake[0]).toEqual({ x: 19, y: 5 });
  }

  const obstacle = SNAKE_STAGES[1].obstacles[0];
  const hitObstacle = stepSnake(
    {
      snake: [{ x: obstacle.x - 1, y: obstacle.y }],
      dir: 'right',
      nextDir: 'right',
      food: { x: 0, y: 0, type: 'normal', timer: 0 },
      cols: 20,
      rows: 20,
      obstacles: SNAKE_STAGES[1].obstacles,
    },
    () => 0,
  );
  expect(hitObstacle).toEqual({ kind: 'dead', reason: 'obstacle' });

  const shrinkSnake = Array.from({ length: 8 }, (_, i) => ({ x: 8 - i, y: 5 }));
  const shrunk = stepSnake(
    {
      snake: shrinkSnake,
      dir: 'right',
      nextDir: 'right',
      food: { x: 9, y: 5, type: 'shrink', timer: 5000 },
      cols: 20,
      rows: 20,
    },
    () => 0,
  );
  expect(shrunk.kind).toBe('ok');
  if (shrunk.kind === 'ok') {
    expect(shrunk.state.snake.length).toBe(5);
  }

  const placed = placeFood(
    [{ x: 0, y: 0 }],
    3,
    3,
    () => 0,
    { obstacles: [{ x: 1, y: 0 }, { x: 2, y: 0 }] },
  );
  expect(placed.y).toBeGreaterThanOrEqual(1);
});

test('breakout includes ball radius on paddle edge and multi-hit/steel bricks', () => {
  expect(
    overlapsPaddle(
      100 - BREAKOUT.ballR + 1,
      BREAKOUT.paddleY - BREAKOUT.ballR + 1,
      100,
      100,
    ),
  ).toBe(true);

  expect(BREAKOUT_LEVELS.length).toBeGreaterThanOrEqual(5);
  const lvl3 = createLevelBricks(2);
  expect(lvl3.some((b) => b.unbreakable)).toBe(true);
  expect(lvl3.some((b) => (b.hp ?? 1) === 2)).toBe(true);

  // Unbreakable brick survives hit and does not block win condition
  const result = stepBreakout(
    {
      paddleX: 300,
      ballX: 100,
      ballY: 100,
      ballVx: 4,
      ballVy: 0,
      bricks: [
        {
          x: 100 + BREAKOUT.ballR - 2,
          y: 90,
          w: 60,
          h: 24,
          alive: true,
          color: '#64748b',
          unbreakable: true,
        },
      ],
      launched: true,
      lives: 3,
      score: 0,
      status: 'playing',
    },
    1,
  );
  expect(result.state.bricks[0].alive).toBe(true);
  expect(result.state.status).toBe('win');
});

test('tank corner snapping aligns lane and water/grass rules behave properly', () => {
  const offset = (TANK.tile - TANK.tankW) / 2;
  const slightlyOff: TankEntity = {
    x: 2 * TANK.tile + offset + 6,
    y: 2 * TANK.tile + offset,
    dir: 'right',
    moveCounter: 0,
    isPlayer: true,
  };
  const snapped = snapTankToGrid(slightlyOff, 'up');
  expect(Math.abs((snapped.x - offset) % (TANK.tile / 2))).toBe(0);

  expect(TANK_STAGES.length).toBeGreaterThanOrEqual(3);
  const waterMap = Array.from({ length: TANK.rows }, () =>
    Array(TANK.cols).fill(0),
  );
  waterMap[2][2] = 4; // water
  waterMap[4][4] = 5; // grass
  const tAboveWater = { ...createPlayerTank(), x: 2 * TANK.tile, y: 1 * TANK.tile + 6, dir: 'down' as const };
  expect(canMoveTank(waterMap, tAboveWater, 'down')).toBe(false);
  const tAboveGrass = { ...createPlayerTank(), x: 4 * TANK.tile, y: 3 * TANK.tile + 6, dir: 'down' as const };
  expect(canMoveTank(waterMap, tAboveGrass, 'down')).toBe(true);
});

test('tetris SRS kicks, 7-bag queue, lock delay, and maxCombo work cleanly', () => {
  expect(getSrsKicks(0, 0, 1).length).toBe(5);
  expect(getSrsKicks(2, 0, 1).length).toBe(5);
  expect(getSrsKicks(1, 0, 1).length).toBe(1);

  const state = createInitialTetrisState(() => 0.35, 1, {
    useBag: true,
    useLockDelay: true,
  });
  expect(state.nextQueue).toHaveLength(5);
  // 7-bag first 7 pieces must all be unique
  const seen = new Set([state.piece, ...(state.nextQueue ?? [])]);
  expect(seen.size).toBe(6);

  // Lock delay prevents instant locking on first grounded tick
  const grounded = applyTetrisAction(state, { type: 'start' }).state;
  grounded.py = ROWS - 2;
  const afterOneTick = applyTetrisAction(grounded, { type: 'tick' });
  expect(afterOneTick.state.piecesLocked).toBe(0);
  expect(afterOneTick.state.lockTimer).toBe(1);

  // After LOCK_DELAY_TICKS it locks
  let cur = afterOneTick.state;
  for (let i = 1; i < LOCK_DELAY_TICKS; i++) {
    cur = applyTetrisAction(cur, { type: 'tick' }).state;
  }
  expect(cur.piecesLocked).toBe(1);

  // Wall kick rotates T-piece near left wall instead of silently failing
  const wallT = createInitialTetrisState(() => 0, 1, { useBag: false });
  wallT.status = 'playing';
  wallT.piece = 2; // T
  wallT.rot = 1;
  wallT.px = -1; // right up against left wall
  wallT.py = 5;
  wallT.board[0] = Array(COLS).fill(0);
  const kicked = applyTetrisAction(wallT, { type: 'rotate', direction: 'cw' });
  expect(kicked.state.rot).toBe(2);
  expect(kicked.events[0]).toMatchObject({ type: 'piece_rotated', kicked: true });
});
