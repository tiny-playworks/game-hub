import { ArrowRight, ChevronRight, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import family from '@/assets/venue/lobby/family.webp';
import rank from '@/assets/venue/lobby/rank.webp';
import short from '@/assets/venue/lobby/short.webp';
import sunset from '@/assets/venue/lobby/sunset.webp';
import training from '@/assets/venue/lobby/training.webp';
import { useLocale } from '@/contexts/LocaleContext';

const entrances = [
  { id: 'rank', art: rank, to: '#ranked-table' },
  { id: 'family', art: family, to: '/family' },
  { id: 'training', art: training, to: '/replays/training' },
  { id: 'short', art: short, to: '/short-challenges' },
];

export function LobbyEntrance({ resumePath }: { resumePath?: string }) {
  const { t } = useLocale();
  return (
    <>
      <section className="lobby-scene" aria-labelledby="lobby-title">
        <img src={sunset} fetchPriority="high" alt="" />
        <div className="lobby-intro">
          <h1 id="lobby-title">
            {t('lobby.title')}
            <span aria-hidden="true">雀</span>
          </h1>
          <p>{t('lobby.welcome')}</p>
          <div className="lobby-actions">
            <Link to={resumePath ?? '/game/mahjong-japanese'}>
              <Play fill="currentColor" />
              {t(resumePath ? 'play.continue' : 'play.quickStart')}
            </Link>
            <Link to="/journey">
              {t('journey.title')} <ArrowRight />
            </Link>
          </div>
        </div>
      </section>
      <nav className="lobby-paths" aria-label={t('lobby.paths')}>
        {entrances.map(({ id, art, to }) => {
          const content = (
            <>
              <img src={art} alt="" width="144" height="96" />
              <span>
                <strong>{t(`lobby.path.${id}`)}</strong>
                <small>{t(`lobby.hint.${id}`)}</small>
              </span>
              <ChevronRight />
            </>
          );
          return to.startsWith('#') ? (
            <a key={id} href={to}>
              {content}
            </a>
          ) : (
            <Link key={id} to={to}>
              {content}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
