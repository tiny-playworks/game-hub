/** Public, finished-match facts only. Positive results always favour the viewer. */
export type Duel = {
  won: boolean;
  gap?: number;
  reversal?: 'won' | 'lost';
  family: boolean;
};
export type Rivalry = {
  streak: number;
  comebacks: number;
  recent: Duel[];
};

export function normalizeRivalry(
  value: Rivalry | undefined,
  matches: number,
): Rivalry | undefined {
  if (!value || !matches || !Array.isArray(value.recent)) return;
  const recent = value.recent
    .filter((d) => d && typeof d.won === 'boolean')
    .slice(-Math.min(5, matches))
    .map((d) => ({
      won: d.won,
      family: d.family === true,
      gap: Number.isSafeInteger(d.gap) ? d.gap : undefined,
      reversal:
        d.reversal === (d.won ? 'won' : 'lost') ? d.reversal : undefined,
    }));
  const last = recent.at(-1);
  if (!last) return;
  const streak = Number.isSafeInteger(value.streak)
    ? Math.min(matches, Math.max(1, Math.abs(value.streak)))
    : 1;
  const comebacks = Number.isSafeInteger(value.comebacks)
    ? Math.max(0, Math.min(matches, value.comebacks))
    : 0;
  return { recent, streak: last.won ? streak : -streak, comebacks };
}

export function recordDuel(
  previous: Rivalry | undefined,
  won: boolean,
  seat: number,
  facts: { startScores?: number[]; finalScores?: number[]; family?: boolean },
): Rivalry {
  const gap = (scores?: number[]) =>
    scores?.length === 4 && scores.every(Number.isSafeInteger)
      ? scores[0] - scores[seat]
      : undefined;
  const before = gap(facts.startScores);
  const after = gap(facts.finalScores);
  // Strict score swings only. A tied score settled by seat order is not a comeback.
  const reversal =
    before !== undefined && after !== undefined && before * after < 0
      ? won
        ? 'won'
        : 'lost'
      : undefined;
  const old = previous?.streak ?? 0;
  return {
    streak: won ? Math.max(0, old) + 1 : Math.min(0, old) - 1,
    comebacks: (previous?.comebacks ?? 0) + Number(reversal === 'won'),
    recent: [
      ...(previous?.recent ?? []).slice(-4),
      { won, gap: after, reversal, family: !!facts.family },
    ],
  };
}

export function relativeSeats<T>(values: readonly T[], viewer: number): T[] {
  return [0, 1, 2, 3].map((offset) => values[(viewer + offset) % 4]);
}
