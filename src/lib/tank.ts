const TILE = 32;
const COLS = 13;
const ROWS = 13;

export const TANK = {
  tile: TILE,
  cols: COLS,
  rows: ROWS,
  w: COLS * TILE,
  h: ROWS * TILE,
  tankW: 28,
  tankH: 28,
  bulletSpeed: 6,
  tankSpeed: 2,
  bulletSize: 4,
} as const;

export type TankDir = 'up' | 'down' | 'left' | 'right';
export type EnemyTankKind = 'normal' | 'fast' | 'armor' | 'carrier';

export const DIR_DXY: Record<TankDir, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export type TankEntity = {
  x: number;
  y: number;
  dir: TankDir;
  moveCounter: number;
  isPlayer: boolean;
  kind?: EnemyTankKind;
  hp?: number;
  id?: number;
  flash?: number;
};

export type TankBullet = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
  ownerId?: number;
  pierceSteel?: boolean;
};

export type TankMap = number[][];

/** 0 empty, 1 brick, 2 steel, 3 base, 4 water (blocks tank, allows bullets), 5 grass (overlay) */
export const MAP_TEMPLATE: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  [0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 1, 0, 1, 2, 1, 2, 1, 0, 1, 1, 0],
  [0, 0, 0, 0, 5, 5, 0, 5, 5, 0, 0, 0, 0],
  [0, 4, 4, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 1, 3, 1, 0, 0, 0, 0, 0],
];

export const TANK_STAGES: number[][][] = [
  MAP_TEMPLATE,
  [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 2, 0, 1, 1, 0, 0, 0, 1, 1, 0, 2, 0],
    [0, 2, 0, 1, 5, 5, 1, 5, 5, 1, 0, 2, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [4, 4, 0, 1, 1, 0, 2, 0, 1, 1, 0, 4, 4],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 5, 1, 1, 0, 1, 1, 5, 1, 1, 0],
    [0, 1, 1, 5, 0, 0, 0, 0, 0, 5, 1, 1, 0],
    [0, 0, 0, 0, 1, 2, 1, 2, 1, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0],
    [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 1, 3, 1, 0, 0, 0, 0, 0],
  ],
  [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 1, 0, 2, 0, 2, 0, 1, 1, 1, 0],
    [0, 1, 5, 5, 0, 1, 0, 1, 0, 5, 5, 1, 0],
    [0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0],
    [0, 2, 0, 1, 1, 0, 4, 0, 1, 1, 0, 2, 0],
    [0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0],
    [1, 1, 0, 0, 0, 2, 2, 2, 0, 0, 0, 1, 1],
    [0, 0, 0, 5, 5, 0, 0, 0, 5, 5, 0, 0, 0],
    [0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 1, 3, 1, 0, 0, 0, 0, 0],
  ],
];

export function cloneMap(template: number[][] = MAP_TEMPLATE): TankMap {
  return template.map((row) => [...row]);
}

export function createPlayerTank(): TankEntity {
  const { tile, tankW, tankH } = TANK;
  return {
    x: 4 * tile + (tile - tankW) / 2,
    y: 12 * tile + (tile - tankH) / 2,
    dir: 'up',
    moveCounter: 0,
    isPlayer: true,
    id: 0,
  };
}

export function createEnemyTank(
  col: number,
  kind: EnemyTankKind = 'normal',
  id = 1,
): TankEntity {
  const { tile, tankW } = TANK;
  return {
    x: col * tile + (tile - tankW) / 2,
    y: 2,
    dir: 'down',
    moveCounter: 0,
    isPlayer: false,
    kind,
    hp: kind === 'armor' ? 3 : kind === 'carrier' ? 2 : 1,
    id,
  };
}

function tileSolid(map: TankMap, px: number, py: number): boolean {
  const c = Math.floor(px / TANK.tile);
  const r = Math.floor(py / TANK.tile);
  if (r < 0 || r >= TANK.rows || c < 0 || c >= TANK.cols) return true;
  const v = map[r][c];
  // 1 brick, 2 steel, 3 base, 4 water block tanks; 0 empty and 5 grass allow passage
  return v >= 1 && v <= 4;
}

export function isOffsetBlocked(
  map: TankMap,
  tank: TankEntity,
  dx: number,
  dy: number,
): boolean {
  const nx = tank.x + dx;
  const ny = tank.y + dy;
  const corners: [number, number][] = [
    [nx, ny],
    [nx + TANK.tankW - 1, ny],
    [nx, ny + TANK.tankH - 1],
    [nx + TANK.tankW - 1, ny + TANK.tankH - 1],
  ];
  return corners.some(([px, py]) => tileSolid(map, px, py));
}

