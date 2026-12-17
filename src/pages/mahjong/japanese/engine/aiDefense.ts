import {
  getBaseTile,
  getDoraFromIndicator,
  isAkaFive,
} from '@/lib/mahjongRiichi';
import {
  evaluateDefensiveDanger,
  evaluateTileDanger,
  type OpponentView,
} from '@/lib/riichiAi';
import type { VisibleCounts } from '@/lib/riichiShanten';
import type { RiichiGameState } from '../types';
import { suspectedFlushSuit } from './aiStrategy';
import { calledDiscards } from './hand';
import { missingPaoTiles } from './round';
import type { RiichiAiLevel } from './rules';

export function opponentViewOf(
  state: RiichiGameState,
  opp: number,
): OpponentView {
  const river = state.discardPiles[opp];
  return {
    discards: river,
    // 被吃碰的牌已离开牌河，依然是原出牌人的现物。不能用副露顺序推断舍牌时机。
    calledAway: calledDiscards(state, opp),
    safeAfterRiichi: state.riichiSafeTiles[opp],
    riichi: state.riichiDeclared[opp],
    riichiIndex: state.riichiDiscardIndex[opp],
    meldCount: state.melds[opp].filter((m) => m.type !== 'angang').length,
  };
}

/** 按公开面子估算威胁，不把赤宝、宝牌当作起和役。分值是相对压力，不是听牌概率。 */
function readOpponent(
  state: RiichiGameState,
  opp: number,
  level: RiichiAiLevel,
) {
  const melds = state.melds[opp];
  const open = melds.filter((meld) => meld.type !== 'angang').length;
  let threat = open >= 2 ? 0.3 + (open - 2) * 0.15 : 0;
  if (open >= 3) threat += 0.15;
  const flush =
    level === 'expert' && open ? suspectedFlushSuit(state, opp) : null;
  if (state.riichiDeclared[opp]) {
    threat = level === 'expert' && state.ippatsuPossible[opp] ? 1.15 : 1;
  } else if (level === 'expert' && open) {
    const seatWind = (opp - state.dealer + 4) % 4;
    let yakuhai = 0;
    let bonus = 0;
    for (const meld of melds) {
      const base = getBaseTile(meld.tiles[0]);
      if (meld.type !== 'chi') {
        if (base >= 31) yakuhai++;
        if (base === 27 + seatWind) yakuhai++;
        if (base === 27 + state.roundWind) yakuhai++;
      }
      for (const tile of meld.tiles) {
        if (isAkaFive(tile)) bonus++;
        for (const indicator of state.doraIndicators)
          if (getBaseTile(tile) === getDoraFromIndicator(indicator)) bonus++;
      }
    }
    const late = state.wall.length <= 28;
    if (flush !== null) threat = Math.max(threat, 0.75);
    if (yakuhai || bonus >= 2 || open >= 2 || flush !== null) {
      // 单碰役牌前期只稍微收紧，副露加速、露出宝牌时才按高打点处理。
      const speed = open === 1 ? (late ? 0.32 : 0.1) : threat;
      const value = 0.12 * yakuhai + 0.14 * Math.min(4, bonus);
      threat = Math.min(1.25, Math.max(threat, speed) + value);
    }
  }
  if (opp === state.dealer) threat *= 1.3;
  if (state.wall.length < 20) threat *= 1.15;
  return { threat, flush };
}

export function threatOf(
  state: RiichiGameState,
  opp: number,
  level: RiichiAiLevel = 'standard',
): number {
  return readOpponent(state, opp, level).threat;
}

/** 一次决策只读一次三家牌河与副露，攻守两轮排序共用同一份读牌结果。 */
export function readDefense(
  state: RiichiGameState,
  seat: number,
  visible: VisibleCounts,
  level: RiichiAiLevel,
) {
  const opponents: Array<
    ReturnType<typeof readOpponent> & { view: OpponentView }
  > = [];
  const paoTiles = new Set<number>();
  let threat = 0;
  for (let opp = 0; opp < 4; opp++) {
    if (opp === seat) continue;
    if (level === 'expert' && !state.riichiDeclared[opp]) {
      for (const base of missingPaoTiles(state.melds[opp])) {
        // 若另外两张已不可能都在对手手里，就不为包牌牺牲牌效。
        if (visible[base] <= 2) paoTiles.add(base);
      }
    }
    const read = readOpponent(state, opp, level);
    if (!read.threat) continue;
    threat += read.threat;
    opponents.push({ ...read, view: opponentViewOf(state, opp) });
  }
  const evaluate =
    level === 'strong' || level === 'expert'
      ? evaluateDefensiveDanger
      : evaluateTileDanger;
  const doras = state.doraIndicators.map(getDoraFromIndicator);
  const risks = new Map<number, number>();
  const danger = (tile: number) => {
    const known = risks.get(tile);
    if (known !== undefined) return known;
    const base = getBaseTile(tile);
    const suit = Math.floor(base / 9);
    let sum = 0;
    for (const opponent of opponents) {
      const { view, flush } = opponent;
      let risk = evaluate(tile, view, visible);
      if (!risk) continue;
      if (level === 'expert') {
        if (flush !== null && (suit === flush || base >= 27)) risk *= 1.5;
        if (isAkaFive(tile)) risk *= 1.4;
        for (const dora of doras) {
          if (base === dora) risk *= 1.4;
          else if (
            base < 27 &&
            Math.floor(dora / 9) === suit &&
            Math.abs(base - dora) <= 2
          )
            risk *= 1.15;
        }
        if (
          base < 27 &&
          view.discards.slice(0, 4).some((early) => {
            const discarded = getBaseTile(early);
            return (
              Math.floor(discarded / 9) === suit &&
              Math.abs(discarded - base) <= 2
            );
          })
        )
          risk *= 0.85;
      }
      sum += opponent.threat * risk;
    }
    risks.set(tile, sum);
    return sum;
  };
  return { threat, danger, paoTiles };
}

export function dangerFor(
  state: RiichiGameState,
  seat: number,
  tile: number,
  visible: VisibleCounts,
  level: RiichiAiLevel = 'standard',
): number {
  return readDefense(state, seat, visible, level).danger(tile);
}
