import { getAudioContext, trackAudioOscillator } from './speech';
import type { CosmeticMotionPhase } from './cosmeticMedia';

type StopSound = () => void;
const silent: StopSound = () => {};
const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

/** Small reusable noise buffer; no downloads and no continuous rendering loop. */
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    let state = 0x51f15e;
    for (let index = 0; index < samples.length; index++) {
      state = (Math.imul(state, 1664525) + 1013904223) | 0;
      samples[index] = (state >>> 0) / 2147483648 - 1;
    }
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

function soundGraph(volume: number, pan = 0, delay = 0) {
  if (volume <= 0 || navigator.userActivation?.hasBeenActive === false) return null;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return null;
  const sources: AudioScheduledSourceNode[] = [];
  const nodes: AudioNode[] = [];
  const gains: GainNode[] = [];
  const start = ctx.currentTime + delay;
  const panner = pan && ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (panner) {
    panner.pan.value = pan;
    panner.connect(ctx.destination);
    nodes.push(panner);
  }
  let active = 0;
  let stopped = false;
  const connect = (source: AudioScheduledSourceNode, duration: number, level: number, attack: number, filter?: BiquadFilterNode, offset = 0) => {
    const gain = ctx.createGain();
    const now = start + offset;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, level * volume), now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    if (filter) { source.connect(filter); filter.connect(gain); nodes.push(filter); }
    else source.connect(gain);
    gain.connect(panner ?? ctx.destination);
    trackAudioOscillator(source, gain);
    active++;
    source.addEventListener('ended', () => {
      filter?.disconnect();
      if (--active === 0) panner?.disconnect();
    }, { once: true });
    sources.push(source);
    gains.push(gain);
    source.start(now);
    source.stop(now + duration + 0.015);
  };
  return {
    tone(frequency: number, duration: number, level: number, endFrequency = frequency, type: OscillatorType = 'sine', offset = 0, attack = 0.004) {
      const source = ctx.createOscillator();
      source.type = type;
      source.frequency.setValueAtTime(frequency, start + offset);
      source.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + offset + duration);
      connect(source, duration, level, attack, undefined, offset);
    },
    noise(frequency: number, duration: number, level: number, type: BiquadFilterType = 'bandpass', attack = 0.006) {
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = 0.8;
      connect(source, duration, level, attack, filter);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      for (const gain of gains) {
        gain.gain.cancelScheduledValues(ctx.currentTime);
        gain.gain.setValueAtTime(0, ctx.currentTime);
      }
      for (const source of sources) {
        try { source.stop(); } catch { /* Already finished. */ }
      }
      for (const node of nodes) node.disconnect();
    },
  };
}

export function playRiichiTileSound(
  kind: 'draw' | 'discard' | 'call',
  volume: number,
  seat?: number,
): StopSound {
  const pan = seat === 1 ? 0.48 : seat === 3 ? -0.48 : 0;
  const distance = seat === 2 ? 0.69 : pan ? 0.86 : 1;
  // 单机牌桌在落地帧发声。其他调用没有座位参数，保留原来的即时反馈。
  const delay = seat != null && kind === 'discard' ? 0.11 : 0;
  const graph = soundGraph(volume * distance, pan, delay);
  if (!graph) return silent;
  try {
    if (kind === 'draw') {
      graph.noise(1500, 0.09, 0.065, 'highpass');
      graph.tone(560, 0.055, 0.022, 410);
      if (seat != null) graph.tone(1040, 0.052, 0.024, 730, 'triangle', 0.15);
    } else if (kind === 'call') {
      graph.noise(2050, 0.083, 0.08);
      graph.tone(1150, 0.07, 0.046, 610);
      graph.tone(1480, 0.06, 0.038, 890, 'triangle', 0.058);
      graph.tone(880, 0.08, 0.03, 580, 'sine', 0.105);
    } else {
      graph.noise(2400, 0.065, 0.12);
      graph.tone(850, 0.075, 0.06, 390);
      graph.tone(1780, 0.045, 0.025, 1210, 'triangle');
      if (seat != null) {
        graph.tone(290, 0.11, 0.045, 146);
        graph.tone(1180, 0.038, 0.022, 865, 'triangle', 0.041);
      }
    }
    return graph.stop;
  } catch { graph.stop(); return silent; }
}

