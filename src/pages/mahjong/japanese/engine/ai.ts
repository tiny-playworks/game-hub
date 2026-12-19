/**
 * 日麻 AI：按向听数 / 进张选牌，按期望综合判断立直、鸣牌与攻守。
 * 纯函数、无随机：相同局面总是给出相同决策，便于回放与测试。
 */
import {
  getBaseTile,
  isKanMeld,
  isMenzhen,
  isYaochuu,
} from '@/lib/mahjongRiichi';
import type { CharacterStyle } from '@/lib/playerCharacters';
import { evaluateTileValue, isYakuhaiBase } from '@/lib/riichiAi';
import { analyzeRiichiHand } from '@/lib/riichiRules';
import {
  addVisible,
  countRemaining,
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
  SeatTurnOptions,
} from '../types';
import { readDefense, threatOf } from './aiDefense';
import {
  advancedStance,
  type AttackOutlook,
  attackOutlook,
  estimateHandPoints,
  nextWaitQuality,
  positionOutlook,
  preservesKanOutlook,
} from './aiStrategy';
import { evaluateSeatWin } from './evaluate';
import { getWaits, removeTiles, takeByBase } from './hand';
import type { RiichiEvent } from './match';
import { getKuikaeForbiddenBases } from './options';
import { previewCallDiscard } from './round';
import {
  DEFAULT_RIICHI_RULES,
  type RiichiAiLevel,
  type RiichiRuleConfig,
} from './rules';

