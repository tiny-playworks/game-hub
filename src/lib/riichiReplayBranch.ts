import type {
  ReplayArchiveSummary,
  TrainingProblem,
} from '../../shared/contracts/replay';
import type { MatchReview } from './riichiMatchReview';
import { copyPracticeMatch } from './riichiPractice';
import {
  applyEvent,
  RIICHI_MATCH_VERSION,
  type RiichiEvent,
  type RiichiMatchState,
  type RiichiReplayFile,
} from '@/pages/mahjong/japanese/engine/match';

export type ReplayBranchChoice = { tile: number; riichi: boolean };

export interface ReplayBranchNode {
  sourceMatchId: string;
  sourceFrameIndex: number;
  viewerSeat: number;
  before: RiichiMatchState;
  originalEnd: RiichiMatchState;
  originalChoice: ReplayBranchChoice;
  /** 普通回放里的任意决策点不一定是错题。 */
  problem?: TrainingProblem;
}

export interface ReplayBranchRun {
  node: ReplayBranchNode;
  choice: ReplayBranchChoice;
  initialMatch: RiichiMatchState;
  /** Session-only provenance; never archived as a formal match. */
  provenance: {
    version: 1;
    sourceMatchId: string;
    frameIndex: number;
    viewerSeat: number;
    choice: ReplayBranchChoice;
  };
}

export type ReplayBranchAvailability =
  | { available: true; node: ReplayBranchNode }
  | { available: false; reasonKey: string };

/** Review frame k is the state BEFORE source event k. Only own discard turns qualify. */
export function getReplayBranchAvailability(
  file: RiichiReplayFile,
  review: MatchReview,
  summary: Pick<ReplayArchiveSummary, 'source' | 'matchId' | 'viewerSeat'>,
  problem: TrainingProblem,
  practiceRound = false,
): ReplayBranchAvailability {
  const unavailable = (reason: string): ReplayBranchAvailability => ({
    available: false,
    reasonKey: `riichi.branch.unavailable.${reason}`,
  });
  if (summary.source === 'family') return unavailable('family');
  if (summary.source !== 'free' && summary.source !== 'ai-ranked')
    return unavailable('source');
  const seat = summary.viewerSeat;
  const index = problem.frameIndex;
  if (
    seat !== review.viewerSeat ||
    seat !== problem.viewerSeat ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= file.events.length
  )
    return unavailable('incomplete');
  const event = file.events[index];
  if (
    !event ||
    (event.type !== 'discard' && event.type !== 'riichi') ||
    event.seat !== seat
  )
    return unavailable('action');
  const node = replayDecisionNodes(
    file,
    review.frames,
    summary,
    practiceRound,
  ).find((item) => item.sourceFrameIndex === index);
  if (
    !node ||
    node.originalChoice.tile !== problem.playedTile ||
    node.originalChoice.riichi !== problem.playerRiichi
  )
    return unavailable('incomplete');
  return { available: true, node: { ...node, problem } };
}

/** 每个节点引用动作发生前的快照。只允许已完成的单机牌谱，巡礼仅开放玩家接管之后的部分。 */
export function replayDecisionNodes(
  file: RiichiReplayFile,
  frames: RiichiMatchState[],
  summary: Pick<ReplayArchiveSummary, 'source' | 'matchId' | 'viewerSeat'>,
  practiceRound = false,
  startIndex = 0,
): ReplayBranchNode[] {
  const seat = summary.viewerSeat;
  const status = frames.at(-1)?.status;
  if (
    (summary.source !== 'free' && summary.source !== 'ai-ranked') ||
    file.version !== RIICHI_MATCH_VERSION ||
    !Number.isInteger(seat) ||
    seat < 0 ||
    seat > 3 ||
    frames.length !== file.events.length + 1 ||
    (status !== 'matchEnd' && !(practiceRound && status === 'roundEnd'))
  )
    return [];
  const nodes: ReplayBranchNode[] = [];
  let end: RiichiMatchState | undefined;
  for (
    let index = file.events.length - 1;
    index >= Math.max(0, startIndex);
    index--
  ) {
    const next = frames[index + 1];
    if (!next) continue;
    if (next.round.phase === 'end' && next.round.result) end = next;
    const event = file.events[index];
    if (
      !event ||
      (event.type !== 'discard' && event.type !== 'riichi') ||
      event.seat !== seat
    )
      continue;
    const before = frames[index];
    if (
      !end ||
      !before ||
      end.round.roundId !== before.round.roundId ||
      before.seed !== file.seed ||
      before.events.length !== index ||
      before.status !== 'playing' ||
      before.round.phase !== 'discard' ||
      before.round.currentPlayer !== seat ||
      before.round.turnOptions?.seat !== seat
    )
      continue;
    const node: ReplayBranchNode = {
      sourceMatchId: summary.matchId,
      sourceFrameIndex: index,
      viewerSeat: seat,
      before,
      originalEnd: end,
      originalChoice: { tile: event.tile, riichi: event.type === 'riichi' },
    };
    if (isReplayBranchChoiceLegal(node, node.originalChoice)) nodes.push(node);
  }
  return nodes.reverse();
}

export function isReplayBranchChoiceLegal(
  node: ReplayBranchNode,
  choice: ReplayBranchChoice,
): boolean {
  const options = node.before.round.turnOptions;
  if (!options || options.seat !== node.viewerSeat) return false;
  return (
    choice.riichi ? options.riichiDiscards : options.discardable
  ).includes(choice.tile);
}

/** Applies a legal alternative to a deep, unranked practice copy and ignores every effect. */
export function createReplayBranch(
  node: ReplayBranchNode,
  choice: ReplayBranchChoice,
): ReplayBranchRun | null {
  if (!isReplayBranchChoiceLegal(node, choice)) return null;
  const practice = copyPracticeMatch(node.before);
  const event: RiichiEvent = {
    type: choice.riichi ? 'riichi' : 'discard',
    seat: node.viewerSeat,
    tile: choice.tile,
  };
  const step = applyEvent(practice, event);
  if (!step) return null;
  return {
    node,
    choice: { ...choice },
    initialMatch: step.match,
    provenance: {
      version: 1,
      sourceMatchId: node.sourceMatchId,
      frameIndex: node.sourceFrameIndex,
      viewerSeat: node.viewerSeat,
      choice: { ...choice },
    },
  };
}

/** Decision-to-settlement delta includes any riichi deposit paid after branching. */
export function replayBranchScoreDelta(
  node: ReplayBranchNode,
  end: RiichiMatchState,
): number | null {
  if (end.round.roundId !== node.before.round.roundId || !end.round.result)
    return null;
  return (
    end.round.result.settlement.newScores[node.viewerSeat] -
    node.before.round.scores[node.viewerSeat]
  );
}

export function replayBranchOutcomeKey(
  end: RiichiMatchState,
  viewerSeat: number,
): string {
  const result = end.round.result;
  if (!result) return 'riichi.branch.outcome.unavailable';
  if (result.type === 'draw') return 'riichi.branch.outcome.draw';
  if (result.wins.some((win) => win.winner === viewerSeat))
    return 'riichi.branch.outcome.win';
  if (result.wins.some((win) => win.ronFrom === viewerSeat))
    return 'riichi.branch.outcome.dealIn';
  return 'riichi.branch.outcome.otherWin';
}
