import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  LockKeyhole,
  Check,
  RotateCcw,
} from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { usePlayerProfile } from '@/hooks/usePlayerProfile';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { getCharacterById } from '@/lib/playerCharacters';
import {
  getJourneyOpening,
  createJourneyMatch,
  restoreJourneyPosition,
} from '@/lib/riichiJourney';
import {
  readLocalResume,
  removeLocalResume,
  writeLocalResume,
} from '@/lib/localResume';
import {
  matchesStop,
  passport,
  positionSlot,
  settleCareer,
  stops,
  unlocked,
  venues,
  type Stop,
} from '@/lib/riichiCareer';
import { createUuid } from '@/lib/uuid';
import {
  JOURNEY_CONTENT_VERSION,
  type JourneyAttemptInput,
} from '../../../shared/contracts/journey';
import {
  toReplayFile,
  type RiichiMatchState,
} from '@/pages/mahjong/japanese/engine/match';
import { MatchReviewDialog } from '@/pages/mahjong/japanese/components/MatchReview';
import { RiichiPracticeTable } from './RiichiPracticeTable';
import { ScoreFlow, WinSeal } from './RoundCinema';
import './career.css';

type Game = { id: string; match: RiichiMatchState };
type Outcome = ReturnType<typeof settleCareer> & { input: JourneyAttemptInput };
const number = (n: number) => (n > 0 ? '+' : '') + n.toLocaleString();

