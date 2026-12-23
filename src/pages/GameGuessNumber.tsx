import { Eye, EyeOff } from 'lucide-react';
import { blocksArcadeShortcut } from '@/lib/arcadeInput';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GameProgress } from '@/components/game/GameProgress';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import {
  evaluateGuessHeat,
  evaluateGuessTrend,
  type GuessHeat,
  type GuessTrend,
} from '@/lib/guessNumber';
import { formatMessage } from '@/lib/i18n';
import { shakeElement, vibrate } from '@/lib/juice';
import { cn } from '@/lib/utils';
import './guess-number.css';

const MIN = 1;
const INITIAL_TIME = 60;
const PENALTY_TIME = 5;

interface GuessHistory {
  guess: number;
  distance: number;
  heat: GuessHeat;
  trend: GuessTrend;
  message: string;
}

const getHeatMessage = (
  heat: GuessHeat,
  isLarger: boolean,
  t: (key: string) => string,
): string => {
  if (heat === 'correct') return t('guess.correct');
  const dir = isLarger ? t('guess.larger') : t('guess.smaller');
  return `${dir} ${t(`guess.heat.${heat}`)}`;
};

const getHeatColor = (heat: GuessHeat) => {
  switch (heat) {
    case 'hot':
      return 'text-red-500 font-bold';
    case 'warm':
      return 'text-orange-400';
    case 'cool':
      return 'text-cyan-400';
    case 'cold':
      return 'text-blue-600';
    case 'correct':
      return 'text-green-500 font-extrabold';
  }
};

const getHeatPinColor = (heat: GuessHeat) => {
  switch (heat) {
    case 'hot':
      return '#f0715b';
    case 'warm':
      return '#f5a962';
    case 'cool':
      return '#67c3d4';
    case 'cold':
      return '#7ca6df';
    case 'correct':
      return '#6dd48e';
  }
};

