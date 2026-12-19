import type { Rivalry } from './riichiRivalry';

const lines: Record<string, [string, string][]> = {
  mio: [
    ['先把手牌理顺，再谈胜负。', 'Shape first. The rest will follow.'],
    [
      '上次你快了一步。这次我会跟上。',
      'One step faster last time. I’ll keep up.',
    ],
    ['上回那一局，你再想想？', 'Still thinking about our last game?'],
    ['牌形正好。立直。', 'The shape is right. Riichi.'],
    ['每一张都来得刚好。', 'Every tile fell into place.'],
  ],
  koharu: [
    ['这次我可要抢先立直！', 'I’ll call riichi first!'],
    ['上次输给你啦，这回可别眨眼！', 'You got me last time. Don’t blink!'],
    ['再赢你一次，我就信是实力啦！', 'One more win and I’ll call it skill!'],
    ['先到先得，立直！', 'First come, first served!'],
    ['等到了！就是这张！', 'Yes! That’s the one!'],
  ],
  yoru: [
    ['你先出牌。我看得见牌河。', 'Go ahead. I can read the river.'],
    ['上次让你走在前面了。', 'You slipped ahead last time.'],
    ['上次那一巡，你急了。', 'You rushed that turn last time.'],
    ['听见了吗？立直。', 'Hear that? Riichi.'],
    ['等的就是这一刻。', 'Just the moment I waited for.'],
  ],
  aya: [
    [
      '不到最后一局，谁都别急着庆祝。',
      'Save the celebration for the last hand.',
    ],
    ['上次你赢了。这回，留意分差。', 'You beat me last time. Watch the gap.'],
    ['上次的分差，还想再追一次吗？', 'Ready to chase me down again?'],
    ['这一千点，拿去做赌注。', 'A thousand points on this hand.'],
    ['现在，再看看点差。', 'Check the scores now.'],
  ],
};
export const featuredRivals = Object.keys(lines);
export function signature(id: string, kind: string, zh: boolean) {
  const index =
    kind === 'riichi'
      ? 3
      : kind === 'ron' || kind === 'tsumo' || kind === 'win'
        ? 4
        : -1;
  return lines[id]?.[index]?.[zh ? 0 : 1];
}
export function reunion(id: string, history: Rivalry | undefined, zh: boolean) {
  const last = history?.recent.at(-1);
  if (last?.reversal === 'won')
    return zh
      ? '上回你末局反超，这次我记住了。'
      : 'You caught me on the last hand. I remember.';
  if (last?.reversal === 'lost')
    return zh
      ? '还记得我末局反超的那一手吗？'
      : 'Remember my last-hand comeback?';
  if (history && history.streak >= 2)
    return zh
      ? `你已经连赢我 ${history.streak} 场了。再来！`
      : `You’ve beaten me ${history.streak} times in a row. Again!`;
  if (history && history.streak <= -2)
    return zh
      ? `我已经连赢 ${-history.streak} 场。这次你来追。`
      : `I’m on a ${-history.streak}-game streak. Catch me.`;
  return (
    lines[id]?.[last ? (last.won ? 1 : 2) : 0]?.[zh ? 0 : 1] ??
    (last
      ? zh
        ? last.won
          ? '上次输给你了，再来一场。'
          : '这回还想挑战我吗？'
        : last.won
          ? 'You won last time. Again?'
          : 'Another challenge?'
      : undefined)
  );
}
export function streakText(history: Rivalry, zh: boolean) {
  const n = Math.abs(history.streak);
  if (n === 1)
    return zh
      ? history.streak > 0
        ? '上次胜出'
        : '上次落败'
      : history.streak > 0
        ? 'Won last time'
        : 'Lost last time';
  return zh
    ? `${n} 连${history.streak > 0 ? '胜' : '败'}`
    : `${n} straight ${history.streak > 0 ? 'wins' : 'losses'}`;
}
