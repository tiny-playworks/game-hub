import { type RefObject, useCallback } from 'react';
import { isMotionReduced, shakeElement } from '@/lib/juice';

export function useScreenShake(targetRef?: RefObject<HTMLElement | null>) {
  const shake = useCallback(
    (intensity = 6, durationMs = 240) => {
      if (isMotionReduced()) return;
      const target =
        targetRef?.current ??
        document.querySelector<HTMLElement>('.game-stage');
      if (target) {
        shakeElement(target, intensity, durationMs);
        return;
      }
      if (document.body.classList.contains('animate-game-shake')) {
        document.body.classList.remove('animate-game-shake');
        void document.body.offsetWidth;
      }
      document.body.classList.add('animate-game-shake');
      window.setTimeout(() => {
        document.body.classList.remove('animate-game-shake');
      }, durationMs);
    },
    [targetRef],
  );

  return shake;
}
