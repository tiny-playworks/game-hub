import { RiichiTile } from './mahjong/japanese/components/Tile';
import { MeldTiles } from './mahjong/japanese/components/MeldTiles';
import { WinSeal, ScoreFlow } from '@/components/riichi/RoundCinema';
import { specialYaku, getScoreTier, winningHand } from '@/lib/riichiPresentation';
import { usePlayerProfile } from '@/hooks/usePlayerProfile';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { reunion, streakText } from '@/lib/rivalLines';
import { LeaveTable } from '@/components/household/LeaveTable';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Play,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOptionalHousehold } from '@/contexts/HouseholdContext';
import { ConnectionNotice } from '@/components/household/ConnectionNotice';
import { FamilyTable } from '@/components/riichi/FamilyTable';
import { FamilyRiichiToast, FamilyWinCelebration } from '@/components/riichi/FamilyTablePresentation';
import { useLocale } from '@/contexts/LocaleContext';
import { useCosmetics, useCharacters } from '@/hooks/useCosmetics';
import { useFamilyPresentation } from '@/hooks/useFamilyPresentation';
import { useRoomClient } from '@/lib/household/roomClient';
import { formatMessage } from '@/lib/i18n';
import { CHARACTER_DEFS, getCharacterById } from '@/lib/playerCharacters';
import {
  usePlayerSeatView,
} from '@/pages/mahjong/japanese/usePlayerSeatView';
import type { PlayerSeatPrivateState, RoomSeat } from '../../shared/contracts/room';

const AI_DEFAULTS = ['aoi', 'mio', 'rin', 'sora'];

