import {
  getBaseTile,
  getDoraFromIndicator,
  isAkaFive,
  isMenzhen,
  isYaochuu,
} from '@/lib/mahjongRiichi';
import type { CharacterStyle } from '@/lib/playerCharacters';
import { shouldAbortOnSuukaikan } from '@/lib/riichiAbortiveDraw';
import { isSutehaiFuriten } from '@/lib/riichiFuriten';
import { rankSeatsByScore, resolveRiichiMatchEnd } from '@/lib/riichiGameEnd';
import {
  type DiscardCandidate,
  evaluateDiscards,
  getShanten,
  remainingOf,
  type VisibleCounts,
} from '@/lib/riichiShanten';
import type { RiichiGameState, RiichiMeld } from '../types';
import { evaluateSeatWin } from './evaluate';
import { furitenDiscards, getWaits } from './hand';
import { DEFAULT_RIICHI_RULES, type RiichiRuleConfig } from './rules';

/** 不读他家手牌。副露同色且牌河明显避开该色，才视为染手信号。 */
export function suspectedFlushSuit(
  state: RiichiGameState,
  seat: number,
): number | null {
  const open = state.melds[seat].filter((meld) => meld.type !== 'angang');
  const suits = new Set(
    open
      .flatMap((meld) => meld.tiles)
      .map(getBaseTile)
      .filter((base) => base < 27)
      .map((base) => Math.floor(base / 9)),
  );
  const river = state.discardPiles[seat].map(getBaseTile);
  if (suits.size !== 1 || river.length < 4) return null;
  const suit = [...suits][0];
  return river.filter((base) => base < 27 && Math.floor(base / 9) === suit)
    .length <=
    river.length * 0.15
    ? suit
    : null;
}

/** 未听牌时的保守打点估计；只计已形成的役和宝牌，宝牌本身不提供役。 */
export function estimateHandPoints(
  state: RiichiGameState,
  seat: number,
  hand = state.hands[seat],
  melds: RiichiMeld[] = state.melds[seat],
): number {
  const all = [...hand, ...melds.flatMap((meld) => meld.tiles)];
  const bases = all.map(getBaseTile);
  let yaku = isMenzhen(melds) ? 1 : 0; // 门清可走立直路线
  if (all.every((tile) => !isYaochuu(tile))) yaku++;
  for (let base = 27; base < 34; base++) {
    if (bases.filter((tile) => tile === base).length < 3) continue;
    if (base >= 31) yaku++;
    if (base === 27 + ((seat - state.dealer + 4) % 4)) yaku++;
    if (base === 27 + state.roundWind) yaku++;
  }
  const suits = new Set(
    bases.filter((base) => base < 27).map((base) => Math.floor(base / 9)),
  );
  if (suits.size === 1 && bases.filter((base) => base < 27).length >= 8) {
    yaku += bases.some((base) => base >= 27)
      ? isMenzhen(melds)
        ? 3
        : 2
      : isMenzhen(melds)
        ? 6
        : 5;
  }
  if (yaku === 0) return 0;
  const doras = state.doraIndicators.map(getDoraFromIndicator);
  const han =
    yaku +
    all.reduce(
      (sum, tile) =>
        sum +
        Number(isAkaFive(tile)) +
        doras.filter((dora) => dora === getBaseTile(tile)).length,
      0,
    );
  const points =
    han >= 13
      ? 32000
      : han >= 11
        ? 24000
        : han >= 8
          ? 16000
          : han >= 6
            ? 12000
            : han >= 5
              ? 8000
              : han === 4
                ? 7700
                : han === 3
                  ? 3900
                  : han === 2
                    ? 2000
                    : 1000;
  return points * (seat === state.dealer ? 1.5 : 1);
}

/**
 * 专家门清一向听时，对相近的舍牌再看一步。按进张余量加权，估算下巡
 * 入听后的最佳待牌宽度。限制模拟分支，超出预算时整体退回原有牌效排序。
 */
