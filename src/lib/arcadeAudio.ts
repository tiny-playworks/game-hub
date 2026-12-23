import { getPlayerProfile } from './playerProfile';
import { getAudioContext, trackAudioOscillator } from './speech';

export type ArcadeSfxName =
  | 'move'
  | 'rotate'
  | 'flip'
  | 'place'
  | 'merge'
  | 'match'
  | 'miss'
  | 'hit'
  | 'bounce'
  | 'shoot'
  | 'explode'
  | 'pickup'
  | 'eat'
  | 'lock'
  | 'hardDrop'
  | 'lineClear'
  | 'tetris'
  | 'tspin'
  | 'turn'
  | 'heat'
  | 'levelUp'
  | 'win'
  | 'lose'
  | 'record'
  | 'error'
  | 'tick'
  | 'countdown';

export interface ArcadeSfxOptions {
  /** Normalized pitch scale or tier (varies by sound; e.g. 0..10 for merge/combo/heat). */
  pitch?: number;
  /** Loudness multiplier (0.2..2.0, default 1). */
  intensity?: number;
  /** Count parameter (e.g. lines cleared 1..4). */
  count?: number;
}

const MIN_GAP_MS: Partial<Record<ArcadeSfxName, number>> = {
  move: 45,
  rotate: 40,
  hit: 35,
  bounce: 32,
  shoot: 55,
  explode: 50,
  lock: 40,
  tick: 45,
};

let noiseBuffer: AudioBuffer | null = null;
let noiseCtx: AudioContext | null = null;
const lastPlayedAt = new Map<ArcadeSfxName, number>();
let lastSemanticAt = 0;

export function getLastSemanticSfxTime(): number {
  return lastSemanticAt;
}

export function resetArcadeAudioThrottle(): void {
  lastPlayedAt.clear();
  lastSemanticAt = 0;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  if (noiseBuffer && noiseCtx === ctx) return noiseBuffer;
  try {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.6));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    noiseBuffer = buffer;
    noiseCtx = ctx;
    return buffer;
  } catch {
    return null;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function scheduleTone(
  ctx: AudioContext,
  masterGain: number,
  opts: {
    type?: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startOffset?: number;
    duration: number;
    attack?: number;
    volume?: number;
  },
): void {
  const start = ctx.currentTime + (opts.startOffset ?? 0);
  const dur = Math.max(0.015, opts.duration);
  const attack = Math.min(dur * 0.4, opts.attack ?? 0.006);
  const peak = Math.max(0.0005, masterGain * (opts.volume ?? 0.25));

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? 'triangle';
  osc.frequency.setValueAtTime(Math.max(40, opts.startFreq), start);
  if (opts.endFreq !== undefined && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(30, opts.endFreq),
      start + dur,
    );
  }

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(gain);
  gain.connect(ctx.destination);
  trackAudioOscillator(osc, gain);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function scheduleNoise(
  ctx: AudioContext,
  masterGain: number,
  opts: {
    duration: number;
    startOffset?: number;
    filterType?: BiquadFilterType;
    startFreq?: number;
    endFreq?: number;
    q?: number;
    volume?: number;
  },
): void {
  const buffer = getNoiseBuffer(ctx);
  if (!buffer) return;
  const start = ctx.currentTime + (opts.startOffset ?? 0);
  const dur = Math.max(0.02, Math.min(0.55, opts.duration));
  const peak = Math.max(0.0005, masterGain * (opts.volume ?? 0.2));

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType ?? 'bandpass';
  filter.Q.setValueAtTime(opts.q ?? 1.2, start);
  const f0 = Math.max(80, opts.startFreq ?? 1200);
  filter.frequency.setValueAtTime(f0, start);
  if (opts.endFreq !== undefined && opts.endFreq !== f0) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(60, opts.endFreq),
      start + dur,
    );
  }

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  trackAudioOscillator(src, gain);
  src.start(start);
  src.stop(start + dur + 0.02);
}

function scheduleChord(
  ctx: AudioContext,
  masterGain: number,
  notes: number[],
  opts?: {
    type?: OscillatorType;
    step?: number;
    duration?: number;
    volume?: number;
  },
): void {
  const step = opts?.step ?? 0.065;
  const duration = opts?.duration ?? 0.24;
  notes.forEach((freq, i) => {
    scheduleTone(ctx, masterGain, {
      type: opts?.type ?? 'triangle',
      startFreq: freq,
      startOffset: i * step,
      duration,
      volume: opts?.volume ?? 0.2,
    });
  });
}

