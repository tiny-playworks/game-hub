import { TimerReset } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { formatPoints } from '../helpers';
import type { LastSettlementSummary } from '../types';
export function SettlementPanel({
  settlement,
  names,
}: {
  settlement?: LastSettlementSummary;
  names?: string[];
}) {
  const { t, locale } = useLocale();
  const seatLabel = (seat: number) =>
    names?.[seat] ?? t(`game.mahjong.seats.${seat}`);
  if (!settlement) {
    return (
      <div className="riichi-panel-empty">
        <TimerReset aria-hidden="true" size={22} />
        <strong>{t('riichi.settlement.emptyTitle')}</strong>
        <p>{t('riichi.settlement.emptyDesc')}</p>
      </div>
    );
  }

  return (
    <div className="riichi-settlement-panel">
      <div className="riichi-settlement-score-list">
        {[0, 1, 2, 3].map((seat) => (
          <div key={seat}>
            <span>{seatLabel(seat)}</span>
            <strong>{formatPoints(settlement.newScores[seat], locale)}</strong>
            <em className={settlement.deltas[seat] >= 0 ? 'is-up' : 'is-down'}>
              {settlement.deltas[seat] >= 0 ? '+' : ''}
              {settlement.deltas[seat]}
            </em>
          </div>
        ))}
      </div>
      {settlement.tenpaiSeats && (
        <p className="riichi-settlement-tenpai">
          {t('riichi.settlement.tenpai')}
          {settlement.tenpaiSeats.length > 0
            ? settlement.tenpaiSeats
                .map((seat) => seatLabel(seat))
                .join(t('riichi.listSeparator'))
            : t('riichi.none')}
        </p>
      )}
      {settlement.payments.length > 0 && (
        <div className="riichi-payment-list">
          <p>{t('riichi.settlement.payments')}</p>
          {settlement.payments.map((payment, index) => (
            <div key={`${payment.from}-${payment.to}-${index}`}>
              <span>
                {payment.from >= 0
                  ? seatLabel(payment.from)
                  : t('riichi.context.riichiSticks')}
                {' → '}
                {seatLabel(payment.to)}
              </span>
              <strong>{payment.amount}</strong>
              <small>{payment.reason}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
