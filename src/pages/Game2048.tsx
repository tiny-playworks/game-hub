import { RotateCcw, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GameProgress } from '@/components/game/GameProgress';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot, useArcadeAutosave, useArcadeResumePosition } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import { formatMessage } from '@/lib/i18n';
import { shakeElement, vibrate } from '@/lib/juice';
import { cn } from '@/lib/utils';
import { useSwipeControls } from '@/hooks/useSwipeControls';
import { VirtualController } from '../components/common/VirtualController';
import type { Dir } from '../hooks/use2048Engine';
import { useEngine2048 } from '../hooks/use2048Engine';
import { arcadeChallengeGoal } from '../../shared/contracts/arcadeChallenge';
import './2048.css';

const MILESTONES = new Set([128, 256, 512, 1024, 2048, 4096, 8192]);

const Game2048 = () => {
  const { t, locale } = useLocale();
  const { difficulty, paused, result, finish, restart, mode } = useArcade();
  const saved = useArcadeResumePosition('2048');
  const size = difficulty === 'normal' ? 5 : difficulty === 'hard' ? 3 : 4;
  const { state, history, maxCombo, moves, move, undo, canUndo } =
    useEngine2048(size, saved);
  const maxTile = Math.max(
    0,
    ...Object.values(state.tiles).map((tile) => tile.value),
  );
  const boardRef = useRef<HTMLDivElement>(null);
  const [gain, setGain] = useState({ value: 0, combo: 0, id: 0 });
  const [celebrating, setCelebrating] = useState(0);
  const [continuing, setContinuing] = useState(saved?.continuing ?? false);
  const [banking, setBanking] = useState(false);
  const highestMilestoneRef = useRef(0);
  const challengeGoal = arcadeChallengeGoal('2048', difficulty);
  const challengeOver =
    mode === 'challenge' &&
    (maxTile >= challengeGoal.target || moves >= challengeGoal.moves);
  const milestone =
    mode === 'classic' && maxTile >= 2048 && !continuing && !result;
  const emptyCells =
    size * size -
    Object.values(state.tiles).filter((tile) => !tile.mergedInto).length;
  const nextTarget =
    mode === 'challenge'
      ? challengeGoal.target
      : 2 ** Math.ceil(Math.log2(Math.max(4, maxTile + 1)));

  useArcadeSnapshot(() => ({ ...state, maxTile, maxCombo, boardSize: size }));
  useArcadeAutosave({ state, history, maxCombo, moves, continuing });
  useEffect(() => {
    if (state.gameOver || challengeOver)
      finish(maxTile >= 2048 ? 'win' : 'lose', state.score, {
        maxTile,
        maxCombo,
        moves,
      });
  }, [
    state.gameOver,
    state.score,
    maxTile,
    maxCombo,
    moves,
    challengeOver,
    finish,
  ]);

  const tryMove = useCallback(
    (dir: Dir) => {
      if (
        paused ||
        result ||
        milestone ||
        banking ||
        state.gameOver ||
        challengeOver
      )
        return;
      const { addedScore, isMoved, mergeCount, maxMergedValue } = move(dir);
      if (!isMoved) return;

      if (mergeCount > 0) {
        const tier = Math.max(0, Math.log2(Math.max(4, maxMergedValue)) - 2);
        playArcadeSfx('merge', { pitch: tier });
        vibrate(12);
        setGain((previous) => ({
          value: addedScore,
          combo: state.combo + mergeCount,
          id: previous.id + 1,
        }));
        if (
          MILESTONES.has(maxMergedValue) &&
          maxMergedValue > highestMilestoneRef.current
        ) {
          highestMilestoneRef.current = maxMergedValue;
          setCelebrating((n) => n + 1);
          playArcadeSfx('levelUp');
          shakeElement(boardRef.current, maxMergedValue >= 512 ? 7 : 4, 240);
          vibrate([20, 40, 20]);
        } else if (addedScore >= 512) {
          shakeElement(boardRef.current, 6, 220);
        }
      } else {
        playArcadeSfx('move', { pitch: 0, intensity: 0.7 });
      }
    },
    [
      move,
      paused,
      result,
      milestone,
      banking,
      state.gameOver,
      state.combo,
      challengeOver,
    ],
  );
  const swipe = useSwipeControls(tryMove);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      if (state.gameOver) return;
      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          tryMove('left');
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          tryMove('right');
          break;
        case 'ArrowUp':
        case 'w':
        case 'W':
          e.preventDefault();
          tryMove('up');
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          tryMove('down');
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state.gameOver, tryMove]);

  const getTileClass = (value: number) => {
    if (value <= 8192) return `tile-${value}`;
    return 'tile-super';
  };

  return (
    <GameShell
      title={t('game.2048.name')}
      subtitle={t('game.2048.description')}
      status={<StatPill label={t('arcade.score')} value={state.score} />}
      toolbar={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              undo();
              playArcadeSfx('move', { pitch: -1, intensity: 0.6 });
            }}
            disabled={
              !canUndo ||
              !!result ||
              paused ||
              banking ||
              state.gameOver ||
              mode === 'challenge'
            }
          >
            <Undo2 className="size-4" />
            {t('arcade.undo')}
          </Button>
          <Button variant="outline" size="sm" onClick={restart}>
            <RotateCcw className="size-4" />
            {t('arcade.restart')}
          </Button>
        </>
      }
    >
      <div className="puzzle-2048 w-full flex flex-col items-center">
        {milestone ? (
          <div className="game-milestone" role="status">
            <strong>
              {formatMessage(locale, 'play.tileMilestone', { target: 2048 })}
            </strong>
            <div>
              <Button disabled={banking} onClick={() => setContinuing(true)}>
                {t('play.continue2048')}
              </Button>
              <Button
                variant="outline"
                disabled={banking}
                onClick={() => {
                  setBanking(true);
                  finish('win', state.score, { maxTile, maxCombo, moves });
                }}
              >
                {t('play.finish2048')}
              </Button>
            </div>
          </div>
        ) : null}
        <GameProgress
          label={t('arcade.nextTarget')}
          value={nextTarget}
          current={maxTile}
          target={nextTarget}
          feedback={
            state.combo > 1 ? `${t('arcade.combo')} ×${state.combo}` : undefined
          }
        />

        <div
          ref={boardRef}
          className={cn(
            'puzzle-2048-board relative w-full aspect-square p-2 md:p-3 overflow-hidden',
            celebrating > 0 && 'puzzle-2048-board-glow',
          )}
          data-board-size={size}
          {...swipe}
        >
          {/* Background grid */}
          <div className="puzzle-2048-grid absolute inset-2 md:inset-3 flex flex-wrap">
            {Array.from({ length: size * size }).map((_, i) => (
              <div
                key={i}
                className="puzzle-2048-cell-slot"
                style={{ width: `${100 / size}%`, height: `${100 / size}%` }}
              >
                <div className="puzzle-2048-cell-bg w-full h-full rounded-md md:rounded-lg" />
              </div>
            ))}
          </div>

          {gain.value > 0 && (
            <span key={gain.id} className="puzzle-2048-gain" aria-hidden="true">
              +{gain.value}
              {gain.combo > 1 ? ` ×${gain.combo}` : ''}
            </span>
          )}

          {celebrating > 0 && (
            <div
              key={`burst-${celebrating}`}
              className="puzzle-2048-burst"
              aria-hidden="true"
            />
          )}

          {/* Active tiles: GPU transform slide, then delayed merge/spawn pop */}
          <div className="absolute inset-2 md:inset-3">
            {Object.values(state.tiles).map((tile) => {
              const zIndex = tile.mergedInto
                ? 10
                : tile.isNew || tile.isMerged
                  ? 30
                  : 20;

              return (
                <div
                  key={tile.id}
                  className={cn(
                    'puzzle-2048-tile-wrap absolute top-0 left-0',
                    tile.mergedInto && 'puzzle-2048-tile-consumed',
                  )}
                  style={{
                    width: `${100 / size}%`,
                    height: `${100 / size}%`,
                    transform: `translate3d(${tile.c * 100}%, ${tile.r * 100}%, 0)`,
                    zIndex,
                  }}
                >
                  <div
                    className={cn(
                      'puzzle-2048-tile w-full h-full flex items-center justify-center rounded-md md:rounded-lg font-extrabold shadow-sm',
                      getTileClass(tile.value),
                      tile.isNew && 'animate-pop-in',
                      tile.isMerged && 'animate-merge-pop',
                    )}
                    data-digits={String(tile.value).length}
                  >
                    {tile.value}
                  </div>
                </div>
              );
            })}
          </div>

          <GameResultOverlay
            open={!!result}
            delayMs={700}
            tone={maxTile >= 2048 ? 'win' : 'lose'}
            title={maxTile >= 2048 ? t('common.youWin') : t('2048.gameOver')}
            description={`${state.score} ${t('arcade.unit.points')} · ${maxTile}`}
            onRestart={restart}
          />
        </div>
        <div className="arcade-session-note">
          <span>
            {t('arcade.combo')} <strong>×{state.combo}</strong>
          </span>
          <span>
            {size}×{size} · {t('arcade.emptyCells')} {emptyCells}
          </span>
          {mode === 'challenge' ? (
            <span>
              {moves}/{challengeGoal.moves} {t('arcade.unit.moves')}
            </span>
          ) : (
            <span>
              {moves} {t('arcade.unit.moves')}
            </span>
          )}
        </div>
      </div>

      <VirtualController
        onDirection={(dir) => tryMove(dir.toLowerCase() as Dir)}
        showActions={false}
        className="pb-safe"
        tone="dark"
      />
    </GameShell>
  );
};

export default Game2048;