function synthSfx(
  ctx: AudioContext,
  name: ArcadeSfxName,
  masterGain: number,
  options: ArcadeSfxOptions,
): void {
  const p = options.pitch ?? 0;
  switch (name) {
    case 'move':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 260 + clamp(p, -2, 6) * 18,
        endFreq: 190,
        duration: 0.045,
        volume: 0.14,
      });
      break;
    case 'rotate':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 420,
        endFreq: 680,
        duration: 0.055,
        volume: 0.16,
      });
      break;
    case 'flip':
      scheduleNoise(ctx, masterGain, {
        duration: 0.06,
        filterType: 'bandpass',
        startFreq: 1600,
        endFreq: 700,
        q: 1.8,
        volume: 0.22,
      });
      scheduleTone(ctx, masterGain, {
        type: 'sine',
        startFreq: 520,
        endFreq: 380,
        duration: 0.04,
        volume: 0.08,
      });
      break;
    case 'place':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 210 + clamp(p, 0, 4) * 28,
        endFreq: 95,
        duration: 0.075,
        volume: 0.24,
      });
      scheduleNoise(ctx, masterGain, {
        duration: 0.035,
        filterType: 'lowpass',
        startFreq: 900,
        volume: 0.12,
      });
      break;
    case 'merge': {
      // Pentatonic upward chime scaling with merge tier (0..11)
      const pentatonic = [
        261.6, 293.7, 329.6, 392.0, 440.0, 523.3, 587.3, 659.3, 784.0, 880.0,
        1046.5, 1174.7,
      ];
      const idx = clamp(Math.round(p), 0, pentatonic.length - 1);
      const base = pentatonic[idx];
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: base,
        duration: 0.18,
        volume: 0.24,
      });
      scheduleTone(ctx, masterGain, {
        type: 'sine',
        startFreq: base * 1.5,
        startOffset: 0.025,
        duration: 0.16,
        volume: 0.14,
      });
      break;
    }
    case 'match': {
      const semi = clamp(p, 0, 10);
      const ratio = Math.pow(2, semi / 12);
      scheduleChord(ctx, masterGain, [523.25 * ratio, 659.25 * ratio], {
        type: 'sine',
        step: 0.055,
        duration: 0.2,
        volume: 0.22,
      });
      break;
    }
    case 'miss':
      scheduleTone(ctx, masterGain, {
        type: 'sawtooth',
        startFreq: 210,
        endFreq: 145,
        duration: 0.14,
        volume: 0.11,
      });
      break;
    case 'hit':
      scheduleNoise(ctx, masterGain, {
        duration: 0.065,
        filterType: 'bandpass',
        startFreq: 1400,
        endFreq: 320,
        q: 0.9,
        volume: 0.28,
      });
      scheduleTone(ctx, masterGain, {
        type: 'square',
        startFreq: 190 + clamp(p, 0, 8) * 18,
        endFreq: 75,
        duration: 0.07,
        volume: 0.14,
      });
      break;
    case 'bounce': {
      const ratio = Math.pow(2, clamp(p, 0, 12) / 12);
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 330 * ratio,
        endFreq: 440 * ratio,
        duration: 0.06,
        volume: 0.2,
      });
      break;
    }
    case 'shoot':
      scheduleTone(ctx, masterGain, {
        type: 'square',
        startFreq: 860 + clamp(p, 0, 4) * 90,
        endFreq: 220,
        duration: 0.075,
        volume: 0.11,
      });
      break;
    case 'explode':
      scheduleNoise(ctx, masterGain, {
        duration: 0.28,
        filterType: 'lowpass',
        startFreq: 1200,
        endFreq: 140,
        q: 0.7,
        volume: 0.34,
      });
      scheduleTone(ctx, masterGain, {
        type: 'sawtooth',
        startFreq: 135,
        endFreq: 36,
        duration: 0.24,
        volume: 0.2,
      });
      break;
    case 'pickup':
      scheduleChord(ctx, masterGain, [587.3, 784.0, 1046.5], {
        type: 'sine',
        step: 0.045,
        duration: 0.16,
        volume: 0.2,
      });
      break;
    case 'eat': {
      const boost = Math.pow(2, clamp(p, 0, 8) / 12);
      scheduleTone(ctx, masterGain, {
        type: 'sine',
        startFreq: 360 * boost,
        endFreq: 690 * boost,
        duration: 0.095,
        volume: 0.22,
      });
      break;
    }
    case 'lock':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 155,
        endFreq: 68,
        duration: 0.065,
        volume: 0.2,
      });
      break;
    case 'hardDrop':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 200,
        endFreq: 52,
        duration: 0.11,
        volume: 0.28,
      });
      scheduleNoise(ctx, masterGain, {
        duration: 0.07,
        filterType: 'lowpass',
        startFreq: 650,
        endFreq: 160,
        volume: 0.2,
      });
      break;
    case 'lineClear': {
      const lines = clamp(options.count ?? 1, 1, 4);
      const base = [440, 523.3, 659.3, 784.0];
      scheduleChord(ctx, masterGain, base.slice(0, lines), {
        type: 'triangle',
        step: 0.045,
        duration: 0.2,
        volume: 0.22,
      });
      scheduleNoise(ctx, masterGain, {
        duration: 0.14,
        filterType: 'highpass',
        startFreq: 1400,
        endFreq: 4200,
        volume: 0.08,
      });
      break;
    }
    case 'tetris':
      scheduleChord(ctx, masterGain, [523.3, 659.3, 784.0, 1046.5, 1318.5], {
        type: 'triangle',
        step: 0.048,
        duration: 0.34,
        volume: 0.24,
      });
      scheduleNoise(ctx, masterGain, {
        duration: 0.22,
        filterType: 'bandpass',
        startFreq: 2000,
        endFreq: 5000,
        volume: 0.1,
      });
      break;
    case 'tspin':
      scheduleChord(ctx, masterGain, [587.3, 880, 1174.7, 1396.9], {
        type: 'sine',
        step: 0.04,
        duration: 0.28,
        volume: 0.22,
      });
      break;
    case 'turn':
      scheduleNoise(ctx, masterGain, {
        duration: 0.042,
        filterType: 'bandpass',
        startFreq: 2200,
        endFreq: 900,
        q: 2.2,
        volume: 0.2,
      });
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: 310 + clamp(p, -2, 4) * 20,
        endFreq: 170,
        duration: 0.045,
        volume: 0.14,
      });
      break;
    case 'heat': {
      // p = 0..1 closeness (higher = warmer = brighter sonar ping)
      const closeness = clamp(p, 0, 1);
      const freq = 260 + closeness * 620;
      scheduleTone(ctx, masterGain, {
        type: 'sine',
        startFreq: freq,
        endFreq: freq * (1 + closeness * 0.12),
        duration: 0.14,
        volume: 0.22,
      });
      break;
    }
    case 'levelUp':
      scheduleChord(ctx, masterGain, [440, 554.4, 659.3, 880], {
        type: 'triangle',
        step: 0.07,
        duration: 0.28,
        volume: 0.22,
      });
      break;
    case 'win':
      scheduleChord(ctx, masterGain, [523.3, 659.3, 784.0, 1046.5], {
        type: 'triangle',
        step: 0.085,
        duration: 0.36,
        volume: 0.24,
      });
      break;
    case 'record':
      scheduleChord(ctx, masterGain, [523.3, 659.3, 784.0, 1046.5, 1318.5], {
        type: 'sine',
        step: 0.07,
        duration: 0.42,
        volume: 0.24,
      });
      break;
    case 'lose':
      scheduleChord(ctx, masterGain, [349.2, 311.1, 277.2, 233.1], {
        type: 'triangle',
        step: 0.11,
        duration: 0.32,
        volume: 0.2,
      });
      break;
    case 'error':
      scheduleTone(ctx, masterGain, {
        type: 'sawtooth',
        startFreq: 185,
        endFreq: 150,
        duration: 0.075,
        volume: 0.12,
      });
      scheduleTone(ctx, masterGain, {
        type: 'sawtooth',
        startFreq: 155,
        endFreq: 120,
        startOffset: 0.085,
        duration: 0.09,
        volume: 0.11,
      });
      break;
    case 'tick':
      scheduleTone(ctx, masterGain, {
        type: 'sine',
        startFreq: 760,
        duration: 0.025,
        volume: 0.1,
      });
      break;
    case 'countdown':
      scheduleTone(ctx, masterGain, {
        type: 'triangle',
        startFreq: p > 0 ? 880 : 440,
        duration: p > 0 ? 0.18 : 0.09,
        volume: 0.18,
      });
      break;
  }
}

export function playArcadeSfx(
  name: ArcadeSfxName,
  options: ArcadeSfxOptions = {},
): void {
  if (typeof window === 'undefined') return;
  const sfxVol = getPlayerProfile().audioVolumes.sfx;
  if (sfxVol <= 0) return;

  const now = performance.now();
  const minGap = MIN_GAP_MS[name] ?? 20;
  const prev = lastPlayedAt.get(name) ?? -Infinity;
  if (now - prev < minGap) return;
  lastPlayedAt.set(name, now);
  lastSemanticAt = Date.now();

  const ctx = getAudioContext();
  if (!ctx || ctx.state === 'closed') return;
  try {
    const intensity = clamp(options.intensity ?? 1, 0.2, 2);
    // Keep peak audible and warm without clipping (default sfxVol is 0.8)
    const masterGain = clamp(sfxVol * 0.26 * intensity, 0, 0.6);
    if (masterGain <= 0.001) return;
    synthSfx(ctx, name, masterGain, options);
  } catch {
    // Audio playback failures must never interrupt gameplay.
  }
}

export const arcadeAudio = {
  play: playArcadeSfx,
};
