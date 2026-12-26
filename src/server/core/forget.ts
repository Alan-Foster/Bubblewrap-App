import { reddit, redis } from '@devvit/web/server';
import { removeFromBoards } from './boards';
import { forgetStats, isKnown, missingKey, playersKey } from './players';
import { forgetOwner } from './posts';
import { forgetGhosts } from './race';

const dayMs = 86_400_000;
const recheckMs = 7 * dayMs;
const graceMs = 14 * dayMs;
/** The job runs every ten minutes, so this gets through everyone in about three and a half days. */
const runsPerPass = 500;
const smallestBatch = 20;
const atOnce = 10;

/** Removes everything saved about a player. */
export async function forgetPlayer(userId: string, now: number): Promise<void> {
  await forgetOwner(userId);
  await Promise.all([
    removeFromBoards(userId, now),
    forgetGhosts(userId),
    forgetStats(userId, now),
  ]);
}

/**
 * Checks the players nobody has seen for longest, and forgets those whose account is gone.
 * Reddit gives the same answer for a suspended account as for a deleted one, so an account
 * has to stay missing for two weeks. That still finishes within the 30 days Reddit asks for.
 */
export async function forgetDeletedAccounts(now: number): Promise<number> {
  const players = await redis.zCard(playersKey);
  const batch = Math.max(smallestBatch, Math.ceil(players / runsPerPass));
  const oldest = await redis.zRange(playersKey, 0, batch - 1, { by: 'rank' });
  const due = oldest.filter(({ score }) => score <= now - recheckMs);
  let forgotten = 0;
  for (let i = 0; i < due.length; i += atOnce) {
    const gone = await Promise.all(
      due.slice(i, i + atOnce).map(({ member }) => forgetIfGone(member, now))
    );
    forgotten += gone.filter(Boolean).length;
  }
  return forgotten;
}

async function forgetIfGone(userId: string, now: number): Promise<boolean> {
  // The oldest go first, so everyone checked moves to the back of the line.
  const checked = async (at: number): Promise<void> => {
    await redis.zAdd(playersKey, { member: userId, score: at });
  };
  try {
    if (await reddit.getUserById(userId as `t2_${string}`)) {
      await redis.hDel(missingKey, [userId]);
      // They may have erased their own data in the meantime.
      if (await isKnown(userId)) await checked(now);
      return false;
    }
    await redis.hSetNX(missingKey, userId, String(now));
    const since = Number((await redis.hGet(missingKey, userId)) ?? now);
    if (now - since < graceMs) {
      await checked(now);
      return false;
    }
    await forgetPlayer(userId, now);
    return true;
  } catch (error) {
    // One failure mustn't hold up everyone after them. Try this player again tomorrow.
    console.error(`Couldn't check an account: ${String(error)}`);
    await checked(now - recheckMs + dayMs);
    return false;
  }
}
