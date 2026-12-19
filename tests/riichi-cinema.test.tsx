import { test, expect } from 'rstack/test';
import { render, fireEvent } from '@testing-library/react';
import { LocaleProvider } from '../src/contexts/LocaleContext';
import { ScoreFlow, WinSeal } from '../src/components/riichi/RoundCinema';
import {
  isLastHand,
  newLeader,
  specialYaku,
  transferRows,
} from '../src/lib/riichiPresentation';
import { settleWins } from '../src/lib/riichiSettlement';

const settlement = settleWins({
  scores: [30000, 24000, 22000, 22000],
  dealer: 0,
  honba: 1,
  riichiPot: 2000,
  ronFrom: 0,
  wins: [
    { winner: 1, isTsumo: false, baseTen: 8000 },
    { winner: 2, isTsumo: false, baseTen: 3900 },
  ],
});
const win = {
  isTsumo: false,
  han: 6,
  fu: 30,
  yakuman: 0,
  yaku: ['37', '53', '37', '40'].map((id) => ({ id, name: id, han: 1 })),
};

test('double ron keeps the second payee distinct and awards sticks only once', () => {
  const rows = transferRows(settlement.payments);
  expect(rows).toHaveLength(3);
  expect(rows).toContainEqual({
    from: 0,
    to: 1,
    amount: 8300,
    parts: { ron: 8000, honba: 300 },
  });
  expect(rows).toContainEqual({
    from: 0,
    to: 2,
    amount: 3900,
    parts: { ron: 3900 },
  });
  expect(rows).toContainEqual({
    from: -1,
    to: 1,
    amount: 2000,
    parts: { riichi: 2000 },
  });
  const net = [0, 0, 0, 0];
  for (const row of rows) {
    if (row.from >= 0) net[row.from] -= row.amount;
    net[row.to] += row.amount;
  }
  expect(net).toEqual(settlement.deltas);
});
test('lead change requires overtaking a higher score and finishing alone on top', () => {
  expect(newLeader(settlement)).toBe(1);
  expect(
    newLeader({ newScores: [30, 30, 20, 20], deltas: [-2, 2, 0, 0] }),
  ).toBeNull();
  expect(
    newLeader({ newScores: [32, 28, 20, 20], deltas: [2, -2, 0, 0] }),
  ).toBeNull();
  expect(
    newLeader({ newScores: [32, 28, 20, 20], deltas: [1, -1, 0, 0] }),
  ).toBeNull();
});
test('last hand responds to the actual match length', () => {
  expect(isLastHand('east', 0, 4)).toBe(true);
  expect(isLastHand('south', 0, 4)).toBe(false);
  expect(isLastHand('south', 1, 3)).toBe(false);
  expect(isLastHand('south', 1, 4)).toBe(true);
});
test('special roles do not duplicate or count dora, even together with a tier', () => {
  expect(specialYaku(win)).toEqual(['37', '40']);
  const scene = (mode: 'full' | 'simple' | 'off') => (
    <LocaleProvider>
      <WinSeal mode={mode} win={win} />
    </LocaleProvider>
  );
  const { container, rerender } = render(scene('simple'));
  expect(
    container.querySelector('.round-seal')?.getAttribute('data-tier'),
  ).toBe('haneman');
  expect(container.querySelectorAll('.round-seal b')).toHaveLength(2);
  expect(container.querySelector('[data-live=true]')).toBeNull();
  rerender(scene('off'));
  expect(container.querySelector('.round-seal')).toBeNull();
});
test('reconnect is static, skip ends the effect and fast mode retains all four scores', () => {
  const scene = (live: boolean, mode: 'full' | 'off') => (
    <LocaleProvider>
      <ScoreFlow live={live} mode={mode} settlement={settlement} />
    </LocaleProvider>
  );
  const { container, rerender } = render(scene(false, 'full'));
  expect(container.querySelector('button')).toBeNull();
  expect(container.querySelectorAll('.score-path')).toHaveLength(3);
  rerender(scene(true, 'full'));
  expect(container.querySelector('[data-live=true]')).toBeTruthy();
  fireEvent.click(container.querySelector('button')!);
  expect(container.querySelector('[data-live=true]')).toBeNull();
  rerender(scene(true, 'off'));
  expect(container.querySelectorAll('.score-path')).toHaveLength(0);
  expect(container.querySelectorAll('.score-flow-totals em')).toHaveLength(4);
});
