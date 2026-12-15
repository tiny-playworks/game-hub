import {
  CalendarCheck,
  Check,
  ChevronRight,
  Coins,
  ScrollText,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LobbyEntrance } from '@/components/home/LobbyEntrance';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { CuratedRotationPanel } from '@/components/home/CuratedRotationPanel';
import { GameLibrary } from '@/components/home/GameLibrary';
import { ContinueSavedGames } from '@/components/home/ContinueSavedGames';
import { FamilyFeedLobbyPanel } from '@/components/home/FamilyFeedLobbyPanel';
import { ThemeChallengePanel } from '@/components/home/ThemeChallengePanel';
import { RankedLobbyCard } from '@/components/ranked/RankedLobbyCard';
import { TaskClaimButton } from '@/components/TaskClaimButton';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/contexts/LocaleContext';
import { useOptionalHousehold } from '@/contexts/HouseholdContext';
import { useCharacters } from '@/hooks/useCosmetics';
import {
  checkinToday,
  getCheckinState,
  getBeijingDateKey,
} from '@/lib/checkin';
import { getDailyTaskState } from '@/lib/dailyTasks';
import { getGrowthOverview } from '@/lib/growth';
import { getRecentGrowthFeed } from '@/lib/growthFeed';
import {
  type CharacterExpression,
  getCharacterById,
  syncPlayerCharacterUnlocks,
} from '@/lib/playerCharacters';
import { getPlayerProfile, updatePlayerProfile } from '@/lib/playerProfile';
import { getRankedState } from '@/lib/ranked';
import { resolveActiveTitle } from '@/lib/titles';
import { getWeeklyTaskState } from '@/lib/weeklyTasks';
import {
  hasResumableMatch,
  useRiichiStore,
} from '@/pages/mahjong/japanese/store/riichiMatchStore';

