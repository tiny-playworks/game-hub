import { describe, expect, it } from 'rstack/test';
import {
  coachFocus,
  practiceStats,
  planQuestions,
  type CoachItem,
} from '../src/lib/riichiCoach';
import {
  eligibleDecisions,
  type TrainingOverview,
} from '../src/lib/riichiTrainingOverview';
import type { PracticeNote } from '../src/lib/trainingNotebook';
import type { ReplayArchiveDetail } from '../shared/contracts/replay';

describe('日麻私教', () => {
  it('家庭桌仅采纳本人有手动标记的舍牌，旧牌谱、托管、超时和其他席位不入选', () => {
    const events = [
      { type: 'discard', seat: 1 },
      { type: 'riichi', seat: 1 },
      { type: 'discard', seat: 1, timeout: true },
      { type: 'discard', seat: 2 },
      { type: 'discard', seat: 1 },
      { type: 'ankan', seat: 1 },
    ];
    const decisions = events.map((_, frameIndex) => ({ frameIndex }));
    const detail = (source: string, manualFrames?: number[]) =>
      ({
        file: { events, manualFrames },
        summary: { source, viewerSeat: 1 },
      }) as unknown as ReplayArchiveDetail;
    expect(eligibleDecisions(decisions, detail('family'))).toEqual([]);
    expect(
      eligibleDecisions(decisions, detail('family', [0, 1, 2, 3, 5])),
    ).toEqual(decisions.slice(0, 2));
    expect(eligibleDecisions(decisions, detail('free'))).toEqual([
      decisions[0],
      decisions[1],
      decisions[4],
    ]);
  });
  it('不足五场按单场推荐，足量后按入选次数推荐', () => {
    const data = (hasEnoughSamples: boolean) =>
      ({
        summary: { hasEnoughSamples },
        replays: [
          { reasons: ['shanten'] },
          ...Array(4).fill({ reasons: ['ukeire'] }),
        ],
      }) as TrainingOverview;
    expect(coachFocus(data(false))?.category).toBe('shanten');
    expect(coachFocus(data(true))).toEqual({
      category: 'ukeire',
      count: 4,
      matches: 4,
    });
  });
  it('先安排到期题，再跨场选新题，同一帧只练一次且不提前重复', () => {
    const item = (matchId: string, frameIndex: number, category = 'ukeire') =>
      ({
        detail: { summary: { matchId } },
        problem: { id: frameIndex + category, category, frameIndex },
      }) as CoachItem;
    const note = (id: string, dueAt: number) =>
      ({
        id,
        source: 'replay',
        category: 'ukeire',
        attempts: [{ matched: dueAt === 1 }],
        dueAt,
      }) as PracticeNote;
    const notes = [note('replay:a:0shanten', 1), note('replay:b:1ukeire', 100)];
    const items = [
      item('a', 0),
      item('a', 0, 'shanten'),
      item('b', 1),
      item('c', 1),
      item('c', 2),
      item('d', 2),
      item('e', 4),
      item('f', 6),
      item('g', 7),
    ];
    const plan = planQuestions(items, notes, 'ukeire', 5);
    expect(plan.map((row) => row.detail.summary.matchId)).toEqual([
      'a',
      'c',
      'd',
      'e',
      'f',
    ]);
    expect(plan[0].due).toBe(true);
    expect(practiceStats(notes, 'ukeire')).toEqual({ total: 2, matched: 1 });
  });
});
