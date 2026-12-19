import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { useLocale } from '@/contexts/LocaleContext';
import { formatMessage } from '@/lib/i18n';
import type { CharacterDef } from '@/lib/playerCharacters';
import { cn } from '@/lib/utils';
import type { CharacterMoment } from '../characterMoments';
import type { RiichiAiLevel } from '../engine/rules';
import { formatPoints, getSeatWind, toMeldKeyedItems } from '../helpers';
import type { RiichiGameState } from '../types';
import { MeldTiles } from './MeldTiles';
import { SpeechBubble } from './SpeechBubble';
import { TileBack } from './Tile';

function tileRotation(seat: 1 | 2 | 3): 0 | 90 | -90 {
  if (seat === 2) return 0;
  return seat === 1 ? -90 : 90;
}

type Props = {
  seat: 1 | 2 | 3;
  game: RiichiGameState;
  aiLevel?: RiichiAiLevel;
  timerLabel: string;
  timerClassName: string;
  isCurrentTurn: boolean;
  highlightedBase?: number | null;
  rival?: boolean;
  character: CharacterDef;
  moment?: CharacterMoment;
};

export function OpponentSeat({
  seat,
  game,
  aiLevel,
  timerLabel,
  timerClassName,
  isCurrentTurn,
  highlightedBase = null,
  character,
  rival,
  moment,
}: Props) {
  const { locale, t } = useLocale();
  const rotation = tileRotation(seat);
  const isSide = seat !== 2;
  const seatWind = getSeatWind(game.roundWind, seat, game.dealer);
  const isRiichi = game.riichiDeclared[seat];
  const ariaLabelText = formatMessage(locale, 'game.mahjong.opponentAria', {
    seat: t(`game.mahjong.seats.${seat}`),
    wind: t(`game.mahjong.winds.${seatWind}`),
    count: game.hands[seat].length,
    points: formatPoints(game.scores[seat], locale),
    timer: timerLabel,
  });

  return (
    <section
      className={cn(
        'riichi-seat riichi-seat--opponent',
        isSide ? 'riichi-seat--side' : 'riichi-seat--top',
        isCurrentTurn && 'riichi-seat--active',
      )}
      aria-label={ariaLabelText}
      data-seat={seat}
      data-character-id={character.id}
    >
      <div className="riichi-seat-card">
        <div className="riichi-character-heading">
          <CharacterPortraitSlot
            character={character}
            size="sm"
            label={t(character.nameKey)}
            className={cn(
              'riichi-character-avatar',
              isCurrentTurn && 'is-acting',
            )}
          />
          <div>
            <strong>{t(character.nameKey)}{rival && <span className="duel-mark">{locale === 'zh' ? '宿敌' : 'Rival'}</span>}</strong>
            {aiLevel ? (
              <span className="riichi-ai-level">
                {t(`riichi.settings.${aiLevel}`)}
              </span>
            ) : (
              <small>{t(character.styleTagKeys[0])}</small>
            )}
          </div>
        </div>
        <div className="riichi-seat-card-main">
          <span className="riichi-seat-wind">
            {t(`game.mahjong.winds.${seatWind}`)}
          </span>
          <span className="riichi-seat-name">
            {t(`game.mahjong.seats.${seat}`)}
          </span>
          <strong>{formatPoints(game.scores[seat], locale)}</strong>
        </div>
        <div className="riichi-seat-card-meta">
          <span className={timerClassName}>{timerLabel}</span>
          {isCurrentTurn && (
            <span className="riichi-seat-action">
              {t('riichi.context.live')}
            </span>
          )}
          {isRiichi && (
            <span className="riichi-seat-riichi">
              {t('riichi.state.riichi')}
            </span>
          )}
        </div>
      </div>
      <SpeechBubble moment={moment} />

      <div className="riichi-opponent-hand" aria-hidden="true">
        {Array.from({ length: game.hands[seat].length }, (_, index) => (
          <span className="riichi-opponent-hand-slot" key={index}>
            <TileBack rotation={rotation} />
          </span>
        ))}
      </div>

      {game.melds[seat].length > 0 && (
        <div className="riichi-seat-melds">
          {toMeldKeyedItems(game.melds[seat], `opponent-${seat}-meld`).map(
            ({ meld, key }) => (
              <span className="riichi-seat-meld" key={key}>
                {meld.fromPlayer !== undefined && (
                  <small className="riichi-meld-source">
                    {t(`game.mahjong.seats.${meld.fromPlayer}`)}
                  </small>
                )}
                <MeldTiles
                  meld={meld}
                  seat={seat}
                  rotation={rotation}
                  highlightedBase={highlightedBase}
                />
              </span>
            ),
          )}
        </div>
      )}
    </section>
  );
}
