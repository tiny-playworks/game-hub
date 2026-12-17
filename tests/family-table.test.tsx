import { expect, test } from 'rstack/test';
import { render, fireEvent } from '@testing-library/react';
import { FamilyTable } from '../src/components/riichi/FamilyTable';
import { LocaleProvider } from '../src/contexts/LocaleContext';
import type { PlayerViewSnapshot, RoomSummary } from '../shared/contracts/room';

function mount(spectator = false) {
  const seat = (i: number): PlayerViewSnapshot['seats'][number] => ({
    seatIndex: i,
    identity: { type: 'human', name: 'Player ' + i },
    tileCount: 13,
    hand: i === 1 && !spectator ? [1, 2] : [],
    score: 25000,
    isDealer: i === 3,
    connected: true,
    isRiichi: false,
    isAutoplay: false,
    hasControlLease: i === 1 && !spectator,
    discards: Array.from({ length: 19 }, (_, n) => n),
    melds: [],
    turnOptions: null,
    claimOptions: null,
  });
  const seats: PlayerViewSnapshot['seats'] = [
    seat(0),
    seat(1),
    seat(2),
    seat(3),
  ];
  const view: PlayerViewSnapshot = {
    roomId: 'room',
    matchId: 'match',
    revision: 2,
    viewerSeat: 1,
    isSpectator: spectator,
    round: {
      roundWind: 0,
      roundNumber: 4,
      honba: 1,
      riichiPot: 0,
      doraIndicators: [2],
      currentPlayer: 0,
      phase: 'claim',
      wallRemaining: 3,
      claimTile: { tile: 18, from: 0 },
    },
    seats,
    status: 'playing',
    serverDeadline: null,
  };
  const room = {
    seats: [],
    settings: { turnTimeLimitSeconds: 30 },
  } as unknown as RoomSummary;
  return render(
    <LocaleProvider>
      <FamilyTable
        view={view}
        client={
          { connected: true } as React.ComponentProps<
            typeof FamilyTable
          >['client']
        }
        room={room}
        seconds={20}
        onBack={() => {}}
        windName={(n) => 'ESWN'[n]}
        nameOf={(id) => id.name}
      >
        {null}
      </FamilyTable>
    </LocaleProvider>,
  ).container;
}

test('renders all four rivers, correct relative winds and the live claim', () => {
  const el = mount();
  expect(el.querySelectorAll('.ft-play .ft-river .riichi-tile')).toHaveLength(
    76,
  );
  expect(
    el.querySelectorAll('.ft-play .riichi-tile--last-discard'),
  ).toHaveLength(1);
  expect(el.querySelector('.ft-self b')?.textContent).toBe('W');
  expect(el.querySelector('[data-side="2"] b')?.textContent).toBe('E');
  expect(
    el.querySelectorAll('.family-room-opponent-hand .riichi-tile-back'),
  ).toHaveLength(39);
  fireEvent.click(el.querySelector('.ft-panel button[aria-label]')!);
  expect(el.querySelector('.ft-layout')?.getAttribute('data-panel')).toBe(
    'false',
  );
});

test('spectators see only tile backs and no gameplay controls', () => {
  const el = mount(true);
  expect(
    el.querySelectorAll('.family-room-hand .riichi-tile-back'),
  ).toHaveLength(13);
  expect(el.querySelector('.family-player-actions button')).toBeNull();
});
