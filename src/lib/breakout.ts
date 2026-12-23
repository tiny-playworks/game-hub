export const BREAKOUT = {
  canvasW: 800,
  canvasH: 600,
  paddleW: 100,
  paddleH: 12,
  ballR: 8,
  brickRows: 6,
  brickCols: 10,
  brickGap: 4,
  brickW: (800 - (10 + 1) * 4) / 10,
  brickH: 24,
  paddleY: 600 - 12 - 20,
} as const;

const DEFAULT_COLORS = [
  '#cb6553',
  '#d28b56',
  '#d2ae62',
  '#7e9e74',
  '#568b8b',
  '#6b829d',
];

export interface BreakoutBrick {
  x: number;
  y: number;
  w: number;
  h: number;
  alive: boolean;
  color: string;
  hp?: number;
  maxHp?: number;
  unbreakable?: boolean;
}

export interface BreakoutState {
  paddleX: number;
  ballX: number;
  ballY: number;
  ballVx: number;
  ballVy: number;
  bricks: BreakoutBrick[];
  launched: boolean;
  lives: number;
  score: number;
  status: 'idle' | 'playing' | 'paused' | 'win' | 'lose';
}

export type BreakoutEvent =
  | { type: 'brick_hit'; scoreDelta: number }
  | { type: 'life_lost'; lives: number }
  | { type: 'lose' }
  | { type: 'win' };

