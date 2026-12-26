/** Every sound is made on the spot, so there is nothing to download. */
let audio: AudioContext | undefined;
let noise: AudioBuffer | undefined;
const mutedKey = 'bubblewrap:muted';

function readMuted(): boolean {
  try {
    return localStorage.getItem(mutedKey) === '1';
  } catch {
    return false;
  }
}
let muted = readMuted();
export const isMuted = (): boolean => muted;

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem(mutedKey, value ? '1' : '0');
  } catch {
    // Storage can be blocked. The choice then lasts until the page closes.
  }
}

/**
 * Browsers only allow sound after a tap. Anything made before then would wait and play all at
 * once at the first tap, so it's skipped.
 */
function open(): AudioContext | undefined {
  if (muted || navigator.userActivation?.hasBeenActive === false)
    return undefined;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    if (!noise) {
      noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return audio;
  } catch {
    return undefined;
  }
}

function hiss(
  at: number,
  length: number,
  pitch: number,
  narrow: number,
  volume: number
): void {
  if (!audio || !noise) return;
  const source = audio.createBufferSource();
  source.buffer = noise;
  const filter = audio.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = pitch;
  filter.Q.value = narrow;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  source.connect(filter).connect(gain).connect(audio.destination);
  source.start(at, Math.random() * 0.5, length + 0.02);
}

function tone(
  at: number,
  length: number,
  from: number,
  to: number,
  volume: number,
  type: OscillatorType = 'sine'
): void {
  if (!audio) return;
  const source = audio.createOscillator();
  source.type = type;
  source.frequency.setValueAtTime(from, at);
  source.frequency.exponentialRampToValueAtTime(to, at + length);
  const gain = audio.createGain();
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  source.connect(gain).connect(audio.destination);
  source.start(at);
  source.stop(at + length + 0.02);
}

/** A sharp crack over a small thump. Every one is slightly different, like the real thing. */
export function popSound(lift = 0, delay = 0): void {
  const context = open();
  if (!context) return;
  const at = context.currentTime + delay;
  const size = 0.85 + Math.random() * 0.35;
  hiss(at, 0.035, 2300 * size * (1 + lift * 0.12), 0.8, 0.9);
  hiss(at + 0.004, 0.06, 900 * size, 1.4, 0.35);
  tone(at, 0.07, 420 * size * (1 + lift * 0.1), 95, 0.5);
}

export function specialSound(): void {
  const context = open();
  if (!context) return;
  tone(context.currentTime + 0.02, 0.22, 1320, 1330, 0.14);
  tone(context.currentTime + 0.09, 0.3, 1980, 1990, 0.12);
}

export function tapeSound(): void {
  const context = open();
  if (!context) return;
  hiss(context.currentTime, 0.16, 520, 2, 0.6);
  tone(context.currentTime, 0.18, 150, 70, 0.4, 'square');
}

export function tickSound(last = false): void {
  const context = open();
  if (!context) return;
  tone(
    context.currentTime,
    last ? 0.35 : 0.09,
    last ? 990 : 660,
    last ? 985 : 655,
    0.2
  );
}

/** Packing tape pulled off in one go, then three rising notes. */
export function openSound(): void {
  const context = open();
  if (!context) return;
  const at = context.currentTime;
  for (let i = 0; i < 14; i++)
    hiss(at + i * 0.028, 0.04, 1500 + i * 190, 1.5, 0.35);
  [523, 659, 784].forEach((pitch, i) => {
    tone(at + 0.42 + i * 0.1, 0.4, pitch, pitch * 1.002, 0.16, 'triangle');
  });
}

export function buzz(ms: number): void {
  if (muted || !navigator.userActivation?.hasBeenActive) return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Not every phone allows it.
  }
}
