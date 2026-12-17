import { RiichiStickArt } from '@/components/cosmetics/RiichiStickArt';
import { useLocale } from '@/contexts/LocaleContext';
import { useCosmetics } from '@/hooks/useCosmetics';
import { formatMessage } from '@/lib/i18n';
import { getBaseTile } from '@/lib/mahjongRiichi';
import { toTileKeyedItems } from '../helpers';
import type { RiichiGameState } from '../types';
import { RiichiTile } from './Tile';
import { TileWall } from './TileWall';

type Props = {
  game: RiichiGameState;
  decisionSeat?: number | null;
  highlightedBase?: number | null;
  isClaimableDiscard?: boolean;
};

export function CenterArea({
  game,
  decisionSeat,
  highlightedBase = null,
  isClaimableDiscard = false,
}: Props) {
  const { locale, t } = useLocale();
  const { equipped } = useCosmetics();
  const targetFrom = game.claim?.from ?? game.lastDiscardFrom;

  return (
    <div className="riichi-center-board">
      <TileWall
        remaining={game.wall.length}
        supplements={game.deadWallSupplements.length}
        indicators={game.doraIndicators}
      />
      {game.riichiDeclared.map(
        (declared, seat) =>
          declared && (
            <span
              className={`riichi-center-stick riichi-center-stick--${seat}`}
              key={seat}
              role="img"
              aria-label={`${t(`game.mahjong.seats.${seat}`)} ${t('game.mahjong.riichiStick')}`}
            >
              <i
                className="riichi-riichi-stick"
                data-riichi-design={equipped['riichi-effect']}
              >
                <RiichiStickArt design={equipped['riichi-effect']} />
              </i>
            </span>
          ),
      )}
      {([2, 1, 0, 3] as const).map((seat) => {
        const tiles = toTileKeyedItems(
          game.discardPiles[seat],
          `discard-${seat}`,
        );
        return (
          <section
            key={seat}
            className={`riichi-river riichi-river--seat-${seat}`}
            aria-label={formatMessage(locale, 'riichi.table.river', {
              seat: t(`game.mahjong.seats.${seat}`),
            })}
          >
            <div
              className={`riichi-river-grid riichi-river-grid--seat-${seat}${tiles.length > 24 ? ' is-dense' : ''}`}
            >
              {tiles.map(({ tile, key }, index) => {
                const isLastDiscard =
                  targetFrom === seat && index === tiles.length - 1;
                return (
                  <RiichiTile
                    key={key}
                    tile={tile}
                    variant="river"
                    state={
                      game.riichiDiscardIndex[seat] === index
                        ? 'riichi-discard'
                        : isLastDiscard
                          ? 'last-discard'
                          : 'normal'
                    }
                    lastDiscard={isLastDiscard}
                    claimable={isLastDiscard && isClaimableDiscard}
                    highlighted={getBaseTile(tile) === highlightedBase}
                  />
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="riichi-center-console" data-turn={decisionSeat}>
        <div className="riichi-center-round">
          <span>{t(`game.mahjong.winds.${game.roundWind}`)}</span>
          <strong>{game.roundNumber}</strong>
          <small>
            {formatMessage(locale, 'riichi.table.honba', { count: game.honba })}
          </small>
        </div>
        <p className="riichi-center-wall" data-final={game.wall.length <= 12 || undefined}>
          {t('riichi.table.wall')}
          <strong>{game.wall.length}</strong>
        </p>
        <div
          className="riichi-center-indicators"
          data-count={game.doraIndicators.length}
          title={t('riichi.coach.indicator')}
        >
          <span className="riichi-indicator-label">
            {t('riichi.coach.indicator')}
          </span>
          {toTileKeyedItems(game.doraIndicators, 'center-dora').map(
            ({ tile, key }) => (
              <RiichiTile
                key={key}
                tile={tile}
                variant="indicator"
                highlighted={getBaseTile(tile) === highlightedBase}
              />
            ),
          )}
        </div>
      </div>
    </div>
  );
}
