import { redis } from '@devvit/web/server';
import {
  periodNames,
  type BoardName,
  type PeriodName,
  type RankRow,
  type RanksResponse,
} from '../../shared/api';
import { keepSeconds, periodKey } from './periods';

const rowsShown = 25;
const namesKey = 'names';

export function boardKey(
  board: BoardName,
  period: PeriodName,
  time: number
): string {
  return `board:${board}:${period}:${periodKey(period, time)}`;
}

export async function saveName(userId: string, name: string): Promise<void> {
  await redis.hSet(namesKey, { [userId]: name });
}

export async function namesOf(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const names = await redis.hMGet(namesKey, userIds);
  return userIds.map((_, i) => names[i] ?? 'someone');
}

/** Adds to a player's tallies for today, this week, this month, this year and all time. */
export async function addToBoard(
  board: BoardName,
  userId: string,
  amount: number,
  now: number
): Promise<void> {
  if (amount <= 0) return;
  await Promise.all(
    periodNames.map(async (period) => {
      const key = boardKey(board, period, now);
      await redis.zIncrBy(key, userId, amount);
      const keep = keepSeconds[period];
      if (keep) await redis.expire(key, keep);
    })
  );
}

/** Keeps a player's best score for each period. */
export async function bestOnBoard(
  board: BoardName,
  userId: string,
  score: number,
  now: number
): Promise<void> {
  await Promise.all(
    periodNames.map(async (period) => {
      const key = boardKey(board, period, now);
      const before = await redis.zScore(key, userId);
      if (before !== undefined && before >= score) return;
      await redis.zAdd(key, { member: userId, score });
      const keep = keepSeconds[period];
      if (keep) await redis.expire(key, keep);
    })
  );
}

/** A player's place, where 1 is the top. */
export async function placeOn(
  key: string,
  userId: string
): Promise<number | undefined> {
  const [fromBottom, size] = await Promise.all([
    redis.zRank(key, userId),
    redis.zCard(key),
  ]);
  return fromBottom === undefined ? undefined : size - fromBottom;
}

export async function readBoard(
  board: BoardName,
  period: PeriodName,
  userId: string | undefined,
  now: number
): Promise<RanksResponse> {
  const key = boardKey(board, period, now);
  const top = await redis.zRange(key, 0, rowsShown - 1, {
    by: 'rank',
    reverse: true,
  });
  const names = await namesOf(top.map(({ member }) => member));
  const rows = top.map(({ score }, i): RankRow => ({
    rank: i + 1,
    name: names[i] ?? 'someone',
    score,
  }));
  if (!userId) return { rows };
  const shown = top.findIndex(({ member }) => member === userId);
  if (shown >= 0) {
    const me = rows[shown];
    return me ? { rows, me } : { rows };
  }
  const [score, rank, [name = 'someone']] = await Promise.all([
    redis.zScore(key, userId),
    placeOn(key, userId),
    namesOf([userId]),
  ]);
  return score === undefined || rank === undefined
    ? { rows }
    : { rows, me: { rank, name, score } };
}

/** Removes a player from every board that still exists. */
export async function removeFromBoards(
  userId: string,
  now: number
): Promise<void> {
  const day = 86_400_000;
  // Tallies outlive their period for a while, so look back as far as each is kept.
  const times: Record<PeriodName, number[]> = {
    day: [0, 1, 2, 3].map((n) => now - n * day),
    week: [0, 1, 2, 3].map((n) => now - n * 7 * day),
    month: [0, 28, 56, 84].map((n) => now - n * day),
    year: [0, 365, 730].map((n) => now - n * day),
    all: [now],
  };
  const keys = new Set<string>();
  for (const board of ['pops', 'rush', 'wraps'] as const) {
    for (const period of periodNames) {
      for (const time of times[period]) keys.add(boardKey(board, period, time));
    }
  }
  await Promise.all([...keys].map((key) => redis.zRem(key, [userId])));
  await redis.hDel(namesKey, [userId]);
}
