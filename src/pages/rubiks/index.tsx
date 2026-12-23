import { RotateCcw, Shuffle, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { formatMessage } from '@/lib/i18n';
import { gameStorage } from '@/lib/storage';
import { supportsWebGL } from '@/lib/threeStage';
import { RubiksCubeEngine } from './RubiksCubeEngine';
import './rubiks.css';

const HISTORY_KEY = 'game-hub-rubiks-times-v1';

function loadRecentTimes(): number[] {
  try {
    const parsed = JSON.parse(gameStorage.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((v): v is number => typeof v === 'number' && v > 0).slice(-20)
      : [];
  } catch {
    return [];
  }
}

function saveSolveTime(ms: number): number[] {
  const next = [...loadRecentTimes(), Math.max(100, Math.round(ms))].slice(-20);
  try {
    gameStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage failures */
  }
  return next;
}

function formatMs(ms: number): string {
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function computeAo5(times: number[]): number | null {
  if (times.length < 5) return null;
  const recent = [...times.slice(-5)].sort((a, b) => a - b);
  return (recent[1] + recent[2] + recent[3]) / 3;
}

const getStatusLabel = (status: string, t: (k: string) => string): string => {
  switch (status) {
    case '正在初始化':
      return t('rubiks.status.init');
    case '设备不支持 WebGL，无法渲染 3D 场景':
      return t('rubiks.webglError');
    case '可操作':
      return t('rubiks.status.ready');
    case '正在打乱':
      return t('rubiks.status.scrambling');
    case '已复原':
      return t('rubiks.status.solved');
    case '转动中':
      return t('rubiks.status.turning');
    case '自动对齐':
      return t('rubiks.status.aligning');
    case '打乱完成':
      return t('rubiks.status.scrambled');
    default:
      return status;
  }
};

export interface RubiksEngineController {
  dispose(): void;
  reset(): void;
  scramble(moves?: number): void;
  setPaused?(paused: boolean): void;
  applyNotationMove?(notation: string): void;
  getSnapshot?(): unknown;
  undo(): void;
  getMoveCount(): number;
}

interface RubiksEngineFactoryOptions {
  onBusyChange: (busy: boolean) => void;
  onStatusChange: (status: string) => void;
  onMoveCountChange: (count: number) => void;
  onFirstMove?: () => void;
  onScrambleNotation?: (notation: string) => void;
  onSolvedChange: (solved: boolean) => void;
}

type RubiksEngineFactory = (
  host: HTMLElement,
  options: RubiksEngineFactoryOptions,
) => RubiksEngineController;

interface GameRubiksProps {
  createEngine?: RubiksEngineFactory;
}

const createDefaultEngine: RubiksEngineFactory = (host, options) =>
  new RubiksCubeEngine(host, options);

const GameRubiks = ({
  createEngine = createDefaultEngine,
}: GameRubiksProps) => {
  const { locale, t } = useLocale();
  const arcade = useArcade();
  const { difficulty, paused, result, finish, newRound } = arcade;
  const scrambleLength =
    difficulty === 'easy' ? 7 : difficulty === 'hard' ? 22 : 14;
  const scrambleLenRef = useRef(scrambleLength);
  scrambleLenRef.current = scrambleLength;

  const [elapsedMs, setElapsedMs] = useState(0);
  const elapsedMsRef = useRef(0);
  const timerRunningRef = useRef(false);
  const armedRef = useRef(false);
  const lastTickRef = useRef(0);
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RubiksEngineController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('正在初始化');
  const [moveCount, setMoveCount] = useState(0);
  const [notation, setNotation] = useState('');
  const [times, setTimes] = useState<number[]>(() => loadRecentTimes());

  // Engine mounts ONCE and is not recreated on difficulty changes!
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    if (!supportsWebGL() && createEngine === createDefaultEngine) {
      setStatus('设备不支持 WebGL，无法渲染 3D 场景');
      return;
    }

    const engine = createEngine(stage, {
      onBusyChange: setBusy,
      onStatusChange: (value) => {
        setStatus(value);
        if (value === '打乱完成') {
          armedRef.current = true;
          timerRunningRef.current = false;
        }
      },
      onFirstMove: () => {
        if (armedRef.current && !timerRunningRef.current) {
          timerRunningRef.current = true;
          lastTickRef.current = performance.now();
        }
      },
      onScrambleNotation: setNotation,
      onMoveCountChange: setMoveCount,
      onSolvedChange: (solved) => {
        if (solved && armedRef.current) {
          armedRef.current = false;
          timerRunningRef.current = false;
          const ms = Math.max(100, elapsedMsRef.current);
          const updated = saveSolveTime(ms);
          setTimes(updated);
          playArcadeSfx('win');
          finishRef.current('win', Math.max(1, Math.round(ms / 1000)), {
            scrambleMoves: scrambleLenRef.current,
            elapsedMs: ms,
          });
        }
      },
    });
    engineRef.current = engine;
    setStatus('可操作');
    setMoveCount(engine.getMoveCount());

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [createEngine]);

  useEffect(() => {
    engineRef.current?.setPaused?.(paused);
  }, [paused]);

  // Smooth millisecond timer started on first player turn
  useEffect(() => {
    if (paused || result) return;
    let rafId = 0;
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (timerRunningRef.current) {
        const dt = lastTickRef.current ? Math.min(200, now - lastTickRef.current) : 0;
        lastTickRef.current = now;
        elapsedMsRef.current += dt;
        setElapsedMs(elapsedMsRef.current);
      } else {
        lastTickRef.current = now;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [paused, result]);

  // Keyboard WCA notation support: R/U/F/L/D/B (hold Shift for inverse ')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paused || result || blocksArcadeShortcut(e)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toUpperCase();
      if ('RUFLDB'.includes(key)) {
        e.preventDefault();
        engineRef.current?.applyNotationMove?.(e.shiftKey ? `${key}'` : key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paused, result]);

  useArcadeSnapshot(() => ({
    status,
    busy,
    moveCount,
    elapsed: Math.round(elapsedMs / 1000),
    elapsedMs,
    scrambleLength,
    notation,
    cube: engineRef.current?.getSnapshot?.(),
  }));

  const scramble = () => {
    if (paused || busy) return;
    armedRef.current = false;
    timerRunningRef.current = false;
    newRound();
    elapsedMsRef.current = 0;
    setElapsedMs(0);
    engineRef.current?.scramble(scrambleLength);
    arcade.start();
  };

  const reset = () => {
    armedRef.current = false;
    timerRunningRef.current = false;
    newRound();
    elapsedMsRef.current = 0;
    setElapsedMs(0);
    engineRef.current?.reset();
  };

  const ao5 = computeAo5(times);
  const pb = times.length > 0 ? Math.min(...times) : null;

  return (
    <GameShell
      autoStart={false}
      title={t('game.rubiks.name')}
      subtitle={t('game.rubiks.description')}
      status={
        <>
          <StatPill
            label={locale === 'zh' ? '计时' : 'Time'}
            value={formatMs(elapsedMs)}
          />
          {ao5 !== null && (
            <StatPill label="ao5" value={formatMs(ao5)} tone="active" />
          )}
          {pb !== null && <StatPill label="PB" value={formatMs(pb)} />}
        </>
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {formatMessage(locale, 'rubiks.moves', { count: moveCount })}
          </span>
          <Button
            variant="outline"
            size="sm"
            type="button"
            aria-label={t('rubiks.undoAria')}
            disabled={paused || busy || moveCount === 0}
            onClick={() => engineRef.current?.undo()}
          >
            <Undo2 aria-hidden="true" />
            <span>{t('rubiks.undo')}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            aria-label={t('rubiks.scrambleAria')}
            disabled={paused || busy}
            onClick={scramble}
          >
            <Shuffle aria-hidden="true" />
            <span>{t('rubiks.scramble')}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            aria-label={t('rubiks.resetAria')}
            onClick={reset}
          >
            <RotateCcw aria-hidden="true" />
            <span>{t('rubiks.reset')}</span>
          </Button>
        </div>
      }
    >
      {notation && (
        <p
          className="mb-1 rounded-lg border border-border bg-muted/40 px-3 py-1.5 font-mono text-xs tracking-wider text-muted-foreground"
          aria-label={locale === 'zh' ? '打乱公式' : 'Scramble notation'}
        >
          {notation}
        </p>
      )}
      <div
        className="rubiks-stage-shell relative w-full overflow-hidden rounded-2xl"
        style={{ display: 'block', height: 'min(76dvh, 800px)' }}
      >
        <div ref={stageRef} className="rubiks-stage h-full w-full" />
        <GameResultOverlay
          open={!!result}
          delayMs={700}
          tone="win"
          title={t('rubiks.status.solved')}
          description={`${formatMs(elapsedMs)} · ${formatMessage(locale, 'rubiks.moves', { count: moveCount })}`}
          onRestart={arcade.restart}
        />
        <div className="rubiks-help" aria-live="polite">
          <span className="rubiks-status">{getStatusLabel(status, t)}</span>
          <span>
            {locale === 'zh'
              ? '拖方块转层 · 拖空白处转视角 · R/U/F/L/D/B'
              : 'Drag cube to turn · Drag background to orbit · R/U/F/L/D/B'}
          </span>
        </div>
      </div>
      <div
        className="rubiks-notation-bar"
        role="group"
        aria-label={locale === 'zh' ? '快捷转动公式' : 'Quick face turns'}
      >
        {['R', "R'", 'U', "U'", 'F', "F'", 'L', "L'", 'D', "D'", 'B', "B'"].map(
          (move) => (
            <button
              key={move}
              type="button"
              disabled={paused || busy}
              onClick={() => engineRef.current?.applyNotationMove?.(move)}
            >
              {move}
            </button>
          ),
        )}
      </div>
    </GameShell>
  );
};

export default GameRubiks;
