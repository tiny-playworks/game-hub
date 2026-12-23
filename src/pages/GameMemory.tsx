import { FastForward, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GameResultOverlay } from '@/components/game/GameResultOverlay';
import { GameReadyOverlay } from '@/components/game/GameReadyOverlay';
import { GameProgress } from '@/components/game/GameProgress';
import { GameShell, StatPill } from '@/components/game/GameShell';
import { Button } from '@/components/ui/button';
import { useArcade, useArcadeSnapshot } from '@/contexts/ArcadeContext';
import { useLocale } from '@/contexts/LocaleContext';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import {
  allMatched,
  generateThemedCards,
  MEMORY,
  type MemoryAction,
  memoryReducer,
  type MemoryState,
  type MemoryTheme,
} from '@/lib/memory';
import { vibrate } from '@/lib/juice';
import { cn } from '@/lib/utils';
import './memory.css';

const THEMES: Array<{ id: MemoryTheme; zh: string; en: string }> = [
  { id: 'animals', zh: '动物', en: 'Animals' },
  { id: 'food', zh: '美食', en: 'Food' },
  { id: 'nature', zh: '自然', en: 'Nature' },
  { id: 'hanzi', zh: '汉字', en: 'Hanzi' },
];

const GameMemory = () => {
  const { t, locale } = useLocale();
  const { difficulty, paused, result, finish, restart, start } = useArcade();
  const rows = difficulty === 'hard' ? 6 : 4;
  const cols = difficulty === 'easy' ? 4 : 6;
  const pairCount = (rows * cols) / 2;
  const initialTime = difficulty === 'hard' ? 90 : difficulty === 'normal' ? 75 : 60;
  const initialPreview = difficulty === 'hard' ? 5 : difficulty === 'normal' ? 4 : 3;

  const [theme, setTheme] = useState<MemoryTheme>('animals');
  const [phase, setPhase] = useState<'ready' | 'preview' | 'playing'>('ready');
  const [previewSeconds, setPreviewSeconds] = useState(initialPreview);
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [bonusToast, setBonusToast] = useState<{ text: string; id: number } | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);

  const [state, setState] = useState<MemoryState>(() => ({
    cards: generateThemedCards('animals', pairCount, Math.random),
    level: 1,
    score: 0,
    moves: 0,
    timeLeft: initialTime,
    status: 'playing',
    lastFlipped: null,
    lock: false,
  }));
  const stateRef = useRef(state);
  const streakRef = useRef(streak);
  stateRef.current = state;
  streakRef.current = streak;

  const switchTheme = useCallback(
    (nextTheme: MemoryTheme) => {
      if (nextTheme === theme) return;
      setTheme(nextTheme);
      setStreak(0);
      setMaxStreak(0);
      setBonusToast(null);
      setPhase('ready');
      setPreviewSeconds(initialPreview);
      const nextState: MemoryState = {
        cards: generateThemedCards(nextTheme, pairCount, Math.random),
        level: 1,
        score: 0,
        moves: 0,
        timeLeft: initialTime,
        status: 'playing',
        lastFlipped: null,
        lock: false,
      };
      stateRef.current = nextState;
      setState(nextState);
    },
    [theme, initialPreview, initialTime, pairCount],
  );

  const dispatch = useCallback((action: MemoryAction) => {
    const prev = stateRef.current;
    const next = memoryReducer(prev, action);
    stateRef.current = next.state;
    setState(next.state);

    if (action.type === 'FLIP') {
      if (next.state.score > prev.score) {
        const nextStreak = streakRef.current + 1;
        streakRef.current = nextStreak;
        setStreak(nextStreak);
        setMaxStreak((m) => Math.max(m, nextStreak));
        playArcadeSfx('match', { pitch: Math.min(10, nextStreak) });
        vibrate(18);
        setBonusToast((old) => ({
          text:
            nextStreak > 1
              ? `+${MEMORY.bonusMatch}s ×${nextStreak}`
              : `+${MEMORY.bonusMatch}s`,
          id: (old?.id ?? 0) + 1,
        }));
      } else if (next.effects.some((effect) => effect.type === 'shake')) {
        streakRef.current = 0;
        setStreak(0);
        playArcadeSfx('miss');
        vibrate(35);
      } else if (next.state.lastFlipped !== prev.lastFlipped) {
        playArcadeSfx('flip');
      }
    } else if (
      next.effects.some((effect) => effect.type === 'game_over')
    ) {
      playArcadeSfx('lose');
    }
  }, []);

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const cleared = allMatched(state.cards);
  const pairsFound = state.cards.filter((card) => card.matched).length / 2;

  useEffect(() => {
    if (phase !== 'preview' || paused) return;
    if (previewSeconds <= 0) {
      setPhase('playing');
      start();
      return;
    }
    const timer = window.setTimeout(
      () => setPreviewSeconds((seconds) => seconds - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [phase, paused, previewSeconds, start]);

  useEffect(() => {
    if (
      phase !== 'playing' ||
      paused ||
      result ||
      cleared ||
      state.status !== 'playing'
    )
      return;
    const timer = window.setInterval(
      () => dispatchRef.current({ type: 'TICK' }),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [phase, paused, result, cleared, state.status]);

  // Keep mismatched cards visible long enough (~950ms) to actually memorize them
  useEffect(() => {
    if (paused || !state.lock || cleared) return;
    const errors = state.cards.flatMap((card, index) =>
      card.error ? [index] : [],
    );
    if (errors.length !== 2) return;
    const timer = window.setTimeout(
      () =>
        dispatchRef.current({
          type: 'CLEAR_MISMATCH',
          indices: [errors[0], errors[1]],
        }),
      950,
    );
    return () => window.clearTimeout(timer);
  }, [paused, state.lock, state.cards, cleared]);

  useEffect(() => {
    if (cleared || state.status === 'lost')
      finish(cleared ? 'win' : 'lose', state.moves, {
        rows,
        cols,
        pairs: pairCount,
        mistakes: state.moves - pairCount,
        maxStreak,
      });
  }, [cleared, state.status, state.moves, rows, cols, pairCount, maxStreak, finish]);

  // Keyboard grid navigation
  useEffect(() => {
    if (phase !== 'playing' || paused || result || cleared) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusIndex((i) => Math.min(state.cards.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusIndex((i) => Math.min(state.cards.length - 1, i + cols));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusIndex((i) => Math.max(0, i - cols));
      } else if (e.key === 'Enter' || e.key === ' ') {
        const el = document.activeElement;
        if (el?.hasAttribute('data-memory-index')) return;
        e.preventDefault();
        dispatchRef.current({ type: 'FLIP', index: focusIndex });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, paused, result, cleared, state.cards.length, cols, focusIndex]);

  useArcadeSnapshot(() => ({
    rows,
    cols,
    status: state.status,
    phase,
    timeLeft: state.timeLeft,
    moves: state.moves,
    streak,
    theme,
    cards: state.cards.map((card) => ({
      ...card,
      emoji:
        phase === 'preview' || card.flipped || card.matched ? card.emoji : null,
    })),
  }));

  return (
    <GameShell
      autoStart={false}
      title={t('game.memory.name')}
      subtitle={t('game.memory.description')}
      status={
        <>
          <StatPill label={t('arcade.pairAttempts')} value={state.moves} />
          <StatPill
            label={t('arcade.timeLeft')}
            value={state.timeLeft}
            tone={state.timeLeft <= 10 ? 'danger' : 'default'}
          />
          {streak > 1 && (
            <StatPill
              label={t('arcade.combo')}
              value={`×${streak}`}
              tone="active"
            />
          )}
        </>
      }
      toolbar={
        <>
          <div className="memory-theme-picker" role="group" aria-label={locale === 'zh' ? '卡组主题' : 'Deck theme'}>
            {THEMES.map((item) => (
              <Button
                key={item.id}
                variant={theme === item.id ? 'default' : 'outline'}
                size="sm"
                aria-pressed={theme === item.id}
                onClick={() => switchTheme(item.id)}
              >
                {locale === 'zh' ? item.zh : item.en}
              </Button>
            ))}
          </div>
          {phase === 'preview' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPhase('playing');
                start();
              }}
            >
              <FastForward className="size-4" />
              {locale === 'zh' ? '跳过预览' : 'Skip'}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={restart}>
            <RotateCcw className="size-4" />
            {t('common.restart')}
          </Button>
        </>
      }
    >
      <GameProgress
        label={t('arcade.matchedPairs')}
        current={pairsFound}
        target={pairCount}
        feedback={
          phase === 'preview'
            ? `${t('arcade.previewing')} · ${previewSeconds}s`
            : streak > 1
              ? `${t('arcade.combo')} ×${streak}`
              : undefined
        }
      />
      <div className="memory-stage relative w-full max-w-xl rounded-2xl bg-zinc-50 p-3 text-zinc-900 dark:bg-[#0f172a] dark:text-zinc-100 sm:p-5">
        {bonusToast && (
          <span
            key={bonusToast.id}
            className="memory-bonus-toast juice-float-up"
            aria-hidden="true"
          >
            {bonusToast.text}
          </span>
        )}
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-slate-800">
          <div
            className={cn(
              'h-full timer-bar',
              state.timeLeft <= 10 ? 'bg-red-500' : 'bg-emerald-500',
            )}
            style={{
              width: `${Math.min(100, (state.timeLeft / initialTime) * 100)}%`,
            }}
          />
        </div>
        <div
          className="grid gap-2 sm:gap-3"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {state.cards.map((card, index) => {
            const faceUp = phase === 'preview' || card.flipped || card.matched;
            return (
              <div
                key={card.id}
                className="memory-perspective aspect-square min-w-0 animate-fly-in"
                style={{ animationDelay: `${Math.min(index, 24) * 18}ms` }}
              >
                <button
                  type="button"
                  disabled={
                    phase !== 'playing' ||
                    paused ||
                    !!result ||
                    state.lock ||
                    card.matched
                  }
                  data-memory-index={index}
                  onClick={() => {
                    setFocusIndex(index);
                    dispatch({ type: 'FLIP', index });
                  }}
                  aria-label={
                    faceUp
                      ? card.emoji
                      : `${t('memory.faceDown')} ${index + 1}`
                  }
                  className={cn(
                    'memory-card cursor-pointer border-0 bg-transparent p-0',
                    faceUp && 'flipped',
                    card.error && 'shake',
                    card.matched && 'is-matched',
                    phase === 'playing' && focusIndex === index && 'is-cursor',
                  )}
                >
                  <div className="memory-face memory-back" />
                  <div
                    className={cn(
                      'memory-face memory-front',
                      card.matched && 'matched',
                      card.error && 'error',
                    )}
                    aria-hidden={!faceUp}
                  >
                    {/* Keep emoji mounted so backface-visibility hides it cleanly during flip-back */}
                    <span className="memory-glyph">{card.emoji}</span>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
        {phase === 'ready' && (
          <GameReadyOverlay
            title={t('game.memory.name')}
            description={t('arcade.preview')}
            onStart={() => setPhase('preview')}
          />
        )}
        <GameResultOverlay
          open={!!result}
          delayMs={750}
          tone={cleared ? 'win' : 'lose'}
          title={cleared ? t('common.youWin') : t('memory.timeOut')}
          description={`${state.moves} ${t('arcade.unit.moves')} · ${rows}×${cols}`}
          detail={
            maxStreak > 1 ? (
              <span>
                {locale === 'zh'
                  ? `最高连配 ×${maxStreak}`
                  : `Best streak ×${maxStreak}`}
              </span>
            ) : undefined
          }
          onRestart={restart}
        />
      </div>
    </GameShell>
  );
};
export default GameMemory;
