import { TableMediaMenu } from './TableMediaMenu';
import { useTableAmbience } from '@/hooks/useTableAmbience';
import { LeaveTable } from '@/components/household/LeaveTable';
import { SettlementPanel } from '@/pages/mahjong/japanese/components/SettlementPanel';
import { RiverRecord } from '@/pages/mahjong/japanese/components/RiverRecord';
import type { LastSettlementSummary } from '@/pages/mahjong/japanese/types';
import { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Clock,
  PanelRight,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { useOptionalHousehold } from '@/contexts/HouseholdContext';
import { useLocale } from '@/contexts/LocaleContext';
import { formatMessage } from '@/lib/i18n';
import { getAvatarPresetById } from '@/lib/playerProfile';
import { getCharacterById } from '@/lib/playerCharacters';
import { getBaseTile } from '@/lib/mahjongRiichi';
import { MeldTiles } from '@/pages/mahjong/japanese/components/MeldTiles';
import { RiichiTile, TileBack } from '@/pages/mahjong/japanese/components/Tile';
import { usePlayerSeatView } from '@/pages/mahjong/japanese/usePlayerSeatView';
import type {
  PlayerSeatPrivateState,
  PlayerViewSnapshot,
  RoomSummary,
} from '../../../shared/contracts/room';
import type { useRoomClient } from '@/lib/household/roomClient';
import { FamilyPlayerActions } from './FamilyPlayerActions';
import './family-table.css';

type Seat = PlayerSeatPrivateState;

function Portrait({ seat, name }: { seat: Seat; name: string }) {
  const { characterId, avatarPresetId } = seat.identity;
  if (characterId)
    return (
      <CharacterPortraitSlot
        size="md"
        character={getCharacterById(characterId)}
        label={name}
        className="ft-avatar"
      />
    );
  const preset = getAvatarPresetById(avatarPresetId ?? 'pine');
  return (
    <span
      aria-hidden
      className={`ft-avatar ${preset.bgClass} ${preset.fgClass}`}
    >
      {preset.glyph}
    </span>
  );
}

function Melds({ seat }: { seat: Seat }) {
  return seat.melds.length ? (
    <div className="ft-melds">
      {seat.melds.map((meld, index) => (
        <div key={index}>
          <MeldTiles meld={meld} seat={seat.seatIndex} />
        </div>
      ))}
    </div>
  ) : null;
}

export function FamilyTable({
  view,
  room,
  client,
  seconds,
  onBack,
  nameOf,
  windName,
  children,
}: {
  view: PlayerViewSnapshot;
  room: RoomSummary;
  client: ReturnType<typeof useRoomClient>;
  seconds: number | null;
  onBack: () => void;
  nameOf: (identity: Seat['identity']) => string;
  windName: (index: number) => string;
  children: React.ReactNode;
}) {
  const { locale, t } = useLocale();
  const household = useOptionalHousehold();
  const dealer = Math.max(
    0,
    view.seats.findIndex((seat) => seat.isDealer),
  );
  const zh = locale === 'zh';
  const [panel, setPanel] = useState<boolean | null>(null);
  const [matching, setMatching] = useState<number | null>(null);
  const { orderedPerspectives } = usePlayerSeatView(view);
  const { round, seats, viewerSeat } = view;
  const self = seats[viewerSeat];
  useTableAmbience(client.connected && !view.isPaused && !room.isPaused && view.status==='playing',room.settings.matchLength,
    round.roundWind,round.roundNumber,seats.some(s=>s.isRiichi));
  const [previous, setPrevious] = useState<{
    matchId: string;
    settlement: LastSettlementSummary;
    names: string[];
  }>();
  const [showSettlement, setShowSettlement] = useState(false);
  useEffect(() => {
    const result = view.result;
    if (!result?.settlement) return;
    setPrevious({
      matchId: view.matchId,
      settlement: {
        ...result.settlement,
        tenpaiSeats: result.type === 'draw' ? result.tenpaiSeats : undefined,
      },
      names: view.seats.map((seat) => nameOf(seat.identity)),
    });
  }, [view.result, view.matchId]);
  const lastRound = previous?.matchId === view.matchId ? previous : undefined;
  const claim = round.claimTile;
  const choosing = Boolean(self.claimOptions && !view.isSpectator);
  const active =
    view.status !== 'playing' || view.isPaused
      ? -1
      : choosing
        ? viewerSeat
        : round.phase === 'discard'
          ? round.currentPlayer
          : -1;
  const myTurn =
    client.connected &&
    !client.leaseLost &&
    !view.isSpectator &&
    active === viewerSeat &&
    self.hasControlLease &&
    !self.isAutoplay;
  const roundLabel = formatMessage(locale, 'family.room.round', {
    wind: windName(round.roundWind),
    number: round.roundNumber,
  });
  const honba = formatMessage(locale, 'family.room.honba', {
    count: round.honba,
  });
  const panelTitle = zh ? '牌桌记录' : 'Table record';
  function turnStatus() {
    if (!client.connected) return t('family.room.connectingShort');
    if (room.isPaused || view.isPaused) return zh ? '对局暂停' : 'Paused';
    if (view.status !== 'playing') return t('family.room.roundResult');
    if (choosing) return zh ? '请选择操作' : 'Choose a call';
    if (claim) return zh ? '等待响应' : 'Awaiting calls';
    if (myTurn) return t('family.room.yourTurn');
    if (active < 0) return t('family.room.currentTurn');
    return nameOf(seats[active].identity) + (zh ? ' 出牌中' : ' to discard');
  }

  function badge(seat: Seat) {
    const name = nameOf(seat.identity);
    const wind = windName((seat.seatIndex - dealer + 4) % 4);
    const player = room.seats[seat.seatIndex];
    const avatar =
      player?.type === 'human'
        ? (household?.currentMember?.id === player.memberId
            ? household.currentMember
            : household?.members.find((member) => member.id === player.memberId)
          )?.avatarUploadDataUrl
        : null;
    return (
      <div className="ft-badge" data-active={active === seat.seatIndex}>
        {avatar ? (
          <img className="ft-avatar object-cover" src={avatar} alt="" />
        ) : (
          <Portrait seat={seat} name={name} />
        )}
        <div className="ft-identity">
          <div>
            <strong title={name}>{name}</strong>
            {seat.isRiichi && <em>{t('family.room.riichi')}</em>}
            {!seat.connected && <WifiOff size={14} />}
            {seat.isAutoplay && <small>{zh ? '托管' : 'Auto'}</small>}
          </div>
          <div>
            <b data-dealer={seat.isDealer}>{wind}</b>
            {seat.score.toLocaleString('en-US')}
          </div>
        </div>
      </div>
    );
  }

  function river(seat: Seat) {
    const last =
      claim?.from === seat.seatIndex && seat.discards.at(-1) === claim.tile;
    return (
      <div className="ft-river" data-long={seat.discards.length > 18}>
        {seat.discards.map((tile, i) => (
          <RiichiTile
            key={i}
            tile={tile}
            variant="river"
            highlighted={matching !== null && getBaseTile(tile) === matching}
            lastDiscard={last && i === seat.discards.length - 1}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="ft-layout" data-panel={panel ?? 'auto'}>
      <header className="ft-bar">
        {view.isSpectator || room.status !== 'playing' ? (
          <button onClick={onBack}>
            <ArrowLeft size={18} />
            {t('family.room.back')}
          </button>
        ) : (
          <LeaveTable
            key={room.currentMatchId}
            room={room}
            onExit={onBack}
            onKeep={onBack}
          />
        )}
        <div className="ft-title">
          <strong>{roundLabel}</strong>
          <span>{honba}</span>
          <span>
            {formatMessage(locale, 'family.room.riichiPot', {
              points: round.riichiPot,
            })}
          </span>
          {room.cup && (
            <small>
              <Trophy size={15} />
              {room.cup.completedMatches + Number(room.status !== 'finished')}/
              {room.cup.totalMatches}
            </small>
          )}
          {view.isSpectator && <small>{t('family.room.spectating')}</small>}
        </div>
        <div className="ft-tools">
          {client.connected ? (
            <Wifi size={17} color="#80dec7" />
          ) : (
            <WifiOff size={17} />
          )}
          {seconds !== null && (
            <time data-urgent={seconds <= 5}>
              <Clock size={15} />
              {seconds}s
            </time>
          )}
          <TableMediaMenu decision={myTurn || choosing ? view.decisionId : undefined} />
          <button
            aria-label={panelTitle}
            title={panelTitle}
            onClick={() =>
              setPanel(
                !(panel ?? window.matchMedia('(min-width: 1150px)').matches),
              )
            }
          >
            <PanelRight size={19} />
          </button>
        </div>
      </header>
      <div className="ft-notices family-table-status">{children}</div>
      <main className="ft-felt">
        <div className="ft-play">
          {orderedPerspectives.map(({ seat, relSeat, isSelf }) => (
            <div
              key={seat.seatIndex}
              className="ft-position"
              data-side={relSeat}
            >
              {!isSelf && (
                <div className="ft-opponent">
                  {badge(seat)}
                  <div className="ft-rack">
                    <div className="family-room-opponent-hand">
                      {Array.from({ length: seat.tileCount }, (_, i) => (
                        <TileBack key={i} />
                      ))}
                    </div>
                    <Melds seat={seat} />
                  </div>
                </div>
              )}
              {river(seat)}
            </div>
          ))}
          <div className="ft-center">
            <div className="ft-turn" role="status" data-mine={myTurn}>
              {turnStatus()}
            </div>
            <div className="ft-wall">
              {zh ? '余牌' : 'Wall'} <strong>{round.wallRemaining}</strong>
            </div>
            <div className="ft-dora" title={t('family.room.dora')}>
              {round.doraIndicators.map((tile, i) => (
                <RiichiTile key={i} variant="indicator" tile={tile} />
              ))}
            </div>
            <div className="ft-round">
              {roundLabel} · {honba}
            </div>
          </div>
        </div>
        <div className="ft-dock">
          {seconds !== null && myTurn && (
            <div className="ft-timebar" data-urgent={seconds <= 5}>
              <div
                style={{
                  transform: `scaleX(${Math.min(1, seconds / Math.max(1, room.settings.turnTimeLimitSeconds))})`,
                }}
              />
            </div>
          )}
          <div className="ft-self">
            {badge(self)}
            <Melds seat={self} />
          </div>
          <FamilyPlayerActions
            view={view}
            client={client}
            secondsRemaining={seconds}
            onMatch={setMatching}
          />
        </div>
      </main>
      <aside className="ft-panel" aria-label={panelTitle}>
        <h2>
          <button
            aria-pressed={!showSettlement}
            onClick={() => setShowSettlement(false)}
          >
            {panelTitle}
          </button>
          <button
            aria-pressed={showSettlement}
            onClick={() => setShowSettlement(true)}
          >
            {t('riichi.rail.settlement')}
          </button>
          <button
            onClick={() => setPanel(false)}
            aria-label={zh ? '收起' : 'Close'}
          >
            <PanelRight size={18} />
          </button>
        </h2>
        {showSettlement ? (
          <div className="ft-previous">
            <SettlementPanel
              settlement={lastRound?.settlement}
              names={lastRound?.names}
            />
          </div>
        ) : (
          orderedPerspectives.map(({ seat, isSelf }) => {
            const delta = seat.score - self.score;
            return (
              <section key={seat.seatIndex}>
                {badge(seat)}
                <RiverRecord
                  tiles={seat.discards}
                  matching={matching}
                  last={
                    claim?.from === seat.seatIndex &&
                    seat.discards.at(-1) === claim.tile
                  }
                  delta={isSelf || view.isSpectator ? undefined : delta}
                  label={
                    isSelf
                      ? t(
                          view.isSpectator
                            ? 'family.room.spectating'
                            : 'family.room.you',
                        )
                      : undefined
                  }
                />
                <Melds seat={seat} />
              </section>
            );
          })
        )}
      </aside>
    </div>
  );
}
