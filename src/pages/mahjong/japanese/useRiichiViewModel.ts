import { useMemo } from 'react';
import { formatMessage, getMessage, type Locale } from '@/lib/i18n';
import { getBaseTile } from '@/lib/mahjongRiichi';
import { getFuritenReason, isSutehaiFuriten } from '@/lib/riichiFuriten';
import { analyzeRiichiHand } from '@/lib/riichiRules';
import {
  evaluateSeatWin,
  getDecisionSeat,
  getSeatClaimOptions,
  getSeatTurnOptions,
} from './engine';
import { visibleCountsFor } from './engine/ai';
import { furitenDiscards, getWaits, removeTiles } from './engine/hand';
import { getTrainingAdvice } from './trainingAdvice';
import type { RiichiGameState } from './types';

type HintOption = { discardTile: number; waiting: number[]; line: string };
export type TenpaiHint = (
  | { kind: 'current'; waiting: number[]; line: string }
  | { kind: 'discard'; options: HintOption[] }
) & { remaining: (tile: number) => number };

function previewLine(
  state: RiichiGameState,
  hand: number[],
  waits: number[],
  locale: Locale,
  remaining: (tile: number) => number,
  discard?: number,
): string {
  const live = waits.filter((tile) => remaining(tile) > 0);
  if (!live.length) return getMessage(locale, 'riichi.coach.dead');
  const own = furitenDiscards(state, 0);
  const furiten = state.furitenStates[0];
  if (furiten.riichi || furiten.doujun) {
    return getMessage(
      locale,
      furiten.riichi ? 'riichi.furiten.riichi' : 'riichi.furiten.doujun',
    );
  }
  if (
    isSutehaiFuriten(waits, discard === undefined ? own : [...own, discard])
  ) {
    return getMessage(locale, 'riichi.coach.furiten');
  }
  const hands = [...state.hands];
  hands[0] = hand;
  const values = live
    .map((winningTile) =>
      evaluateSeatWin({
        state: { ...state, hands },
        seat: 0,
        isTsumo: false,
        winningTile,
        preview: true,
      }),
    )
    .filter((value) => value.legalWin);
  if (!values.length) return getMessage(locale, 'riichi.hint.noRonYaku');
  return formatMessage(locale, 'riichi.hint.ronPreview', {
    points: Math.max(...values.map((value) => value.totalPoints)),
  });
}

export function getTenpaiHint(
  state: RiichiGameState,
  locale: Locale,
  riichiSelecting = false,
): TenpaiHint | null {
  if (state.phase === 'end') return null;
  const hand = state.hands[0];
  const melds = state.melds[0];
  const visible = visibleCountsFor(state, 0);
  const remaining = (tile: number) =>
    Math.max(0, 4 - visible[getBaseTile(tile)]);
  const waits = getWaits(hand, melds);
  if (waits.length) {
    return {
      kind: 'current',
      waiting: waits,
      remaining,
      line: previewLine(state, hand, waits, locale, remaining),
    };
  }
  const turn = getSeatTurnOptions(state, 0);
  if (!turn) return null;
  const analysis = analyzeRiichiHand({ hand, melds });
  const options: HintOption[] = [];
  const allowed = new Set(
    riichiSelecting ? turn.riichiDiscards : turn.discardable,
  );
  const preview = riichiSelecting
    ? {
        ...state,
        riichiDeclared: state.riichiDeclared.map(
          (declared, seat) => seat === 0 || declared,
        ),
        doubleRiichi: state.doubleRiichi.map((value, seat) =>
          seat === 0 ? state.firstTurn[0] : value,
        ),
      }
    : state;
  // 赤五和普通五的进张相同，但留在手里的宝牌会改变预计打点。
  for (const discardTile of allowed) {
    const option = analysis.discardOptions.find(
      (item) => item.discard === getBaseTile(discardTile),
    );
    if (option?.shanten !== 0) continue;
    const after = removeTiles(hand, [discardTile]);
    if (!after) continue;
    options.push({
      discardTile,
      waiting: option.effectiveTiles,
      line: previewLine(
        preview,
        after,
        option.effectiveTiles,
        locale,
        remaining,
        discardTile,
      ),
    });
  }
  return options.length ? { kind: 'discard', options, remaining } : null;
}

/** 只派生展示信息；合法操作来自引擎，听牌预览仅在侧栏打开时计算。 */
export function useRiichiViewModel(
  game: RiichiGameState | null,
  hintsOpen: boolean,
  locale: Locale,
  riichiSelecting = false,
) {
  return useMemo(() => {
    const turn = game ? getSeatTurnOptions(game, 0) : null;
    const claim = game ? getSeatClaimOptions(game, 0) : null;
    const decisionSeat = game ? getDecisionSeat(game) : null;
    const hand =
      game && turn && game.drawnTile !== null
        ? (removeTiles(game.hands[0], [game.drawnTile]) ?? game.hands[0])
        : (game?.hands[0] ?? []);
    const reason = game
      ? getFuritenReason({
          waitingTiles: getWaits(hand, game.melds[0]),
          ownDiscards: furitenDiscards(game, 0),
          state: game.furitenStates[0],
        })
      : null;
    return {
      turn,
      claim,
      decisionSeat,
      isClaimPhase: game?.phase === 'claim',
      isMyClaim: Boolean(claim),
      hasAnyClaimOption: Boolean(claim),
      claimPlayer: decisionSeat,
      isMyTurn: Boolean(turn),
      myFuritenReason: reason
        ? getMessage(locale, `riichi.furiten.${reason}`)
        : null,
      tenpaiHint:
        game && hintsOpen ? getTenpaiHint(game, locale, riichiSelecting) : null,
      trainingAdvice:
        game && hintsOpen ? getTrainingAdvice(game, riichiSelecting) : null,
    };
  }, [game, hintsOpen, locale, riichiSelecting]);
}
