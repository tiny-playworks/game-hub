import { Link } from 'react-router-dom';
import { ArrowRight, GraduationCap } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { coachFocus, practiceStats, type CoachItem } from '@/lib/riichiCoach';
import type { TrainingOverview } from '@/lib/riichiTrainingOverview';
import { readTrainingNotebook } from '@/lib/trainingNotebook';
import { Button } from '@/components/ui/button';
import { RiichiTile } from '@/pages/mahjong/japanese/components/Tile';
import { MeldTiles } from '@/pages/mahjong/japanese/components/MeldTiles';
import { getDiscardAdvice } from '@/pages/mahjong/japanese/trainingAdvice';
import {
  dangerFor,
  visibleCountsFor,
} from '@/pages/mahjong/japanese/engine/ai';
import './coach.css';

export function CoachCard({
  data,
  owner,
}: {
  data: TrainingOverview;
  owner: string;
}) {
  const { t, locale } = useLocale();
  const zh = locale === 'zh';
  const focus = coachFocus(data);
  const { notes } = readTrainingNotebook(owner);
  const due = notes.filter(
    (n) => n.source === 'replay' && n.attempts.length && n.dueAt <= Date.now(),
  ).length;
  if (!focus && !due) return null;
  const category = focus?.category;
  const stats = category && practiceStats(notes, category);
  const compare = category && data.summary.comparison?.categories[category];
  const tips = {
    shanten: zh
      ? '先找能保住向听数的打法，再比较进张。'
      : 'Preserve shanten before comparing tile efficiency.',
    ukeire: zh
      ? '向听相同时，数一数还有多少张有效牌没出现。'
      : 'At equal shanten, compare remaining effective tiles.',
    dealIn: zh
      ? '回到出牌前，先看立直家的现物，再决定要不要进攻。'
      : 'Check safe tiles against riichi before pushing.',
    riichi: zh
      ? '听牌后，比较立直加番与保留换牌机会的价值。'
      : 'Weigh the extra value of riichi against flexibility.',
    dama: zh
      ? '看已有役种与分差，再决定是否值得锁定手牌。'
      : 'Check yaku and score gaps before locking your hand.',
  };
  return (
    <section className="coach-banner">
      <div className="coach-caption">
        <GraduationCap size={19} />
        {zh ? '日麻私教' : 'Riichi coach'}
        <span>
          {zh ? '到期复习' : 'Due'} · {due}
        </span>
      </div>
      <h3>
        {category
          ? t(`riichi.review.kind.${category}`)
          : zh
            ? '复习到期题'
            : 'Review due questions'}
      </h3>
      {category && <p>{tips[category]}</p>}
      {focus && (
        <small>
          {zh
            ? data.summary.hasEnoughSamples
              ? `近 ${data.replays.length} 场中，${focus.matches} 场入选 ${focus.count} 个相关决策`
              : `样本不足 5 场，先看最近一场有记录的牌谱 · ${focus.count} 个相关决策`
            : `${focus.count} decisions across ${focus.matches} selected match(es)`}
        </small>
      )}
      <div className="coach-metrics">
        <div>
          <small>{zh ? '练习 · 与建议一致' : 'Practice · agreement'}</small>
          <strong>
            {stats?.total
              ? `${Math.round((stats.matched / stats.total) * 100)}% · ${stats.matched}/${stats.total}`
              : zh
                ? '尚未练习'
                : 'No attempts'}
          </strong>
        </div>
        <div>
          <small>
            {zh ? '实战 · 每场入选次数' : 'Play · selected per match'}
          </small>
          <strong>
            {compare
              ? `${compare.olderPerMatch.toFixed(1)} → ${compare.recentPerMatch.toFixed(1)}`
              : zh
                ? '满 6 场比较'
                : 'After 6 matches'}
          </strong>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <small>
          {zh
            ? '每场最多选 8 个决策，入选次数不代表失误率。'
            : 'Up to 8 decisions per match. Counts do not measure error rate.'}
        </small>
        <Button asChild>
          <Link to="/replays/training?practice=coach">
            {zh ? '今日训练' : 'Daily practice'}
            <ArrowRight size={16} />
          </Link>
        </Button>
      </div>
    </section>
  );
}

