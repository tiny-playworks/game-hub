import { useLayoutEffect, useRef } from 'react';

type Slot = { x: number; y: number; width: number; drawn: boolean };

// 只在手牌结构变化时测量。用布局坐标避开悬停、选牌和上一次动画产生的位移。
export function useHandMotion(handKey: string) {
  const hand = useRef<HTMLDivElement>(null);
  const lastLayout = useRef(new Map<string, Slot>());

  useLayoutEffect(() => {
    const row = hand.current;
    if (!row || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lastLayout.current.clear();
      return;
    }
    const previous = lastLayout.current;
    const current = new Map<string, Slot>();
    const tiles = row.querySelectorAll<HTMLElement>('[data-tile-key]');
    const animations: Animation[] = [];
    for (const tile of tiles) {
      const key = tile.dataset.tileKey;
      if (!key) continue;
      const slot = {
        x: tile.offsetLeft,
        y: tile.offsetTop,
        width: tile.offsetWidth,
        drawn:
          tile.parentElement?.classList.contains('riichi-self-drawn') ?? false,
      };
      current.set(key, slot);
      const old = previous.get(key);
      if (!old || slot.drawn || !slot.width || old.width !== slot.width)
        continue;
      const dx = old.x - slot.x;
      const dy = old.y - slot.y;
      if (!dx && !dy) continue;
      const start = { translate: `${dx}px ${dy}px` };
      const end = { translate: '0px 0px' };
      const frames = old.drawn
        ? [start, { translate: `${dx * 0.55}px -34%`, offset: 0.52 }, end].map(
            (frame) => ({ ...frame, zIndex: 3 }),
          )
        : [start, end];
      animations.push(
        tile.animate(frames, {
          duration: old.drawn ? 240 : 170,
          easing: 'cubic-bezier(0.25, 0.7, 0.25, 1)',
        }),
      );
    }
    lastLayout.current = current;
    return () => animations.forEach((animation) => animation.cancel());
  }, [handKey]);

  return hand;
}
