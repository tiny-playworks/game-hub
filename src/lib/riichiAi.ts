/**
 * 日麻 AI 的纯函数评估：放铳危险度与牌价值。决策流程见 pages/mahjong/japanese/engine/ai.ts。
 */
import {
  getBaseTile,
  getDoraFromIndicator,
  isAkaFive,
  isYaochuu,
} from '@/lib/mahjongRiichi';
import type { VisibleCounts } from '@/lib/riichiShanten';
import type { CharacterStyle } from './playerCharacters';

/** 一名对手的可观察信息 */
export interface OpponentView {
  discards: number[];
  /** 已被他家吃碰杠的舍牌，不参与早巡和宣言牌的下标计算。 */
  calledAway?: number[];
  /** 立直宣言后全场打出且该家未荣和的牌（同巡 / 立直后现物） */
  safeAfterRiichi: number[];
  riichi: boolean;
  /** 立直宣言牌在该家牌河中的下标 */
  riichiIndex: number | null;
  meldCount: number;
}

function isGenbutsu(base: number, opp: OpponentView): boolean {
  return (
    opp.discards.some((t) => getBaseTile(t) === base) ||
    opp.calledAway?.some((t) => getBaseTile(t) === base) ||
    opp.safeAfterRiichi.some((t) => getBaseTile(t) === base)
  );
}

function sujiState(base: number, opp: OpponentView): 'full' | 'half' | 'none' {
  const num = base % 9;
  const suitStart = base - num;
  const has = (n: number) =>
    n >= 0 &&
    n <= 8 &&
    (opp.discards.some((t) => getBaseTile(t) === suitStart + n) ||
      opp.calledAway?.some((t) => getBaseTile(t) === suitStart + n));
  const low = num - 3;
  const high = num + 3;
  const needLow = low >= 0;
  const needHigh = high <= 8;
  const okLow = needLow ? has(low) : true;
  const okHigh = needHigh ? has(high) : true;
  if (okLow && okHigh) return 'full';
  if ((needLow && has(low)) || (needHigh && has(high))) return 'half';
  return 'none';
}

/** 壁：相邻牌型 4 张全部可见时，两面待无法经过该牌（No Chance） */
function isKabeSafe(base: number, visible: VisibleCounts): boolean {
  const num = base % 9;
  const suitStart = base - num;
  const walled = (n: number) => n >= 0 && n <= 8 && visible[suitStart + n] >= 4;
  if (num <= 2) return walled(num + 1) || walled(num + 2);
  if (num >= 6) return walled(num - 1) || walled(num - 2);
  return (
    (walled(num - 1) || walled(num - 2)) && (walled(num + 1) || walled(num + 2))
  );
}

function sujiRiskMultiplier(base: number, opp: OpponentView): number {
  if (!opp.riichi) return 1;
  const supporting = opp.discards.flatMap((tile, index) => {
    const discarded = getBaseTile(tile);
    return Math.floor(discarded / 9) === Math.floor(base / 9) &&
      Math.abs(discarded - base) === 3
      ? [index]
      : [];
  });
  if (supporting.includes(opp.riichiIndex ?? -1)) return 1.3;
  return supporting.some((index) => index < 2) ? 1.15 : 1;
}

/**
 * 估算某张牌对单个对手的放铳危险度：0 为现物，1 约为无筋中张。
 * 考虑现物、字牌可见枚数、筋 / 半筋、壁与幺九。
 */