const Home = () => {
  const { t, locale } = useLocale();
  const household = useOptionalHousehold();
  const memberMode = Boolean(household?.currentMember);
  const isActive = useRiichiStore(
    (state) =>
      state.view === 'game' &&
      state.match !== null &&
      state.match.status !== 'matchEnd',
  );
  const memberMatchStatus = useRiichiStore((state) => state.match?.status);
  const [daily, setDaily] = useState(getDailyTaskState);
  const [weekly, setWeekly] = useState(getWeeklyTaskState);
  const [checkin, setCheckin] = useState(getCheckinState);
  const [checkinError, setCheckinError] = useState(false);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const characters = useCharacters();
  const [expression, setExpression] = useState<CharacterExpression>('normal');
  const [feed, setFeed] = useState(() => getRecentGrowthFeed(3));
  const character = getCharacterById(characters.activeCharacterId);
  const signedToday = checkin.dateKey === getBeijingDateKey();
  const canResume =
    isActive ||
    (memberMode
      ? memberMatchStatus !== undefined && memberMatchStatus !== 'matchEnd'
      : hasResumableMatch());
  const refresh = useCallback(() => {
    setDaily(getDailyTaskState());
    setWeekly(getWeeklyTaskState());
    setCheckin(getCheckinState());
    const nextGrowth = getGrowthOverview();
    const current = getPlayerProfile();
    const nextTitle = resolveActiveTitle(
      current.activeTitle,
      nextGrowth.totalPoints,
    );
    if (nextTitle !== current.activeTitle)
      updatePlayerProfile({ activeTitle: nextTitle });
    if (!memberMode) syncPlayerCharacterUnlocks(getRankedState().peak.band);
    setFeed(getRecentGrowthFeed(3));
  }, [memberMode]);
  useEffect(() => {
    refresh();
  }, [refresh, household?.snapshot?.revision]);

  return (
    <div
      lang={locale}
      className="venue-home lobby-page min-h-screen bg-background text-foreground"
    >
      <main>
        <LobbyEntrance
          resumePath={
            canResume
              ? isActive
                ? '/game/mahjong-japanese'
                : '/game/mahjong-japanese?resume=1'
              : undefined
          }
        />
        <ContinueSavedGames />
        <GameLibrary />
        <CuratedRotationPanel />
        <section
          className="lobby-main-grid grid gap-5"
          id="ranked-table"
          aria-label={t('lobby.path.rank')}
        >
          <article className="venue-companion felt-surface relative flex flex-col overflow-hidden text-paper">
            <Link
              to={`/characters/${character.id}`}
              aria-label={t('home.characters.viewProfile')}
              className="venue-companion-art"
            >
              <CharacterPortraitSlot
                character={character}
                size="xl"
                expression={expression}
                label={t(character.nameKey)}
                fit="contain"
              />
            </Link>
            <div className="venue-companion-footer">
              <h2>{t(character.nameKey)}</h2>
              {(characters.rewardStageByCharacter[character.id] ?? 0) >= 2 && (
                <button
                  type="button"
                  className="rounded-full border border-paper/20 px-3 py-1.5 text-xs text-paper/70"
                  onClick={() => {
                    const values: CharacterExpression[] = [
                      'normal',
                      'happy',
                      'frustrated',
                    ];
                    setExpression(
                      values[(values.indexOf(expression) + 1) % values.length],
                    );
                  }}
                >
                  {t('characters.cycleExpression')}
                </button>
              )}
              <Link
                to={`/characters/${character.id}`}
                className="inline-flex items-center gap-2 text-xs text-paper/70 hover:text-gold"
              >
                {t('home.characters.viewProfile')}
                <ChevronRight className="size-3.5" />
              </Link>
            </div>
          </article>
          <RankedLobbyCard />
        </section>
        <details className="play-growth-drawer">
          <summary>{t('play.growth')}</summary>
          <aside className="venue-task-stack">
            <ThemeChallengePanel />
            <section className="venue-task-panel venue-daily">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <ScrollText className="size-4 text-primary" />
                  {t('home.daily.title')}
                </h2>
                <div className="venue-task-actions">
                  <span className="text-xs text-muted-foreground">
                    {daily.items.filter((task) => task.completed).length}/3
                  </span>
                  <Button
                    variant="outline"
                    className="venue-checkin"
                    disabled={signedToday || checkinBusy}
                    onClick={async () => {
                      setCheckinBusy(true);
                      try {
                        if (memberMode)
                          await household!.performProgressAction({
                            type: 'checkin',
                          });
                        else checkinToday();
                        setCheckinError(false);
                        refresh();
                      } catch {
                        setCheckinError(true);
                      } finally {
                        setCheckinBusy(false);
                      }
                    }}
                  >
                    <CalendarCheck className="size-4" />
                    {t(
                      signedToday
                        ? 'profile.checkin.checkedIn'
                        : 'home.quick.checkin',
                    )}
                  </Button>
                  {checkinError && (
                    <span role="alert" className="text-xs text-destructive">
                      {t('save.failed')}
                    </span>
                  )}
                </div>
              </div>
              <ul className="mt-3 divide-y">
                {daily.items.map((task) => (
                  <li key={task.id} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">{t(task.titleKey)}</p>
                      <div
                        className="venue-task-meter"
                        role="progressbar"
                        aria-label={t(task.titleKey)}
                        aria-valuemin={0}
                        aria-valuemax={task.target}
                        aria-valuenow={Math.min(task.progress, task.target)}
                      >
                        <i
                          style={{
                            width: `${Math.min(100, (task.progress / Math.max(1, task.target)) * 100)}%`,
                          }}
                        />
                      </div>
                      {task.completed ? (
                        <Check className="size-4 shrink-0 text-primary" />
                      ) : (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {task.progress}/{task.target}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {t(task.descKey)}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-primary">
                      <Coins className="size-3" />
                      40 {t('wallet.coins')} · {task.rewardPoints}{' '}
                      {t('lobby.growthPoints')}
                      {task.claimed ? ` · ${t('home.daily.claimed')}` : ''}
                    </p>
                    {!task.claimed && (
                      <TaskClaimButton
                        task={task}
                        scope="daily"
                        onClaim={refresh}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>
            <section className="venue-task-panel venue-weekly">
              <h3 className="text-sm font-semibold">{t('lobby.weekly')}</h3>
              <div className="mt-3 space-y-3">
                {weekly.items.map((task) => (
                  <div key={task.id}>
                    <div className="flex justify-between gap-2 text-xs">
                      <span>{t(task.titleKey)}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {task.progress}/{task.target}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 rounded-full bg-muted">
                      <div
                        className="h-1 rounded-full bg-primary"
                        style={{
                          width: `${(task.progress / task.target) * 100}%`,
                        }}
                      />
                    </div>
                    <TaskClaimButton
                      task={task}
                      scope="weekly"
                      onClaim={refresh}
                    />
                  </div>
                ))}
              </div>
            </section>
            <section className="venue-task-panel venue-growth">
              <h3 className="text-sm font-semibold">
                {t('home.recentGrowth.title')}
              </h3>
              {feed.length ? (
                <ul className="mt-2 space-y-2">
                  {feed.map((item) => (
                    <li
                      key={item.id}
                      className="flex justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <span className="truncate">{t(item.titleKey)}</span>
                      {item.points ? (
                        <span className="shrink-0 text-primary">
                          +{item.points}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {t('home.recentGrowth.empty')}
                </p>
              )}
            </section>
            <FamilyFeedLobbyPanel />
          </aside>
        </details>
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-wood/20 pt-5 text-xs text-muted-foreground">
          <span>
            {t(
              household?.mode === 'member-offline'
                ? 'play.memberOfflineFooter'
                : memberMode
                  ? 'play.memberFooter'
                  : 'lobby.footer',
            )}
          </span>
          <Link to="/profile">
            {t('save.title')}
            <ChevronRight className="ml-1 inline size-3" />
          </Link>
        </footer>
      </main>
    </div>
  );
};
export default Home;
