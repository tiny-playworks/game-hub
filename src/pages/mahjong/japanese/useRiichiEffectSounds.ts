import { useEffect } from 'react';
import { useRiichiSounds } from '@/hooks/useRiichiSounds';
import type { RiichiSound } from './engine';
import { subscribeRiichiEffects, useRiichiStore } from './store/riichiMatchStore';

export function useRiichiEffectSounds(): void {
  const sounds = useRiichiSounds();
  useEffect(() => {
    const character = (seat:number) => {
      const current=useRiichiStore.getState();
      return current.match?.seatCharacters[seat]??current.playerCharacterId;
    };
    const players: Record<RiichiSound, (seat: number) => void> = {
      discard: sounds.playDiscard,
      draw: sounds.playDraw,
      riichi: (seat) => sounds.playRiichi(character(seat)),
      chi: (seat) => sounds.playChi(character(seat)),
      pon: (seat) => sounds.playPon(character(seat)),
      kan: (seat) => sounds.playKan(character(seat)),
      tsumo: (seat) => sounds.playTsumo(character(seat)),
      ron: (seat) => sounds.playRon(character(seat)),
      ryuukyoku: sounds.playRyuukyoku,
    };
    return subscribeRiichiEffects((effects) => {
      // URL 自动开局没有用户手势；浏览器禁止此时播放声音。
      if (document.hidden || navigator.userActivation?.hasBeenActive === false) return;
      for (const effect of effects) {
        if (effect.type !== 'sound') continue;
        const { sound, seat } = effect;
        if (sound === 'riichi') sounds.playDiscard(seat);
        if (sound === 'chi' || sound === 'pon' || sound === 'kan')
          sounds.playCall(seat);
        players[sound](seat);
      }
    });
  }, [sounds]);
}