export function evaluateTileDanger(
  tile: number,
  opp: OpponentView,
  visible: VisibleCounts,
): number {
  const base = getBaseTile(tile);
  if (isGenbutsu(base, opp)) return 0;
  if (base >= 27) {
    const seen = visible[base] ?? 0;
    if (seen >= 3) return 0.05;
    if (seen === 2) return 0.25;
    return 0.55;
  }
  const num = base % 9;
  const isTerminal = num === 0 || num === 8;
  if (isKabeSafe(base, visible)) return isTerminal ? 0.1 : 0.2;
  const suji = sujiState(base, opp);
  const multiplier = sujiRiskMultiplier(base, opp);
  if (isTerminal) return suji === 'none' ? 0.6 : 0.2 * multiplier;
  if (num === 1 || num === 7) {
    return suji === 'full'
      ? 0.3 * multiplier
      : suji === 'half'
        ? 0.55 * multiplier
        : 0.8;
  }
  return suji === 'full'
    ? 0.4 * multiplier
    : suji === 'half'
      ? Math.min(1, 0.75 * multiplier)
      : 1;
}

/** 强档弃和排序；仅是相对风险，筋与壁均不保证绝对安全。 */
export function evaluateDefensiveDanger(
  tile: number,
  opp: OpponentView,
  visible: VisibleCounts,
): number {
  const base = getBaseTile(tile);
  if (isGenbutsu(base, opp)) return 0;
  const seen = visible[base] ?? 0;
  if (base >= 27) return seen >= 3 ? 0.05 : seen === 2 ? 0.6 : 0.8;
  const suji = sujiState(base, opp);
  const trap = sujiRiskMultiplier(base, opp);
  if (suji === 'full' && seen >= 2) return 0.15 * trap;
  if (isKabeSafe(base, visible)) return 0.25;
  if (suji !== 'none') return (suji === 'full' ? 0.35 : 0.45) * trap;
  return base % 9 === 0 || base % 9 === 8 ? 0.85 : 1;
}

export interface TileValueContext {
  doraIndicators: number[];
  seatWind: number;
  roundWind: number;
  meldTiles?: readonly number[];
}

/** 牌本身的打点价值：宝牌、赤宝、役牌对子 */
export function evaluateTileValue(
  tile: number,
  hand: readonly number[],
  ctx: TileValueContext,
  style?: Pick<CharacterStyle, 'valueBias' | 'flushBias'>,
): number {
  const base = getBaseTile(tile);
  const doras = ctx.doraIndicators.map(getDoraFromIndicator);
  let value = 0;
  value += doras.filter((d) => d === base).length * 0.9;
  if (isAkaFive(tile)) value += 0.9;
  if (base >= 27) {
    const yakuhai =
      base >= 31 || base === 27 + ctx.seatWind || base === 27 + ctx.roundWind;
    const count = hand.filter((t) => getBaseTile(t) === base).length;
    if (yakuhai && count >= 2) value += 1.2;
  }
  const simpleCount = hand.filter((t) => !isYaochuu(t)).length;
  if (simpleCount >= hand.length - 2 && !isYaochuu(tile)) value += 0.25;
  if (style) value *= 0.5 + style.valueBias * 2.5;
  const suits = [0, 0, 0];
  for (const t of [...hand, ...(ctx.meldTiles ?? [])]) {
    const b = getBaseTile(t);
    if (b < 27) suits[Math.floor(b / 9)]++;
  }
  const suitedCount = suits.reduce((sum, count) => sum + count, 0);
  const mainSuit = suits.indexOf(Math.max(...suits));
  const flushPossible = !ctx.meldTiles?.some((t) => {
    const b = getBaseTile(t);
    return b < 27 && Math.floor(b / 9) !== mainSuit;
  });
  if (
    suitedCount >= 6 &&
    flushPossible &&
    (style
      ? suits[mainSuit] / suitedCount >= 0.9 - style.flushBias * 0.3
      : suits[mainSuit] >= suitedCount - 2) &&
    (base >= 27 || Math.floor(base / 9) === mainSuit)
  )
    value += style ? 0.35 + style.flushBias * 4 : 0.35;
  return value;
}

export function isYakuhaiBase(
  base: number,
  seatWind: number,
  roundWind: number,
): boolean {
  return base >= 31 || base === 27 + seatWind || base === 27 + roundWind;
}
