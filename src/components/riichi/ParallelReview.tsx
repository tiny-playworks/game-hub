import {
  ChevronLeft,
  ChevronRight,
  GitBranch,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useLocale } from '@/contexts/LocaleContext';
import { formatMessage } from '@/lib/i18n';
import { getTileLabel } from '@/lib/mahjongRiichi';
import {
  parallelChoices,
  sameChoice,
  simulateLine,
  type ParallelLine,
} from '@/lib/riichiParallel';
import {
  createReplayBranch,
  replayBranchOutcomeKey,
  replayBranchScoreDelta,
  type ReplayBranchChoice,
  type ReplayBranchNode,
  type ReplayBranchRun,
} from '@/lib/riichiReplayBranch';
import { RiichiTile } from '@/pages/mahjong/japanese/components/Tile';
import { MeldTiles } from '@/pages/mahjong/japanese/components/MeldTiles';
import { furitenDiscards } from '@/pages/mahjong/japanese/engine/hand';
import { toTileKeyedItems } from '@/pages/mahjong/japanese/helpers';
import {
  useRiichiDialogContainer,
  useRiichiDialogFocus,
} from '@/pages/mahjong/japanese/useRiichiDialogFocus';
import { useRiichiTheme } from '@/pages/mahjong/japanese/useRiichiTheme';
import { ReplayBranchPractice } from './ReplayBranchPractice';
import './parallel-review.css';

type Props = {
  nodes: ReplayBranchNode[];
  initialIndex: number;
  initialChoice?: ReplayBranchChoice;
  onClose: () => void;
  onReplay: (frameIndex: number) => void;
};

export function ParallelReview({
  nodes,
  initialIndex,
  initialChoice,
  onClose,
  onReplay,
}: Props) {
  const { locale, t } = useLocale();
  const { theme } = useRiichiTheme();
  const container = useRiichiDialogContainer();
  const restoreFocus = useRiichiDialogFocus();
  const [index, setIndex] = useState(initialIndex);
  const node = nodes[index];
  const [run, setRun] = useState<ReplayBranchRun | null>(null);
  const replay = () => onReplay(node.sourceFrameIndex);
  if (!container || !node) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && (run ? setRun(null) : onClose())}
    >
      <DialogContent
        container={container}
        data-riichi-theme={theme}
        onCloseAutoFocus={restoreFocus}
        showCloseButton={false}
        aria-describedby={undefined}
        className={run ? 'parallel-dialog parallel-playing' : 'parallel-dialog'}
      >
        <header className="parallel-head">
          <DialogTitle>
            <GitBranch size={21} />
            {t('parallel.title')}
          </DialogTitle>
          {!run && (
            <select
              aria-label={t('parallel.jump')}
              value={index}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {nodes.map(
                (
                  {
                    before: { round },
                    viewerSeat,
                    sourceFrameIndex,
                    originalChoice,
                  },
                  i,
                ) => (
                  <option key={sourceFrameIndex} value={i}>
                    {formatMessage(locale, 'riichi.review.roundTurn', {
                      wind: t(`game.mahjong.winds.${round.roundWind}`),
                      round: round.roundNumber,
                      honba: round.honba,
                      turn: furitenDiscards(round, viewerSeat).length + 1,
                    })}{' '}
                    · {getTileLabel(originalChoice.tile, locale)}
                  </option>
                ),
              )}
            </select>
          )}
          <button
            type="button"
            onClick={run ? () => setRun(null) : onClose}
            aria-label={t('game.mahjong.close')}
          >
            <X size={20} />
          </button>
        </header>
        {run && (
          <ReplayBranchPractice
            run={run}
            onExit={() => setRun(null)}
            onViewOriginal={replay}
          />
        )}
        <div hidden={!!run}>
          <Comparison
            key={node.sourceFrameIndex}
            node={node}
            initialChoice={index === initialIndex ? initialChoice : undefined}
            onPlay={setRun}
            onReplay={replay}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Pair = [ParallelLine, ParallelLine];

