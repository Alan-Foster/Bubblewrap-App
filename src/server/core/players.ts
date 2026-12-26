import { context, redis } from '@devvit/web/server';
import type { Me } from '../../shared/api';
import {
  dailyPopLimit,
  isFilmId,
  noStats,
  type FilmId,
  type Stats,
} from '../../shared/progress';
import { addToBoard, bestOnBoard, boardKey, saveName } from './boards';
import { UserError } from './errors';
import { dayOf } from './periods';

export type Player = { id: string; name: string };

const day = 86_400_000;
/** Every player, with when their account was last known to exist. */
export const playersKey = 'players';
/** When a player's account was first found missing. */
export const missingKey = 'missing';
const statsKey = (userId: string): string => `player:${userId}`;

export function currentPlayer(): Player | undefined {
  const { userId, username } = context;
  return userId && username ? { id: userId, name: username } : undefined;
}

export function requirePlayer(): Player {
  const player = currentPlayer();
  if (!player)
    throw new UserError('Log in to Reddit to play with everyone.', 401);
  return player;
}

function readStats(saved: Record<string, string>): Stats {
  const stats = { ...noStats };
  for (const name of Object.keys(noStats) as (keyof Stats)[]) {
    const value = Number(saved[name]);
    if (Number.isFinite(value)) stats[name] = value;
  }
  return stats;
}

export async function filmOf(userId: string): Promise<FilmId> {
  const film = await redis.hGet(statsKey(userId), 'film');
  return isFilmId(film) ? film : 'clear';
}

export async function setFilm(userId: string, film: FilmId): Promise<void> {
  await redis.hSet(statsKey(userId), { film });
}

export async function poppedToday(
  userId: string,
  now: number
): Promise<number> {
  return (await redis.zScore(boardKey('pops', 'day', now), userId)) ?? 0;
}

export async function loadMe(player: Player, now: number): Promise<Me> {
  const [saved, today] = await Promise.all([
    redis.hGetAll(statsKey(player.id)),
    poppedToday(player.id, now),
  ]);
  const stats = readStats(saved);
  // The streak is over if yesterday was missed.
  if (saved.lastDay !== dayOf(now) && saved.lastDay !== dayOf(now - day))
    stats.streak = 0;
  return {
    name: player.name,
    film: isFilmId(saved.film) ? saved.film : 'clear',
    stats,
    today,
  };
}

/** Remembers a player's name so boards can show it. */
export async function meet(player: Player, now: number): Promise<void> {
  await Promise.all([
    saveName(player.id, player.name),
    redis.zAdd(playersKey, { member: player.id, score: now }),
    redis.hDel(missingKey, [player.id]),
  ]);
}

/** False once a player's data has been erased. */
export async function isKnown(userId: string): Promise<boolean> {
  return (await redis.zScore(playersKey, userId)) !== undefined;
}

/**
 * Starts saving a player's details the first time they play. Just looking at a post saves
 * nothing, so erased data stays erased until they play again.
 */
export async function meetIfNew(player: Player, now: number): Promise<void> {
  if (!(await isKnown(player.id))) await meet(player, now);
}

export type Earned = {
  pops?: number;
  xp?: number;
  guesses?: number;
  mvps?: number;
  raceWins?: number;
  rushRuns?: number;
};

/** Adds to a player's totals. Pops also count on the boards and towards the daily streak. */
export async function award(
  userId: string,
  earned: Earned,
  now: number
): Promise<void> {
  const key = statsKey(userId);
  const gains = Object.entries(earned).filter(([, amount]) => amount > 0);
  await Promise.all(
    gains.map(([name, amount]) => redis.hIncrBy(key, name, Math.round(amount)))
  );
  if (!earned.pops) return;
  await Promise.all([
    addToBoard('pops', userId, earned.pops, now),
    keepStreak(userId, now),
  ]);
}

async function keepStreak(userId: string, now: number): Promise<void> {
  const key = statsKey(userId);
  const today = dayOf(now);
  if ((await redis.hGet(key, 'lastDay')) === today) return;
  // Of several pops arriving at once, only the first of the day may count.
  if (!(await once(`streak:${userId}:${today}`, 2 * 86_400))) return;
  const saved = await redis.hGetAll(key);
  const streak =
    saved.lastDay === dayOf(now - day) ? Number(saved.streak ?? 0) + 1 : 1;
  await redis.hSet(key, {
    lastDay: today,
    streak: String(streak),
    bestStreak: String(Math.max(streak, Number(saved.bestStreak ?? 0))),
  });
}

/** Limits pops to what's left of today's allowance. */
export async function withinLimit(
  userId: string,
  pops: number,
  now: number
): Promise<number> {
  return Math.max(
    0,
    Math.min(pops, dailyPopLimit - (await poppedToday(userId, now)))
  );
}

/** Saves a Rush score. Returns whether it beat the player's own best. */
export async function saveRush(
  userId: string,
  score: number,
  now: number
): Promise<boolean> {
  const key = statsKey(userId);
  const best = Number((await redis.hGet(key, 'rushBest')) ?? 0);
  if (score > 0) await bestOnBoard('rush', userId, score, now);
  if (score <= best) return false;
  await redis.hSet(key, { rushBest: String(score) });
  return true;
}

export async function forgetStats(userId: string, now: number): Promise<void> {
  await redis.del(
    statsKey(userId),
    `last:${userId}`,
    `streak:${userId}:${dayOf(now)}`
  );
  await Promise.all([
    redis.zRem(playersKey, [userId]),
    redis.hDel(missingKey, [userId]),
  ]);
}

/** True for only the first caller until the key expires. */
export async function once(key: string, seconds: number): Promise<boolean> {
  const calls = await redis.incrBy(key, 1);
  if (calls === 1) await redis.expire(key, seconds);
  return calls === 1;
}

/** Allows an action a set number of times in a window. */
export async function throttle(
  name: string,
  userId: string,
  cost: number,
  most: number,
  seconds: number,
  now: number
): Promise<void> {
  const key = `throttle:${name}:${userId}:${Math.floor(now / (seconds * 1000))}`;
  const used = await redis.incrBy(key, cost);
  await redis.expire(key, seconds * 2);
  if (used > most)
    throw new UserError('Slow down a little and try again.', 429);
}