export function nextWaitQuality(
  state: RiichiGameState,
  seat: number,
  candidates: DiscardCandidate[],
  visible: VisibleCounts,
): Map<number, number> {
  const result = new Map<number, number>();
  const melds = state.melds[seat];
  if (!isMenzhen(melds) || state.wall.length < 8 || state.scores[seat] < 1000)
    return result;
  const oneAway = candidates.filter((c) => c.shanten === 1 && c.ukeire > 0);
  const max = Math.max(...oneAway.map((c) => c.ukeire));
  const close = oneAway.filter((c) => c.ukeire >= max - 2);
  if (
    close.length < 2 ||
    close.reduce((sum, c) => sum + c.effectiveTiles.length, 0) > 24
  )
    return result;

  const own = furitenDiscards(state, seat);
  for (const candidate of close) {
    const after = [...state.hands[seat]];
    const index = after.findIndex(
      (tile) => getBaseTile(tile) === candidate.base,
    );
    if (index < 0) continue;
    after.splice(index, 1);
    let weighted = 0;
    for (const draw of candidate.effectiveTiles) {
      const copies = remainingOf(draw, visible);
      if (!copies) continue;
      const nextVisible = [...visible];
      nextVisible[draw]++;
      let best = 0;
      for (const next of evaluateDiscards(
        [...after, draw],
        melds,
        nextVisible,
      )) {
        if (next.shanten !== 0) continue;
        const furiten = isSutehaiFuriten(next.effectiveTiles, [
          ...own,
          candidate.base,
          next.base,
        ]);
        best = Math.max(best, next.ukeire * (furiten ? 0.25 : 1));
      }
      weighted += copies * best;
    }
    result.set(candidate.base, weighted / candidate.ukeire);
  }
  return result;
}

export interface AttackOutlook {
  points: number;
  waitTypes: number;
  remaining: number;
  /** 可以靠非直击超过上一名的荣和张数。 */
  promotingCopies?: number;
}

/** 听牌时实际按可见待牌加权；不依赖里宝、对手手牌或牌山内容。 */
export function attackOutlook(
  state: RiichiGameState,
  seat: number,
  hand: number[],
  shanten: number,
  visible: VisibleCounts,
  rules = DEFAULT_RIICHI_RULES,
  discard?: number,
): AttackOutlook {
  if (shanten !== 0)
    return {
      points: estimateHandPoints(state, seat, hand),
      waitTypes: 0,
      remaining: 0,
    };
  const waits = getWaits(hand, state.melds[seat]);
  // 任意一张待牌造成舍牌振听时，整组都无法荣和，包括刚准备打出的牌。
  const ownRiver = furitenDiscards(state, seat);
  if (discard !== undefined) ownRiver.push(discard);
  if (isSutehaiFuriten(waits, ownRiver)) {
    return { points: 0, waitTypes: 0, remaining: 0 };
  }
  const preview = {
    ...state,
    hands: state.hands.map((original, index) =>
      index === seat ? hand : original,
    ),
    riichiDeclared: state.riichiDeclared.map((original, index) =>
      index === seat
        ? discard !== undefined
          ? Boolean(state.turnOptions?.riichiDiscards.includes(discard))
          : isMenzhen(state.melds[seat]) &&
            state.scores[seat] >= 1000 &&
            state.wall.length >= 4
        : original,
    ),
  };
  const position = positionOutlook(state, seat, 0, rules);
  let promotingCopies = 0;
  let points = 0;
  let remaining = 0;
  let waitTypes = 0;
  for (const winningTile of waits) {
    const copies = remainingOf(getBaseTile(winningTile), visible);
    if (!copies) continue;
    const win = evaluateSeatWin({
      state: preview,
      seat,
      isTsumo: false,
      winningTile,
      preview: true,
      rules,
    });
    if (!win.legalWin) continue;
    if (
      position.late &&
      position.place > 0 &&
      win.totalPoints >= position.targetPoints
    )
      promotingCopies += copies;
    points += copies * win.totalPoints;
    remaining += copies;
    waitTypes++;
  }
  return {
    points: remaining ? points / remaining : 0,
    waitTypes,
    remaining,
    promotingCopies,
  };
}

/** 杠前只比较已知牌形，不假设岭上能摸到好牌，也不预读下张宝牌。 */
export function preservesKanOutlook(
  state: RiichiGameState,
  seat: number,
  hand: number[],
  melds: RiichiMeld[],
  beforeShanten: number,
  beforeWait: AttackOutlook | undefined,
  visible: VisibleCounts,
  rules: RiichiRuleConfig,
): boolean {
  const nextMelds = state.melds.map((current, index) =>
    index === seat ? melds : current,
  );
  if (shouldAbortOnSuukaikan(nextMelds)) return false;
  const afterShanten = getShanten(hand, melds);
  if (afterShanten > beforeShanten) return false;
  if (afterShanten !== 0) return true;
  const after = attackOutlook(
    { ...state, melds: nextMelds },
    seat,
    hand,
    0,
    visible,
    rules,
  );
  if (after.remaining === 0) return false;
  if (!beforeWait) return true;
  if ((beforeWait.promotingCopies ?? 0) > (after.promotingCopies ?? 0))
    return false;
  return after.remaining >= beforeWait.remaining;
}

