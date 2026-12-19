import { test, expect } from 'rstack/test';
import {
  createJourneyMatch,
  restoreJourneyPosition,
} from '../src/lib/riichiJourney';
import {
  JOURNEY_CONTENT_VERSION,
  type JourneyAttemptInput,
} from '../shared/contracts/journey';
import { getPracticeAiEvent } from '../src/lib/riichiPractice';
import {
  applyEvent,
  toReplayFile,
} from '../src/pages/mahjong/japanese/engine/match';
import {
  passport,
  positionSlot,
  settleCareer,
  unlocked,
  venues,
  type Stop,
} from '../src/lib/riichiCareer';
import { readLocalResume, writeLocalResume } from '../src/lib/localResume';

function play(
  stop: Stop,
  complete = true,
  skipRiichi = false,
): JourneyAttemptInput {
  const { stage, variation } = venues[stop];
  let m = createJourneyMatch(stage, variation);
  while (complete && m.status === 'playing' && m.events.length < 260) {
    const e = getPracticeAiEvent(m, 0) ?? getPracticeAiEvent(m, null)!;
    m = applyEvent(
      m,
      skipRiichi && e.type === 'riichi' && e.seat === 0
        ? { ...e, type: 'discard' }
        : e,
    )!.match;
  }
  return {
    attemptId: 'test-' + stop,
    stageId: stage,
    variation,
    contentVersion: JOURNEY_CONTENT_VERSION,
    replay: toReplayFile(m),
  };
}
test('two playable paths converge only after both rivals, then the hidden table can be cleared', () => {
  const owner = 'member:campaign';
  const clear = (s: Stop) => settleCareer(owner, s, play(s));
  expect(() => clear('sea')).toThrow();
  expect(clear('tea').first).toBe(true);
  expect(clear('tea').first).toBe(false);
  expect(clear('sea').completed).toBe(true);
  expect(clear('dawn').completed).toBe(true);
  expect(unlocked('camellia', passport(owner))).toBe(false);
  expect(clear('rain').completed).toBe(true);
  expect(clear('night').completed).toBe(true);
  expect(unlocked('camellia', passport(owner))).toBe(true);
  expect(clear('camellia').completed).toBe(true);
  expect(Object.keys(passport(owner))).toHaveLength(6);
  expect(passport('member:friend')).toEqual({});
}, 20000);
test('an exit keeps the correct hand with no stamp and no changes to classic Journey', () => {
  const owner = 'member:saving',
    input = play('tea', false);
  expect(writeLocalResume(owner, positionSlot('tea'), input)).toBe(true);
  const saved = readLocalResume<JourneyAttemptInput>(
    owner,
    positionSlot('tea'),
  )!.data;
  expect(restoreJourneyPosition(saved).status).toBe('playing');
  expect(readLocalResume(owner, 'journey:aoi-balance:main')).toBeNull();
  expect(() => settleCareer(owner, 'tea', input)).toThrow();
  expect(passport(owner)).toEqual({});
});
test('another table, altered seed and truncated replay cannot award seals', () => {
  const owner = 'member:invalid',
    input = play('tea');
  expect(() => settleCareer(owner, 'tea', play('sea'))).toThrow();
  const { replay } = input;
  expect(() =>
    settleCareer(owner, 'tea', {
      ...input,
      replay: { ...replay, seed: replay.seed + 1 },
    }),
  ).toThrow();
  expect(() =>
    settleCareer(owner, 'tea', {
      ...input,
      replay: { ...replay, events: replay.events.slice(0, -1) },
    }),
  ).toThrow();
  expect(passport(owner)).toEqual({});
});

test('beating Aya without the required declaration gives no stamp and cannot erase an earlier win', () => {
  const owner = 'member:rematch';
  for (const s of ['tea', 'sea'] as const) settleCareer(owner, s, play(s));
  const failed = play('dawn', true, true);
  const verdict = settleCareer(owner, 'dawn', failed);
  expect(verdict.completed).toBe(false);
  expect(verdict.failure).toBe('journey.failure.noRiichi');
  expect(passport(owner).dawn).toBeUndefined();
  const won = settleCareer(owner, 'dawn', play('dawn'));
  expect(won.completed).toBe(true);
  settleCareer(owner, 'dawn', failed);
  expect(passport(owner).dawn).toBe(won.delta);
}, 15000);