function Comparison({
  node,
  initialChoice,
  onPlay,
  onReplay,
}: {
  node: ReplayBranchNode;
  initialChoice?: ReplayBranchChoice;
  onPlay: (run: ReplayBranchRun) => void;
  onReplay: () => void;
}) {
  const { t, locale } = useLocale();
  const {
    viewerSeat,
    originalChoice,
    originalEnd,
    before: { round },
  } = node;
  const { choice: suggested, advice } = useMemo(
    () => parallelChoices(node, initialChoice),
    [node, initialChoice],
  );
  const [choice, setChoice] = useState(suggested);
  const [pair, setPair] = useState<Pair | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [step, setStep] = useState(0);
  const cache = useRef(new Map<string, ParallelLine>());
  const duplicate = sameChoice(originalChoice, choice);
  const hand = round.hands[viewerSeat];
  const signed = (n: number) =>
    new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
      signDisplay: 'exceptZero',
    }).format(n);
  const select = (next: ReplayBranchChoice) => {
    if (sameChoice(choice, next)) return;
    setFailed(false);
    setPair(null);
    setStep(0);
    setChoice(next);
  };

  useEffect(() => {
    if (duplicate) return;
    const controller = new AbortController();
    const { signal } = controller;
    const line = async (action: ReplayBranchChoice) => {
      const key = `${action.tile}-${action.riichi}`;
      const saved = cache.current.get(key);
      if (saved) return saved;
      const result = await simulateLine(node, action, signal);
      if (!signal.aborted) cache.current.set(key, result);
      return result;
    };
    const timer = window.setTimeout(async () => {
      try {
        const a = await line(originalChoice);
        if (signal.aborted) return;
        const b = await line(choice);
        if (!signal.aborted) setPair([a, b]);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }, 100);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [node, originalChoice, choice, duplicate, retry]);

  const practice = () => {
    try {
      const run = createReplayBranch(node, choice);
      if (run) onPlay(run);
      else setFailed(true);
    } catch {
      setFailed(true);
    }
  };
  const diff = pair ? pair[1].delta - pair[0].delta : 0;
  return (
    <div className="parallel-content">
      <div className="parallel-record">
        <span>
          {t('parallel.record')}{' '}
          <b>{t(replayBranchOutcomeKey(originalEnd, viewerSeat))}</b>{' '}
          {signed(replayBranchScoreDelta(node, originalEnd)!)}
        </span>
        <button type="button" onClick={onReplay}>
          {t('riichi.branch.backReplay')} <ChevronRight size={14} />
        </button>
      </div>
      <section className="parallel-felt">
        <div className="parallel-caption">
          <strong>{t('parallel.pick')}</strong>
          <label>
            <input
              type="checkbox"
              checked={choice.riichi}
              disabled={
                !round.turnOptions?.riichiDiscards.includes(choice.tile)
              }
              onChange={(e) => select({ ...choice, riichi: e.target.checked })}
            />
            {t('riichi.state.riichi')}
          </label>
        </div>
        <div className="parallel-hand">
          {toTileKeyedItems(hand, 'parallel').map(({ tile, key }, i) => (
            <RiichiTile
              key={key}
              tile={tile}
              variant="hand"
              state={
                round.turnOptions?.discardable.includes(tile)
                  ? 'normal'
                  : 'disabled'
              }
              selected={tile === choice.tile && i === hand.indexOf(tile)}
              title={getTileLabel(tile, locale)}
              onClick={() => select({ tile, riichi: false })}
            />
          ))}
          {round.melds[viewerSeat].map((meld, i) => (
            <span key={i}>
              <MeldTiles meld={meld} seat={viewerSeat} />
            </span>
          ))}
        </div>
      </section>
      <div className="parallel-paths">
        {[originalChoice, choice].map((action, i) => {
          const metrics = advice.get(action.tile);
          const result = pair?.[i];
          return (
            <section className="parallel-path" key={i}>
              <header>
                <b>{i ? 'B' : 'A'}</b>
                {t(i ? 'parallel.changed' : 'parallel.original')}
              </header>
              <div className="parallel-choice">
                <RiichiTile variant="indicator" tile={action.tile} />
                <div>
                  <strong>
                    {t(
                      action.riichi
                        ? 'riichi.branch.riichi'
                        : 'riichi.branch.discard',
                    )}{' '}
                    · {getTileLabel(action.tile, locale)}
                  </strong>
                  {metrics && (
                    <p>
                      {metrics.shanten === 0
                        ? t('riichi.training.tenpai')
                        : formatMessage(locale, 'riichi.training.shanten', {
                            count: metrics.shanten,
                          })}{' '}
                      ·{' '}
                      {formatMessage(locale, 'riichi.training.ukeireCount', {
                        count: metrics.ukeire,
                      })}
                    </p>
                  )}
                </div>
              </div>
              <div className="parallel-score">
                <span>
                  {result
                    ? t(replayBranchOutcomeKey(result.end, viewerSeat))
                    : t('parallel.outcome')}
                </span>
                <strong>{result ? signed(result.delta) : '—'}</strong>
              </div>
            </section>
          );
        })}
      </div>
      <div className="parallel-summary" role="status">
        {failed ? (
          <>
            <span>{t('riichi.branch.startError')}</span>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setRetry(retry + 1);
              }}
            >
              <RefreshCw size={14} />
              {t('parallel.retry')}
            </button>
          </>
        ) : duplicate ? (
          t('parallel.same')
        ) : !pair ? (
          t('parallel.loading')
        ) : (
          <>
            {t('parallel.diff')} <strong>{signed(diff)}</strong>{' '}
            {t('parallel.points')}
          </>
        )}
      </div>
      {pair && <DiscardTrace pair={pair} step={step} setStep={setStep} />}
      <footer className="parallel-foot">
        <p>{t('parallel.note')}</p>
        <button type="button" onClick={practice} disabled={duplicate}>
          {t('parallel.play')}
          <ChevronRight size={16} />
        </button>
      </footer>
    </div>
  );
}

