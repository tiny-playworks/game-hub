export type GuessHeat = 'hot' | 'warm' | 'cool' | 'cold' | 'correct';
export type GuessTrend = 'warmer' | 'colder' | 'same' | null;

export interface GuessHeatResult {
  heat: GuessHeat;
  /** 0..1 normalized closeness to answer (1 = exact match) */
  closeness: number;
  ratio: number;
}

/**
 * Percentage-scaled heat calculation so 1-500 and 1-1000 feel responsive
 * instead of marking nearly every guess as "cold".
 */
export function evaluateGuessHeat(
  distance: number,
  rangeSpan: number,
): GuessHeatResult {
  const safeSpan = Math.max(1, rangeSpan);
  if (distance === 0) return { heat: 'correct', closeness: 1, ratio: 0 };
  const ratio = distance / safeSpan;
  const closeness = Math.max(0, Math.min(1, 1 - Math.sqrt(ratio)));
  if (ratio <= 0.035) return { heat: 'hot', closeness, ratio };
  if (ratio <= 0.1) return { heat: 'warm', closeness, ratio };
  if (ratio <= 0.25) return { heat: 'cool', closeness, ratio };
  return { heat: 'cold', closeness, ratio };
}

export function evaluateGuessTrend(
  prevDistance: number | null,
  currentDistance: number,
): GuessTrend {
  if (prevDistance === null || currentDistance === 0) return null;
  if (currentDistance < prevDistance) return 'warmer';
  if (currentDistance > prevDistance) return 'colder';
  return 'same';
}

export function computeGuessScore(
  attempts: number,
  timeLeft: number,
  rangeSpan: number,
): number {
  const optimal = Math.max(1, Math.ceil(Math.log2(rangeSpan + 1)));
  const efficiency = Math.max(0.25, optimal / Math.max(1, attempts));
  return Math.max(10, Math.round(timeLeft * 10 * efficiency));
}
