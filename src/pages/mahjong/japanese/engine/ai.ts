/**
 * 日麻 AI：按向听数 / 进张选牌，按期望综合判断立直、鸣牌与攻守。
 * 纯函数、无随机：相同局面总是给出相同决策，便于回放与测试。
 */
import {
  getBaseTile,
  getDoraFromIndicator,
  isMenzhen,
  isYaochuu,
} from '@/lib/mahjongRiichi';
import type { CharacterStyle } from '@/lib/playerCharacters';
import {
  evaluateDefensiveDanger,
  evaluateTileDanger,
  evaluateTileValue,
  isYakuhaiBase,
  type OpponentView,
} from '@/lib/riichiAi';
import {
  addVisible,
  type DiscardCandidate,
  emptyVisibleCounts,
  evaluateDiscards,
  getShanten,
  remainingOf,
  type VisibleCounts,
} from '@/lib/riichiShanten';
import type {
  ClaimResponse,
  RiichiGameState,
  RiichiMeld,
  SeatClaimOptions,
} from '../types';
import {
  advancedStance,
  type AttackOutlook,
  attackOutlook,
  estimateHandPoints,
  nextWaitQuality,
  positionOutlook,
  suspectedFlushSuit,
} from './aiStrategy';
import { evaluateSeatWin } from './evaluate';
import { getWaits, removeTiles, takeByBase } from './hand';
import type { RiichiEvent } from './match';
import { getKuikaeForbiddenBases } from './options';
import {
  DEFAULT_RIICHI_RULES,
  type RiichiAiLevel,
  type RiichiRuleConfig,
} from './rules';

function isAdvanced(level: RiichiAiLevel): boolean {
  return level === 'strong' || level === 'expert';
}

type TurnEvent = Extract<
  RiichiEvent,
  { type: 'discard' | 'riichi' | 'tsumo' | 'ankan' | 'kakan' | 'kyuushu' }
>;

export function getSeatWindOf(state: RiichiGameState, seat: number): number {
  return (seat - state.dealer + 4) % 4;
}

/** 该座位视角下每种牌的可见枚数 */
export function visibleCountsFor(
  state: RiichiGameState,
  seat: number,
): VisibleCounts {
  const counts = emptyVisibleCounts();
  addVisible(counts, state.hands[seat]);
  for (const pile of state.discardPiles) addVisible(counts, pile);
  for (const melds of state.melds) {
    for (const meld of melds) addVisible(counts, meld.tiles);
  }
  addVisible(counts, state.doraIndicators);
  return counts;
}

export function opponentViewOf(
  state: RiichiGameState,
  opp: number,
): OpponentView {
  return {
    discards: state.discardPiles[opp],
    safeAfterRiichi: state.riichiSafeTiles[opp],
    riichi: state.riichiDeclared[opp],
    riichiIndex: state.riichiDiscardIndex[opp],
    meldCount: state.melds[opp].filter((m) => m.type !== 'angang').length,
  };
}

/** 对手威胁度：立直 1；多副露 0.3~0.6；庄家加权 */
export function threatOf(
  state: RiichiGameState,
  opp: number,
  level: RiichiAiLevel = 'standard',
): number {
  let threat = 0;
  if (state.riichiDeclared[opp]) {
    threat = 1;
  } else {
    const open = state.melds[opp].filter((m) => m.type !== 'angang');
    if (open.length >= 2) threat = 0.3 + 0.15 * (open.length - 2);
    if (open.length >= 3) threat += 0.15;
  }
  if (level === 'expert' && suspectedFlushSuit(state, opp) !== null)
    threat = Math.max(threat, 0.75);
  if (threat > 0 && opp === state.dealer) threat *= 1.3;
  if (threat > 0 && state.wall.length < 20) threat *= 1.15;
  return threat;
}

