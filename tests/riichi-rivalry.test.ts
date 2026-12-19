import { test, expect } from 'rstack/test';
import { getCharacterById } from '../src/lib/playerCharacters';
import { decideAiTurn, applyEvent } from '../src/pages/mahjong/japanese/engine';
import { createTestRound, matchWithRound } from './helpers/riichiState';
import { tiles } from './helpers/riichiTiles';

test('Koharu declares riichi while Yoru protects a lead with legal dama', () => {
  const state = createTestRound();
  state.hands[0] = tiles('23456m234p45688s7z');
  state.scores = [32000, 20000, 25000, 23000];
  const match = matchWithRound(state);
  const moves = ['koharu', 'yoru'].map((id) =>
    decideAiTurn(match.round, 0, 'standard', getCharacterById(id).style),
  );
  expect(moves.map((m) => m?.type)).toEqual(['riichi', 'discard']);
  const hidden = structuredClone(match.round);
  hidden.hands[1].reverse();
  hidden.wall.reverse();
  expect(
    decideAiTurn(hidden, 0, 'standard', getCharacterById('yoru').style),
  ).toEqual(moves[1]);
  for (const action of moves)
    expect(action && applyEvent(match, action)).toBeTruthy();
});

test('Yoru still declares when a closed hand has no other yaku', () => {
  const state = createTestRound();
  state.hands[0] = tiles('23456m234p456s557z');
  state.scores = [32000, 20000, 25000, 23000];
  const match = matchWithRound(state);
  const action = decideAiTurn(
    match.round,
    0,
    'standard',
    getCharacterById('yoru').style,
  );
  expect(action?.type).toBe('riichi');
});
