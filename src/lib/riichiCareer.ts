import type {
  JourneyAttemptInput,
  JourneyStageId,
  JourneyVariation,
} from '../../shared/contracts/journey';
import { readLocalResume, writeLocalResume } from './localResume';
import {
  restoreJourneyPosition,
  validateJourneyAttempt,
} from './riichiJourney';

export const stops = [
  'tea',
  'rain',
  'sea',
  'night',
  'dawn',
  'camellia',
] as const;
export type Stop = (typeof stops)[number];
type Copy = [string, string];
type Venue = {
  stage: JourneyStageId;
  variation?: JourneyVariation;
  needs: Stop[];
  name: Copy;
  line: Copy;
  stamp: Copy;
  goal?: Copy;
  ending: Copy;
};
export const venues: Record<Stop, Venue> = {
  tea: {
    stage: 'aoi-balance',
    needs: [],
    name: ['春日茶屋', 'Spring Teahouse'],
    ending: [
      '葵推来两封信。一封沾着雨水，一封还带着海盐的味道。先拆哪一封？',
      'Aoi slides two letters across the table. One is damp with rain, the other smells of salt. Which first?',
    ],
    stamp: ['茶', 'Tea'],
    line: [
      '茶还没凉。听牌后，记得抬头看一眼别人的牌河。',
      'The tea’s still warm. Once you’re ready, look up at the discards.',
    ],
  },
  rain: {
    stage: 'mio-defense',
    variation: '1',
    needs: ['tea'],
    name: ['雨夜酒馆', 'Rainy Tavern'],
    ending: [
      '雨停了。澪把一把铜钥匙留在杯底，钥匙上刻着一个月字。',
      'The rain stops. Mio leaves a brass key under your cup, engraved with a crescent.',
    ],
    stamp: ['雨', 'Rain'],
    line: [
      '听，雨声里夹着一声立直。这一巡，你敢打哪一张？',
      'A riichi call cuts through the rain. Which tile can you spare?',
    ],
  },
  sea: {
    stage: 'sora-value',
    needs: ['tea'],
    name: ['海边旅馆', 'Seaside Inn'],
    ending: [
      '空递给你一张清晨的船票。绫在对岸等你。',
      'Sora hands you a ticket for the first ferry. Aya is waiting across the bay.',
    ],
    stamp: ['潮', 'Tide'],
    line: [
      '退潮前赚一点就好。流局时，你的听牌也值钱。',
      'Take a profit before the tide turns. Even a ready hand at a draw can pay.',
    ],
  },
  night: {
    stage: 'yoru-reading',
    needs: ['rain'],
    name: ['月下棋室', 'Moonlit Hall'],
    ending: [
      '夜收起牌，把月印盖在信封背面。月与霞相合，旧馆才会开门。',
      'Yoru seals your letter with the moon. The old house opens when moon meets dawn.',
    ],
    stamp: ['月', 'Moon'],
    line: [
      '你在雨里学会了守。现在，你能守到反超我吗？',
      'You learned to defend in the rain. Can you finish ahead of me?',
    ],
    goal: [
      '不再新增明副露，不放铳，终局点数超过夜。',
      'Make no more open calls, avoid dealing in and finish ahead of Yoru.',
    ],
  },
  dawn: {
    stage: 'aya-riichi',
    variation: '2',
    needs: ['sea'],
    name: ['朝霞别馆', 'Sunrise Villa'],
    ending: [
      '绫笑着递来霞印。她说，月光下还有另一半。',
      'Aya gives you the dawn seal. Its other half lies in the moonlight.',
    ],
    stamp: ['霞', 'Dawn'],
    line: [
      '就剩这几巡了。把立直棒放下，跟我分个高低。',
      'Only a few turns left. Put down that stick and take me on.',
    ],
    goal: [
      '宣告立直，不放铳，终局点数超过绫。',
      'Declare riichi, avoid dealing in and finish ahead of Aya.',
    ],
  },
  camellia: {
    stage: 'tsubaki-finale',
    needs: ['night', 'dawn'],
    name: ['山茶旧馆', 'Camellia House'],
    ending: [
      '椿把新桌布铺好。下次来，这张桌子就留给你了。',
      'Tsubaki spreads a new cloth over the table. This seat is yours whenever you return.',
    ],
    stamp: ['椿', 'Bloom'],
    line: [
      '两封请柬，换一张老座位。赢我一次，这张鎏金桌布就送你。',
      'Two invitations earn you a seat. Outscore me and the gilded felt is yours.',
    ],
    goal: [
      '不放铳，终局点数超过椿。平分需要再战。',
      'Avoid dealing in and finish ahead of Tsubaki. A tie calls for a retry.',
    ],
  },
};
export type Passport = Partial<Record<Stop, number>>;
const sealSlot = (stop: Stop) => 'career-v1:seal:' + stop;
export const positionSlot = (stop: Stop) => 'career-v1:hand:' + stop;
export const unlocked = (stop: Stop, book: Passport) =>
  venues[stop].needs.every((id) => book[id] !== undefined);
export function passport(owner: string) {
  const book: Passport = {};
  for (const stop of stops) {
    const points = readLocalResume<number>(owner, sealSlot(stop))?.data;
    if (
      typeof points === 'number' &&
      Number.isSafeInteger(points) &&
      unlocked(stop, book)
    )
      book[stop] = points;
  }
  return book;
}
export function matchesStop(stop: Stop, input: JourneyAttemptInput) {
  const v = venues[stop];
  return input?.stageId === v.stage && input.variation === v.variation;
}
// No currency or account ledger. A stamp is the best cleared score for this device and player.
export function settleCareer(
  owner: string,
  stop: Stop,
  input: JourneyAttemptInput,
) {
  const book = passport(owner);
  if (!unlocked(stop, book) || !matchesStop(stop, input))
    throw Error('Wrong career stop');
  const evaluation = validateJourneyAttempt(input);
  const match = restoreJourneyPosition(input);
  const result = match.round.result!;
  const scores = result.settlement.newScores;
  const dealtIn =
    result.type === 'win' && result.wins.some((w) => w.ronFrom === 0);
  const duel = stop === 'night' || stop === 'dawn' || stop === 'camellia';
  const metGoal = stop === 'camellia' ? !dealtIn : evaluation.completed;
  const completed = metGoal && (!duel || scores[0] > scores[1]);
  const saved =
    !completed ||
    (book[stop] ?? -Infinity) >= evaluation.pointsDelta ||
    writeLocalResume(owner, sealSlot(stop), evaluation.pointsDelta);
  return {
    completed,
    saved,
    first: completed && book[stop] === undefined,
    delta: evaluation.pointsDelta,
    failure: metGoal
      ? null
      : dealtIn
        ? 'journey.failure.dealtIn'
        : evaluation.failureReasonKey,
    result,
    characters: match.seatCharacters,
  };
}