export function Career({
  owner,
  ready,
  failed,
}: {
  owner: string;
  ready: boolean;
  failed: boolean;
}) {
  const { t, locale } = useLocale();
  const { riichiSettings } = usePlayerProfile();
  const zh = locale === 'zh';
  const lang = zh ? 0 : 1;
  const [book, refresh] = useState(() => passport(owner));
  const [stop, select] = useState<Stop>(
    () =>
      stops.find(
        (s) => unlocked(s, book) && readLocalResume(owner, positionSlot(s)),
      ) ??
      stops.find((s) => book[s] === undefined && unlocked(s, book)) ??
      'tea',
  );
  const [game, setGame] = useState<Game | null>(null);
  const [out, setOut] = useState<Outcome | null>(null);
  const [review, showReview] = useState(false);
  const [warning, warn] = useState('');
  const [gold, setGold] = useState(true);
  const venue = venues[stop];
  const opening = getJourneyOpening(venue.stage, venue.variation);
  const actor = getCharacterById(opening.characterId);
  const name = t(actor.nameKey);
  const goal = venue.goal?.[lang] ?? t(opening.goalKey);
  const slot = positionSlot(stop);
  const canResume = !!readLocalResume(owner, slot);
  const unsaved = zh
    ? '本机存储失败，请检查可用空间后重试。'
    : 'Cannot save on this device. Check storage and retry.';
  function start(fresh = false) {
    if (!ready || !unlocked(stop, passport(owner))) return;
    const input = readLocalResume<JourneyAttemptInput>(owner, slot)?.data;
    if (
      fresh &&
      input &&
      !window.confirm(
        zh
          ? '重开本桌将替换这局存档，已获得的印章会保留。'
          : 'Replace this hand? Your stamps will stay.',
      )
    )
      return;
    try {
      const resume = !fresh && input;
      if (resume && !matchesStop(stop, resume)) throw Error();
      const match = resume
        ? restoreJourneyPosition(resume)
        : createJourneyMatch(venue.stage, venue.variation);
      warn('');
      setOut(null);
      setGame({ match, id: resume ? resume.attemptId : createUuid() });
      window.scrollTo(0, 0);
    } catch {
      warn(
        zh
          ? '无法还原这手牌。可选择重开本桌。'
          : 'Cannot restore this hand. Restart the table to play.',
      );
    }
  }
  const inputFor = useCallback(
    (match: RiichiMatchState): JourneyAttemptInput => ({
      stageId: venue.stage,
      variation: venue.variation,
      contentVersion: JOURNEY_CONTENT_VERSION,
      attemptId: game!.id,
      replay: toReplayFile(match),
    }),
    [game, venue],
  );
  const save = useCallback(
    (match: RiichiMatchState) => {
      if (!writeLocalResume(owner, slot, inputFor(match))) warn(unsaved);
    },
    [owner, slot, inputFor, unsaved],
  );
  function finish(match: RiichiMatchState) {
    const input = inputFor(match);
    try {
      const next = settleCareer(owner, stop, input);
      const saved = next.saved && removeLocalResume(owner, slot);
      warn(saved ? '' : unsaved);
      refresh(passport(owner));
      setOut({ ...next, saved, input });
      window.scrollTo(0, 0);
    } catch {
      warn(
        zh
          ? '牌谱校验失败，本局未盖章。请返回路线重试。'
          : 'Replay check failed. Return to the route to retry.',
      );
    }
  }
  function back(s: Stop) {
    setGame(null);
    setOut(null);
    if (!game || !warning) warn('');
    select(s);
    refresh(passport(owner));
    window.scrollTo(0, 0);
  }
  const title = venue.name[lang];
  const goldTable = book.camellia !== undefined;
  const reward = zh ? '生涯桌布「鎏金山茶」' : 'Gilded Camellia career felt';
  const next = stops.filter(
    (s) =>
      venues[s].needs.includes(stop) &&
      unlocked(s, book) &&
      book[s] === undefined,
  );
  const pending = stops.find((s) => unlocked(s, book) && book[s] === undefined);
  const action = (s: Stop) => (
    <button className="tour-go" key={s} onClick={() => back(s)}>
      {venues[s].name[lang]} <ArrowRight size={17} />
    </button>
  );
  const star = zh ? '雀庄生涯' : 'Career';
  const alert = warning && (
    <p role="alert" className="tour-warning">
      {warning}
    </p>
  );
  if (out) {
    const scores = out.result.settlement.newScores;
    return (
      <main className="tour-page">
        <section className="tour-result" data-stop={stop}>
          <small>
            {star} · {title}
          </small>
          <h1>
            {out.completed
              ? out.first && out.saved
                ? (zh ? '获得印章 · ' : 'Stamp earned · ') + venue.stamp[lang]
                : zh
                  ? '挑战成功'
                  : 'Cleared'
              : zh
                ? '再试一局'
                : 'Try again'}
          </h1>
          {alert}
          <p>
            {out.completed
              ? venue.ending[lang]
              : out.failure
                ? t(out.failure)
                : zh
                  ? '终局点数还没有超过' + name + '。'
                  : 'You need to finish ahead of ' + name + '.'}
          </p>
          {out.completed && out.saved && stop === 'camellia' && (
            <p>✦ {reward}</p>
          )}
          {venue.goal && (
            <p>
              {t('practice.you')} {scores[0].toLocaleString()}　/　{name}{' '}
              {scores[1].toLocaleString()}
            </p>
          )}
          {out.result.type === 'win' ? (
            out.result.wins.map((w) => (
              <div key={w.winner}>
                <WinSeal win={w} mode={riichiSettings.presentation} />
              </div>
            ))
          ) : (
            <p>{t('practice.draw')}</p>
          )}
          <ScoreFlow
            settlement={out.result.settlement}
            names={out.characters.map((id) =>
              id ? t(getCharacterById(id).nameKey) : t('practice.you'),
            )}
            mode={riichiSettings.presentation}
          />
          <div className="tour-buttons">
            {out.completed &&
              out.saved &&
              (next.length
                ? next.map(action)
                : pending
                  ? action(pending)
                  : null)}
            {!out.saved && (
              <button
                className="tour-go"
                onClick={() => finish(restoreJourneyPosition(out.input))}
              >
                {t('storage.retry')}
              </button>
            )}
            <button
              className={!out.completed ? 'tour-go' : ''}
              onClick={() => start(true)}
            >
              {t('journey.retry')}
            </button>
            <button onClick={() => showReview(true)}>
              {zh ? '复盘' : 'Review'}
            </button>
            <button onClick={() => back(stop)}>
              {zh ? '返回路线' : 'Route'}
            </button>
          </div>
          {review && (
            <MatchReviewDialog
              file={out.input.replay}
              practiceRound
              practiceStartIndex={opening.prefixEventCount}
              onClose={() => showReview(false)}
            />
          )}
        </section>
      </main>
    );
  }
  if (game)
    return (
      <main
        className="tour-play"
        data-stop={stop}
        data-gold={goldTable && gold}
      >
        {alert}
        <RiichiPracticeTable
          key={game.id}
          initialMatch={game.match}
          title={title + ' · ' + name}
          career
          objective={goal}
          onMatchChange={save}
          onRoundEnd={finish}
          onExit={() => back(stop)}
        />
      </main>
    );
  return (
    <main className="tour-page">
      <div className="tour-wrap">
        <header>
          <Link to="/journey">
            <ArrowLeft size={16} />
            {t('journey.title')}
          </Link>
          <span>
            {star}　/　{Object.keys(book).length} {zh ? '枚印章' : 'stamps'}
          </span>
        </header>
        <section className="tour-scene" data-stop={stop}>
          <CharacterPortraitSlot
            character={actor}
            size="xl"
            label={name}
            className="tour-actor"
            key={stop}
          />
          <div className="tour-copy">
            <small>
              {zh ? '第一章　·　春潮来信' : 'CHAPTER I　·　Spring Letters'}
            </small>
            <h1>{title}</h1>
            <p>
              <b>{name}</b>　{venue.line[lang]}
            </p>
            <div className="tour-goal">{goal}</div>
            <div className="tour-buttons">
              <button
                disabled={!ready}
                className="tour-go"
                onClick={() => start()}
              >
                {canResume
                  ? zh
                    ? '继续本局'
                    : 'Resume'
                  : book[stop] !== undefined
                    ? t('journey.retry')
                    : zh
                      ? '入座挑战'
                      : 'Take a seat'}
                <ArrowRight size={18} />
              </button>
              {canResume && (
                <button onClick={() => start(true)} disabled={!ready}>
                  <RotateCcw size={14} />
                  {zh ? '重开本桌' : 'Restart'}
                </button>
              )}
              {book[stop] !== undefined && (
                <span>
                  {zh ? '最佳' : 'Best'} {number(book[stop]!)}
                </span>
              )}
            </div>
          </div>
        </section>
        {alert}
        {failed && (
          <p role="alert">
            {t('journey.loadError')}{' '}
            <button onClick={() => window.location.reload()}>
              {t('journey.retryPrepare')}
            </button>
          </p>
        )}
        <div className="tour-hint">
          <strong>{zh ? '巡礼路线' : 'Itinerary'}</strong>
          <span>
            {zh
              ? '从茶屋出发，任选一条线。集齐月、霞两印，解锁隐藏桌。'
              : 'Start at the teahouse. Earn Moon and Dawn on the two paths to unlock the hidden table.'}
          </span>
        </div>
        <nav className="tour-map" aria-label={star}>
          {stops.map((s) => {
            const v = venues[s],
              open = unlocked(s, book),
              done = book[s] !== undefined;
            const secret = s === 'camellia' && !open;
            const c = getCharacterById(getJourneyOpening(v.stage).characterId);
            const who = t(c.nameKey);
            return (
              <button
                key={s}
                data-stop={s}
                aria-pressed={s === stop}
                disabled={!open}
                onClick={() => {
                  select(s);
                  warn('');
                }}
              >
                {secret ? (
                  <LockKeyhole className="tour-secret" />
                ) : (
                  <CharacterPortraitSlot size="sm" label={who} character={c} />
                )}
                <span>
                  <b>{secret ? (zh ? '隐藏桌' : 'Secret') : v.name[lang]}</b>
                  <small>
                    {done ? (
                      <>
                        <Check size={13} />
                        {v.stamp[lang]} · {number(book[s]!)}
                      </>
                    ) : !open ? (
                      <>
                        <LockKeyhole size={12} />
                        {secret ? (zh ? '月 + 霞' : 'Moon + Dawn') : who}
                      </>
                    ) : readLocalResume(owner, positionSlot(s)) ? (
                      t('play.continue')
                    ) : (
                      who
                    )}
                  </small>
                </span>
              </button>
            );
          })}
        </nav>
        <footer>
          {goldTable && (
            <label>
              <input
                type="checkbox"
                checked={gold}
                onChange={(e) => setGold(e.currentTarget.checked)}
              />{' '}
              {reward}
            </label>
          )}
          {zh
            ? '每桌一局，可反复挑战。进度按玩家保存在本机，独立于十人巡礼、排位与家庭牌桌。'
            : 'One hand per table. Retry freely. Saved per player on this device, separate from Journey, ranked and family play.'}
        </footer>
      </div>
    </main>
  );
}
