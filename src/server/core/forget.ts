import { reddit, redis } from '@devvit/web/server';
import { removeFromBoards } from './boards';
import { forgetStats, playersKey } from './players';
import { forgetOwner } from './posts';
import { forgetGhosts } from './race';

const cursorKey = 'forget:cursor';
const batch = 40;

/** Removes everything saved about a player. */
export async function forgetPlayer(userId: string, now: number): Promise<void> {
  await forgetOwner(userId);
  await Promise.all([
    removeFromBoards(userId, now),
    forgetGhosts(userId),
    forgetStats(userId, now),
  ]);
}

/** Works through the players a few at a time and forgets any whose account is gone. */
export async function forgetDeletedAccounts(now: number): Promise<number> {
  const start = Number((await redis.get(cursorKey)) ?? 0);
  const players = await redis.zRange(playersKey, start, start + batch - 1, {
    by: 'rank',
  });
  let forgotten = 0;
  for (const { member } of players) {
    // A failed lookup throws and ends this batch, so an outage never erases anyone.
    const user = await reddit.getUserById(member as `t2_${string}`);
    if (user) continue;
    await forgetPlayer(member, now);
    forgotten++;
  }
  const next = players.length < batch ? 0 : start + batch - forgotten;
  await redis.set(cursorKey, String(next));
  return forgotten;
}
