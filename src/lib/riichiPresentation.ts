import type { PaymentDetail, SettlementResult } from './riichiSettlement';
import type { RiichiWinResult } from '@/pages/mahjong/japanese/types';

export type ScoreTier =
  'mangan' | 'haneman' | 'baiman' | 'sanbaiman' | 'yakuman' | 'doubleYakuman';

/** Use the same basic-point cap as settlement, including 3 han 70 fu. */
export function getScoreTier(
  win: Pick<RiichiWinResult, 'han' | 'fu' | 'yakuman'>,
): ScoreTier | null {
  if (win.yakuman >= 2) return 'doubleYakuman';
  if (win.yakuman > 0 || win.han >= 13) return 'yakuman';
  if (win.han >= 11) return 'sanbaiman';
  if (win.han >= 8) return 'baiman';
  if (win.han >= 6) return 'haneman';
  if (win.han >= 5 || win.fu * 2 ** (win.han + 2) >= 2000) return 'mangan';
  return null;
}

export const BONUS_YAKU_IDS = new Set(['53', '54']);

export function winTimeline(wins: RiichiWinResult[]) {
  const yakuCount = Math.max(
    0,
    ...wins.map(
      (win) => win.yaku.filter((yaku) => !BONUS_YAKU_IDS.has(yaku.id)).length,
    ),
  );
  const bonusAt = 400 + yakuCount * 180;
  const scoreAt = bonusAt + 300;
  return { bonusAt, scoreAt, finalAt: scoreAt + 400 };
}

/** Pull exactly one winning tile out of the sorted hand, preserving red fives. */
export function winningHand(
  win: Pick<RiichiWinResult, 'hand' | 'winningTile'>,
) {
  const tiles = [...win.hand];
  const index = tiles.lastIndexOf(win.winningTile);
  if (index >= 0) tiles.splice(index, 1);
  return tiles;
}

export const specialYakuIds = ['37', '38', '39', '40', '41'] as const;
export function specialYaku(win: Pick<RiichiWinResult, 'yaku'>) {
  return specialYakuIds.filter((id) =>
    win.yaku.some((item) => String(item.id) === id),
  );
}

// Preserve payment direction and the engine's order, including riichi pots (-1).
export function transferRows(payments: readonly PaymentDetail[]) {
  const rows = new Map<
    string,
    {
      from: number;
      to: number;
      amount: number;
      parts: Partial<Record<PaymentDetail['reason'], number>>;
    }
  >();
  for (const { from, to, amount, reason } of payments) {
    if (amount <= 0 || from === to) continue;
    const key = from + '>' + to;
    const row: ReturnType<typeof rows.get> = rows.get(key) ?? {
      from,
      to,
      amount: 0,
      parts: {},
    };
    row.amount += amount;
    row.parts[reason] = (row.parts[reason] ?? 0) + amount;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function newLeader({
  newScores,
  deltas,
}: Pick<SettlementResult, 'newScores' | 'deltas'>) {
  const seat = newScores.indexOf(Math.max(...newScores));
  if (seat < 0 || newScores.some((v, i) => i !== seat && v >= newScores[seat]))
    return null;
  const before = newScores.map((v, i) => v - deltas[i]);
  return before[seat] < Math.max(...before) ? seat : null;
}
export function isLastHand(
  length: 'east' | 'south',
  wind: number,
  round: number,
) {
  return wind === (length === 'south' ? 1 : 0) && round === 4;
}