export function dangerFor(
  state: RiichiGameState,
  seat: number,
  tile: number,
  visible: VisibleCounts,
  level: RiichiAiLevel = 'standard',
): number {
  let danger = 0;
  for (let opp = 0; opp < 4; opp++) {
    if (opp === seat) continue;
    const threat = threatOf(state, opp, level);
    if (threat <= 0) continue;
    let risk = (
      isAdvanced(level) ? evaluateDefensiveDanger : evaluateTileDanger
    )(tile, opponentViewOf(state, opp), visible);
    if (level === 'expert' && risk > 0) {
      const base = getBaseTile(tile);
      const suit = base < 27 ? Math.floor(base / 9) : null;
      const flush = suspectedFlushSuit(state, opp);
      if (flush !== null && (suit === flush || base >= 27)) risk *= 1.5;
      for (const indicator of state.doraIndicators) {
        const dora = getDoraFromIndicator(indicator);
        if (base === dora) risk *= 1.4;
        else if (
          base < 27 &&
          dora < 27 &&
          Math.floor(dora / 9) === suit &&
          Math.abs(base - dora) <= 2
        )
          risk *= 1.15;
      }
      if (
        base < 27 &&
        state.discardPiles[opp].slice(0, 4).some((early) => {
          const discarded = getBaseTile(early);
          return (
            discarded < 27 &&
            Math.floor(discarded / 9) === suit &&
            Math.abs(discarded - base) <= 2
          );
        })
      )
        risk *= 0.85;
    }
    danger += threat * risk;
  }
  return danger;
}

function totalThreat(
  state: RiichiGameState,
  seat: number,
  level: RiichiAiLevel = 'standard',
): number {
  let sum = 0;
  for (let opp = 0; opp < 4; opp++)
    if (opp !== seat) sum += threatOf(state, opp, level);
  return sum;
}

function candidateMap(
  cands: DiscardCandidate[],
): Map<number, DiscardCandidate> {
  return new Map(cands.map((c) => [c.base, c]));
}

type Stance = 'attack' | 'balanced' | 'fold';

function chooseStance(
  state: RiichiGameState,
  seat: number,
  bestShanten: number,
  level: RiichiAiLevel,
  style?: CharacterStyle,
): Stance {
  if (level === 'beginner' && !style) return 'attack';
  const threat = totalThreat(state, seat);
  if (threat <= 0) return 'attack';
  const comeback = style?.comebackBias ?? 0;
  const score = state.scores[seat];
  const maxOther = Math.max(
    ...state.scores.filter((_, index) => index !== seat),
  );
  const lead = score - maxOther;
  const effectiveDefense = Math.min(
    1,
    Math.max(
      0,
      (style?.defenseBias ?? 0) +
        (comeback > 0
          ? lead >= 6000
            ? comeback * 0.25
            : lead <= -4000
              ? -comeback * 0.3
              : 0
          : 0),
    ),
  );
  // 只看自己的牌与公开信息；打点高时稍晚弃和，防守型角色更早收手。
  const value = style
    ? state.hands[seat].reduce(
        (sum, tile) =>
          sum +
          evaluateTileValue(tile, state.hands[seat], {
            doraIndicators: state.doraIndicators,
            seatWind: getSeatWindOf(state, seat),
            roundWind: state.roundWind,
          }),
        0,
      )
    : 0;
  const valueSupport = style
    ? Math.min(value / 6, 1) * style.valueBias * 0.4
    : 0;
  if (bestShanten <= 0) {
    if (style && effectiveDefense >= 0.8 && threat >= 1.2 && value < 2)
      return 'fold';
    return threat >= 2.2 - effectiveDefense * 1.4 + valueSupport
      ? 'balanced'
      : 'attack';
  }
  if (bestShanten === 1) {
    const threshold = style ? 1.7 - effectiveDefense * 1.2 + valueSupport : 1.2;
    return state.wall.length >= 24 && threat < threshold ? 'balanced' : 'fold';
  }
  if (style && effectiveDefense < 0.35 && threat < 1.25)
    return level === 'beginner' ? 'attack' : 'balanced';
  return 'fold';
}

