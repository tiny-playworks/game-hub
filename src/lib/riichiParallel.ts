import { getBaseTile } from './mahjongRiichi';
import { analyzeRiichiHand } from './riichiRules';
import { applyPracticeEvent, getPracticeAiEvent } from './riichiPractice';
import {
  createReplayBranch,
  isReplayBranchChoiceLegal,
  replayBranchScoreDelta,
  type ReplayBranchChoice,
  type ReplayBranchNode,
} from './riichiReplayBranch';
import { getDiscardAdvice } from '@/pages/mahjong/japanese/trainingAdvice';
import type { RiichiMatchState } from '@/pages/mahjong/japanese/engine/match';

export function sameChoice(a: ReplayBranchChoice, b: ReplayBranchChoice) {
  return a.tile === b.tile && a.riichi === b.riichi;
}

export function hasAlternative(node: ReplayBranchNode) {
  const opts = node.before.round.turnOptions;
  return (
    !!opts &&
    (opts.discardable.some((tile) => tile !== node.originalChoice.tile) ||
      opts.riichiDiscards.length > 0)
  );
}

/** 初选优先复盘建议；未列为关键手的巡目，优先比较同牌立直/默听或下一种牌效。 */
export function parallelChoices(
  node: ReplayBranchNode,
  preferred?: ReplayBranchChoice,
) {
  const {
    before: { round },
    viewerSeat,
    originalChoice,
    problem,
  } = node;
  const opts = round.turnOptions!;
  const analysis = analyzeRiichiHand({
    hand: round.hands[viewerSeat],
    melds: round.melds[viewerSeat],
  });
  const advice = new Map(
    opts.discardable.map(
      (tile) =>
        [tile, getDiscardAdvice(round, tile, analysis, viewerSeat)] as const,
    ),
  );
  const choices = [
    preferred,
    problem && {
      tile: problem.recommendedTile,
      riichi: problem.recommendedRiichi,
    },
    { tile: originalChoice.tile, riichi: !originalChoice.riichi },
    ...[...opts.discardable]
      .sort((a, b) => {
        const left = advice.get(a);
        const right = advice.get(b);
        if (!left || !right) return 0;
        return (
          left.shanten - right.shanten ||
          right.ukeire - left.ukeire ||
          left.danger - right.danger ||
          getBaseTile(a) - getBaseTile(b)
        );
      })
      .map((tile) => ({ tile, riichi: false })),
  ];
  const choice = choices.find(
    (item) =>
      item &&
      !sameChoice(item, originalChoice) &&
      isReplayBranchChoiceLegal(node, item),
  );
  return { choice: choice ?? originalChoice, advice };
}

interface DiscardStep extends ReplayBranchChoice {
  draw: number | null;
}
export interface ParallelLine {
  end: RiichiMatchState;
  delta: number;
  discards: DiscardStep[];
}

/** 两条路线只改变首个动作。自家由专家接手，其余座位沿用原角色、难度和规则。 */
export async function simulateLine(
  node: ReplayBranchNode,
  choice: ReplayBranchChoice,
  signal: AbortSignal,
): Promise<ParallelLine> {
  const run = createReplayBranch(node, choice);
  if (!run) throw new Error('Illegal branch choice');
  const match = run.initialMatch;
  match.seatAiLevels[node.viewerSeat] = 'expert';
  const discards: DiscardStep[] = [
    { ...choice, draw: node.before.round.drawnTile },
  ];
  let current = match;
  let slice = performance.now();
  for (let count = 0; current.status === 'playing'; count++) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    // 单局最多 70 摸，加上吃碰、杠和各家的响应。异常牌谱不能造成死循环。
    if (count >= 512) throw new Error('Branch step limit exceeded');
    const event = getPracticeAiEvent(current, null);
    if (!event) throw new Error('No legal continuation');
    if (
      (event.type === 'discard' || event.type === 'riichi') &&
      event.seat === node.viewerSeat
    ) {
      discards.push({
        tile: event.tile,
        riichi: event.type === 'riichi',
        draw: current.round.drawnTile,
      });
    }
    const next = applyPracticeEvent(current, event);
    if (!next) throw new Error('Invalid branch event');
    current = next;
    if (performance.now() - slice >= 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      slice = performance.now();
    }
  }
  const delta = replayBranchScoreDelta(node, current);
  if (delta === null) throw new Error('Missing settlement');
  return { end: current, delta, discards };
}
