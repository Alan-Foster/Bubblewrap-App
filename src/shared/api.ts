import type { ItemId } from './items';
import type { FilmId, Stats } from './progress';
import type { Tap } from './rush';

export type Me = {
  name: string;
  film: FilmId;
  stats: Stats;
  /** Bubbles popped today, towards the daily limit. */
  today: number;
};

export type ParcelState = {
  postId: string;
  n: number;
  /** Bubbles already popped. */
  popped: number[];
  /** Bubbles ever popped in this community. */
  total: number;
  here: number;
  /** Whose personal wrap this is. Missing for community posts. */
  owner?: string;
  guess?: { pick: ItemId; right: boolean };
};

export type HomeResponse = { parcel: ParcelState; me?: Me; canWrap: boolean };

export type PopRequest = { n: number; bubbles: number[] };
export type PopResponse = {
  /** Set when the sheet has moved on, or this browser has fallen behind. */
  parcel?: ParcelState;
  claimed: number[];
  me: Me;
  limit: boolean;
};

export type GuessRequest = { n: number; pick: ItemId };
export type GuessResponse = {
  right: boolean;
  answer: ItemId;
  xp: number;
  me: Me;
};

export type HereResponse = { n: number; poppedCount: number; here: number };

/** Sent to everyone looking at the same post. */
export type ParcelMessage =
  | {
      t: 'pop';
      n: number;
      bubbles: number[];
      by: string;
      film: FilmId;
      total: number;
      poppedCount: number;
    }
  | { t: 'next'; n: number; by: string; mvp: string; mvpPops: number }
  | { t: 'guess'; n: number; by: string };

export type RushStart = { id: string; seed: string };
export type RushFinishRequest = { id: string; taps: Tap[] };
export type RushResult = {
  score: number;
  pops: number;
  bestStreak: number;
  sheets: number;
  xp: number;
  best: boolean;
  /** Place on today's board. */
  rank?: number;
  me: Me;
};

export type Racer = {
  name: string;
  film: FilmId;
  score: number;
  done: boolean;
};
/** A run someone finished earlier on the same sheets. */
export type Ghost = {
  name: string;
  film: FilmId;
  score: number;
  curve: number[];
};
export type RaceRoom = {
  id: string;
  seed: string;
  /** Milliseconds until the start, measured by the server. */
  startsIn: number;
  racers: Racer[];
  ghosts: Ghost[];
};
export type RaceMessage =
  | { t: 'join'; racers: Racer[] }
  | { t: 'score'; by: string; film: FilmId; score: number; done: boolean }
  | { t: 'settled'; standings: Racer[] };
export type RaceFinishRequest = { id: string; taps: Tap[] };
export type RaceFinishResponse = { score: number; pops: number };
export type RaceSettled = { standings: Racer[]; xp: number; me: Me };

export const boardNames = ['pops', 'rush', 'wraps'] as const;
export type BoardName = (typeof boardNames)[number];
export const periodNames = ['day', 'week', 'month', 'year', 'all'] as const;
export type PeriodName = (typeof periodNames)[number];
export type RankRow = { rank: number; name: string; score: number };
export type RanksResponse = { rows: RankRow[]; me?: RankRow };

export type WrapResponse = { url: string; created: boolean };
export type ErrorResponse = { error: string };

/** Realtime channel names allow only letters, numbers and underscores. */
export const parcelChannel = (postId: string): string => `parcel_${postId}`;
export const raceChannel = (id: string): string => `race_${id}`;

export const raceRules = {
  lobbyMs: 10_000,
  /** Nobody can join this close to the start. */
  closeMs: 1_500,
  maxRacers: 8,
  /** How long to wait for slow connections after the finish. */
  graceMs: 4_000,
} as const;