export function CoachPosition({ item }: { item: CoachItem }) {
  const { locale, t } = useLocale();
  const state = item.review.frames[item.problem.frameIndex].round;
  const self = item.problem.viewerSeat;
  return (
    <section className="coach-position">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{locale === 'zh' ? '出牌前' : 'Before discard'}</strong> ·{' '}
        {t('riichi.context.wall')} {state.wall.length} ·{' '}
        {locale === 'zh' ? '宝牌指示' : 'Dora'}
        {state.doraIndicators.map((tile, i) => (
          <RiichiTile key={i} tile={tile} variant="indicator" />
        ))}
      </div>
      <div className="coach-grid">
        {[0, 1, 2, 3].map((rel) => {
          const seat = (self + rel) % 4;
          return (
            <div key={seat}>
              <small>
                {t(`game.mahjong.winds.${(seat - state.dealer + 4) % 4}`)} ·{' '}
                {t(`game.mahjong.seats.${rel}`)} ·{' '}
                {state.scores[seat].toLocaleString()}{' '}
                {state.riichiDeclared[seat] && t('riichi.state.riichi')}
              </small>
              <div className="flex flex-wrap gap-0.5">
                {state.discardPiles[seat].map((tile, i) => (
                  <RiichiTile tile={tile} key={i} variant="river" />
                ))}
              </div>
              {state.melds[seat].map((meld, i) => (
                <span key={i} className="mr-2 inline-flex">
                  <MeldTiles meld={meld} seat={seat} />
                </span>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ChoiceFeedback({
  item,
  tile,
  riichi,
}: {
  item: CoachItem;
  tile: number;
  riichi: boolean;
}) {
  const { locale, t } = useLocale();
  const zh = locale === 'zh';
  const { problem: p, review } = item;
  const round = review.frames[p.frameIndex].round;
  const visible = visibleCountsFor(round, p.viewerSeat);
  const risk = (discard: number) =>
    dangerFor(round, p.viewerSeat, discard, visible, 'expert');
  function riskLabel(discard: number) {
    const delta = risk(discard) - risk(p.playedTile);
    if (delta === 0) return zh ? '与原局风险相当' : 'Similar risk';
    if (delta < 0) return zh ? '比原局风险低' : 'Lower risk';
    return zh ? '比原局风险高' : 'Higher risk';
  }
  const rows = [
    {
      title: zh ? '原局' : 'Original',
      discard: p.playedTile,
      declare: p.playerRiichi,
    },
    { title: zh ? '这次' : 'Your choice', discard: tile, declare: riichi },
    {
      title: zh ? 'AI 建议' : 'AI advice',
      discard: p.recommendedTile,
      declare: p.recommendedRiichi,
    },
  ].map((choice) => ({
    ...choice,
    advice: getDiscardAdvice(round, choice.discard, undefined, p.viewerSeat),
  }));
  const uncertain = p.category === 'dealIn' && !p.explanation.safer;
  return (
    <div className="coach-feedback">
      {rows.map(({ title, discard, declare, advice }) => (
        <div key={title}>
          <strong>{title}</strong>
          <RiichiTile tile={discard} variant="river" />
          <span>
            {declare ? t('riichi.branch.riichi') : zh ? '不立直' : 'No riichi'}
          </span>
          {p.category === 'dealIn' && title !== rows[0].title && (
            <span>{riskLabel(discard)}</span>
          )}
          {advice && (
            <span>
              {advice.shanten === 0
                ? zh
                  ? '听牌'
                  : 'Tenpai'
                : zh
                  ? `${advice.shanten} 向听`
                  : `Shanten ${advice.shanten}`}{' '}
              · {zh ? `进张 ${advice.ukeire} 张` : `${advice.ukeire} outs`}
            </span>
          )}
        </div>
      ))}
      {p.category === 'dealIn' && (
        <p>
          {zh
            ? '风险按该巡可见牌估算，风险低也可能放铳。'
            : 'Risk uses visible information only. A safer discard can still deal in.'}
        </p>
      )}
      {rows[1].advice?.shanten !== rows[2].advice?.shanten && (
        <p>
          {zh
            ? '向听数不同，先比较离听牌还有几步，再看进张。'
            : 'Different shanten counts. Compare distance to tenpai before outs.'}
        </p>
      )}
      <p>
        {t(
          uncertain
            ? 'riichi.training.eval.dealInUncertain'
            : `riichi.training.eval.${p.category}`,
        )}
      </p>
    </div>
  );
}
