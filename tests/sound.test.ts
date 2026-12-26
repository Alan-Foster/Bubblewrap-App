import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => void vi.unstubAllGlobals());

it('makes no sound until the page has been tapped', async () => {
  const activation = { hasBeenActive: false };
  let opened = 0;
  let sounds = 0;
  const param = {
    setValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  };
  const node = () => ({
    connect: (next: unknown) => next,
    frequency: param,
    gain: param,
    Q: param,
    start: () => void sounds++,
    stop: () => {},
  });
  class FakeAudio {
    state = 'running';
    currentTime = 0;
    sampleRate = 10;
    constructor() {
      opened++;
    }
    createBuffer = () => ({ getChannelData: () => new Float32Array(10) });
    createBufferSource = node;
    createBiquadFilter = node;
    createGain = node;
    createOscillator = node;
  }
  vi.stubGlobal('navigator', { userActivation: activation });
  vi.stubGlobal('AudioContext', FakeAudio);
  const { openSound, popSound } = await import('../src/client/sound');
  openSound();
  openSound();
  expect([opened, sounds]).toEqual([0, 0]);
  activation.hasBeenActive = true;
  popSound();
  expect([opened, sounds]).toEqual([1, 3]);
});
