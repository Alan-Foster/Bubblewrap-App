import { Kind } from './board';

/** Stops bots from farming the leaderboards. */
export const dailyPopLimit = 5000;

export const xpFor: Record<Kind, number> = {
  [Kind.plain]: 1,
  [Kind.gold]: 5,
  [Kind.pocket]: 1,
  [Kind.soap]: 25,
  [Kind.tape]: 0,
  [Kind.clock]: 1,
};

/** Popping the most bubbles on a parcel. */
export const mvpXp = 30;

/** Guessing early is worth more. `left` is the share of bubbles still up, from 0 to 1. */
export function guessXp(left: number): number {
  return 20 + Math.round(80 * Math.max(0, Math.min(1, left)));
}

export function rushXp(score: number): number {
  return Math.round(score / 200);
}

export function levelFor(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
}

export function xpForLevel(level: number): number {
  return 50 * (level - 1) ** 2;
}

export type Stats = {
  xp: number;
  pops: number;
  streak: number;
  bestStreak: number;
  guesses: number;
  mvps: number;
  rushBest: number;
  rushRuns: number;
  raceWins: number;
};

export const noStats: Stats = {
  xp: 0,
  pops: 0,
  streak: 0,
  bestStreak: 0,
  guesses: 0,
  mvps: 0,
  rushBest: 0,
  rushRuns: 0,
  raceWins: 0,
};

/** Films a player can wrap their own sheets in. Others see their pops in this colour. */
export const films = {
  clear: { name: 'Clear', level: 1, colour: '#b9d5fb' },
  pink: { name: 'Anti-static', level: 3, colour: '#ff9fc4' },
  green: { name: 'Biodegradable', level: 6, colour: '#9bdc8d' },
  smoke: { name: 'Blackout', level: 10, colour: '#8b90a8' },
  foil: { name: 'Gold foil', level: 15, colour: '#f3c64e' },
  soap: { name: 'Soap film', level: 20, colour: '#c3a6ff' },
} as const;
export type FilmId = keyof typeof films;
export const filmIds = Object.keys(films) as FilmId[];

export function isFilmId(value: unknown): value is FilmId {
  return typeof value === 'string' && Object.hasOwn(films, value);
}

export type Badge = { name: string; how: string; goal: number; have: number };

export function badges(s: Stats): Badge[] {
  return [
    { name: 'First pop', how: 'Pop a bubble', goal: 1, have: s.pops },
    { name: 'Handful', how: 'Pop 100 bubbles', goal: 100, have: s.pops },
    { name: 'Whole roll', how: 'Pop 1,000 bubbles', goal: 1000, have: s.pops },
    {
      name: 'Warehouse',
      how: 'Pop 10,000 bubbles',
      goal: 10_000,
      have: s.pops,
    },
    { name: 'X-ray', how: "Guess what's inside", goal: 1, have: s.guesses },
    {
      name: 'Customs officer',
      how: 'Guess 10 parcels',
      goal: 10,
      have: s.guesses,
    },
    {
      name: 'Heavy lifter',
      how: 'Pop the most on a parcel',
      goal: 1,
      have: s.mvps,
    },
    {
      name: 'Express',
      how: 'Score 10,000 in Rush',
      goal: 10_000,
      have: s.rushBest,
    },
    {
      name: 'Overnight',
      how: 'Score 20,000 in Rush',
      goal: 20_000,
      have: s.rushBest,
    },
    { name: 'Photo finish', how: 'Win a live race', goal: 1, have: s.raceWins },
    {
      name: 'Depot champion',
      how: 'Win 10 live races',
      goal: 10,
      have: s.raceWins,
    },
    {
      name: 'Regular',
      how: 'Pop 7 days in a row',
      goal: 7,
      have: s.bestStreak,
    },
  ];
}