export { dangerFor, opponentViewOf, threatOf } from './aiDefense';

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
  defense: ReturnType<typeof readDefense>,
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
  const valueBias = style?.valueBias ?? 0.5;
  const defenseWeight = style ? 0.4 + style.defenseBias * 1.4 : 1;
  const canRon =
    waits && [...waits.values()].some((wait) => wait.remaining > 0);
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
        Math.min(ron.points / 1000, 12) * (0.5 + valueBias * 2) +
        (ron.promotingCopies ?? 0) * (position?.allLast ? 12 : 3) -
        (canRon && !ron.remaining ? 80 : 0)
      : ukeire * 10 + Math.min(24, (future?.get(getBaseTile(tile)) ?? 0) * 3);
    // 专家让重打点、偏染手的角色在牌效接近时保留关键牌，强档仍严格按进张排序。
    const keepWeight =
      level === 'expert' && shanten > 0
        ? 1 + 14 * Math.max(valueBias, style?.flushBias ?? 0)
        : 1;
    // 包牌与放铳分开判断：现物仍可被碰，弃和时仍优先确保不放铳。
    const paoCost =
      rules.pao && defense.paoTiles.has(getBaseTile(tile)) ? 1000 : 0;
    const attackScore = isAdvanced(level)
      ? -shanten * 10000 +
        quality +
        retainedValue * keepWeight -
        paoCost +
        edgeBonus * 0.01
      : efficiency - value * (level === 'beginner' ? 2.5 : 4) + edgeBonus;
    const danger =
      stance === 'attack' && level === 'beginner' && !style
        ? 0
        : defense.danger(tile);
    // 进攻时也允许专家为避开危险牌让出少量进张。弃和时仍先比较绝对安全性。
    const riskWeight =
      stance === 'balanced' ? 250 : level === 'expert' ? 15 : 0;
    const score = isAdvanced(level)
      ? stance === 'fold'
        ? -danger * 1e9 + attackScore
        : attackScore -
          danger * riskWeight * defenseWeight +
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
  let damaPromotes = 0;
  let riichiPromotes = 0;
  const target = positionOutlook(state, seat, 0, rules).targetPoints;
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
    if (dama.legalWin) {
      legalDamaCopies += copies;
      if (dama.totalPoints >= target) damaPromotes += copies;
    }
    if (riichi.legalWin && riichi.totalPoints >= target)
      riichiPromotes += copies;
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
  // A flexible tenpai protects a lead without locking the hand. Keep the
  // riichi option if a wait has no yaku or a higher score can change placement.
  if (style?.preferDama && legalDamaCopies >= waitRemaining &&
      state.scores.every((points, index) => index === seat || state.scores[seat] > points) &&
      (damaPoints >= 2000 || totalThreat(state, seat, level) > 0)) return false;
  if (isAdvanced(level)) {
    const position = positionOutlook(state, seat, damaPoints, rules);
    if (level === 'expert' && position.allLast && position.place > 0) {
      // 逐张比较能越位的听口，不能把少数高番牌的收入摊到所有待牌上。
      if (damaPromotes === waitRemaining) return false;
      if (riichiPromotes > damaPromotes) return true;
    }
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
  const threat = totalThreat(state, seat, level);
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

/** 实战与吃碰预演共用同一次选牌流程，预演不触发摸牌、结算或其他玩家的决策。 */
function planDiscard(
  state: RiichiGameState,
  seat: number,
  opts: SeatTurnOptions,
  level: RiichiAiLevel,
  style: CharacterStyle | undefined,
  rules: RiichiRuleConfig,
  visible: VisibleCounts,
) {
  const defense = readDefense(state, seat, visible, level);
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const cands = candidateMap(evaluateDiscards(hand, melds, visible));
  const discardable = opts.discardable;
  const bestShanten = Math.min(
    ...discardable.map((t) => cands.get(getBaseTile(t))?.shanten ?? 8),
  );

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
      defense,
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
        defense.threat,
        level === 'expert',
        style,
        rules,
      )
    : chooseStance(state, seat, bestShanten, level, style);

  const tile =
    stance === 'attack' && attackChoice !== null
      ? attackChoice
      : choose(discardable, stance);
  return { tile, stance, cands, bestShanten, waits, choose, defense };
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

  const { discardable } = opts;
  if (state.riichiDeclared[seat]) {
    // 立直后的暗杠已由规则层检查待牌，专家还会避免打断一发或给追立者翻宝牌。
    if (
      opts.ankan.length > 0 &&
      (level !== 'expert' ||
        (!state.ippatsuPossible[seat] &&
          totalThreat(state, seat, level) === 0 &&
          (state.doraIndicators.length < 4 ||
            state.melds[seat].filter(isKanMeld).length === 3)))
    )
      return { type: 'ankan', seat, tiles: opts.ankan[0] };
    return { type: 'discard', seat, tile: discardable[0] };
  }

  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const visible = visibleCountsFor(state, seat);
  const { tile, stance, cands, bestShanten, waits, choose, defense } =
    planDiscard(state, seat, opts, level, style, rules, visible);
  if (opts.kyuushu && (level === 'beginner' || bestShanten >= 3)) {
    return { type: 'kyuushu', seat };
  }

  if (stance !== 'fold' && (!isAdvanced(level) || defense.threat === 0)) {
    for (const option of opts.ankan) {
      const rest = removeTiles(hand, option);
      if (!rest) continue;
      const nextMelds: RiichiMeld[] = [
        ...melds,
        { type: 'angang', tiles: option },
      ];
      const keep =
        level === 'expert'
          ? preservesKanOutlook(
              state,
              seat,
              rest,
              nextMelds,
              bestShanten,
              waits.get(tile),
              visible,
              rules,
            )
          : getShanten(rest, nextMelds) <= bestShanten;
      if (keep) return { type: 'ankan', seat, tiles: option };
    }
    if (stance === 'attack' && defense.threat === 0) {
      for (const k of opts.kakan) {
        if (level === 'expert') {
          const rest = removeTiles(hand, [k.tile]);
          const nextMelds = melds.map((meld, index) =>
            index === k.meldIndex
              ? {
                  ...meld,
                  type: 'kakan' as const,
                  tiles: [...meld.tiles, k.tile],
                }
              : meld,
          );
          if (
            !rest ||
            !preservesKanOutlook(
              state,
              seat,
              rest,
              nextMelds,
              bestShanten,
              waits.get(tile),
              visible,
              rules,
            )
          )
            continue;
        }
        return { type: 'kakan', seat, meldIndex: k.meldIndex, tile: k.tile };
      }
    }
  }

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
  danger: number;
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
  style?: CharacterStyle,
): Omit<CallPlan, 'response'> | null {
  const rest = removeTiles(state.hands[seat], consumed);
  if (!rest) return null;
  const melds = [...state.melds[seat], meld];
  const blocked = rules.kuikae ? forbidden : [];
  if (level === 'expert') {
    // 吃碰只在公开区域和自己手里挪牌，可见总数不变。
    const preview = previewCallDiscard(state, seat, rest, melds, blocked);
    if (!preview?.turnOptions.discardable.length) return null;
    const plan = planDiscard(
      preview,
      seat,
      preview.turnOptions,
      level,
      style,
      rules,
      visible,
    );
    const choice = plan.cands.get(getBaseTile(plan.tile));
    if (!choice || plan.stance === 'fold') return null;
    const after = removeTiles(rest, [plan.tile]);
    if (!after) return null;
    const wait = plan.waits.get(plan.tile);
    if (choice.shanten === 0) {
      if (!wait?.remaining) return null;
    } else if (!callHasYaku(preview, seat, after, melds, choice.shanten)) {
      return null;
    }
    if (rules.pao && plan.defense.paoTiles.has(getBaseTile(plan.tile)))
      return null;
    const danger = plan.defense.danger(plan.tile);
    const points =
      wait?.points ?? estimateHandPoints(preview, seat, after, melds);
    // 鸣立直宣言牌后，供托和顺位都按宣言棒支付后的局面计算。
    const position = positionOutlook(preview, seat, points, rules);
    if (
      isMenzhen(state.melds[seat]) &&
      !wait?.promotingCopies &&
      (position.needsValue || position.unchangedFinish)
    )
      return null;
    // 不能只比较鸣牌后向听数；如果必须打危险牌，廉价愚形不值得追。
    const tolerance = 1.2 - (style?.defenseBias ?? 0.5) * 0.65;
    if (
      danger > tolerance &&
      points < (seat === state.dealer ? 5800 : 3900) &&
      (choice.shanten > 0 || (wait?.remaining ?? 0) < 5)
    )
      return null;
    return {
      shanten: choice.shanten,
      ukeire: wait?.remaining ?? choice.ukeire,
      points,
      danger,
    };
  }
  const forbiddenSet = new Set(blocked);
  const cands = evaluateDiscards(rest, melds, visible).filter((candidate) => {
    if (forbiddenSet.has(candidate.base)) return false;
    const discarded = rest.find((tile) => getBaseTile(tile) === candidate.base);
    if (discarded === undefined) return false;
    const hand = removeTiles(rest, [discarded]);
    if (!hand) return false;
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
    danger: 0,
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
  let analysis: ReturnType<typeof analyzeRiichiHand>;
  try {
    analysis = analyzeRiichiHand({ hand, melds });
  } catch {
    return { type: 'pass' };
  }
  const current = analysis.shanten;
  const visible = visibleCountsFor(state, seat);
  if (
    // 专家允许预演一向听鸣牌后能否安全入听，再按实际出牌判断。
    isAdvanced(level) &&
    !(level === 'expert' && current === 1) &&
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
        calledTile: tile,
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
        style,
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
      calledTile: tile,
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
      style,
    );
    if (result) {
      plans.push({ response: { type: 'chi', tiles: pair }, ...result });
    }
  }

  // 同向听鸣牌需有净收益，不能因为绝对进张多就把更宽的门清手打开。
  const currentUkeire =
    level === 'expert' ? countRemaining(analysis.effectiveTiles, visible) : 0;
  const improving = plans.filter((p) => {
    if (level === 'expert') {
      if (
        p.shanten < current &&
        positionOutlook(state, seat, p.points, rules).leading
      )
        return true;
    }
    if (!style) return p.shanten < current;
    if (p.shanten > current) return false;
    if (p.shanten === current)
      return (
        style.callAggression >= 0.8 &&
        p.ukeire >= Math.max(12, currentUkeire + 4)
      );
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
      kanHasYaku &&
      taken &&
      (level !== 'expert' ||
        preservesKanOutlook(
          state,
          seat,
          taken.rest,
          nextMelds,
          current,
          current === 0
            ? attackOutlook(state, seat, hand, current, visible, rules)
            : undefined,
          visible,
          rules,
        ))
    ) {
      return { type: 'minkan' };
    }
    return { type: 'pass' };
  }
  const callQuality = (plan: CallPlan) =>
    level === 'expert'
      ? plan.ukeire +
        Math.min(12, plan.points / 1000) * (style?.valueBias ?? 0.5) -
        plan.danger * (3 + 6 * (style?.defenseBias ?? 0.5))
      : plan.ukeire;
  improving.sort(
    (a, b) => a.shanten - b.shanten || callQuality(b) - callQuality(a),
  );
  return improving[0].response;
}