function pickDiscard(
  state: RiichiGameState,
  seat: number,
  tiles: readonly number[],
  cands: Map<number, DiscardCandidate>,
  stance: Stance,
  visible: VisibleCounts,
  level: RiichiAiLevel,
  style?: CharacterStyle,
  rules: RiichiRuleConfig = DEFAULT_RIICHI_RULES,
  waits?: ReadonlyMap<number, AttackOutlook>,
  future?: ReadonlyMap<number, number>,
): number {
  const hand = state.hands[seat];
  const valueCtx = {
    doraIndicators: state.doraIndicators,
    seatWind: getSeatWindOf(state, seat),
    roundWind: state.roundWind,
    meldTiles: style
      ? state.melds[seat].flatMap((meld) => meld.tiles)
      : undefined,
  };
  let best = tiles[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  const position =
    level === 'expert'
      ? positionOutlook(state, seat, estimateHandPoints(state, seat), rules)
      : null;
  for (const tile of tiles) {
    const cand = cands.get(getBaseTile(tile));
    const shanten = cand?.shanten ?? 8;
    const ukeire = cand?.ukeire ?? 0;
    const efficiency = -shanten * 100 + ukeire;
    const value =
      level === 'beginner' && !style
        ? 0
        : evaluateTileValue(tile, hand, valueCtx, style);
    const edgeBonus = isYaochuu(tile) ? 0.5 : 0;
    // 强档全押时严格按向听 → 进张 → 打点排序；价值项有界，不越过一枚进张。
    const retainedValue = -value / (1 + Math.abs(value));
    // 专家听牌时保留自摸机会的权重，主要比较能荣和的枚数、待牌种类和打点。
    const ron = waits?.get(tile);
    const quality = ron
      ? ukeire * 2 +
        ron.remaining * 8 +
        ron.waitTypes * 2 +
        Math.min(ron.points / 1000, 12) * (position?.needsValue ? 3 : 1)
      : ukeire * 10 + Math.min(24, (future?.get(getBaseTile(tile)) ?? 0) * 3);
    const attackScore = isAdvanced(level)
      ? -shanten * 10000 + quality + retainedValue + edgeBonus * 0.01
      : efficiency - value * (level === 'beginner' ? 2.5 : 4) + edgeBonus;
    const danger =
      stance === 'attack' && level === 'beginner' && !style
        ? 0
        : dangerFor(state, seat, tile, visible, level);
    const defenseWeight = style ? 0.4 + style.defenseBias * 1.4 : 1;
    const score = isAdvanced(level)
      ? stance === 'fold'
        ? -danger * 1e9 + attackScore
        : attackScore -
          danger * (stance === 'balanced' ? 250 : 0) * defenseWeight +
          (position?.needsValue ? retainedValue * 45 : 0)
      : stance === 'fold'
        ? -danger * 1000 + attackScore * 0.01
        : stance === 'balanced'
          ? attackScore - danger * 60 * defenseWeight
          : attackScore - danger * 8 * defenseWeight;
    if (score > bestScore || (score === bestScore && tile > best)) {
      bestScore = score;
      best = tile;
    }
  }
  return best;
}

function hasYakuWithoutRiichi(
  state: RiichiGameState,
  seat: number,
  hand13: number[],
): boolean {
  const waits = getWaits(hand13, state.melds[seat]);
  if (waits.length === 0) return false;
  const preview: RiichiGameState = {
    ...state,
    hands: state.hands.map((h, i) => (i === seat ? hand13 : h)),
  };
  return waits.some((w) => {
    try {
      return evaluateSeatWin({
        state: preview,
        seat,
        isTsumo: false,
        winningTile: w,
        preview: true,
      }).legalWin;
    } catch {
      return false;
    }
  });
}

/** 按可见待牌加权比较默听与立直打点，并考虑余巡、庄位与末局点差。 */
function shouldDeclareRiichi(
  state: RiichiGameState,
  seat: number,
  hand13: number[],
  waitRemaining: number,
  level: RiichiAiLevel,
  style?: CharacterStyle,
  rules: RiichiRuleConfig = DEFAULT_RIICHI_RULES,
): boolean {
  if (waitRemaining <= 0) return false;
  if (level === 'beginner' && !style) return true;
  const visible = visibleCountsFor(state, seat);
  const preview = {
    ...state,
    hands: state.hands.map((hand, index) => (index === seat ? hand13 : hand)),
  };
  const declared = {
    ...preview,
    riichiDeclared: state.riichiDeclared.map(
      (value, index) => index === seat || value,
    ),
    doubleRiichi: state.doubleRiichi.map((value, index) =>
      index === seat ? state.firstTurn[seat] : value,
    ),
  };
  let damaPoints = 0;
  let riichiPoints = 0;
  let legalDamaCopies = 0;
  let waitTypes = 0;
  for (const winningTile of getWaits(hand13, state.melds[seat])) {
    const copies = remainingOf(getBaseTile(winningTile), visible);
    if (copies === 0) continue;
    waitTypes++;
    const dama = evaluateSeatWin({
      state: preview,
      seat,
      isTsumo: false,
      winningTile,
      preview: true,
      rules,
    });
    const riichi = evaluateSeatWin({
      state: declared,
      seat,
      isTsumo: false,
      winningTile,
      preview: true,
      rules,
    });
    damaPoints += dama.totalPoints * copies;
    riichiPoints += riichi.totalPoints * copies;
    if (dama.legalWin) legalDamaCopies += copies;
  }
  if (
    level === 'expert' &&
    state.wall.length < 16 &&
    (waitTypes < 2 || waitRemaining < 4)
  )
    return false;
  if (legalDamaCopies === 0) return true;
  damaPoints /= waitRemaining;
  riichiPoints /= waitRemaining;
  if (isAdvanced(level)) {
    const position = positionOutlook(state, seat, damaPoints, rules);
    const needsRiichi =
      level === 'expert' &&
      (position.needsValue || position.unchangedFinish) &&
      riichiPoints > damaPoints;
    if (
      !needsRiichi &&
      (damaPoints >= (seat === state.dealer ? 12000 : 8000) ||
        (waitTypes >= 2 && damaPoints >= (seat === state.dealer ? 5800 : 3900)))
    )
      return false;
    if (level === 'expert') {
      if (position.leading) return false;
      if (needsRiichi && state.wall.length >= 16) return true;
      if (
        totalThreat(state, seat, level) === 0 &&
        waitTypes >= 2 &&
        state.wall.length >= 24
      )
        return true;
    }
  }

  const lastWind = state.matchLength === 'east' ? 0 : 1;
  const allLast =
    state.roundWind > lastWind ||
    (state.roundWind === lastWind && state.roundNumber === 4);
  const score = state.scores[seat];
  const otherScores = state.scores.filter((_, index) => index !== seat);
  const lead = score - Math.max(...otherScores);
  const threat = totalThreat(state, seat);
  if (allLast && lead >= 8000 && threat > 0) return false;

  const unseen = Math.max(
    waitRemaining,
    136 - visible.reduce((sum, count) => sum + count, 0),
  );
  // 仅使用公开信息估计后续摸牌与他家舍牌机会；不读取他家手牌内容。
  const winChance =
    1 - Math.exp((-waitRemaining * state.wall.length * 0.4) / unseen);
  const nextScore = Math.min(...otherScores.filter((points) => points > score));
  const gap = nextScore - score;
  if (allLast && damaPoints < gap && riichiPoints >= gap && winChance >= 0.1)
    return true;
  const valueWeight =
    (seat === state.dealer ? 1.15 : 1) * (allLast && lead < 0 ? 1.35 : 1);
  const addedValue = (riichiPoints - damaPoints) * winChance * valueWeight;
  const stickRisk = 1000 * (1 - winChance);
  const flexibilityCost = threat * (state.wall.length < 20 ? 600 : 300);
  if (style) {
    const comeback = style.comebackBias ?? 0;
    const aggression = Math.min(
      1,
      Math.max(
        0,
        style.riichiAggression +
          (comeback > 0
            ? lead <= -4000
              ? comeback * 0.25
              : lead >= 6000
                ? -comeback * 0.3
                : 0
            : 0),
      ),
    );
    const poorWaitCost =
      Math.max(0, 4 - waitRemaining) * 250 * (1 - aggression);
    return (
      addedValue + (aggression - 0.5) * 800 >
      stickRisk * (1.8 - aggression * 1.5) +
        flexibilityCost * (1.6 - aggression) +
        poorWaitCost
    );
  }
  return addedValue > stickRisk + flexibilityCost;
}

export function decideAiTurn(
  state: RiichiGameState,
  seat: number,
  level: RiichiAiLevel,
  style?: CharacterStyle,
  rules: RiichiRuleConfig = DEFAULT_RIICHI_RULES,
): TurnEvent | null {
  const opts = state.turnOptions;
  if (state.phase !== 'discard' || state.currentPlayer !== seat || !opts) {
    return null;
  }
  if (opts.tsumo) return { type: 'tsumo', seat };

  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const visible = visibleCountsFor(state, seat);
  const cands = candidateMap(evaluateDiscards(hand, melds, visible));
  const discardable = opts.discardable;
  const bestShanten = Math.min(
    ...discardable.map((t) => cands.get(getBaseTile(t))?.shanten ?? 8),
  );

  if (opts.kyuushu && (level === 'beginner' || bestShanten >= 3)) {
    return { type: 'kyuushu', seat };
  }

  if (state.riichiDeclared[seat]) {
    if (opts.ankan.length > 0)
      return { type: 'ankan', seat, tiles: opts.ankan[0] };
    return { type: 'discard', seat, tile: discardable[0] };
  }

  // 每种实际舍牌只评估一次，攻守判断和最终出牌共用，不读取他家的暗牌。
  const waits = new Map<number, AttackOutlook>();
  if (level === 'expert' && bestShanten === 0) {
    for (const tile of new Set(discardable)) {
      if (cands.get(getBaseTile(tile))?.shanten !== 0) continue;
      const after = removeTiles(hand, [tile]);
      if (after)
        waits.set(
          tile,
          attackOutlook(state, seat, after, 0, visible, rules, tile),
        );
    }
  }
  const future =
    level === 'expert' && bestShanten === 1
      ? nextWaitQuality(
          state,
          seat,
          [...new Set(discardable.map(getBaseTile))].flatMap(
            (base) => cands.get(base) ?? [],
          ),
          visible,
        )
      : undefined;
  const choose = (tiles: readonly number[], stance: Stance) =>
    pickDiscard(
      state,
      seat,
      tiles,
      cands,
      stance,
      visible,
      level,
      style,
      rules,
      waits,
      future,
    );
  const attackChoice = isAdvanced(level) ? choose(discardable, 'attack') : null;
  const attackHand =
    attackChoice === null ? null : removeTiles(hand, [attackChoice]);
  const stance = attackHand
    ? advancedStance(
        state,
        seat,
        bestShanten,
        (attackChoice !== null ? waits.get(attackChoice) : undefined) ??
          attackOutlook(state, seat, attackHand, bestShanten, visible, rules),
        totalThreat(state, seat, level),
        level === 'expert',
        style,
        rules,
      )
    : chooseStance(state, seat, bestShanten, level, style);

  if (
    stance !== 'fold' &&
    (!isAdvanced(level) || totalThreat(state, seat, level) === 0)
  ) {
    for (const option of opts.ankan) {
      const rest = removeTiles(hand, option);
      if (!rest) continue;
      const after = getShanten(rest, [
        ...melds,
        { type: 'angang', tiles: option },
      ]);
      if (after <= bestShanten) return { type: 'ankan', seat, tiles: option };
    }
    if (
      stance === 'attack' &&
      opts.kakan.length > 0 &&
      totalThreat(state, seat) === 0
    ) {
      const k = opts.kakan[0];
      return { type: 'kakan', seat, meldIndex: k.meldIndex, tile: k.tile };
    }
  }

  const tile = choose(discardable, stance);
  if (opts.riichiDiscards.length > 0 && stance !== 'fold') {
    // 专家不会为了立直改打更危险的牌，也不锁死振听或已无余量的听口。
    const choice =
      level === 'expert' ? tile : choose(opts.riichiDiscards, stance);
    const hand13 = removeTiles(hand, [choice]);
    const remaining =
      waits.get(choice)?.remaining ??
      cands.get(getBaseTile(choice))?.ukeire ??
      0;
    if (
      hand13 &&
      opts.riichiDiscards.includes(choice) &&
      shouldDeclareRiichi(state, seat, hand13, remaining, level, style, rules)
    ) {
      return { type: 'riichi', seat, tile: choice };
    }
  }
  return { type: 'discard', seat, tile };
}

function allTilesOf(
  hand: readonly number[],
  melds: readonly RiichiMeld[],
): number[] {
  return [...hand, ...melds.flatMap((m) => m.tiles)];
}

function tanyaoPossible(
  tiles: readonly number[],
  hand: readonly number[],
): boolean {
  const meldTiles = tiles.slice(hand.length);
  if (meldTiles.some(isYaochuu)) return false;
  return !hand.some(isYaochuu);
}

function honitsuTendency(tiles: readonly number[]): boolean {
  const suitCounts = [0, 0, 0];
  for (const t of tiles) {
    const b = getBaseTile(t);
    if (b < 27) suitCounts[Math.floor(b / 9)]++;
  }
  const main = suitCounts.indexOf(Math.max(...suitCounts));
  const others = suitCounts.reduce((s, c, i) => (i === main ? s : s + c), 0);
  return others === 0;
}

interface CallPlan {
  response: ClaimResponse;
  shanten: number;
  ukeire: number;
  points: number;
}

function evaluateCall(
  state: RiichiGameState,
  seat: number,
  consumed: number[],
  meld: RiichiMeld,
  forbidden: number[],
  visible: VisibleCounts,
  level: RiichiAiLevel,
  rules: RiichiRuleConfig,
): { shanten: number; ukeire: number; points: number } | null {
  const rest = removeTiles(state.hands[seat], consumed);
  if (!rest) return null;
  const melds = [...state.melds[seat], meld];
  const forbiddenSet = new Set(forbidden);
  const cands = evaluateDiscards(rest, melds, visible).filter((candidate) => {
    if (forbiddenSet.has(candidate.base)) return false;
    const discarded = rest.find((tile) => getBaseTile(tile) === candidate.base);
    if (discarded === undefined) return false;
    const hand = removeTiles(rest, [discarded]);
    if (!hand) return false;
    if (level === 'expert' && candidate.shanten === 0) {
      const preview = {
        ...state,
        melds: state.melds.map((original, index) =>
          index === seat ? melds : original,
        ),
        turnOptions: null,
      };
      const ron = attackOutlook(
        preview,
        seat,
        hand,
        0,
        visible,
        rules,
        discarded,
      );
      return ron.remaining > 0;
    }
    return callHasYaku(state, seat, hand, melds, candidate.shanten);
  });
  if (cands.length === 0) return null;
  const best = cands.reduce((a, b) =>
    a.shanten !== b.shanten
      ? a.shanten < b.shanten
        ? a
        : b
      : a.ukeire >= b.ukeire
        ? a
        : b,
  );
  const discarded = rest.find((tile) => getBaseTile(tile) === best.base);
  if (discarded === undefined) return null;
  const after = removeTiles(rest, [discarded]);
  if (!after) return null;
  return {
    shanten: best.shanten,
    ukeire: best.ukeire,
    points: estimateHandPoints(state, seat, after, melds),
  };
}

function callHasYaku(
  state: RiichiGameState,
  seat: number,
  hand: number[],
  melds: RiichiMeld[],
  shanten: number,
): boolean {
  if (shanten === 0) {
    const preview = {
      ...state,
      hands: state.hands.map((original, index) =>
        index === seat ? hand : original,
      ),
      melds: state.melds.map((original, index) =>
        index === seat ? melds : original,
      ),
    };
    return hasYakuWithoutRiichi(preview, seat, hand);
  }
  const seatWind = getSeatWindOf(state, seat);
  if (
    hand.some(
      (t) =>
        isYakuhaiBase(getBaseTile(t), seatWind, state.roundWind) &&
        hand.filter((x) => getBaseTile(x) === getBaseTile(t)).length >= 3,
    )
  ) {
    return true;
  }
  if (
    melds.some(
      (m) =>
        m.type !== 'chi' &&
        isYakuhaiBase(getBaseTile(m.tiles[0]), seatWind, state.roundWind),
    )
  ) {
    return true;
  }
  const tiles = allTilesOf(hand, melds);
  return tanyaoPossible(tiles, hand) || honitsuTendency(tiles);
}

export function decideAiClaim(
  state: RiichiGameState,
  seat: number,
  level: RiichiAiLevel,
  style?: CharacterStyle,
  rules: RiichiRuleConfig = DEFAULT_RIICHI_RULES,
): ClaimResponse {
  const claim = state.claim;
  const options: SeatClaimOptions | null = claim?.options[seat] ?? null;
  if (!claim || !options) return { type: 'pass' };
  if (options.ron) return { type: 'ron' };
  if (state.riichiDeclared[seat]) return { type: 'pass' };

  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const current = getShanten(hand, melds);
  const visible = visibleCountsFor(state, seat);
  if (
    isAdvanced(level) &&
    advancedStance(
      state,
      seat,
      current,
      attackOutlook(state, seat, hand, current, visible, rules),
      totalThreat(state, seat, level),
      level === 'expert',
      style,
      rules,
    ) === 'fold'
  )
    return { type: 'pass' };
  if (
    !isAdvanced(level) &&
    current >= 1 &&
    (style
      ? chooseStance(state, seat, current, level, style) === 'fold'
      : level === 'standard' && totalThreat(state, seat) >= 1)
  ) {
    return { type: 'pass' };
  }
  const tile = claim.tile;
  const base = getBaseTile(tile);
  const plans: CallPlan[] = [];

  if (options.pon) {
    const taken = takeByBase(hand, base, 2);
    if (taken) {
      const meld: RiichiMeld = {
        type: 'peng',
        tiles: [...taken.taken, tile],
        fromPlayer: claim.from,
      };
      const result = evaluateCall(
        state,
        seat,
        taken.taken,
        meld,
        getKuikaeForbiddenBases(tile, null),
        visible,
        level,
        rules,
      );
      if (result) {
        plans.push({ response: { type: 'pon' }, ...result });
      }
    }
  }
  for (const pair of options.chi) {
    const meld: RiichiMeld = {
      type: 'chi',
      tiles: [...pair, tile],
      fromPlayer: claim.from,
    };
    const result = evaluateCall(
      state,
      seat,
      pair,
      meld,
      getKuikaeForbiddenBases(tile, pair),
      visible,
      level,
      rules,
    );
    if (result) {
      plans.push({ response: { type: 'chi', tiles: pair }, ...result });
    }
  }

  const improving = plans.filter((p) => {
    if (level === 'expert') {
      // 末位保留门清打点路线；领先允许有役鸣牌提速。不会拒绝已经合法的和了。
      const position = positionOutlook(state, seat, p.points, rules);
      if (isMenzhen(melds) && (position.needsValue || position.unchangedFinish))
        return false;
      if (position.leading && p.shanten < current) return true;
    }
    if (!style) return p.shanten < current;
    if (p.shanten > current) return false;
    if (p.shanten === current)
      return style.callAggression >= 0.8 && p.ukeire >= 12;
    // 门清型只为听牌、明确役牌或显著提速副露；速攻型接受所有有役计划。
    return (
      !isMenzhen(melds) ||
      style.callAggression >= 0.5 ||
      p.shanten === 0 ||
      current - p.shanten >= 2 ||
      (style.callAggression >= 0.25 &&
        isYakuhaiBase(base, getSeatWindOf(state, seat), state.roundWind))
    );
  });
  if (improving.length === 0) {
    const taken = options.minkan ? takeByBase(hand, base, 3) : null;
    const nextMelds: RiichiMeld[] = taken
      ? [...melds, { type: 'mingang', tiles: [...taken.taken, tile] }]
      : melds;
    const kanHasYaku = style
      ? style.callAggression >= 0.5 &&
        taken !== null &&
        callHasYaku(
          state,
          seat,
          taken.rest,
          nextMelds,
          getShanten(taken.rest, nextMelds),
        )
      : isYakuhaiBase(base, getSeatWindOf(state, seat), state.roundWind) &&
        !isMenzhen(melds);
    if (
      options.minkan &&
      (level !== 'beginner' || style) &&
      current <= (style && style.callAggression >= 0.75 ? 2 : 1) &&
      totalThreat(state, seat, level) === 0 &&
      kanHasYaku
    ) {
      return { type: 'minkan' };
    }
    return { type: 'pass' };
  }
  improving.sort((a, b) => a.shanten - b.shanten || b.ukeire - a.ukeire);
  return improving[0].response;
}