/** 和了是否足以收场，以及非直击情况下改善顺位所需的最低收入。 */
export function positionOutlook(
  state: RiichiGameState,
  seat: number,
  points = 0,
  rules: RiichiRuleConfig = DEFAULT_RIICHI_RULES,
) {
  const ranking = rankSeatsByScore(state.scores);
  const place = ranking.indexOf(seat);
  const lastWind = state.matchLength === 'east' ? 0 : 1;
  const late =
    state.roundWind >= (state.matchLength === 'south' ? 1 : 0) &&
    (state.matchLength === 'south' ||
      state.roundWind > 0 ||
      state.roundNumber >= 3);
  const allLast =
    state.roundWind > lastWind ||
    (state.roundWind === lastWind && state.roundNumber === 4);
  const ahead = place > 0 ? ranking[place - 1] : null;
  const needed =
    ahead === null
      ? 0
      : state.scores[ahead] - state.scores[seat] + (seat > ahead ? 100 : 0);
  const projected = state.scores.map((score, index) =>
    index === seat
      ? score + points + state.riichiPot + state.honba * 300
      : score,
  );
  const ends =
    allLast &&
    resolveRiichiMatchEnd({
      scores: projected,
      roundWind: state.roundWind,
      roundNumber: state.roundNumber,
      dealer: state.dealer,
      dealerStays: seat === state.dealer,
      dealerWon: seat === state.dealer,
      matchLength: state.matchLength,
      rules: rules.matchEnd,
    }).end;
  return {
    late,
    allLast,
    place,
    needed,
    targetPoints: Math.max(0, needed - state.riichiPot - state.honba * 300),
    leading: late && place === 0,
    needsValue:
      late &&
      place === 3 &&
      points + state.riichiPot + state.honba * 300 < needed,
    unchangedFinish:
      ends && place > 0 && rankSeatsByScore(projected).indexOf(seat) === place,
  };
}

export function advancedStance(
  state: RiichiGameState,
  seat: number,
  shanten: number,
  attack: AttackOutlook,
  threat: number,
  expert: boolean,
  style?: CharacterStyle,
  rules = DEFAULT_RIICHI_RULES,
): 'attack' | 'balanced' | 'fold' {
  if (threat <= 0) return 'attack';
  const position = positionOutlook(state, seat, attack.points, rules);
  // 一副役牌和立直的紧迫性不同。弱信号先在同向听内绕打，避免过早拆手。
  if (expert && threat < 0.8 && state.wall.length >= 16) {
    if (threat < 0.4 && !position.leading) return 'attack';
    return 'balanced';
  }
  const comeback = style?.comebackBias ?? 0;
  const score = state.scores[seat];
  const otherScores = state.scores.filter((_, index) => index !== seat);
  const lead = score - Math.max(...otherScores);
  if (
    (expert || comeback >= 0.7) &&
    (position.leading || (comeback >= 0.7 && lead >= 6000))
  ) {
    if (shanten > 0 || attack.waitTypes < 2 || attack.points < 3900)
      return 'fold';
    return 'balanced';
  }
  const comebackRelief = comeback > 0 && lead <= -4000 ? comeback * 0.25 : 0;
  const pressure =
    threat *
    Math.max(0.55, 0.85 + (style?.defenseBias ?? 0.5) * 0.3 - comebackRelief);
  const mangan = seat === state.dealer ? 12000 : 8000;
  if (
    expert &&
    position.allLast &&
    position.place === 3 &&
    state.wall.length >= 4
  ) {
    // 末位需要追分时，优先保住能逆转的听口；不为远手无条件押牌。
    if (
      shanten === 0 &&
      attack.remaining > 0 &&
      (attack.promotingCopies || attack.points * 2 >= position.targetPoints)
    )
      return 'balanced';
    if (
      shanten === 1 &&
      attack.points >= position.targetPoints &&
      state.wall.length >= 12 &&
      pressure < 1.8
    )
      return 'balanced';
  }
  if (shanten >= 1) {
    if (attack.points < mangan || shanten >= 2 || state.wall.length < 16)
      return 'fold';
    return pressure < 1.8 ? 'balanced' : 'fold';
  }
  if (attack.remaining === 0) return 'fold';
  if (
    expert &&
    attack.remaining <= 2 &&
    attack.points < mangan &&
    (pressure >= 1.2 || state.wall.length < 20)
  )
    return 'fold';
  if (attack.waitTypes >= 2) return pressure >= 2.2 ? 'balanced' : 'attack';
  if (attack.points < mangan && (state.wall.length < 24 || pressure >= 1.8))
    return 'fold';
  return 'balanced';
}
