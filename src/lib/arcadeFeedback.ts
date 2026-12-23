import {
  getLastSemanticSfxTime,
  playArcadeSfx,
} from './arcadeAudio';

/** Observe score/turn changes, never animation frames or hidden opponent cards. */
export function arcadeFeedbackToken(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const outer = raw as Record<string, unknown>;
  const state =
    outer.state && typeof outer.state === 'object'
      ? (outer.state as Record<string, unknown>)
      : outer;
  const keys = [
    'score',
    'moves',
    'moveCount',
    'turnCount',
    'tricksPlayed',
    'lines',
    'maxTile',
    'currentPlayer',
    'matchedPairs',
    'status',
  ];
  const values = keys.map((key) => state[key] ?? outer[key] ?? null);
  // Board games already provide public boards in their snapshot.
  if (Array.isArray(state.board)) values.push(state.board);
  return JSON.stringify(values);
}

export function playArcadeFeedback(
  kind: 'move' | 'win' | 'lose' | 'record',
): void {
  // Skip generic fallback move blip when a game just emitted a semantic SFX.
  if (kind === 'move' && Date.now() - getLastSemanticSfxTime() < 260) return;
  playArcadeSfx(kind);
}
