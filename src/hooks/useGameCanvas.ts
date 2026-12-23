import { type RefObject, useEffect, useState } from 'react';

export interface CanvasMetrics {
  dpr: number;
  width: number;
  height: number;
}

/**
 * Sets up a Canvas 2D backing store scaled for devicePixelRatio (capped at 2)
 * while keeping drawing coordinates in logical pixels (logicalWidth x logicalHeight).
 */
export function syncHiDpiCanvas(
  canvas: HTMLCanvasElement,
  logicalWidth: number,
  logicalHeight: number,
  maxDpr = 2,
): CanvasRenderingContext2D | null {
  const dpr = Math.min(
    maxDpr,
    Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
  );
  const targetW = Math.round(logicalWidth * dpr);
  const targetH = Math.round(logicalHeight * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function useGameCanvas(
  ref: RefObject<HTMLCanvasElement | null>,
  logicalWidth: number,
  logicalHeight: number,
  maxDpr = 2,
): CanvasMetrics {
  const [metrics, setMetrics] = useState<CanvasMetrics>(() => ({
    dpr:
      typeof window !== 'undefined'
        ? Math.min(maxDpr, Math.max(1, window.devicePixelRatio || 1))
        : 1,
    width: logicalWidth,
    height: logicalHeight,
  }));

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const apply = () => {
      syncHiDpiCanvas(canvas, logicalWidth, logicalHeight, maxDpr);
      const dpr = Math.min(
        maxDpr,
        Math.max(1, window.devicePixelRatio || 1),
      );
      setMetrics((prev) =>
        prev.dpr === dpr &&
        prev.width === logicalWidth &&
        prev.height === logicalHeight
          ? prev
          : { dpr, width: logicalWidth, height: logicalHeight },
      );
    };
    apply();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(apply);
      observer.observe(canvas);
    }
    window.addEventListener('resize', apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, [ref, logicalWidth, logicalHeight, maxDpr]);

  return metrics;
}

/**
 * Utility to compute pointer position in logical canvas coordinates regardless of CSS scaling.
 */
export function pointerToLogical(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  logicalWidth: number,
  logicalHeight: number,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: ((clientX - rect.left) / rect.width) * logicalWidth,
    y: ((clientY - rect.top) / rect.height) * logicalHeight,
  };
}
