import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialState,
  type Dir,
  type Game2048State,
  moveBoard,
  SIZE,
  type Tile,
} from '@/lib/game2048';
import type { ArcadePositions } from '@/lib/arcadeResume';

export type { Dir, Tile };
export { SIZE };

let tileIdCounter = 0;
const defaultNextId = () => `tile-${Date.now()}-${tileIdCounter++}`;

export function useEngine2048(
  size = 4,
  saved: ArcadePositions['2048'] | null = null,
) {
  const nextIdRef = useRef(defaultNextId);
  const [history, setHistory] = useState<Game2048State[]>(
    () => saved?.history ?? [],
  );
  const metaHistoryRef = useRef<Array<{ maxCombo: number; moves: number }>>([]);

  const [state, setState] = useState<Game2048State>(
    () =>
      saved?.state ?? createInitialState(Math.random, nextIdRef.current, size),
  );
  const [maxCombo, setMaxCombo] = useState(saved?.maxCombo ?? 0);
  const [moves, setMoves] = useState(saved?.moves ?? 0);
  const previousSize = useRef(size);
  const stateRef = useRef(state);
  const maxComboRef = useRef(maxCombo);
  const movesRef = useRef(moves);
  stateRef.current = state;
  maxComboRef.current = maxCombo;
  movesRef.current = moves;

  const initGame = useCallback(() => {
    const initial = createInitialState(Math.random, nextIdRef.current, size);
    stateRef.current = initial;
    maxComboRef.current = 0;
    movesRef.current = 0;
    metaHistoryRef.current = [];
    setState(initial);
    setHistory([]);
    setMaxCombo(0);
    setMoves(0);
  }, [size]);

  useEffect(() => {
    if (previousSize.current === size) return;
    previousSize.current = size;
    initGame();
  }, [initGame, size]);

  const undo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      const meta = metaHistoryRef.current.pop();
      stateRef.current = previous;
      setState(previous);
      if (meta) {
        maxComboRef.current = meta.maxCombo;
        movesRef.current = meta.moves;
        setMaxCombo(meta.maxCombo);
        setMoves(meta.moves);
      } else {
        const nextMoves = Math.max(0, movesRef.current - 1);
        movesRef.current = nextMoves;
        setMoves(nextMoves);
      }
      return prev.slice(0, -1);
    });
  }, []);

  const move = useCallback(
    (
      dir: Dir,
    ): {
      addedScore: number;
      isMoved: boolean;
      mergeCount: number;
      maxMergedValue: number;
    } => {
      const previous = stateRef.current;
      const prevMaxCombo = maxComboRef.current;
      const prevMoves = movesRef.current;
      const result = moveBoard(previous, dir, Math.random, nextIdRef.current);
      if (!result.isMoved) {
        return {
          addedScore: 0,
          isMoved: false,
          mergeCount: 0,
          maxMergedValue: 0,
        };
      }

      const maxMergedValue = Object.values(result.state.tiles).reduce(
        (max, tile) => (tile.isMerged && tile.value > max ? tile.value : max),
        0,
      );

      metaHistoryRef.current.push({ maxCombo: prevMaxCombo, moves: prevMoves });
      if (metaHistoryRef.current.length > 5) metaHistoryRef.current.shift();

      setHistory((prev) => {
        const next = [...prev, previous];
        if (next.length > 5) next.shift();
        return next;
      });

      const nextMaxCombo = Math.max(prevMaxCombo, result.state.combo);
      const nextMoves = prevMoves + 1;
      maxComboRef.current = nextMaxCombo;
      movesRef.current = nextMoves;
      stateRef.current = result.state;
      setMaxCombo(nextMaxCombo);
      setMoves(nextMoves);
      setState(result.state);
      return {
        addedScore: result.addedScore,
        isMoved: true,
        mergeCount: result.mergeCount,
        maxMergedValue,
      };
    },
    [],
  );

  return {
    state,
    history,
    maxCombo,
    moves,
    move,
    undo,
    initGame,
    canUndo: history.length > 0,
  };
}
