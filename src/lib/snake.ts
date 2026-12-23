export interface SnakeCell {
  x: number;
  y: number;
}

export type SnakeDir = 'up' | 'down' | 'left' | 'right';
export type SnakeFoodType = 'normal' | 'golden' | 'slow' | 'shrink' | 'ghost';

export interface SnakeFood {
  x: number;
  y: number;
  type: SnakeFoodType;
  timer: number;
}

export interface SnakeLogicState {
  snake: SnakeCell[];
  dir: SnakeDir;
  nextDir: SnakeDir;
  food: SnakeFood;
  cols: number;
  rows: number;
  wrapWalls?: boolean;
  obstacles?: SnakeCell[];
}

export type SnakeStepResult =
  | { kind: 'ok'; state: SnakeLogicState; ate: false }
  | {
      kind: 'ok';
      state: SnakeLogicState;
      ate: true;
      foodType: SnakeFoodType;
      scoreDelta: number;
    }
  | { kind: 'dead'; reason: 'wall' | 'self' | 'obstacle' };

export const SNAKE_STAGES: Array<{ nameZh: string; nameEn: string; obstacles: SnakeCell[] }> = [
  { nameZh: '翠庭', nameEn: 'Garden', obstacles: [] },
  {
    nameZh: '双门',
    nameEn: 'Twin Gates',
    obstacles: [
      { x: 5, y: 5 }, { x: 5, y: 6 }, { x: 5, y: 7 }, { x: 5, y: 12 }, { x: 5, y: 13 }, { x: 5, y: 14 },
      { x: 14, y: 5 }, { x: 14, y: 6 }, { x: 14, y: 7 }, { x: 14, y: 12 }, { x: 14, y: 13 }, { x: 14, y: 14 },
    ],
  },
  {
    nameZh: '十字',
    nameEn: 'Crossroads',
    obstacles: [
      { x: 9, y: 3 }, { x: 10, y: 3 }, { x: 9, y: 4 }, { x: 10, y: 4 },
      { x: 9, y: 15 }, { x: 10, y: 15 }, { x: 9, y: 16 }, { x: 10, y: 16 },
      { x: 3, y: 9 }, { x: 4, y: 9 }, { x: 3, y: 10 }, { x: 4, y: 10 },
      { x: 15, y: 9 }, { x: 16, y: 9 }, { x: 15, y: 10 }, { x: 16, y: 10 },
    ],
  },
  {
    nameZh: '四柱',
    nameEn: 'Pillars',
    obstacles: [
      { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 4, y: 5 }, { x: 5, y: 5 },
      { x: 14, y: 4 }, { x: 15, y: 4 }, { x: 14, y: 5 }, { x: 15, y: 5 },
      { x: 4, y: 14 }, { x: 5, y: 14 }, { x: 4, y: 15 }, { x: 5, y: 15 },
      { x: 14, y: 14 }, { x: 15, y: 14 }, { x: 14, y: 15 }, { x: 15, y: 15 },
    ],
  },
];

export function hitsSnakeBody(
  nextHead: SnakeCell,
  snake: SnakeCell[],
  willGrow: boolean,
): boolean {
  const body = willGrow ? snake : snake.slice(0, -1);
  return body.some((cell) => cell.x === nextHead.x && cell.y === nextHead.y);
}

