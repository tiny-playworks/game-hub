import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowRight, ChevronsUp } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { usePlayerProfile } from '@/hooks/usePlayerProfile';
import {
  getScoreTier,
  newLeader,
  specialYaku,
  transferRows,
} from '@/lib/riichiPresentation';
import { playScoreCue } from '@/lib/riichiAudio';
import type { SettlementResult, PaymentDetail } from '@/lib/riichiSettlement';
import type { RiichiWinResult } from '@/pages/mahjong/japanese/types';
import type { RiichiPlayerSettings } from '@/lib/playerProfile';
import './round-cinema.css';

type Mode = RiichiPlayerSettings['presentation'];
const reasonLabels: Record<PaymentDetail['reason'], [string, string]> = {
  ron: ['荣和', 'Ron'],
  tsumo: ['自摸', 'Tsumo'],
  honba: ['本场', 'Honba'],
  riichi: ['供托', 'Pot'],
  pao: ['包牌', 'Liability'],
  noten: ['未听罚符', 'Noten'],
  nagashi: ['流局满贯', 'Nagashi'],
};
export function WinSeal({
  win,
  mode,
  live = true,
}: {
  win: Pick<RiichiWinResult, 'yaku' | 'han' | 'fu' | 'yakuman' | 'isTsumo'>;
  mode: Mode;
  live?: boolean;
}) {
  const { t, locale } = useLocale();
  const tier = getScoreTier(win),
    special = specialYaku(win);
  const reduced = useReducedMotion();
  if (mode === 'off' || (!tier && !special.length)) return null;
  return (
    <div
      className="round-seal"
      data-tier={tier ?? 'small'}
      data-live={mode === 'full' && live && !reduced}
    >
      <svg
        viewBox="0 0 200 90"
        aria-hidden="true"
        preserveAspectRatio="xMaxYMid slice"
      >
        <circle cx="158" cy="46" r="32" fill="currentColor" opacity=".15" />
        {Array.from({ length: 24 }, (_, i) => (
          <path
            key={i}
            d="M158 16 L161 -38 L155 -38Z"
            transform={`rotate(${i * 15} 158 46)`}
            fill="currentColor"
            opacity=".23"
          />
        ))}
        {[25, 30, 39, 58, 64].map((r) => (
          <circle
            key={r}
            r={r}
            cx="158"
            cy="46"
            fill="none"
            stroke="currentColor"
            strokeWidth=".75"
            opacity=".6"
          />
        ))}
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M 0 ${70 + i * 4} Q 38 ${21 + i * 4} 86 ${61 + i * 4} T 200 ${51 + i * 4}`}
            stroke="currentColor"
            strokeWidth=".8"
            fill="none"
            opacity=".65"
          />
        ))}
      </svg>
      <strong>
        {tier
          ? t('riichi.presentation.tier.' + tier)
          : t('riichi.yaku.' + special[0])}
      </strong>
      <span>
        {special.slice(tier ? 0 : 1).map((id) => (
          <b key={id}>{t('riichi.yaku.' + id)}</b>
        ))}
      </span>
      <i aria-hidden="true">
        {win.yakuman > 0
          ? '役'
          : locale === 'zh'
            ? win.isTsumo
              ? '摸'
              : '荣'
            : win.isTsumo
              ? 'T'
              : 'R'}
      </i>
    </div>
  );
}

export function ScoreFlow({
  settlement,
  names,
  mode,
  live = true,
  dark = false,
  special = false,
}: {
  settlement: SettlementResult;
  names?: string[];
  mode: Mode;
  live?: boolean;
  dark?: boolean;
  special?: boolean;
}) {
  const { t, locale } = useLocale();
  const { audioVolumes } = usePlayerProfile();
  const reduced = useReducedMotion();
  const [ended, end] = useState(false);
  const rows = transferRows(settlement.payments);
  const leader = newLeader(settlement);
  const active =
    mode === 'full' && live && !ended && !reduced && rows.length > 0;
  const zh = locale === 'zh';
  const name = (i: number) =>
    i < 0
      ? zh
        ? '供托'
        : 'Pot'
      : (names?.[i] ?? t('game.mahjong.seats.' + i));
  useEffect(() => {
    if (!active) return;
    if (document.hidden) {
      end(true);
      return;
    }
    const hide = () => {
      if (document.hidden) end(true);
    };
    const timer = window.setTimeout(() => end(true), 1450);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [active]);
  useEffect(() => {
    if (active && !document.hidden)
      return playScoreCue(audioVolumes.sfx, leader !== null, special);
  }, [active, audioVolumes.sfx, leader, special]);
  return (
    <section
      className="score-flow"
      data-dark={dark}
      data-live={active}
      aria-label={t('riichi.modal.summary.title')}
    >
      <header>
        <strong>{zh ? '本局收支' : 'Score changes'}</strong>
        {leader !== null && (
          <b>
            <ChevronsUp size={15} />
            {name(leader)} {zh ? '反超至首位' : 'takes the lead'}
          </b>
        )}
        {active && (
          <button type="button" onClick={() => end(true)}>
            {zh ? '跳过动效' : 'Skip motion'}
          </button>
        )}
      </header>
      <div className="score-flow-totals">
        {settlement.newScores.map((points, i) => {
          const delta = settlement.deltas[i];
          return (
            <div key={i} data-sign={Math.sign(delta)}>
              <small title={name(i)}>{name(i)}</small>
              <strong>{points.toLocaleString()}</strong>
              <em>
                {delta > 0 ? '+' : ''}
                {delta.toLocaleString()}
              </em>
            </div>
          );
        })}
      </div>
      {mode !== 'off' &&
        rows.map(({ from, to, amount, parts }, index) => (
          <div
            className="score-path"
            key={from + '>' + to}
            style={
              { '--delay': Math.min(index, 5) * 100 + 'ms' } as CSSProperties
            }
          >
            <span title={name(from)}>{name(from)}</span>
            <div className="score-route">
              <small>
                {from < 0
                  ? amount / 1000 + ' × 1,000'
                  : Object.entries(parts)
                      .map(
                        ([reason, points]) =>
                          reasonLabels[reason as PaymentDetail['reason']]?.[
                            zh ? 0 : 1
                          ] +
                          (Object.keys(parts).length > 1
                            ? '\u00a0' + points.toLocaleString()
                            : ''),
                      )
                      .join(' · ')}
              </small>
              <div aria-hidden="true">
                <i />
                <ArrowRight size={14} />
              </div>
            </div>
            <span title={name(to)}>{name(to)}</span>
            <b>{amount.toLocaleString()}</b>
          </div>
        ))}
    </section>
  );
}
