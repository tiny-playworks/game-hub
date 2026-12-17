import { useLocale } from '@/contexts/LocaleContext';
import { getBaseTile } from '@/lib/mahjongRiichi';
import { RiichiTile } from './Tile';
import './river-record.css';

export function RiverRecord({
  tiles,
  matching,
  last,
  delta,
  label,
}: {
  tiles: readonly number[];
  matching: number | null;
  last: boolean;
  delta?: number;
  label?: string;
}) {
  const { locale } = useLocale();
  return (
    <>
      <div className="public-stats">
        <span>
          {locale === 'zh' ? '弃牌' : 'Discards'} · {tiles.length}
        </span>
        {delta === undefined ? (
          label
        ) : (
          <span>
            {locale === 'zh' ? '与我分差' : 'Gap'} {delta > 0 ? '+' : ''}
            {delta.toLocaleString('en-US')}
          </span>
        )}
      </div>
      <div className="public-river">
        {tiles.map((tile, i) => (
          <RiichiTile
            key={i}
            tile={tile}
            variant="river"
            highlighted={matching === getBaseTile(tile)}
            lastDiscard={last && i === tiles.length - 1}
          />
        ))}
      </div>
    </>
  );
}