export function oppositeDir(dir: SnakeDir): SnakeDir {
  switch (dir) {
    case 'up':
      return 'down';
    case 'down':
      return 'up';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

export function canSetDir(current: SnakeDir, next: SnakeDir): boolean {
  return next !== oppositeDir(current);
}

export function nextHead(head: SnakeCell, dir: SnakeDir): SnakeCell {
  switch (dir) {
    case 'up':
      return { x: head.x, y: head.y - 1 };
    case 'down':
      return { x: head.x, y: head.y + 1 };
    case 'left':
      return { x: head.x - 1, y: head.y };
    case 'right':
      return { x: head.x + 1, y: head.y };
  }
}

export function placeFood(
  snake: SnakeCell[],
  cols: number,
  rows: number,
  rng: () => number,
  options?: {
    goldenChance?: number;
    goldenTimerMs?: number;
    obstacles?: SnakeCell[];
    allowSpecial?: boolean;
  },
): SnakeFood {
  const goldenChance = options?.goldenChance ?? 0.15;
  const goldenTimerMs = options?.goldenTimerMs ?? 6000;
  const allowSpecial = options?.allowSpecial ?? false;
  const blocked = new Set(snake.map((s) => `${s.x},${s.y}`));
  if (options?.obstacles) {
    for (const o of options.obstacles) blocked.add(`${o.x},${o.y}`);
  }
  const free: SnakeCell[] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      if (!blocked.has(`${x},${y}`)) free.push({ x, y });
  if (free.length === 0) return { x: -1, y: -1, type: 'normal', timer: 0 };
  const { x, y } =
    free[Math.min(free.length - 1, Math.floor(rng() * free.length))];

  const roll = rng();
  if (roll < goldenChance) {
    return { x, y, type: 'golden', timer: goldenTimerMs };
  }
  if (allowSpecial) {
    if (roll < goldenChance + 0.06) return { x, y, type: 'slow', timer: 8000 };
    if (roll < goldenChance + 0.11 && snake.length >= 7) {
      return { x, y, type: 'shrink', timer: 8000 };
    }
    if (roll < goldenChance + 0.16) return { x, y, type: 'ghost', timer: 8000 };
  }
  return { x, y, type: 'normal', timer: 0 };
}

/** One logic tick: apply nextDir, move, collide, eat, grow. */
export function stepSnake(
  state: SnakeLogicState,
  rng: () => number,
  foodOptions?: { allowSpecial?: boolean },
): SnakeStepResult {
  const dir = state.nextDir;
  let head = nextHead(state.snake[0], dir);

  if (state.wrapWalls) {
    head = {
      x: (head.x + state.cols) % state.cols,
      y: (head.y + state.rows) % state.rows,
    };
  } else if (
    head.x < 0 ||
    head.x >= state.cols ||
    head.y < 0 ||
    head.y >= state.rows
  ) {
    return { kind: 'dead', reason: 'wall' };
  }

  if (
    !state.wrapWalls &&
    state.obstacles?.some((o) => o.x === head.x && o.y === head.y)
  ) {
    return { kind: 'dead', reason: 'obstacle' };
  }

  const willEat = head.x === state.food.x && head.y === state.food.y;

  if (hitsSnakeBody(head, state.snake, willEat)) {
    return { kind: 'dead', reason: 'self' };
  }

  let nextSnake = [head, ...state.snake];
  const oldTail = state.snake[state.snake.length - 1];

  if (willEat) {
    const eatenType = state.food.type;
    if (eatenType === 'golden') {
      for (let i = 0; i < 3; i++) {
        nextSnake.push({ ...oldTail });
      }
    } else if (eatenType === 'shrink') {
      const targetLen = Math.max(3, nextSnake.length - 4);
      nextSnake = nextSnake.slice(0, targetLen);
    }

    const food = placeFood(nextSnake, state.cols, state.rows, rng, {
      obstacles: state.obstacles,
      allowSpecial: foodOptions?.allowSpecial,
    });
    const nextState: SnakeLogicState = {
      ...state,
      dir,
      nextDir: dir,
      snake: nextSnake,
      food,
    };

    const scoreDelta =
      eatenType === 'golden' ? 50 : eatenType === 'normal' ? 10 : 25;
    return {
      kind: 'ok',
      state: nextState,
      ate: true,
      foodType: eatenType,
      scoreDelta,
    };
  }

  nextSnake.pop();
  return {
    kind: 'ok',
    state: {
      ...state,
      dir,
      nextDir: dir,
      snake: nextSnake,
    },
    ate: false,
  };
}