export function canMoveTank(
  map: TankMap,
  tank: TankEntity,
  dir: TankDir,
): boolean {
  const [dx, dy] = DIR_DXY[dir];
  return !isOffsetBlocked(map, tank, dx * TANK.tankSpeed, dy * TANK.tankSpeed);
}

/**
 * Half-tile corner snapping: when turning perpendicular to current axis,
 * softly align tank to the nearest 16px lane center so narrow corridors never snag.
 */
export function snapTankToGrid(tank: TankEntity, dir: TankDir): TankEntity {
  const half = TANK.tile / 2;
  const offset = (TANK.tile - TANK.tankW) / 2;
  const turningVertical = dir === 'up' || dir === 'down';
  const wasHorizontal = tank.dir === 'left' || tank.dir === 'right';
  if (turningVertical && wasHorizontal) {
    const snapped = Math.round((tank.x - offset) / half) * half + offset;
    if (Math.abs(snapped - tank.x) <= 10) return { ...tank, x: snapped };
  }
  const turningHorizontal = dir === 'left' || dir === 'right';
  const wasVertical = tank.dir === 'up' || tank.dir === 'down';
  if (turningHorizontal && wasVertical) {
    const snapped = Math.round((tank.y - offset) / half) * half + offset;
    if (Math.abs(snapped - tank.y) <= 10) return { ...tank, y: snapped };
  }
  return tank;
}

export function moveTank(
  map: TankMap,
  tank: TankEntity,
  dir: TankDir,
  speed: number = TANK.tankSpeed,
): TankEntity {
  const [dx, dy] = DIR_DXY[dir];
  if (isOffsetBlocked(map, tank, dx * speed, dy * speed)) {
    return { ...tank, dir };
  }
  return {
    ...tank,
    dir,
    x: tank.x + dx * speed,
    y: tank.y + dy * speed,
  };
}

export function fireBullet(
  tank: TankEntity,
  speed: number = TANK.bulletSpeed,
  pierceSteel = false,
): TankBullet {
  const [dx, dy] = DIR_DXY[tank.dir];
  return {
    x: tank.x + TANK.tankW / 2 - 2,
    y: tank.y + TANK.tankH / 2 - 2,
    vx: dx * speed,
    vy: dy * speed,
    fromPlayer: tank.isPlayer,
    ownerId: tank.id,
    pierceSteel,
  };
}

export type BulletStepEvent = 'brick' | 'base' | 'out' | 'steel';

export function stepBullet(
  map: TankMap,
  bullet: TankBullet,
): {
  bullet: TankBullet | null;
  map: TankMap;
  event?: BulletStepEvent;
  hitCell?: { r: number; c: number };
} {
  const next: TankBullet = {
    ...bullet,
    x: bullet.x + bullet.vx,
    y: bullet.y + bullet.vy,
  };
  const { w, h } = TANK;

  if (next.x < -4 || next.x > w + 4 || next.y < -4 || next.y > h + 4) {
    return { bullet: null, map, event: 'out' };
  }

  const cx = next.x + TANK.bulletSize / 2;
  const cy = next.y + TANK.bulletSize / 2;
  const bc = Math.floor(cx / TANK.tile);
  const br = Math.floor(cy / TANK.tile);
  if (br >= 0 && br < TANK.rows && bc >= 0 && bc < TANK.cols) {
    const v = map[br][bc];
    if (v === 1) {
      map[br][bc] = 0;
      return { bullet: null, map, event: 'brick', hitCell: { r: br, c: bc } };
    }
    if (v === 2) {
      if (bullet.pierceSteel) map[br][bc] = 0;
      return { bullet: null, map, event: 'steel', hitCell: { r: br, c: bc } };
    }
    if (v === 3) {
      return { bullet: null, map, event: 'base', hitCell: { r: br, c: bc } };
    }
  }

  return { bullet: next, map };
}

export function bulletHitsTank(bullet: TankBullet, tank: TankEntity): boolean {
  const size = TANK.bulletSize;
  return (
    bullet.x + size > tank.x &&
    bullet.x < tank.x + TANK.tankW &&
    bullet.y + size > tank.y &&
    bullet.y < tank.y + TANK.tankH
  );
}

export function tanksOverlap(a: TankEntity, b: TankEntity): boolean {
  return (
    a.x + TANK.tankW > b.x &&
    a.x < b.x + TANK.tankW &&
    a.y + TANK.tankH > b.y &&
    a.y < b.y + TANK.tankH
  );
}

export function countRemainingEnemies(
  spawnQueue: number,
  aliveEnemies: TankEntity[],
): number {
  return spawnQueue + aliveEnemies.length;
}
