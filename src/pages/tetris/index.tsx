import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import {
  type PointerEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameProgress } from '@/components/game/GameProgress';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { arcadeStatsKey } from '@/lib/arcade';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import { formatMessage } from '@/lib/i18n';
import { vibrate } from '@/lib/juice';
import { supportsWebGL } from '@/lib/threeStage';
import {
  applyTetrisAction,
  createInitialTetrisState,
  SHAPES,
  TETRIS_COLORS,
  type TetrisAction,
  type TetrisEvent,
  type TetrisSpecial,
  type TetrisState,
  type TetrisUpgrade,
} from '@/lib/tetris';
import {
  createDasArrState,
  DEFAULT_DAS_ARR,
  dasArrOnKeyDown,
  dasArrOnKeyUp,
  dasArrTick,
  type HorizontalDir,
} from '@/lib/tetrisDas';
import { useGameStore } from '@/store/gameStore';
import {
  Tetris3DEngine,
  type TetrisEngineController,
  type TetrisEngineFactoryOptions,
} from './Tetris3DEngine';
import './tetris.css';

const TICK_MS = 1000 / 60;

type TetrisEngineFactory = (
  host: HTMLElement,
  options: TetrisEngineFactoryOptions,
) => TetrisEngineController;

interface GameTetris3DProps {
  createEngine?: TetrisEngineFactory;
}

const createNoopEngine = (): TetrisEngineController => ({
  dispose() {},
  setTheme() {},
  sync() {},
});

const createDefaultEngine: TetrisEngineFactory = (host, options) => {
  if (!supportsWebGL()) return createNoopEngine();
  return new Tetris3DEngine(host, options);
};

function MiniPieceGrid({ piece, size = 14 }: { piece: number | null; size?: number }) {
  const shape = piece === null ? null : SHAPES[piece]?.[0];
  return (
    <div
      className="tetris-next-grid"
      style={{
        gridTemplateColumns: `repeat(4, ${size}px)`,
        gridTemplateRows: `repeat(4, ${size}px)`,
      }}
    >
      {Array.from({ length: 16 }).map((_, i) => {
        const r = Math.floor(i / 4);
        const c = i % 4;
        const filled = Boolean(shape?.[r]?.[c]);
        return (
          <i
            key={i}
            className={`tetris-next-cell${filled ? ' is-filled' : ''}`}
            style={
              filled && piece !== null
                ? { backgroundColor: TETRIS_COLORS[piece + 1] }
                : undefined
            }
          />
        );
      })}
    </div>
  );
}

