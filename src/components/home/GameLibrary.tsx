import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Clock3, Star } from 'lucide-react';
import { GPT_BANNER_ASSETS } from '@/assets/gptAssets';
import { PersonalBest } from '@/components/game/PersonalBest';
import { categories } from '@/data/categories';
import { useHousehold } from '@/contexts/HouseholdContext';
import { useLocale } from '@/contexts/LocaleContext';
import { type GameItem, games } from '@/data/games';
import {
  LOCAL_RESUME_CHANGED,
  readLocalResume,
  resumeOwner,
  writeLocalResume,
} from '@/lib/localResume';
import { VenueGameGlyph } from './VenueGameGlyph';

const featured = ['gomoku', '2048', 'doudizhu', 'tetris', 'chess'];
const displayOrder = new Map(featured.map((id, index) => [id, index]));
const catalog = games
  .filter((game) => !game.comingSoon)
  .sort(
    (a, b) =>
      (displayOrder.get(a.id) ?? featured.length) -
      (displayOrder.get(b.id) ?? featured.length),
  );

const filters = [
  ...['all', 'recent', 'favorite'].map((id) => ({ id, key: `library.${id}` })),
  ...categories.map(({ id }) => ({ id, key: `category.${id}.name` })),
];

const SLOT = 'game-library';
type Library = { schema: 1; favorites: string[]; recent: string[] };
function readLibrary(owner: string): Library {
  const raw = readLocalResume<Library>(owner, SLOT)?.data;
  const ids = (value: unknown) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.filter(
              (id): id is string =>
                typeof id === 'string' && games.some((g) => g.id === id),
            ),
          ),
        ].slice(0, games.length)
      : [];
  return {
    schema: 1,
    favorites: ids(raw?.favorites),
    recent: ids(raw?.recent),
  };
}
const minutes: Record<string, number> = {
  'guess-number': 3,
  tictactoe: 3,
  memory: 3,
  '2048': 10,
  snake: 5,
  tetris: 10,
  tank: 5,
  shooter: 5,
  breakout: 5,
  rubiks: 15,
  gomoku: 10,
  go: 20,
  chess: 20,
  xiangqi: 20,
  doudizhu: 10,
  shengji: 20,
  'mahjong-japanese': 30,
};

export function PlayHistoryTracker() {
  const { pathname } = useLocation();
  const { currentMember, isLoading } = useHousehold();
  const owner = resumeOwner(currentMember?.id);
  useEffect(() => {
    if (isLoading) return;
    const game = games.find((g) => g.path === pathname && !g.comingSoon);
    if (!game) return;
    const library = readLibrary(owner);
    if (library.recent[0] === game.id) return;
    writeLocalResume(owner, SLOT, {
      ...library,
      recent: [game.id, ...library.recent.filter((id) => id !== game.id)],
    });
  }, [pathname, owner, isLoading]);
  return null;
}