export default function FamilyRoom() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const household = useOptionalHousehold();
  const { equipped } = useCosmetics();
  const currentMember = household?.currentMember;
  const [picks, setPicks] = useState<Record<number, string>>({});
  const { rivalries } = useCharacters();
  const seatName = (identity: PlayerSeatPrivateState['identity']) =>
    identity.type === 'ai' && identity.characterId
      ? t(getCharacterById(identity.characterId).nameKey)
      : identity.name;
  const windName = (seat: number) =>
    t(`family.room.wind.${['east', 'south', 'west', 'north'][seat]}`);

  const roomClient = useRoomClient(roomId, currentMember?.id);
  const {
    room,
    view,
    connected,
    leaseLost,
    error,
    mySeatIndex,
    isHost,
    joinSeat,
    fillAi,
    removeAi,
    setReady,
    startGame,
    rematch,
    nextRound,
    takeoverControl,
    toggleAutoplay,
    resumeGame,
  } = roomClient;
  const {riichiSettings}=usePlayerProfile();
  const presentation = useFamilyPresentation(view, connected, roomClient.presentationBaseline);

  const { selfSeat } = usePlayerSeatView(view);
  const isSpectator = view?.isSpectator === true;

  // 倒计时剩余秒数状态
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);
  const [rematching, setRematching] = useState(false);
  const resultDialog = useRef<HTMLDivElement>(null);
  const resultOpen = Boolean(view?.result);
  const errorMessage = error === 'play.roomClosed' ? (locale === 'zh' ? '牌桌已关闭' : 'Table closed') : error
    ? t(error.startsWith('play.') ? error : 'play.roomActionFailed')
    : null;

  useEffect(() => {
    if (!resultOpen) return;
    const previous = document.activeElement;
    resultDialog.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [resultOpen, view?.status]);

  useEffect(() => {
    if (resultOpen && document.activeElement === document.body) {
      resultDialog.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [resultOpen, presentation.win?.id]);

  useEffect(() => {
    if (!view?.serverDeadline) {
      setSecondsRemaining(null);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(
        0,
        Math.ceil((view.serverDeadline! - Date.now()) / 1000),
      );
      setSecondsRemaining(remaining);
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 500);
    return () => clearInterval(interval);
  }, [view?.serverDeadline]);

  // 如果房间不存在或加载中
  if (!room) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        {errorMessage && <Button onClick={() => navigate('/family')}>{t('family.room.return')}</Button>}
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4" />
        <p className="text-muted-foreground text-sm">{t('family.room.connecting')}</p>
        {errorMessage && <p role="alert" className="text-destructive text-xs mt-2">{errorMessage}</p>}
      </div>
    );
  }

  const isFinished = room.status === 'finished';

  // 1. 等待就绪界面
  if (room.status === 'waiting') {
    const mySeat = mySeatIndex !== -1 ? room.seats[mySeatIndex] : null;
    const isMySeatReady = mySeat?.type === 'human' && mySeat.isReady;
    const allHumansReady = room.seats.every(
      (s) => s.type !== 'human' || s.isReady,
    );

    return (
      <div className="min-h-screen bg-background text-foreground pb-12 pt-6 px-4 md:px-8 max-w-4xl mx-auto space-y-6">
        {/* 顶部房间信息栏 */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate('/family')}
              className="flex items-center gap-1.5"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('family.room.back')}
            </Button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold">
                  {formatMessage(locale, 'family.room.roomBy', { name: room.hostNickname })}
                </h1>
                {room.cup && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                    <Trophy className="h-3.5 w-3.5" />
                    {formatMessage(locale, 'family.cup.cupBadge', {
                      current: room.cup.completedMatches + (isFinished ? 0 : 1),
                      total: room.cup.totalMatches,
                    })}
                  </span>
                )}
                {connected ? (
                  <span className="flex items-center gap-1 text-xs text-emerald-500 font-medium">
                    <Wifi className="h-3.5 w-3.5" /> {t('family.room.online')}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-xs text-amber-500 font-medium">
                    <WifiOff className="h-3.5 w-3.5" /> {t('family.room.connectingShort')}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t('family.room.roomNumber')} <span className="font-mono">{room.id.slice(0, 8)}</span>{' '}
                · {t(room.settings.matchLength === 'east' ? 'family.match.east' : 'family.match.south')} ·{' '}
                {formatMessage(locale, 'family.room.limit', { seconds: room.settings.turnTimeLimitSeconds })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {mySeatIndex !== -1 && (
              <Button
                variant={isMySeatReady ? 'outline' : 'default'}
                onClick={() => setReady(!isMySeatReady)}
                className="font-semibold"
              >
                {t(isMySeatReady ? 'family.room.unready' : 'family.room.ready')}
              </Button>
            )}

            {isHost && (
              <Button
                onClick={startGame}
                disabled={!allHumansReady || (room.cup ? room.humanCount < 2 : room.humanCount === 0)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5"
              >
                <Play className="h-4 w-4" />
                {room.cup && room.cup.completedMatches > 0
                  ? formatMessage(locale, 'family.cup.nextMatch', { next: room.cup.completedMatches + 1 })
                  : t('family.room.start')}
              </Button>
            )}
          </div>
        </div>

        {/* 杯赛席位锁定与积分榜 */}
        {room.cup && (
          <div className="space-y-3">
            {room.cup.completedMatches > 0 && (
              <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-4 w-4 text-amber-500" />
                    <span className="font-bold text-sm text-foreground">
                      {t('family.cup.standingsTitle')}
                    </span>
                    <span className="text-xs text-amber-600 dark:text-amber-400">
                      ({t('family.cup.rosterLocked')})
                    </span>
                  </div>
                  {room.cup.matches.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => navigate('/replays?source=family')}
                      className="text-xs h-7 px-2"
                    >
                      {t('family.cup.matchesHistory')}
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {room.cup.standings.map((st) => (
                    <div
                      key={st.memberId}
                      className="flex items-center justify-between p-2 rounded-xl bg-card/60 border border-border"
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono font-bold text-amber-500">#{st.rank}</span>
                        <span className="font-semibold">{st.nickname}</span>
                      </span>
                      <span className="font-mono">
                        <strong className="text-primary">{st.totalCupPoints}</strong> {t('family.cup.points')}
                        <span className="text-muted-foreground ml-2">({st.totalMatchScore} pts)</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {room.humanCount < 2 && (
              <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500 text-xs">
                {t('family.cup.requiresTwoHumans')}
              </div>
            )}
          </div>
        )}

        <ConnectionNotice
          connected={connected}
          isAutoplay={false}
          leaseLost={leaseLost}
          pending={roomClient.commandPending}
          isPaused={room.isPaused}
          onTakeover={takeoverControl}
          onResumeGame={resumeGame}
        />
        {errorMessage ? <p role="alert" className="mt-2 text-center text-sm text-destructive">{errorMessage}</p> : null}

        {/* 4 个席位布局 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {room.seats.map((seat: RoomSeat, index: number) => {
            const wind = windName(index);
            const isMe = mySeatIndex === index;
            const canEdit = isHost && !room.cup?.completedMatches;
            const candidates = CHARACTER_DEFS.filter(c =>
              !room.seats.some(other => other.type === 'ai' && other.characterId === c.id));
            const selected = [picks[index], AI_DEFAULTS[index]].find(id => candidates.some(c => c.id === id)) ?? candidates[0]?.id;
            const history = seat.type === 'ai' && mySeatIndex >= 0 ? rivalries?.[seat.characterId] : undefined;

            return (
              <div
                key={index}
                className={`p-5 rounded-2xl border transition-all ${
                  isMe
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card'
                }`}
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-muted text-muted-foreground">
                    {formatMessage(locale, 'family.room.seatNumber', { wind, number: index + 1 })}
                  </span>
                  {seat.type === 'human' && (
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        seat.isReady
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {t(seat.isReady ? 'family.room.readyStatus' : 'family.room.waitingStatus')}
                    </span>
                  )}
                </div>

                {seat.type === 'human' ? (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-primary/20 flex items-center justify-center font-bold text-primary">
                        {seat.nickname.slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-sm">
                            {seat.nickname}
                          </span>
                          {room.hostMemberId === seat.memberId && (
                            <Crown className="h-3.5 w-3.5 text-amber-500" />
                          )}
                          {isMe && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-primary text-primary-foreground">
                              {t('family.room.you')}
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {t('family.room.human')}
                        </span>
                      </div>
                    </div>

                    {isMe && (
                      <LeaveTable room={room} onExit={() => navigate('/family', {replace:true})} label={t('family.room.leave')} />
                    )}
                  </div>
                ) : seat.type === 'ai' ? (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <CharacterPortraitSlot character={getCharacterById(seat.characterId)} size="sm"
                        label={t(getCharacterById(seat.characterId).nameKey)} />
                      <div>
                        <span className="font-semibold text-sm block">
                          AI · {t(getCharacterById(seat.characterId).nameKey)} · {t(getCharacterById(seat.characterId).styleTagKeys[0])}
                        </span>
                        <span className="text-xs text-muted-foreground capitalize">
                          {formatMessage(locale, 'family.room.difficulty', { level: t(`family.ai.${seat.aiLevel}`) })}
                        </span>
                        {history && <p className="mt-1 text-xs text-primary">
                          {streakText(history, locale === 'zh')} · {reunion(seat.characterId, history, locale === 'zh')}
                        </p>}
                      </div>
                    </div>

                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeAi(index)}
                      >
                        {t('family.room.remove')}
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <span className="text-sm text-muted-foreground/70">
                      {t('family.room.empty')}
                    </span>
                    <div className="flex items-center gap-2">
                      {mySeatIndex === -1 && currentMember && (
                        <Button
                          size="sm"
                          onClick={() =>
                            joinSeat(
                              index,
                              currentMember.nickname,
                              currentMember.avatarPresetId,
                            )
                          }
                        >
                          {t('family.room.sit')}
                        </Button>
                      )}
                      {canEdit && selected && <>
                        <select aria-label={locale === 'zh' ? `席位 ${index + 1} 的 AI 对手` : `AI for seat ${index + 1}`}
                          className="h-11 max-w-40 rounded-lg border bg-card px-2 text-sm"
                          value={selected} onChange={e => setPicks({...picks,[index]:e.target.value})}>
                          {candidates.map(c=><option key={c.id} value={c.id}>{t(c.nameKey)} · {t(c.styleTagKeys[0])}</option>)}
                        </select>
                        <Button variant="outline" size="sm" onClick={() => fillAi(index,selected,room.settings.defaultAiLevel)}>
                          {t('family.room.addAi')}
                        </Button>
                      </>}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 提示栏 */}
        <div className="p-4 rounded-xl border border-border bg-card/40 text-xs text-muted-foreground flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            <span>
              {formatMessage(locale, 'family.room.seatHint', { humans: room.humanCount, empty: 4 - room.playerCount })}
            </span>
          </div>
          {room.humanCount >= 2 && (
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              {t('family.room.coinRule')}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 2. 对局中 / 终局结算界面
  return (
    <div data-tile-back={equipped['tile-back']} data-table-felt={equipped['table-felt']} className="family-riichi-table">
      {view ? <FamilyTable room={room} view={view} client={roomClient} seconds={secondsRemaining}
        onBack={() => navigate('/family')} nameOf={seatName} windName={windName}>
        {presentation.riichi && <FamilyRiichiToast view={view} event={presentation.riichi} onComplete={presentation.finishRiichi} />}
        <ConnectionNotice
          connected={connected}
          isAutoplay={selfSeat?.seat.isAutoplay}
          leaseLost={leaseLost}
          pending={roomClient.commandPending}
          isPaused={room.isPaused}
          onTakeover={takeoverControl}
          onCancelAutoplay={() => toggleAutoplay(false)}
          onResumeGame={resumeGame}
        />
        {errorMessage ? <p role="alert" className="mt-2 text-center text-sm text-amber-200">{errorMessage}</p> : null}
      </FamilyTable> : <div className="ft-loading">
        <Button onClick={() => navigate('/family')}>{t('family.room.back')}</Button>
        {errorMessage ?? t('family.room.connecting')}
      </div>}

      {view?.result && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            ref={resultDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="family-result-title"
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return;
              const controls = resultDialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
              if (!controls?.length) return;
              const first = controls[0];
              const last = controls[controls.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
            className="bg-[#172a3a] border border-white/20 rounded-2xl w-full max-w-xl max-h-[90dvh] overflow-y-auto p-3 sm:p-5 text-white shadow-2xl space-y-4"
          >
            <h3 id="family-result-title" className="text-xl font-bold text-center text-amber-200">
              {t(isFinished && room.cup ? 'family.cup.finalTitle' : isFinished ? 'family.room.finalResult' : 'family.room.roundResult')}
            </h3>

            <ScoreFlow settlement={view.result.settlement} dark mode={riichiSettings.presentation}
              live={presentation.liveResult}
              special={view.result.type==='win' && view.result.wins.some(w=>specialYaku(w).length>0||!!getScoreTier(w))}
              names={view.seats.map(s=>seatName(s.identity))}/>
            {isFinished && view.matchEnd ? (
              <div>
                <p className="mb-2 text-xs text-white/65">{t('play.finalStandings')}</p>
                <ol className="space-y-1.5">
                  {view.matchEnd.ranking.map((seatIndex, index) => (
                    <li key={seatIndex} className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm ${seatIndex === view.viewerSeat ? 'bg-amber-200/15 ring-1 ring-amber-200/50' : 'bg-white/5'}`}>
                      <span className="flex items-center gap-2">
                        <span className="w-5 font-mono text-amber-200">{index + 1}</span>
                        <span>{seatName(view.seats[seatIndex].identity)}{seatIndex === view.viewerSeat ? ` · ${t('family.room.you')}` : ''}</span>
                      </span>
                      <strong className="font-mono">{formatMessage(locale, 'family.room.points', { points: view.matchEnd?.finalScores[seatIndex] ?? view.seats[seatIndex].score })}</strong>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            <FamilyWinCelebration view={view} event={presentation.win} liveResult={presentation.liveResult} onComplete={presentation.finishWin} />
            {view.result.type === 'win' ? (
              <div className="space-y-3">
                {view.result.wins.map((win, idx) => (
                  <div key={idx} className="space-y-2">
                    <div className="text-center">
                      <span className="text-sm text-white/70">{t('family.room.winningSeat')}</span>
                      <span className="text-lg font-bold text-amber-400 ml-2">
                        {formatMessage(locale, 'family.room.windSeat', { wind: windName((win.winner - view.seats.findIndex(s => s.isDealer) + 4) % 4) })} (
                        {view.seats[win.winner] ? seatName(view.seats[win.winner].identity) : ''})
                      </span>
                    </div>
                    <WinSeal win={win} mode={riichiSettings.presentation} live={presentation.liveResult}/>
                    {win.hand?.length > 0 && (
                      <div className="family-win-hand">
                        <div>
                          {winningHand(win).map((tile, i) => <RiichiTile key={i} tile={tile} variant="river" />)}
                          <span className="family-win-draw"><RiichiTile tile={win.winningTile} variant="river" /></span>
                        </div>
                        {win.melds.map((meld, i) => <div key={i}><MeldTiles meld={meld} seat={win.winner} /></div>)}
                      </div>
                    )}
                    <div className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-1">
                      {win.yaku.map((y, yIdx) => (
                        <div
                          key={yIdx}
                          className="flex justify-between text-xs"
                        >
                          <span>{y.id ? t('riichi.yaku.'+y.id) : y.name}</span>
                          <span className="font-mono text-emerald-400">
                            {win.yakuman>0?t('riichi.presentation.tier.yakuman'):formatMessage(locale, 'family.room.han', { count: y.han })}
                          </span>
                        </div>
                      ))}
                      <div className="border-t border-white/10 pt-1 flex justify-between font-bold text-sm">
                        <span>{t('family.room.score')}</span>
                        <span className="font-mono text-amber-300">
                          {formatMessage(locale, 'family.room.points', { points: win.ten })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-4">
                <span className="text-base text-white/80 font-semibold">
                  {t('family.room.draw')} (
                  {t(view.result.reason === 'exhaustive'
                    ? 'family.room.exhaustive'
                    : 'family.room.abortive')}
                  )
                </span>
              </div>
            )}

            {/* 终局家庭雀币提示 */}
            {isFinished && room.humanCount >= 2 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs text-center">
                {t('family.room.coinAward')}
              </div>
            )}

            {/* 杯赛完成总冠军揭晓与最终总榜 */}
            {isFinished && room.cup && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs space-y-2">
                <div className="flex items-center justify-center gap-1.5 font-bold text-sm">
                  <Trophy className="h-4 w-4 text-amber-400" />
                  <span>
                    {formatMessage(locale, 'family.cup.champion', {
                      name: room.cup.standings[0]?.nickname ?? '',
                    })}
                  </span>
                </div>
                <div className="space-y-1">
                  {room.cup.standings.map((st) => (
                    <div key={st.memberId} className="flex justify-between items-center py-0.5 border-b border-amber-500/20 last:border-none">
                      <span>#{st.rank} {st.nickname}</span>
                      <span className="font-mono">
                        {st.totalCupPoints} {t('family.cup.points')} ({st.totalMatchScore} pts)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className={`flex items-center justify-end gap-2 pt-2 ${isFinished ? "" : "family-round-footer"}`}>
              {!isFinished && !isSpectator && <LeaveTable key={room.currentMatchId} room={room} onKeep={() => navigate('/family')} onExit={() => navigate('/family', {replace:true})} />}
              {!isFinished && isSpectator && <Button onClick={() => navigate('/family')}>{t('family.room.return')}</Button>}
              {isFinished ? (
                <div className="w-full space-y-3">
                <p className="text-xs text-white/60">{t('play.rematchHint')}</p>
                {errorMessage ? <p role="alert" className="text-xs text-amber-300">{errorMessage}</p> : null}
                <div className="family-rematch-actions">
                {!isSpectator && selfSeat && (
                  <Button variant="secondary" onClick={() => navigate('/replays/training?practice=coach')}>
                    {locale === 'zh' ? '赛后训练' : 'Post-game practice'}
                  </Button>
                )}
                {isHost ? <Button disabled={rematching || !connected} onClick={async () => { setRematching(true); try { await rematch(); } finally { setRematching(false); } }}>{t(rematching ? 'play.saving' : 'play.rematch')}</Button> : null}
                <Button
                  onClick={() => navigate('/family')}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  {t('family.room.return')}
                </Button>
                </div></div>
              ) : isSpectator ? (
                <p className="w-full text-center text-sm text-white/70">{t('family.room.waitNext')}</p>
              ) : (
                <Button
                  onClick={() => void nextRound()}
                  disabled={roomClient.commandPending || !connected || !selfSeat?.seat.hasControlLease}
                  className="w-full bg-primary text-primary-foreground font-semibold"
                >
                  {t('family.room.next')}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
