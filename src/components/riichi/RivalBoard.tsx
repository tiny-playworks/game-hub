import { useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { useCharacters } from '@/hooks/useCosmetics';
import { CHARACTER_DEFS, getCharacterById } from '@/lib/playerCharacters';
import { featuredRivals, reunion, streakText } from '@/lib/rivalLines';
import type { Rivalry } from '@/lib/riichiRivalry';
import './rivals.css';

export function RivalHistory({ history }: { history: Rivalry }) {
  const zh = useLocale().locale === 'zh';
  return (
    <div className="duel-history">
      <b>
        {streakText(history, zh)} ·{' '}
        {zh
          ? `末局逆转 ${history.comebacks} 次`
          : `${history.comebacks} comebacks`}
      </b>
      <ol>
        {[...history.recent].reverse().map((r, i) => (
          <li key={i}>
            <span>
              {i === 0
                ? zh
                  ? '最近'
                  : 'Latest'
                : zh
                  ? `前${i + 1}场`
                  : `#${i + 1}`}
            </span>
            <span>
              {r.family ? (zh ? '家庭桌' : 'Family') : zh ? '单机' : 'Solo'}
            </span>
            <strong data-win={r.won}>
              {r.reversal
                ? r.won
                  ? zh
                    ? '逆转'
                    : 'Comeback'
                  : zh
                    ? '被反超'
                    : 'Overtaken'
                : r.won
                  ? zh
                    ? '胜'
                    : 'Win'
                  : zh
                    ? '负'
                    : 'Loss'}
            </strong>
            <span>
              {r.gap == null
                ? '—'
                : r.gap.toLocaleString(zh ? 'zh-CN' : 'en-US', {
                    signDisplay: 'exceptZero',
                  })}
            </span>
          </li>
        ))}
      </ol>
      <small>
        {zh
          ? '按整场名次判定胜负，分差为你的终局点数减去对方点数。'
          : 'Compared by final place. Gap is your score minus theirs.'}
      </small>
    </div>
  );
}

export function RivalBoard({
  main,
  onChallenge,
}: {
  main: string;
  onChallenge: (id: string) => Promise<void>;
}) {
  const { locale, t } = useLocale(),
    zh = locale === 'zh';
  const state = useCharacters();
  const pool = [
    ...new Set([...featuredRivals, ...CHARACTER_DEFS.map((c) => c.id)]),
  ]
    .filter((id) => id !== main)
    .sort(
      (a, b) =>
        (state.encountersByCharacter[b]?.matches ?? 0) -
        (state.encountersByCharacter[a]?.matches ?? 0),
    );
  const [picked, pick] = useState<string>();
  const [busy, setBusy] = useState(false);
  const index = Math.max(0, pool.indexOf(picked ?? ''));
  const id = pool[index],
    character = getCharacterById(id);
  const record = state.encountersByCharacter[id],
    history = state.rivalries?.[id];
  const last = history?.recent.at(-1);
  const quote = reunion(id, history, zh) ?? t(character.taglineKey);
  const name = t(character.nameKey);
  const move = (step: number) =>
    pick(pool[(index + step + pool.length) % pool.length]);
  return (
    <section
      className="duel-board"
      aria-label={zh ? '宿敌挑战' : 'Rival challenge'}
    >
      <div className="duel-heading">
        <span>{zh ? '宿敌挑战' : 'Rival challenge'}</span>
        <div>
          <button
            type="button"
            aria-label={zh ? '上一位对手' : 'Previous rival'}
            onClick={() => move(-1)}
            disabled={busy}
          >
            <ChevronLeft size={18} />
          </button>
          {String(index + 1).padStart(2, '0')} /{' '}
          {String(pool.length).padStart(2, '0')}
          <button
            type="button"
            aria-label={zh ? '下一位对手' : 'Next rival'}
            onClick={() => move(1)}
            disabled={busy}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="duel-portrait">
        <CharacterPortraitSlot
          key={id}
          character={character}
          size="xl"
          label={name}
          fit="cover"
        />
      </div>
      <div className="duel-info" aria-live="polite">
        <h2>
          {name}{' '}
          <small>{character.styleTagKeys.map((k) => t(k)).join(' · ')}</small>
        </h2>
        <p>「{quote}」</p>
        <div className="duel-form">
          {record?.matches
            ? zh
              ? `交手 ${record.matches} 场 · ${record.playerAbove} 胜`
              : `${record.playerAbove} wins in ${record.matches}`
            : zh
              ? '初次交手'
              : 'First meeting'}
          {history && <> · {streakText(history, zh)}</>}
          {last?.reversal && (
            <>
              {' '}
              ·{' '}
              {zh ? (last.won ? '末局逆转' : '末局被反超') : 'Last-hand swing'}
            </>
          )}
        </div>
        <button
          className="duel-go"
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onChallenge(id);
            } finally {
              setBusy(false);
            }
          }}
        >
          {zh ? `挑战${name}` : `Challenge ${name}`}
          <ArrowRight size={17} />
        </button>
        <small>
          {zh
            ? '自由场 · 终局名次高于对方即胜'
            : 'Free play · Finish ahead to win'}
        </small>
      </div>
    </section>
  );
}

export function RivalVerdict({
  id,
  ranking,
  scores,
  characters,
}: {
  id: string;
  ranking: number[];
  scores: number[];
  characters?: readonly (string | null)[];
}) {
  const { locale, t } = useLocale(),
    zh = locale === 'zh';
  const seat = characters?.indexOf(id) ?? -1;
  if (seat < 1) return null;
  const won = ranking.indexOf(0) < ranking.indexOf(seat);
  const name = t(getCharacterById(id).nameKey);
  return (
    <div className="duel-verdict" data-win={won}>
      <strong>
        {zh
          ? won
            ? '宿敌挑战成功'
            : '宿敌挑战失利'
          : won
            ? 'Challenge won'
            : 'Challenge lost'}
      </strong>
      <span>
        {zh ? '你' : 'You'} {scores[0].toLocaleString()}　·　{name}{' '}
        {scores[seat].toLocaleString()}
      </span>
    </div>
  );
}
