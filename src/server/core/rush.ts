import { randomUUID } from 'node:crypto';
import { redis } from '@devvit/web/server';
import type { RushResult, RushStart } from '../../shared/api';
import { rushXp } from '../../shared/progress';
import { replay, rushRules, type Replay, type Tap } from '../../shared/rush';
import { boardKey, placeOn } from './boards';
import { UserError } from './errors';
import {
  award,
  loadMe,
  saveRush,
  throttle,
  withinLimit,
  type Player,
} from './players';

const runKey = (id: string): string => `run:${id}`;
/** Allows for the countdown before a run and a slow connection after it. */
const slackMs = 60_000;
/** How far a browser's clock may run ahead of ours. */
const driftMs = 750;

export type LastRun = { postId: string; score: number; bestStreak: number };
export const lastRunKey = (userId: string): string => `last:${userId}`;

export async function startRush(
  player: Player,
  now: number
): Promise<RushStart> {
  await throttle('rush', player.id, 1, 20, 60, now);
  const id = randomUUID();
  const seed = randomUUID();
  await redis.hSet(runKey(id), { userId: player.id, seed, at: String(now) });
  await redis.expire(runKey(id), (rushRules.maxMs + slackMs) / 1000);
  return { id, seed };
}

/** Plays a finished run again and rejects it if it can't have happened. */
export function check(
  seed: string,
  clocks: boolean,
  taps: Tap[],
  elapsed: number
): Replay {
  const run = replay(seed, clocks, taps);
  if (!run || run.lastTap > elapsed + driftMs) {
    throw new UserError("This run couldn't be checked, so it wasn't saved.");
  }
  return run;
}

export async function finishRush(
  player: Player,
  postId: string,
  id: string,
  taps: Tap[],
  now: number
): Promise<RushResult> {
  const saved = await redis.hGetAll(runKey(id));
  if (saved.userId !== player.id || !saved.seed) {
    throw new UserError(
      'This run took too long to arrive, so it was not saved.'
    );
  }
  if (!(await redis.hSetNX(runKey(id), 'finished', '1'))) {
    // The first reply may have been lost on the way, so give it again.
    if (saved.result) return JSON.parse(saved.result) as RushResult;
    throw new UserError('This run is already being saved.', 409);
  }
  const run = check(saved.seed, true, taps, now - Number(saved.at));
  const xp = rushXp(run.score);
  const [best, pops] = await Promise.all([
    saveRush(player.id, run.score, now),
    withinLimit(player.id, run.pops, now),
  ]);
  const last: LastRun = {
    postId,
    score: run.score,
    bestStreak: run.bestStreak,
  };
  await Promise.all([
    award(player.id, { rushRuns: 1, xp, pops }, now),
    redis.set(lastRunKey(player.id), JSON.stringify(last), {
      expiration: new Date(now + 3_600_000),
    }),
  ]);
  const [rank, me] = await Promise.all([
    placeOn(boardKey('rush', 'day', now), player.id),
    loadMe(player, now),
  ]);
  const result: RushResult = {
    score: run.score,
    pops: run.pops,
    bestStreak: run.bestStreak,
    sheets: run.sheets,
    xp,
    best,
    ...(rank === undefined ? {} : { rank }),
    me,
  };
  await redis.hSet(runKey(id), { result: JSON.stringify(result) });
  return result;
}
