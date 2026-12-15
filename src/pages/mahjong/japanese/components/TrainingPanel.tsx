import { Info, Sparkles } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { formatMessage } from '@/lib/i18n';
import { getBaseTile, getTileLabel } from '@/lib/mahjongRiichi';
import type { TrainingAdvice } from '../trainingAdvice';
import type { TenpaiHint } from '../useRiichiViewModel';
import { RiichiTile } from './Tile';

type Props = {
  advice: TrainingAdvice;
  hint: TenpaiHint | null;
  dangerEnabled: boolean;
  previewTile: number | null;
  onPreview: (tile: number | null) => void;
};

export function TrainingPanel({
  advice,
  hint,
  dangerEnabled,
  previewTile,
  onPreview,
}: Props) {
  const { t, locale } = useLocale();
  const shantenLabel = (shanten: number) =>
    shanten < 0
      ? t('riichi.training.complete')
      : shanten === 0
        ? t('riichi.training.tenpai')
        : formatMessage(locale, 'riichi.training.shanten', { count: shanten });
  if (!advice)
    return (
      <div className="riichi-panel-empty">
        <Info aria-hidden="true" size={22} />
        <strong>{t('riichi.training.roundEnded')}</strong>
        <p>{t('riichi.training.nextRound')}</p>
      </div>
    );

  const best = advice.candidates[0];
  const active =
    advice.allCandidates.find(
      (candidate) =>
        previewTile !== null &&
        getBaseTile(candidate.tile) === getBaseTile(previewTile),
    ) ?? best;
  const displayedTile =
    active &&
    previewTile !== null &&
    getBaseTile(active.tile) === getBaseTile(previewTile)
      ? previewTile
      : active?.tile;
  const current = active ?? advice;
  const live = current.effectiveTiles.filter(
    (tile) => advice.remaining(tile) > 0,
  );
  const ronLine =
    hint?.kind === 'current'
      ? hint.line
      : hint?.options.find((option) => option.discardTile === displayedTile)
          ?.line;
  const comparison = (candidate: typeof best) => {
    if (candidate === best) return t('riichi.training.preferred');
    if (candidate.shanten !== best.shanten)
      return formatMessage(locale, 'riichi.coach.step', {
        count: candidate.shanten - best.shanten,
      });
    if (candidate.ukeire === best.ukeire) return t('riichi.coach.same');
    return formatMessage(locale, 'riichi.coach.loss', {
      count: best.ukeire - candidate.ukeire,
    });
  };

  return (
    <div className="riichi-coach">
      <section className="riichi-coach-readout">
        <div>
          {displayedTile != null && (
            <RiichiTile tile={displayedTile} variant="indicator" />
          )}
          <span>
            {displayedTile != null
              ? formatMessage(locale, 'riichi.coach.preview', {
                  tile: getTileLabel(displayedTile, locale),
                })
              : t('riichi.training.handProgress')}
            <strong>{shantenLabel(current.shanten)}</strong>
          </span>
        </div>
        <span>
          {t(
            current.shanten === 0
              ? 'riichi.training.waitCount'
              : 'riichi.training.ukeire',
          )}
          <strong>
            {current.ukeire} <small>{t('riichi.training.tiles')}</small>
          </strong>
        </span>
      </section>
      {best && (
        <>
          <h3>
            <Sparkles size={15} aria-hidden="true" />
            {t(
              advice.locked
                ? 'riichi.training.locked'
                : 'riichi.training.choices',
            )}
            {!advice.candidates.includes(active) && (
              <small>{comparison(active)}</small>
            )}
          </h3>
          <div className="riichi-coach-options">
            {advice.candidates.map((candidate) => {
              const { tile, danger } = candidate;
              const risk =
                danger === null
                  ? null
                  : danger < 0.2
                    ? 'low'
                    : danger < 0.8
                      ? 'medium'
                      : 'high';
              const locate = () => onPreview(tile);
              return (
                <button
                  type="button"
                  key={tile}
                  className="riichi-coach-choice"
                  aria-pressed={candidate === active}
                  onPointerEnter={locate}
                  onPointerLeave={() => onPreview(null)}
                  onFocus={locate}
                  onBlur={() => onPreview(null)}
                  onClick={locate}
                  title={formatMessage(locale, 'riichi.training.locate', {
                    tile: getTileLabel(tile, locale),
                  })}
                >
                  <RiichiTile tile={tile} variant="indicator" />
                  <span>
                    <strong>{comparison(candidate)}</strong>
                    {dangerEnabled && risk && (
                      <small data-risk={risk}>
                        {t(`riichi.training.risk.${risk}`)}
                      </small>
                    )}
                  </span>
                  <span>
                    {shantenLabel(candidate.shanten)} · {candidate.ukeire}{' '}
                    {t('riichi.training.tiles')}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <p>
        {t(
          advice.locked
            ? 'riichi.training.lockedDesc'
            : best
              ? 'riichi.coach.help'
              : 'riichi.training.waitTurn',
        )}
      </p>
      <h3>
        {t(
          current.shanten === 0
            ? 'riichi.hint.currentWaits'
            : 'riichi.training.effective',
        )}
        <small>
          {formatMessage(locale, 'riichi.training.types', {
            count: live.length,
          })}
        </small>
      </h3>
      {ronLine && <p className="riichi-coach-ron">{ronLine}</p>}
      <div className="riichi-coach-outs">
        {live.map((tile) => (
          <div key={tile}>
            <RiichiTile tile={tile} variant="indicator" />
            <span>×{advice.remaining(tile)}</span>
          </div>
        ))}
      </div>
      <p className="riichi-coach-note">{t('riichi.coach.visible')}</p>
    </div>
  );
}
