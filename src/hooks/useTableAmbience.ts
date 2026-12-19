import { useEffect } from 'react';
import { playTablePhrase } from '@/lib/riichiAudio';
import { isLastHand } from '@/lib/riichiPresentation';
import { getAudioContext, unlockAudioContext } from '@/lib/speech';
import { usePlayerProfile } from './usePlayerProfile';

export function useTableAmbience(
  active: boolean,
  length: 'east' | 'south',
  wind: number,
  round: number,
  tense: boolean,
) {
  const { audioVolumes, riichiSettings } = usePlayerProfile();
  const volume = audioVolumes.bgm;
  const full = riichiSettings.presentation === 'full';
  const last = isLastHand(length, wind, round);
  useEffect(() => {
    if (!active || !full || volume <= 0) return;
    let timer: number | undefined,
      bar = 0;
    let stop: (() => void) | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      timer = undefined;
      stop?.();
      stop = undefined;
    };
    function play() {
      if (document.hidden) {
        clear();
        return;
      }
      if (getAudioContext()?.state !== 'running') {
        timer = undefined;
        return;
      }
      stop = playTablePhrase(volume, tense, last, bar++);
      timer = window.setTimeout(play, tense ? 3900 : last ? 5800 : 8400);
    }
    function start() {
      if (
        timer !== undefined ||
        document.hidden ||
        navigator.userActivation?.hasBeenActive === false
      )
        return;
      timer = window.setTimeout(play, 240);
    }
    const gesture = () => {
      unlockAudioContext();
      start();
    };
    const visibility = () => (document.hidden ? clear() : start());
    start();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pointerdown', gesture);
    window.addEventListener('keydown', gesture);
    return () => {
      clear();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pointerdown', gesture);
      window.removeEventListener('keydown', gesture);
    };
  }, [active, volume, full, last, tense]);
}
