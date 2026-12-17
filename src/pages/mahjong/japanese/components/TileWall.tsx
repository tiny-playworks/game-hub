import { memo } from 'react';
import { RiichiTile } from './Tile';

type Props = {
  remaining: number;
  supplements: number;
  indicators: readonly number[];
};

// 发牌后还有 35 墩活牌。断口固定在上方，普通摸牌和补入王牌分别从两端扣减。
const runs = [
  { side: 'top', start: 0, count: 3 },
  { side: 'right', start: 3, count: 11 },
  { side: 'bottom', start: 14, count: 10 },
  { side: 'left', start: 24, count: 11 },
] as const;

export const TileWall = memo(function TileWall({
  remaining,
  supplements,
  indicators,
}: Props) {
  const end = 70 - supplements;
  const head = end - remaining;
  return (
    <div className="riichi-wall" aria-hidden="true">
      {runs.map(({ side, start, count }) => (
        <div key={side} className={`riichi-wall-run riichi-wall-run--${side}`}>
          {side === 'top' &&
            Array.from({ length: 7 }, (_, index) => {
              // 靠近断口的两墩是岭上牌，之后依次翻开指示牌。
              const indicator = indicators[4 - index];
              return (
                <span
                  className="riichi-stack"
                  key={`dead-${index}`}
                  data-depth="2"
                >
                  {indicator != null && (
                    <RiichiTile variant="indicator" tile={indicator} />
                  )}
                </span>
              );
            })}
          {Array.from({ length: count }, (_, index) => {
            // 两侧按从上到下的顺序绘制，让近处的牌压住远处的侧面。
            const offset = side === 'left' ? count - 1 - index : index;
            const first = 2 * (start + offset);
            const depth = Math.max(
              0,
              Math.min(first + 2, end) - Math.max(first, head),
            );
            return (
              <span
                key={first}
                className="riichi-stack"
                data-depth={depth}
                data-next={(depth > 0 && first <= head) || undefined}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
});