export function GameLibrary() {
  const { hash } = useLocation();
  const { currentMember, isLoading } = useHousehold();
  // Wait for the saved-game strip above the catalog to take its final height.
  useLayoutEffect(() => {
    if (!isLoading && hash === '#arcade-corner') {
      document.getElementById('arcade-corner')?.scrollIntoView();
    }
  }, [hash, isLoading]);
  const owner = resumeOwner(currentMember?.id);
  return <LibraryPanel key={owner} owner={owner} />;
}
function LibraryPanel({ owner }: { owner: string }) {
  const { t } = useLocale();
  const [library, setLibrary] = useState(() => readLibrary(owner));
  const [filter, setFilter] = useState('all');
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const refresh = () => setLibrary(readLibrary(owner));
    window.addEventListener(LOCAL_RESUME_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(LOCAL_RESUME_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [owner]);
  const selected = catalog.filter((game) => {
    if (duration && (minutes[game.id] ?? 15) > duration) return false;
    if (filter === 'recent') return library.recent.includes(game.id);
    if (filter === 'favorite') return library.favorites.includes(game.id);
    return filter === 'all' || game.categoryId === filter;
  });
  if (filter === 'recent') {
    selected.sort(
      (a, b) => library.recent.indexOf(a.id) - library.recent.indexOf(b.id),
    );
  }

  function toggleFavorite(id: string) {
    const latest = readLibrary(owner);
    const favorites = latest.favorites.includes(id)
      ? latest.favorites.filter((value) => value !== id)
      : [...latest.favorites, id];
    const next = { ...latest, favorites };
    setFailed(!writeLocalResume(owner, SLOT, next));
  }

  return (
    <section
      id="arcade-corner"
      className="library"
      aria-labelledby="arcade-heading"
    >
      <div className="library-toolbar">
        <h2 id="arcade-heading">
          <span aria-hidden="true">✿</span>
          {t('library.title')}
        </h2>
        <div
          className="library-filters"
          role="group"
          aria-label={t('library.title')}
        >
          {filters.map(({ id, key }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {t(key)}
            </button>
          ))}
        </div>
        <label className="library-duration">
          <Clock3 />
          <select
            aria-label={t('library.time')}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          >
            {[0, 5, 10, 30].map((value) => (
              <option key={value} value={value}>
                {value
                  ? `≤ ${value} ${t('library.minutes')}`
                  : t('library.any')}
              </option>
            ))}
          </select>
          <ChevronDown />
        </label>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('notebook.failed')}
        </p>
      )}
      {selected.length === 0 ? (
        <div className="library-empty" role="status">
          {t(
            filter === 'favorite' && !library.favorites.length
              ? 'library.noFavorites'
              : filter === 'recent' && !library.recent.length
                ? 'library.noRecent'
                : 'library.empty',
          )}
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setDuration(0);
            }}
          >
            {t('library.all')}
          </button>
        </div>
      ) : (
        <div className="library-grid">
          {selected.map((game) => (
            <GameCard
              key={game.id}
              game={game}
              favorite={library.favorites.includes(game.id)}
              toggleFavorite={toggleFavorite}
            />
          ))}
        </div>
      )}
      <div className="library-foot">
        <p>{t('library.scope')}</p>
        {categories.some(({ id }) => id === filter) && (
          <Link to={`/category/${filter}`}>{t('lobby.viewCategory')} →</Link>
        )}
      </div>
    </section>
  );
}

function GameCard({
  game,
  favorite,
  toggleFavorite,
}: {
  game: GameItem;
  favorite: boolean;
  toggleFavorite: (id: string) => void;
}) {
  const { t } = useLocale();
  const title = t(`game.${game.id}.name`);
  return (
    <article className="library-game">
      <Link to={game.path} aria-describedby={`details-${game.id}`}>
        <div className="library-cover">
          {game.id === 'mahjong-japanese' ? (
            <img src={GPT_BANNER_ASSETS.home} alt="" loading="lazy" />
          ) : (
            <VenueGameGlyph gameId={game.id} />
          )}
          <div
            className="library-info"
            id={`details-${game.id}`}
            aria-hidden="true"
          >
            <p>{t(`game.${game.id}.description`)}</p>
            <div>
              <span
                aria-label={`${t('lobby.difficulty')} ${game.difficulty}`}
                role="img"
              >
                {'★'.repeat(game.difficulty)}
              </span>
              <PersonalBest gameId={game.id} />
            </div>
          </div>
        </div>
        <div className="library-caption">
          <h3>{title}</h3>
          <span>
            <Clock3 />
            {minutes[game.id] ?? 15} {t('library.minutes')}
          </span>
        </div>
      </Link>
      <button
        type="button"
        className="library-star"
        aria-label={`${t(favorite ? 'library.unfavorite' : 'library.save')} ${title}`}
        aria-pressed={favorite}
        onClick={() => toggleFavorite(game.id)}
      >
        <Star fill={favorite ? 'currentColor' : 'none'} />
      </button>
    </article>
  );
}
