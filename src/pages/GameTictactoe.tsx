import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { shakeElement, vibrate } from '@/lib/juice';
import {
  applyMove,
  boardFromMoves,
  chooseTicDifficultyMove,
  fadingIndex,
  getWinner,
  getWinningLine,
  type TicMove,
  type TicPlayer,
} from '@/lib/tictactoe';
import { cn } from '@/lib/utils';
import './tictactoe.css';

function TicMark({ player, ghost = false }: { player: TicPlayer; ghost?: boolean }) {
  if (player === 'X') {
    return (
      <svg
        viewBox="0 0 100 100"
        className={cn('tic-mark', ghost && 'tic-mark-ghost')}
        aria-hidden="true"
      >
        <line x1="24" y1="24" x2="76" y2="76" className="tic-stroke tic-stroke-1" />
        <line x1="76" y1="24" x2="24" y2="76" className="tic-stroke tic-stroke-2" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 100 100"
      className={cn('tic-mark', ghost && 'tic-mark-ghost')}
      aria-hidden="true"
    >
      <circle cx="50" cy="50" r="28" className="tic-stroke tic-stroke-o" />
    </svg>
  );
}

const GameTictactoe = () => {
  const { t, locale } = useLocale();
  const { difficulty, paused, finish, newRound, start } = useArcade();
  const boardRef = useRef<HTMLDivElement>(null);
  const [turnCount, setTurnCount] = useState(0);
  const [draw, setDraw] = useState(false);
  const repetitions = useRef(new Map<string, number>());

  const [moves, setMoves] = useState<TicMove[]>([]);
  const [xNext, setXNext] = useState(true);
  const [vsAI, setVsAI] = useState(true);
  const [humanSide, setHumanSide] = useState<TicPlayer>('X');
  const [series, setSeries] = useState({ wins: 0, draws: 0, losses: 0 });
  const seriesRecordedRef = useRef(false);

  const currentPlayer: TicPlayer = xNext ? 'X' : 'O';
  const aiPlayer: TicPlayer = humanSide === 'X' ? 'O' : 'X';
  const isAiTurn = vsAI && currentPlayer === aiPlayer;
  const winningLine = getWinningLine(moves);
  const winner = getWinner(moves);

  const board = useMemo(() => boardFromMoves(moves), [moves]);

  const myFadingIndex =
    difficulty === 'hard' ? null : fadingIndex(moves, currentPlayer);
  const otherFadingIndex =
    difficulty === 'hard'
      ? null
      : fadingIndex(moves, currentPlayer === 'X' ? 'O' : 'X');

  const handlePlay = useCallback(
    (i: number) => {
      if (paused || draw || winner) return;
      const nextMoves = applyMove(
        moves,
        currentPlayer,
        i,
        difficulty === 'hard' ? 'classic' : 'fading',
      );
      if (!nextMoves) {
        playArcadeSfx('error', { intensity: 0.5 });
        return;
      }

      const nextTurn = turnCount + 1;
      setMoves(nextMoves);
      setTurnCount(nextTurn);
      playArcadeSfx('place', { pitch: currentPlayer === 'X' ? 1 : 0 });
      vibrate(10);

      const key =
        (!xNext ? 'X' : 'O') +
        nextMoves.map((move) => move.player + move.index).join('');
      const seen = (repetitions.current.get(key) ?? 0) + 1;
      repetitions.current.set(key, seen);

      const nextWinLine = getWinningLine(nextMoves);
      if (nextWinLine !== null) {
        shakeElement(boardRef.current, 6, 220);
        vibrate([20, 30, 20]);
      } else if (
        seen >= 3 ||
        nextTurn >= 80 ||
        (difficulty === 'hard' && nextMoves.length === 9)
      ) {
        setDraw(true);
      }

      setXNext(!xNext);
    },
    [currentPlayer, moves, xNext, paused, draw, winner, turnCount, difficulty],
  );

  useEffect(() => {
    if (!paused && !draw && isAiTurn && !winner) {
      const timer = window.setTimeout(() => {
        const bestMove = chooseTicDifficultyMove(moves, aiPlayer, difficulty);
        if (bestMove !== null) {
          handlePlay(bestMove);
        }
      }, 420);
      return () => window.clearTimeout(timer);
    }
  }, [isAiTurn, aiPlayer, winner, moves, handlePlay, difficulty, paused, draw]);

  // Keyboard 1-9 input
  useEffect(() => {
    if (paused || draw || winner || isAiTurn) return;
    const onKey = (e: KeyboardEvent) => {
      if (blocksArcadeShortcut(e)) return;
      if (e.key >= '1' && e.key <= '9') {
        const idx = Number.parseInt(e.key, 10) - 1;
        if (board[idx] === null) {
          e.preventDefault();
          handlePlay(idx);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paused, draw, winner, isAiTurn, board, handlePlay]);

  const restart = useCallback(() => {
    newRound();
    start();
    seriesRecordedRef.current = false;
    setTurnCount(0);
    setDraw(false);
    repetitions.current.clear();
    setMoves([]);
    setXNext(true);
  }, [newRound, start]);

  useArcadeSnapshot(() => ({
    board,
    moves,
    turn: currentPlayer,
    turnCount,
    winner,
    draw,
    vsAI,
    humanSide,
    series,
  }));

  useEffect(() => {
    if (winner || draw) {
      const wonHuman = !vsAI || winner === humanSide;
      if (!seriesRecordedRef.current) {
        seriesRecordedRef.current = true;
        setSeries((prev) => ({
          wins: prev.wins + (!draw && wonHuman ? 1 : 0),
          draws: prev.draws + (draw ? 1 : 0),
          losses: prev.losses + (!draw && !wonHuman ? 1 : 0),
        }));
      }
      finish(draw ? 'draw' : wonHuman ? 'win' : 'lose', 0, {
        opponent: vsAI ? 'ai' : 'human',
        moves: turnCount,
      });
    }
  }, [winner, draw, vsAI, humanSide, turnCount, finish]);

  const renderWinningLine = () => {
    if (!winningLine) return null;
    const [a, , c] = winningLine;
    const getCoord = (idx: number) => ({
      x: (idx % 3) * 100 + 50,
      y: Math.floor(idx / 3) * 100 + 50,
    });
    const p1 = getCoord(a);
    const p2 = getCoord(c);

    return (
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none z-10"
        viewBox="0 0 300 300"
      >
        <title>{t('tictactoe.winLine')}</title>
        <line
          x1={p1.x}
          y1={p1.y}
          x2={p2.x}
          y2={p2.y}
          stroke={winner === 'X' ? '#3d8070' : '#c85542'}
          strokeWidth="12"
          strokeLinecap="round"
          className="animate-laser"
        />
      </svg>
    );
  };

  return (
    <GameShell
      title={t('game.tictactoe.name')}
      subtitle={t(
        difficulty === 'hard' ? 'arcade.ticClassicRules' : 'tictactoe.rules',
      )}
      onRestart={restart}
      status={
        <>
          <StatPill label={t('common.moves')} value={turnCount} />
          <StatPill
            label={t('tictactoe.nextPlayer')}
            value={winner ?? currentPlayer}
          />
          <StatPill
            label={locale === 'zh' ? '战绩' : 'Series'}
            value={`${series.wins}-${series.draws}-${series.losses}`}
          />
        </>
      }
      toolbar={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setVsAI((v) => !v);
              setSeries({ wins: 0, draws: 0, losses: 0 });
              restart();
            }}
          >
            {vsAI ? t('tictactoe.vsAI') : t('tictactoe.pvp')}
          </Button>
          {vsAI && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setHumanSide((s) => (s === 'X' ? 'O' : 'X'));
                restart();
              }}
            >
              {locale === 'zh'
                ? humanSide === 'X'
                  ? '执 X 先手'
                  : '执 O 后手'
                : humanSide === 'X'
                  ? 'Play X (1st)'
                  : 'Play O (2nd)'}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={restart}>
            {t('common.restart')}
          </Button>
        </>
      }
    >
      <div className="tic-stage">
        <div className="tic-turn" role="status">
          <span className={currentPlayer === 'X' ? 'tic-x' : 'tic-o'}>
            {currentPlayer}
          </span>
          <p>
            {isAiTurn && !winner && !draw
              ? t('common.thinking')
              : `${t('tictactoe.nextPlayer')} · ${currentPlayer}`}
          </p>
        </div>
        <div ref={boardRef} className="tic-board">
          <div className="relative grid grid-cols-3 gap-2.5 aspect-square">
            {board.map((cell, index) => {
              const isWinCell = winningLine?.includes(index);
              const isMyFade = myFadingIndex === index;
              const isOtherFade = otherFadingIndex === index;
              return (
                <button
                  key={index}
                  type="button"
                  data-tic-index={index}
                  aria-label={`${index + 1} ${cell ?? ''}`}
                  onClick={() => {
                    if (!isAiTurn) handlePlay(index);
                  }}
                  disabled={paused || draw || !!winner || !!cell || isAiTurn}
                  className={cn(
                    'tic-cell',
                    cell === 'X' && 'tic-x',
                    cell === 'O' && 'tic-o',
                    isWinCell && 'tic-cell-win juice-win-pulse',
                    isMyFade && 'tic-fading',
                    isOtherFade && 'tic-fading-other',
                  )}
                >
                  {cell ? (
                    <TicMark player={cell} />
                  ) : !isAiTurn && !winner && !draw ? (
                    <TicMark player={currentPlayer} ghost />
                  ) : null}
                  {(isMyFade || isOtherFade) && (
                    <span
                      className={cn(
                        'tic-fading-mark',
                        isMyFade && 'tic-fading-mark-urgent',
                      )}
                      aria-hidden="true"
                    >
                      {isMyFade
                        ? locale === 'zh'
                          ? '将消'
                          : 'NEXT'
                        : '·'}
                    </span>
                  )}
                  <span className="tic-cell-num" aria-hidden="true">
                    {index + 1}
                  </span>
                </button>
              );
            })}
            {renderWinningLine()}
            <GameResultOverlay
              open={!!winner || draw}
              delayMs={850}
              tone={
                draw
                  ? 'draw'
                  : !vsAI || winner === humanSide
                    ? 'win'
                    : 'lose'
              }
              title={
                draw
                  ? t('arcade.draw')
                  : !vsAI || winner === humanSide
                    ? t('common.youWin')
                    : t('common.youLose')
              }
              description={
                locale === 'zh'
                  ? `当前战绩：${series.wins} 胜 ${series.draws} 平 ${series.losses} 负`
                  : `Series: ${series.wins}W · ${series.draws}D · ${series.losses}L`
              }
              onRestart={restart}
            />
          </div>
        </div>
        <p className="tic-rules">
          {t(
            difficulty === 'hard'
              ? 'arcade.ticClassicRules'
              : 'tictactoe.rules',
          )}
        </p>
      </div>
    </GameShell>
  );
};
export default GameTictactoe;