function DiscardTrace({
  pair,
  step,
  setStep,
}: {
  pair: Pair;
  step: number;
  setStep: (n: number) => void;
}) {
  const { locale, t } = useLocale();
  const length = Math.max(...pair.map((line) => line.discards.length));
  // Skip the deliberate first change. A call can change the draw even if the discard matches.
  const steps = Array.from({ length }, (_, i) => i);
  const fork = steps.find((n) => {
    if (n === 0) return false;
    const a = pair[0].discards[n];
    const b = pair[1].discards[n];
    return !a || !b || a.draw !== b.draw || !sameChoice(a, b);
  });
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = active.current;
    const rail = button?.parentElement;
    if (!button || !rail) return;
    const edge = button.offsetLeft + button.offsetWidth;
    if (edge > rail.scrollLeft + rail.clientWidth)
      rail.scrollLeft = edge - rail.clientWidth;
    if (button.offsetLeft < rail.scrollLeft)
      rail.scrollLeft = button.offsetLeft;
  }, [step]);
  return (
    <section className="parallel-trace">
      <div className="parallel-caption">
        <strong>{t('parallel.trace')}</strong>
        {fork !== undefined && (
          <button
            type="button"
            className="parallel-fork"
            onClick={() => setStep(fork)}
          >
            <GitBranch size={14} />
            {t('parallel.fork')}
          </button>
        )}
        <div>
          <button
            type="button"
            disabled={!step}
            onClick={() => setStep(step - 1)}
            aria-label={t('riichi.replay.previous')}
          >
            <ChevronLeft size={16} />
          </button>
          <span>
            {step + 1} / {length}
          </span>
          <button
            type="button"
            disabled={step >= length - 1}
            onClick={() => setStep(step + 1)}
            aria-label={t('riichi.replay.next')}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="parallel-track">
        <div aria-hidden="true">
          <b>A</b>
          <b>B</b>
        </div>
        <div className="parallel-steps">
          {steps.map((n) => (
            <button
              type="button"
              key={n}
              ref={n === step ? active : null}
              data-fork={n === fork || undefined}
              aria-label={pair
                .map(({ discards }, i) => {
                  const item = discards[n];
                  return (
                    (i ? 'B ' : 'A ') +
                    (item
                      ? t(
                          item.riichi
                            ? 'riichi.branch.riichi'
                            : 'riichi.branch.discard',
                        ) +
                        ' ' +
                        getTileLabel(item.tile, locale)
                      : t('parallel.finished'))
                  );
                })
                .join(' / ')}
              aria-pressed={n === step}
              onClick={() => setStep(n)}
            >
              {pair.map(({ discards }, k) => {
                const item = discards[n];
                return (
                  <span key={k} data-riichi={item?.riichi || undefined}>
                    {item ? (
                      <RiichiTile tile={item.tile} variant="river" />
                    ) : (
                      '–'
                    )}
                  </span>
                );
              })}
            </button>
          ))}
        </div>
      </div>
      <div className="parallel-detail">
        {pair.map(({ discards }, i) => {
          const item = discards[step];
          return (
            <p key={i}>
              <b>{i ? 'B' : 'A'}</b>
              {item ? (
                <>
                  {item.draw === null
                    ? t('parallel.called')
                    : t('parallel.draw') + getTileLabel(item.draw, locale)}
                  {' → '}
                  {t(
                    item.riichi
                      ? 'riichi.branch.riichi'
                      : 'riichi.branch.discard',
                  )}
                  {getTileLabel(item.tile, locale)}
                </>
              ) : (
                t('parallel.finished')
              )}
            </p>
          );
        })}
      </div>
    </section>
  );
}