export const BREAKOUT_LEVELS: number[][][] = [
  // 1: Classic warm gradient wall
  [
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  ],
  // 2: Reinforced arch (2 = 2-hit brick)
  [
    [2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    [1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
    [1, 2, 1, 1, 2, 2, 1, 1, 2, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [0, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  ],
  // 3: Diamond shield with steel bumpers (9 = unbreakable)
  [
    [0, 0, 0, 2, 2, 2, 2, 0, 0, 0],
    [0, 0, 2, 1, 1, 1, 1, 2, 0, 0],
    [0, 1, 1, 2, 1, 1, 2, 1, 1, 0],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [9, 0, 0, 1, 1, 1, 1, 0, 0, 9],
  ],
  // 4: Twin towers
  [
    [2, 2, 2, 0, 0, 0, 0, 2, 2, 2],
    [2, 1, 2, 0, 1, 1, 0, 2, 1, 2],
    [1, 1, 1, 0, 2, 2, 0, 1, 1, 1],
    [1, 9, 1, 1, 1, 1, 1, 1, 9, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  ],
  // 5: Citadel
  [
    [2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    [2, 9, 1, 2, 1, 1, 2, 1, 9, 2],
    [1, 1, 2, 1, 2, 2, 1, 2, 1, 1],
    [1, 2, 1, 1, 1, 1, 1, 1, 2, 1],
    [1, 1, 1, 9, 0, 0, 9, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  ],
];

export function createLevelBricks(
  levelIndex: number,
  colors: string[] = DEFAULT_COLORS,
): BreakoutBrick[] {
  const layout = BREAKOUT_LEVELS[levelIndex % BREAKOUT_LEVELS.length];
  const { brickGap, brickW, brickH } = BREAKOUT;
  const bricks: BreakoutBrick[] = [];
  for (let row = 0; row < layout.length; row++) {
    for (let col = 0; col < layout[row].length; col++) {
      const code = layout[row][col];
      if (code === 0) continue;
      const unbreakable = code === 9;
      const hp = unbreakable ? 99 : code;
      bricks.push({
        x: brickGap + col * (brickW + brickGap),
        y: 62 + row * (brickH + brickGap),
        w: brickW,
        h: brickH,
        alive: true,
        color: unbreakable ? '#64748b' : colors[row % colors.length],
        hp,
        maxHp: hp,
        unbreakable,
      });
    }
  }
  return bricks;
}

export function createBricks(
  colors: string[] = DEFAULT_COLORS,
): BreakoutBrick[] {
  const { brickRows, brickCols, brickGap, brickW, brickH } = BREAKOUT;
  const bricks: BreakoutBrick[] = [];
  for (let row = 0; row < brickRows; row++) {
    for (let col = 0; col < brickCols; col++) {
      bricks.push({
        x: brickGap + col * (brickW + brickGap),
        y: 60 + row * (brickH + brickGap),
        w: brickW,
        h: brickH,
        alive: true,
        color: colors[row % colors.length],
      });
    }
  }
  return bricks;
}

export function createInitialState(): BreakoutState {
  const { canvasW, canvasH, paddleW } = BREAKOUT;
  return {
    paddleX: (canvasW - paddleW) / 2,
    ballX: canvasW / 2,
    ballY: canvasH - 50,
    ballVx: 0,
    ballVy: 0,
    bricks: createBricks(),
    launched: false,
    lives: 3,
    score: 0,
    status: 'idle',
  };
}

export function clampPaddleX(
  x: number,
  paddleW: number = BREAKOUT.paddleW,
): number {
  const { canvasW } = BREAKOUT;
  return Math.max(0, Math.min(canvasW - paddleW, x));
}

export function resolveCircleRectBounce(
  ballX: number,
  ballY: number,
  ballVx: number,
  ballVy: number,
  r: number,
  rectX: number,
  rectY: number,
  rectW: number,
  rectH: number,
): { ballX: number; ballY: number; ballVx: number; ballVy: number } | null {
  const closestX = Math.max(rectX, Math.min(ballX, rectX + rectW));
  const closestY = Math.max(rectY, Math.min(ballY, rectY + rectH));
  const dx = ballX - closestX;
  const dy = ballY - closestY;
  if (dx * dx + dy * dy > r * r) return null;

  const overlapLeft = ballX + r - rectX;
  const overlapRight = rectX + rectW - (ballX - r);
  const overlapTop = ballY + r - rectY;
  const overlapBottom = rectY + rectH - (ballY - r);

  const overlapX = Math.min(overlapLeft, overlapRight);
  const overlapY = Math.min(overlapTop, overlapBottom);

  let nextVx = ballVx;
  let nextVy = ballVy;
  let nextX = ballX;
  let nextY = ballY;

  if (overlapX < overlapY) {
    nextVx = -ballVx;
    nextX = overlapLeft < overlapRight ? rectX - r : rectX + rectW + r;
  } else {
    nextVy = -ballVy;
    nextY = overlapTop < overlapBottom ? rectY - r : rectY + rectH + r;
  }

  return { ballX: nextX, ballY: nextY, ballVx: nextVx, ballVy: nextVy };
}

export function bounceOffPaddle(
  ballX: number,
  _ballY: number,
  ballVx: number,
  ballVy: number,
  paddleX: number,
  paddleW: number = BREAKOUT.paddleW,
): { ballVx: number; ballVy: number } {
  const hitPos = Math.max(0, Math.min(1, (ballX - paddleX) / paddleW));
  const speed = Math.max(4, Math.hypot(ballVx, ballVy));
  const angle = (hitPos - 0.5) * Math.PI * 0.72;
  return {
    ballVy: -Math.cos(angle) * speed,
    ballVx: Math.sin(angle) * speed,
  };
}

export function overlapsPaddle(
  ballX: number,
  ballY: number,
  paddleX: number,
  paddleW: number,
): boolean {
  const { paddleY, ballR, canvasH } = BREAKOUT;
  const paddleBottom = canvasH - 20;
  return (
    ballY + ballR >= paddleY &&
    ballY - ballR <= paddleBottom &&
    ballX + ballR >= paddleX &&
    ballX - ballR <= paddleX + paddleW
  );
}

export function stepBreakout(
  state: BreakoutState,
  dt: number,
  paddleW: number = BREAKOUT.paddleW,
): { state: BreakoutState; events: BreakoutEvent[] } {
  const events: BreakoutEvent[] = [];
  const { canvasW, canvasH, ballR } = BREAKOUT;

  let ballX = state.ballX + state.ballVx * dt;
  let ballY = state.ballY + state.ballVy * dt;
  let ballVx = state.ballVx;
  let ballVy = state.ballVy;
  let bricks = state.bricks;
  let score = state.score;
  let lives = state.lives;
  let launched = state.launched;
  let status = state.status;
  const paddleX = state.paddleX;

  if (ballX - ballR <= 0) {
    ballVx = Math.abs(ballVx);
    ballX = ballR;
  } else if (ballX + ballR >= canvasW) {
    ballVx = -Math.abs(ballVx);
    ballX = canvasW - ballR;
  }
  if (ballY - ballR <= 0) {
    ballVy = Math.abs(ballVy);
    ballY = ballR;
  }

  if (ballVy > 0 && overlapsPaddle(ballX, ballY, paddleX, paddleW)) {
    const bounced = bounceOffPaddle(
      ballX,
      ballY,
      ballVx,
      ballVy,
      paddleX,
      paddleW,
    );
    ballVx = bounced.ballVx;
    ballVy = bounced.ballVy;
  }

  for (let i = 0; i < bricks.length; i++) {
    const brick = bricks[i];
    if (!brick.alive) continue;
    const resolved = resolveCircleRectBounce(
      ballX,
      ballY,
      ballVx,
      ballVy,
      ballR,
      brick.x,
      brick.y,
      brick.w,
      brick.h,
    );
    if (!resolved) continue;
    if (!brick.unbreakable) {
      const nextHp = (brick.hp ?? 1) - 1;
      bricks = bricks.map((b, idx) =>
        idx === i ? { ...b, hp: nextHp, alive: nextHp > 0 } : b,
      );
      score += 10;
      events.push({ type: 'brick_hit', scoreDelta: 10 });
    }
    ballX = resolved.ballX;
    ballY = resolved.ballY;
    ballVx = resolved.ballVx;
    ballVy = resolved.ballVy;
    break;
  }

  if (ballY - ballR > canvasH) {
    lives -= 1;
    launched = false;
    ballVx = 0;
    ballVy = 0;
    ballX = paddleX + paddleW / 2;
    ballY = canvasH - 50;
    if (lives <= 0) {
      lives = 0;
      status = 'lose';
      events.push({ type: 'lose' });
    } else {
      status = 'idle';
      events.push({ type: 'life_lost', lives });
    }
  }

  if (
    status !== 'lose' &&
    status !== 'idle' &&
    bricks.every((b) => !b.alive || b.unbreakable)
  ) {
    status = 'win';
    events.push({ type: 'win' });
  }

  return {
    state: {
      paddleX,
      ballX,
      ballY,
      ballVx,
      ballVy,
      bricks,
      launched,
      lives,
      score,
      status,
    },
    events,
  };
}
