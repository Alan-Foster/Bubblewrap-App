import type { Me } from '../shared/api';

/** What every tab can see and do. */
export type ScreenContext = {
  readonly me: Me | undefined;
  setMe(me: Me): void;
  /** Hides the tabs during a run, so a stray thumb can't end it. */
  setPlaying(playing: boolean): void;
};

export type Screen = {
  root: HTMLElement;
  /** Called when the player's details arrive or change. */
  refresh?: () => void;
  destroy(): void;
};