const GameTetris3D = ({
  createEngine = createDefaultEngine,
}: GameTetris3DProps) => {
  const arcade = useArcade();
  const { difficulty, paused, finish } = arcade;
  const startingLevel =
    difficulty === 'easy' ? 1 : difficulty === 'hard' ? 10 : 5;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<TetrisEngineController | null>(null);
  const stateRef = useRef<TetrisState>(
    createInitialTetrisState(Math.random, startingLevel, {
      useBag: true,
      useLockDelay: true,
    }),
  );
  const { locale, t } = useLocale();
  const [state, setState] = useState<TetrisState>(() => stateRef.current);
  const bestLines = useGameStore(
    (store) => store.stats[arcadeStatsKey('tetris', difficulty)]?.maxLines ?? 0,
  );
  const [theme, setTheme] = useState<'glass' | 'neon'>('glass');
  const [callout, setCallout] = useState<{ text: string; id: number } | null>(
    null,
  );
  const touchStartRef = useRef<{ x: number; y: number; at: number } | null>(
    null,
  );
  const dasRef = useRef(createDasArrState());
  const dasLastTimeRef = useRef(0);
  const softDropHeldRef = useRef(false);

  const playEventsSfx = useCallback((events: TetrisEvent[]) => {
    for (const ev of events) {
      if (ev.type === 'piece_moved' && !ev.fast) {
        playArcadeSfx('move', { intensity: 0.45 });
      } else if (ev.type === 'piece_rotated') {
        playArcadeSfx('rotate', { intensity: ev.kicked ? 0.9 : 0.7 });
      } else if (ev.type === 'piece_locked') {
        if ((ev.hardDropDistance ?? 0) > 0) {
          playArcadeSfx('hardDrop');
          vibrate(14);
        } else {
          playArcadeSfx('lock', { intensity: 0.7 });
        }
      } else if (ev.type === 'lines_cleared') {
        if (ev.tSpin) {
          playArcadeSfx('tspin');
          setCallout((prev) => ({
            text: ev.b2b ? 'B2B T-SPIN!' : 'T-SPIN!',
            id: (prev?.id ?? 0) + 1,
          }));
        } else if (ev.count === 4) {
          playArcadeSfx('tetris');
          vibrate([20, 30, 30]);
          setCallout((prev) => ({
            text: ev.b2b ? 'B2B TETRIS!' : 'TETRIS!',
            id: (prev?.id ?? 0) + 1,
          }));
        } else {
          playArcadeSfx('lineClear', { count: ev.count });
          if (ev.perfectClear) {
            setCallout((prev) => ({
              text: 'ALL CLEAR!',
              id: (prev?.id ?? 0) + 1,
            }));
          } else if (ev.count >= 2) {
            setCallout((prev) => ({
              text: ev.count === 3 ? 'TRIPLE!' : 'DOUBLE!',
              id: (prev?.id ?? 0) + 1,
            }));
          }
        }
      } else if (ev.type === 'skill_used') {
        playArcadeSfx('levelUp', { intensity: 0.8 });
      } else if (ev.type === 'piece_held') {
        playArcadeSfx('flip', { intensity: 0.65 });
      } else if (ev.type === 'game_over') {
        playArcadeSfx('lose');
      }
    }
  }, []);

  const commitAction = useCallback(
    (action: TetrisAction, forceRender = false): TetrisEvent[] => {
      const result = applyTetrisAction(stateRef.current, action);
      stateRef.current = result.state;
      // Avoid 60Hz React re-renders on silent gravity ticks!
      if (forceRender || result.events.length > 0 || action.type !== 'tick') {
        setState(result.state);
      }
      if (result.events.length > 0) {
        playEventsSfx(result.events);
      }
      return result.events;
    },
    [playEventsSfx],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const engine = createEngine(stage, {});
    engineRef.current = engine;
    engine.sync(stateRef.current, [{ type: 'reset' }]);

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [createEngine]);

  useEffect(() => {
    engineRef.current?.setTheme?.(theme);
  }, [theme]);

  // Single unified rAF loop for gravity ticks, DAS/ARR, and soft-drop repeat
  useEffect(() => {
    if (paused || state.status !== 'playing') {
      dasRef.current = createDasArrState();
      dasLastTimeRef.current = 0;
      softDropHeldRef.current = false;
      return;
    }

    let rafId = 0;
    let last = performance.now();
    let acc = 0;
    let softDropAcc = 0;

    const loop = (time: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(50, Math.max(0, time - last));
      last = time;
      if (pausedRef.current || stateRef.current.status !== 'playing') return;

      // DAS/ARR horizontal movement
      if (dasRef.current.held !== null) {
        const result = dasArrTick(dasRef.current, dt, DEFAULT_DAS_ARR);
        dasRef.current = result.state;
        for (let i = 0; i < result.fires; i++) {
          const events = commitAction({
            type: 'move',
            dx: result.state.held ?? 0,
          });
          engineRef.current?.sync(stateRef.current, events);
        }
      }

      // Smooth soft-drop repeat while Down is held
      if (softDropHeldRef.current) {
        softDropAcc += dt;
        while (softDropAcc >= 48) {
          softDropAcc -= 48;
          const events = commitAction({ type: 'softDrop' });
          engineRef.current?.sync(stateRef.current, events);
        }
      } else {
        softDropAcc = 0;
      }

      // Fixed 60Hz gravity & lock-delay accumulator
      acc += dt;
      while (acc >= TICK_MS && stateRef.current.status === 'playing') {
        acc -= TICK_MS;
        const events = commitAction({ type: 'tick' });
        if (events.length > 0) {
          engineRef.current?.sync(stateRef.current, events);
        }
      }
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [state.status, commitAction, paused]);

  useArcadeSnapshot(() => stateRef.current);

  useEffect(() => {
    if (state.status === 'playing') arcade.start();
    if (state.status === 'over')
      finish('lose', stateRef.current.score, {
        lines: stateRef.current.lines,
        maxCombo: stateRef.current.maxCombo ?? stateRef.current.combo,
        startingLevel,
      });
  }, [state.status, startingLevel, arcade.start, finish]);

  useEffect(() => {
    if (
      (paused && stateRef.current.status === 'playing') ||
      (!paused && stateRef.current.status === 'paused')
    )
      commitAction({ type: 'togglePause' }, true);
  }, [paused, commitAction]);

  const dispatch = useCallback(
    (action: TetrisAction) => {
      if (action.type === 'togglePause') {
        arcade.setPaused(!pausedRef.current);
        return;
      }
      if (action.type === 'reset') {
        arcade.restart();
        return;
      }
      if (pausedRef.current) return;
      const events = commitAction(action, true);
      engineRef.current?.sync(stateRef.current, events);
    },
    [commitAction, arcade.setPaused, arcade.restart],
  );

  useEffect(() => {
    const applyHorizontal = (dir: HorizontalDir) => {
      const result = dasArrOnKeyDown(dasRef.current, dir);
      dasRef.current = result.state;
      if (result.fire) dispatch({ type: 'move', dx: dir });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (blocksArcadeShortcut(event)) return;
      const current = stateRef.current;
      if (event.code === 'Space') {
        event.preventDefault();
        dispatch(
          current.status === 'idle' ? { type: 'start' } : { type: 'hardDrop' },
        );
        return;
      }
      if (event.code === 'KeyP') {
        event.preventDefault();
        dispatch({ type: 'togglePause' });
        return;
      }
      if (event.code === 'KeyE') {
        event.preventDefault();
        dispatch({ type: 'useSkill' });
        return;
      }
      if (current.status !== 'playing') return;

      if (event.code === 'ArrowLeft') {
        event.preventDefault();
        applyHorizontal(-1);
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        applyHorizontal(1);
      } else if (event.code === 'ArrowDown') {
        event.preventDefault();
        if (!softDropHeldRef.current) {
          softDropHeldRef.current = true;
          dispatch({ type: 'softDrop' });
        }
      } else if (event.code === 'ArrowUp' || event.code === 'KeyX') {
        event.preventDefault();
        dispatch({ type: 'rotate', direction: 'cw' });
      } else if (event.code === 'KeyZ') {
        event.preventDefault();
        dispatch({ type: 'rotate', direction: 'ccw' });
      } else if (event.code === 'ShiftLeft' || event.code === 'KeyC') {
        event.preventDefault();
        dispatch({ type: 'hold' });
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'ArrowLeft') {
        dasRef.current = dasArrOnKeyUp(dasRef.current, -1);
      } else if (event.code === 'ArrowRight') {
        dasRef.current = dasArrOnKeyUp(dasRef.current, 1);
      } else if (event.code === 'ArrowDown') {
        softDropHeldRef.current = false;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [dispatch]);

  const previewPieces = useMemo(
    () =>
      state.nextQueue && state.nextQueue.length >= 3
        ? state.nextQueue.slice(0, 3)
        : [state.nextPiece],
    [state.nextQueue, state.nextPiece],
  );

  const statusText =
    state.status === 'idle'
      ? t('tetris.startTip')
      : state.status === 'paused'
        ? t('arcade.paused')
        : state.status === 'over'
          ? t('2048.gameOver')
          : t('tetris.status.playing');

  const skillReady = state.skillEnergy >= state.skillMax;
  const holdMove = (direction: HorizontalDir) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      if (pausedRef.current || stateRef.current.status !== 'playing') return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const result = dasArrOnKeyDown(dasRef.current, direction);
      dasRef.current = result.state;
      if (result.fire) dispatch({ type: 'move', dx: direction });
    },
    onPointerUp: () => {
      dasRef.current = dasArrOnKeyUp(dasRef.current, direction);
    },
    onPointerCancel: () => {
      dasRef.current = dasArrOnKeyUp(dasRef.current, direction);
    },
    onLostPointerCapture: () => {
      dasRef.current = dasArrOnKeyUp(dasRef.current, direction);
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (event.detail === 0) dispatch({ type: 'move', dx: direction });
    },
  });

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    const touch = event.changedTouches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      at: performance.now(),
    };
  };

  const handleTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const elapsed = Math.max(1, performance.now() - start.at);
    // Tap to rotate!
    if (Math.max(absX, absY) < 16 && elapsed < 240) {
      dispatch({ type: 'rotate', direction: 'cw' });
      return;
    }
    if (Math.max(absX, absY) < 28) return;
    if (absX > absY) {
      dispatch({ type: 'move', dx: dx > 0 ? 1 : -1 });
    } else if (dy < 0) {
      dispatch({ type: 'rotate', direction: 'cw' });
    } else if (dy > 65 && dy / elapsed > 0.35) {
      dispatch({ type: 'hardDrop' });
    } else {
      dispatch({ type: 'softDrop' });
    }
  };

  return (
    <GameShell
      autoStart={false}
      title={t('game.tetris.name')}
      subtitle={t('tetris.help')}
      status={
        <>
          <StatPill label={t('arcade.score')} value={state.score} />
          <StatPill label={t('arcade.clearedLines')} value={state.lines} />
        </>
      }
      toolbar={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('tetris.toggleTheme')}
            onClick={() =>
              setTheme((current) => (current === 'glass' ? 'neon' : 'glass'))
            }
          >
            {t('tetris.toggleTheme')}
          </Button>
          <Button variant="outline" size="sm" onClick={arcade.restart}>
            {t('common.restart')}
          </Button>
        </>
      }
    >
      <GameProgress
        label={t('arcade.nextTarget')}
        current={state.lines}
        target={(Math.floor(state.lines / 10) + 1) * 10}
        value={`${state.lines} / ${(Math.floor(state.lines / 10) + 1) * 10} ${t('arcade.lines')}`}
        feedback={
          state.combo > 1 ? `${t('arcade.combo')} ×${state.combo}` : undefined
        }
      />
      <div
        className={`tetris-game tetris-theme-${theme}`}
        style={{ minHeight: 0, width: '100%' }}
      >
        <main className="tetris-shell">
          <section
            className="tetris-stage"
            aria-label={t('tetris.stageAria')}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div ref={stageRef} className="absolute inset-0" />
            {callout && (
              <div
                key={callout.id}
                className="juice-float-up pointer-events-none absolute top-1/3 left-1/2 z-20 rounded-xl bg-slate-950/75 px-4 py-1.5 text-xl font-black tracking-wider text-amber-300 shadow-lg"
                aria-live="polite"
              >
                {callout.text}
              </div>
            )}
            <GameResultOverlay
              open={state.status === 'over'}
              delayMs={650}
              tone="lose"
              title={t('2048.gameOver')}
              description={formatMessage(locale, 'tetris.score', {
                score: state.score,
              })}
              onRestart={arcade.restart}
            />
            {state.status === 'idle' && (
              <GameReadyOverlay
                title={t('game.tetris.name')}
                description={t('tetris.startTip')}
                onStart={() => dispatch({ type: 'start' })}
              />
            )}
          </section>

          <aside className="tetris-side" aria-label={t('category.mini.name')}>
            <div className="tetris-card tetris-stats">
              <span>
                {formatMessage(locale, 'tetris.level', { level: state.level })}
              </span>
              <span>
                {formatMessage(locale, 'tetris.bestLines', {
                  lines: bestLines,
                })}
              </span>
              <span>
                {formatMessage(locale, 'tetris.combo', { combo: state.combo })}
              </span>
              <span>
                {formatMessage(locale, 'tetris.energy', {
                  current: state.skillEnergy,
                  max: state.skillMax,
                })}
              </span>
              <span>
                {formatMessage(locale, 'tetris.hold', {
                  piece: pieceLabel(state.heldPiece, t),
                })}
              </span>
              <MiniPieceGrid piece={state.heldPiece} size={11} />
              <span>
                {formatMessage(locale, 'tetris.activeSpecial', {
                  special: specialLabel(state.activeSpecial, t),
                })}
              </span>
              <span>
                {formatMessage(locale, 'tetris.nextSpecial', {
                  special: specialLabel(state.nextSpecial, t),
                })}
              </span>
              <strong className="tetris-status">{statusText}</strong>
            </div>

            <div className="tetris-card tetris-skill-card">
              <div
                className="tetris-energy-bar"
                role="progressbar"
                aria-label={t('tetris.energyAria')}
                aria-valuemin={0}
                aria-valuemax={state.skillMax}
                aria-valuenow={state.skillEnergy}
              >
                <i
                  style={{
                    width: `${Math.min(100, (state.skillEnergy / state.skillMax) * 100)}%`,
                  }}
                />
              </div>
              <Button
                type="button"
                variant={skillReady ? 'default' : 'outline'}
                size="sm"
                aria-label={t('tetris.skillAria')}
                disabled={!skillReady || state.status !== 'playing'}
                onClick={() => dispatch({ type: 'useSkill' })}
              >
                {t('tetris.skillBtn')}
              </Button>
            </div>

            <div className="tetris-card">
              <p className="tetris-next-title">{t('tetris.nextBlock')}</p>
              <div
                className="flex flex-col items-center gap-2"
                role="img"
                aria-label={t('tetris.nextBlockAria')}
              >
                {previewPieces.map((piece, idx) => (
                  <MiniPieceGrid
                    key={`${idx}-${piece}`}
                    piece={piece}
                    size={idx === 0 ? 16 : 11}
                  />
                ))}
              </div>
            </div>
          </aside>
        </main>

        <fieldset className="tetris-mobile-controls">
          <legend className="sr-only">{t('category.mini.name')}</legend>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              dispatch(
                state.status === 'idle'
                  ? { type: 'start' }
                  : state.status === 'over'
                    ? { type: 'reset' }
                    : { type: 'togglePause' },
              )
            }
          >
            {state.status === 'idle'
              ? t('common.start')
              : state.status === 'paused'
                ? t('arcade.resume')
                : state.status === 'over'
                  ? t('common.restart')
                  : t('arcade.pause')}
          </Button>
          <Button
            variant={skillReady ? 'default' : 'outline'}
            size="sm"
            disabled={!skillReady || state.status !== 'playing'}
            onClick={() => dispatch({ type: 'useSkill' })}
          >
            {t('tetris.mobile.skill')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            {...holdMove(-1)}
          >
            {t('tetris.mobile.left')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            {...holdMove(1)}
          >
            {t('tetris.mobile.right')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            onClick={() => dispatch({ type: 'rotate', direction: 'cw' })}
          >
            {t('tetris.mobile.rotate')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            onClick={() => dispatch({ type: 'softDrop' })}
          >
            {t('tetris.mobile.down')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            onClick={() => dispatch({ type: 'hardDrop' })}
          >
            {t('tetris.mobile.hardDrop')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.status !== 'playing'}
            onClick={() => dispatch({ type: 'hold' })}
          >
            {t('tetris.mobile.hold')}
          </Button>
        </fieldset>

        {state.pendingUpgradeChoices.length > 0 && (
          <div className="tetris-upgrade-layer" role="dialog" aria-modal="true">
            <div className="tetris-upgrade-panel">
              <h2>{t('tetris.upgradeTitle')}</h2>
              <p>{t('tetris.upgradeDesc')}</p>
              <div className="tetris-upgrade-options">
                {state.pendingUpgradeChoices.map((upgrade) => (
                  <button
                    type="button"
                    key={upgrade}
                    onClick={() => dispatch({ type: 'chooseUpgrade', upgrade })}
                  >
                    <strong>{upgradeLabel(upgrade, t)}</strong>
                    <span>{upgradeDescription(upgrade, t)}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </GameShell>
  );
};

export default GameTetris3D;

function pieceLabel(piece: number | null, t: (k: string) => string): string {
  if (piece === null) return t('tetris.piece.empty');
  return (
    ['I', 'O', 'T', 'S', 'Z', 'J', 'L'][piece] ?? t('tetris.piece.unknown')
  );
}

function specialLabel(
  special: TetrisSpecial | null,
  t: (k: string) => string,
): string {
  if (special === 'bomb') return t('tetris.special.bomb');
  if (special === 'ice') return t('tetris.special.ice');
  if (special === 'wildcard') return t('tetris.special.wildcard');
  return t('tetris.special.normal');
}

function upgradeLabel(
  upgrade: TetrisUpgrade,
  t: (k: string) => string,
): string {
  return {
    score_boost: t('tetris.upgrade.score_boost.label'),
    slow_fall: t('tetris.upgrade.slow_fall.label'),
    skill_boost: t('tetris.upgrade.skill_boost.label'),
    bomb_rate: t('tetris.upgrade.bomb_rate.label'),
    combo_boost: t('tetris.upgrade.combo_boost.label'),
  }[upgrade];
}

function upgradeDescription(
  upgrade: TetrisUpgrade,
  t: (k: string) => string,
): string {
  return {
    score_boost: t('tetris.upgrade.score_boost.desc'),
    slow_fall: t('tetris.upgrade.slow_fall.desc'),
    skill_boost: t('tetris.upgrade.skill_boost.desc'),
    bomb_rate: t('tetris.upgrade.bomb_rate.desc'),
    combo_boost: t('tetris.upgrade.combo_boost.desc'),
  }[upgrade];
}