/** A cue is played only when its painted frame is actually reached. */
export function playCosmeticCue(id: string, phase: CosmeticMotionPhase, volume: number): StopSound {
  const graph = soundGraph(volume);
  if (!graph) return silent;
  try {
    const impact = phase === 'impact';
    const tail = phase === 'settle';
    const duration = impact ? 0.23 : tail ? 0.18 : 0.27;
    const power = impact ? 0.12 : tail ? 0.035 : 0.055;
    if (id.includes('lightning') || id === 'win-aya') {
      graph.noise(impact ? 2900 : 1700, duration, power, 'highpass');
      graph.tone(impact ? 125 : 320, duration, power * 0.5, impact ? 48 : 670, 'triangle');
    } else if (id === 'win-dragon') {
      graph.noise(impact ? 620 : 1100, duration + 0.08, power, 'lowpass', impact ? 0.004 : 0.06);
      graph.tone(impact ? 145 : 95, duration + 0.05, power * 0.7, impact ? 52 : 175);
      if (impact) graph.tone(880, 0.23, 0.035, 660, 'triangle');
    } else if (id.includes('sparks') || id.includes('fireworks')) {
      graph.noise(impact ? 3200 : 2100, duration, power, 'highpass');
      if (impact) graph.tone(110, 0.19, 0.065, 45);
    } else if (id.includes('sakura') || id === 'win-tsubaki') {
      graph.noise(3200, duration, power * 0.5, 'highpass', 0.025);
      graph.tone(impact ? 1318.5 : 987.77, duration, power * 0.22, tail ? 880 : 1480);
    } else if (id === 'win-galaxy' || id === 'win-yoru') {
      graph.tone(impact ? 783.99 : 523.25, duration + 0.05, power * 0.45);
      graph.tone(impact ? 1174.66 : 783.99, duration, power * 0.22);
      graph.noise(2400, duration, power * 0.2, 'highpass', 0.04);
    } else if (id.includes('ink') || id === 'win-mio' || id === 'win-chitose') {
      graph.noise(id === 'win-chitose' ? 1900 : 850, duration, power * 0.65, 'bandpass', 0.035);
      if (impact) graph.tone(id === 'win-mio' ? 620 : 460, 0.17, 0.028, 330);
    } else {
      graph.noise(impact ? 2300 : 1500, duration, power * 0.55);
      graph.tone(impact ? 780 : 400, duration * 0.6, power * 0.4, impact ? 300 : 520, 'triangle');
    }
    return graph.stop;
  } catch { graph.stop(); return silent; }
}

/** Each phrase is finite. Its key and tempo depend only on the public round. */
export function playTablePhrase(
  volume: number,
  tense: boolean,
  finalHand: boolean,
  bar: number,
): StopSound {
  const graph = soundGraph(volume);
  if (!graph) return silent;
  const tones = finalHand
    ? [146.83, 220, 293.66, 349.23, 440, 523.25, 587.33]
    : [164.81, 246.94, 329.63, 369.99, 493.88, 554.37, 659.25];
  const phrase = [
    [2, 4, 3, 1],
    [3, 2, 4, 5],
    [5, 4, 2, 3],
    [4, 3, 1, 2],
  ][bar % 4];
  const beat = tense ? 0.58 : finalHand ? 0.83 : 1.1;
  graph.noise(finalHand ? 640 : 440, 0.94, 0.013, 'lowpass', 0.38);
  graph.tone(tones[0], beat * 4.5, 0.022, tones[0], 'sine', 0, 0.28);
  graph.tone(tones[1], beat * 4, 0.014, tones[1], 'sine', 0.13, 0.38);
  phrase.forEach((note, i) => {
    const hz = tones[note];
    const at = beat * (i + (i === 3 ? 0.45 : 0));
    graph.tone(hz, 1.65, 0.025, hz, 'sine', at, 0.025);
    graph.tone(hz * 2, 0.45, 0.005, hz * 2, 'sine', at, 0.012);
    if (tense) graph.tone(110, 0.34, 0.025, 73.42, 'sine', at + 0.28);
  });
  return graph.stop;
}

export function playScoreCue(
  volume: number,
  leadChange: boolean,
  special: boolean,
): StopSound {
  const graph = soundGraph(volume);
  if (!graph) return silent;
  graph.noise(3200, 0.12, 0.035, 'highpass');
  graph.tone(720, 0.13, 0.036, 435);
  const notes = leadChange
    ? [392, 493.88, 587.33, 783.99]
    : special
      ? [440, 659.25, 880]
      : [493.88, 587.33];
  notes.forEach((hz, i) =>
    graph.tone(hz, 0.55, 0.032, hz, 'sine', 0.23 + i * 0.108, 0.018),
  );
  return graph.stop;
}