const GameGuessNumber = () => {
  const { locale, t } = useLocale();
  const { difficulty, paused, finish, restart, start } = useArcade();
  const MAX = difficulty === 'easy' ? 100 : difficulty === 'hard' ? 1000 : 500;
  const span = MAX - MIN;
  const [answer] = useState(
    () => Math.floor(Math.random() * (MAX - MIN + 1)) + MIN,
  );
  const [timeLeft, setTimeLeft] = useState(INITIAL_TIME);
  const [status, setStatus] = useState<'ready' | 'playing' | 'won' | 'lost'>(
    'ready',
  );
  const [history, setHistory] = useState<GuessHistory[]>([]);
  const [currentGuess, setCurrentGuess] = useState('');
  const [bounds, setBounds] = useState({ min: MIN, max: MAX });
  const [inputError, setInputError] = useState(false);
  const [blindMode, setBlindMode] = useState(false);

  const consoleRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // Single clean timer interval (doesn't rebuild every second)
  useEffect(() => {
    if (paused || status !== 'playing') return;
    const timer = window.setInterval(() => {
      setTimeLeft((prev) => {
        const next = Math.max(0, prev - 1);
        if (next <= 5 && next > 0) playArcadeSfx('countdown', { pitch: 0 });
        if (next === 0) {
          setStatus('lost');
          shakeElement(consoleRef.current, 8, 280);
          vibrate([60, 40, 60]);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status, paused]);

  // Scroll log to bottom only when a new entry is appended
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [history.length]);

  const handleInput = useCallback(
    (char: string) => {
      if (paused || status !== 'playing') return;
      if (currentGuess.length >= String(MAX).length) return;
      playArcadeSfx('tick', { intensity: 0.7 });
      setInputError(false);
      setCurrentGuess((prev) => prev + char);
    },
    [currentGuess.length, status, MAX, paused],
  );

  const handleBackspace = useCallback(() => {
    if (paused || status !== 'playing') return;
    playArcadeSfx('move', { pitch: -1, intensity: 0.5 });
    setCurrentGuess((prev) => prev.slice(0, -1));
  }, [status, paused]);

  const submitGuess = useCallback(() => {
    if (paused || status !== 'playing' || !currentGuess) return;

    const n = Number.parseInt(currentGuess, 10);
    const minCheck = blindMode ? MIN : bounds.min;
    const maxCheck = blindMode ? MAX : bounds.max;
    if (Number.isNaN(n) || n < minCheck || n > maxCheck) {
      playArcadeSfx('error');
      shakeElement(consoleRef.current, 6, 200);
      vibrate(30);
      setInputError(true);
      setCurrentGuess('');
      return;
    }

    setInputError(false);
    const distance = Math.abs(answer - n);
    const { heat, closeness } = evaluateGuessHeat(distance, span);
    const prevDistance = history.length ? history[history.length - 1].distance : null;
    const trend = evaluateGuessTrend(prevDistance, distance);
    const message = getHeatMessage(heat, n > answer, t);

    const newEntry: GuessHistory = { guess: n, distance, heat, trend, message };
    setHistory((prev) => [...prev, newEntry]);

    if (distance === 0) {
      playArcadeSfx('levelUp');
      vibrate([20, 35, 30]);
      setStatus('won');
    } else {
      playArcadeSfx('heat', { pitch: closeness });
      setBounds((previous) =>
        n > answer
          ? { ...previous, max: Math.min(previous.max, n - 1) }
          : { ...previous, min: Math.max(previous.min, n + 1) },
      );
      setTimeLeft((prev) => {
        const next = Math.max(0, prev - PENALTY_TIME);
        if (next === 0) {
          setStatus('lost');
          shakeElement(consoleRef.current, 8, 280);
          vibrate([60, 40, 60]);
        }
        return next;
      });
    }

    setCurrentGuess('');
  }, [answer, blindMode, bounds, currentGuess, history, MAX, span, status, t, paused]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (paused || status !== 'playing') return;
      if (blocksArcadeShortcut(e)) return;
      if (e.key >= '0' && e.key <= '9') {
        handleInput(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Enter') {
        submitGuess();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleBackspace, handleInput, status, submitGuess, paused]);

  useArcadeSnapshot(() => ({
    status,
    range: [MIN, MAX],
    remainingRange: [bounds.min, bounds.max],
    timeLeft,
    attempts: history.length,
    history,
    input: currentGuess,
    blindMode,
  }));
  useEffect(() => {
    if (status === 'won' || status === 'lost')
      finish(status === 'won' ? 'win' : 'lose', history.length, {
        range: MAX,
        guesses: history.length,
        timeLeft,
        blindMode,
      });
  }, [status, history.length, MAX, timeLeft, blindMode, finish]);

  const padKeys = [
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    'C',
    '0',
    'SUBMIT',
  ] as const;

  const leftPct = blindMode ? 0 : ((bounds.min - MIN) / span) * 100;
  const widthPct = blindMode ? 100 : Math.max(2, ((bounds.max - bounds.min) / span) * 100);
  const optimalGuesses = Math.ceil(Math.log2(MAX - MIN + 1));

  return (
    <GameShell
      autoStart={false}
      title={t('game.guess-number.name')}
      subtitle={formatMessage(locale, 'guess.range', { min: MIN, max: MAX })}
      status={
        <>
          <StatPill label={t('arcade.attempts')} value={history.length} />
          <StatPill
            label={t('arcade.timeLeft')}
            value={timeLeft}
            tone={timeLeft <= 10 ? 'danger' : 'default'}
          />
        </>
      }
      toolbar={
        <>
          <Button
            variant={blindMode ? 'default' : 'outline'}
            size="sm"
            aria-pressed={blindMode}
            onClick={() => setBlindMode((v) => !v)}
          >
            {blindMode ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
            {locale === 'zh' ? '隐藏范围' : 'Hide bounds'}
          </Button>
          <Button variant="outline" size="sm" onClick={restart}>
            {t('common.restart')}
          </Button>
        </>
      }
    >
      <GameProgress
        label={t('arcade.possibleRange')}
        value={blindMode ? `${MIN} – ${MAX}` : `${bounds.min} – ${bounds.max}`}
        current={blindMode ? history.length : MAX - (bounds.max - bounds.min) - 1}
        target={blindMode ? optimalGuesses : MAX - 1}
      />
      <div ref={consoleRef} className="guess-console">
        <div className="guess-console-top">
          <span>
            {t('arcade.guessClue')}
            {history.length > 0 && history[history.length - 1].trend && (
              <em
                className={cn(
                  'guess-trend-chip',
                  history[history.length - 1].trend === 'warmer' &&
                    'guess-trend-warmer',
                  history[history.length - 1].trend === 'colder' &&
                    'guess-trend-colder',
                )}
              >
                {history[history.length - 1].trend === 'warmer'
                  ? locale === 'zh'
                    ? '↑ 更近'
                    : '↑ Warmer'
                  : history[history.length - 1].trend === 'colder'
                    ? locale === 'zh'
                      ? '↓ 更远'
                      : '↓ Colder'
                    : locale === 'zh'
                      ? '= 持平'
                      : '= Same'}
              </em>
            )}
          </span>
          <strong className={timeLeft <= 10 ? 'text-red-300' : ''}>
            {Math.floor(timeLeft / 60)
              .toString()
              .padStart(2, '0')}
            :{(timeLeft % 60).toString().padStart(2, '0')}
          </strong>
        </div>

        {/* Animated number line visualizer */}
        <div className="guess-number-line" aria-hidden="true">
          <div className="guess-line-track">
            <div
              className="guess-line-window"
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            />
            {history.map((entry, idx) => {
              const pct = ((entry.guess - MIN) / span) * 100;
              return (
                <span
                  key={`${idx}-${entry.guess}`}
                  className={cn(
                    'guess-line-pin',
                    entry.heat === 'correct' && 'guess-line-pin-win',
                  )}
                  style={{
                    left: `${pct}%`,
                    backgroundColor: getHeatPinColor(entry.heat),
                  }}
                />
              );
            })}
          </div>
          <div className="guess-line-labels">
            <span>{blindMode ? MIN : bounds.min}</span>
            <span>{blindMode ? MAX : bounds.max}</span>
          </div>
        </div>

        <div ref={logRef} className="guess-history" aria-live="polite">
          {history.length === 0 && <p>{t('guess.waitingInput')}</p>}
          {history.map((entry, index) => (
            <div key={`${index}-${entry.guess}`} className="guess-history-row">
              <span>
                #{index + 1} · <strong>{entry.guess}</strong>
              </span>
              <span className={getHeatColor(entry.heat)}>{entry.message}</span>
            </div>
          ))}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitGuess();
          }}
        >
          <label className="sr-only" htmlFor="guess-code">
            {t('guess.waitingInput')}
          </label>
          <input
            id="guess-code"
            className="guess-input"
            inputMode="numeric"
            autoComplete="off"
            value={currentGuess}
            disabled={paused || status !== 'playing'}
            placeholder={'_'.repeat(String(MAX).length)}
            onChange={(event) => {
              setInputError(false);
              setCurrentGuess(
                event.target.value
                  .replace(/[^0-9]/g, '')
                  .slice(0, String(MAX).length),
              );
            }}
          />
          <p className="guess-input-hint" role="status">
            {inputError
              ? t('arcade.outsideRange')
              : blindMode
                ? `${MIN} – ${MAX}`
                : `${bounds.min} – ${bounds.max}`}
          </p>
          <div className="guess-keypad">
            {padKeys.map((key) => (
              <Button
                key={key}
                type="button"
                disabled={paused || status !== 'playing'}
                onClick={() => {
                  if (key === 'C') handleBackspace();
                  else if (key === 'SUBMIT') submitGuess();
                  else handleInput(key);
                }}
                className={cn(key === 'SUBMIT' && 'guess-confirm')}
              >
                {key === 'SUBMIT' ? t('guess.btn') : key === 'C' ? '⌫' : key}
              </Button>
            ))}
          </div>
        </form>
        {status === 'ready' && (
          <GameReadyOverlay
            title={t('game.guess-number.name')}
            description={t('arcade.guessReady')}
            onStart={() => {
              setStatus('playing');
              start();
            }}
          />
        )}
        <GameResultOverlay
          open={status === 'won' || status === 'lost'}
          delayMs={status === 'won' ? 750 : 450}
          tone={status === 'won' ? 'win' : 'lose'}
          title={status === 'won' ? t('guess.won') : t('guess.lost')}
          description={formatMessage(
            locale,
            status === 'won' ? 'guess.wonDesc' : 'guess.lostDesc',
            { answer, timeLeft },
          )}
          detail={
            <span>
              {locale === 'zh'
                ? `本次 ${history.length} 步（理想二分 ${optimalGuesses} 步）· 剩余 ${timeLeft} 秒`
                : `${history.length} guesses (optimal ${optimalGuesses}) · ${timeLeft}s left`}
            </span>
          }
          onRestart={restart}
        />
      </div>
    </GameShell>
  );
};
export default GameGuessNumber;
