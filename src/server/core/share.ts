import { reddit, redis } from '@devvit/web/server';
import { UserError } from './errors';
import type { Player } from './players';
import { lastRunKey, type LastRun } from './rush';

type CommentId = `t1_${string}`;
type PostId = `t3_${string}`;
const threadKey = (postId: string): string => `scores:${postId}`;

/** Reddit asks that shared scores reply to one pinned comment, not fill up the post. */
async function scoreThread(postId: PostId): Promise<CommentId> {
  const saved = await redis.get(threadKey(postId));
  if (saved) return saved as CommentId;
  const comment = await reddit.submitComment({
    id: postId,
    text: 'Rush scores go here. Tap **Rush** on the post to set one.',
    runAs: 'APP',
  });
  await redis.set(threadKey(postId), comment.id);
  try {
    await comment.distinguish(true);
  } catch (error) {
    console.error(`Couldn't pin the score thread: ${String(error)}`);
  }
  return comment.id;
}

/** Comments a player's last Rush score from their own account. Works once per run. */
export async function shareLastRun(player: Player): Promise<void> {
  const saved = await redis.get(lastRunKey(player.id));
  if (!saved) throw new UserError('Finish a Rush first, then share it.');
  const run = JSON.parse(saved) as LastRun;
  await redis.del(lastRunKey(player.id));
  try {
    await reddit.submitComment({
      id: await scoreThread(run.postId as PostId),
      text: `I scored **${run.score.toLocaleString('en-US')}** in Bubblewrap Rush, with a ${run.bestStreak}-pop combo.`,
      runAs: 'USER',
    });
  } catch (error) {
    await redis.set(lastRunKey(player.id), saved, {
      expiration: new Date(Date.now() + 3_600_000),
    });
    throw error;
  }
}

export async function forgetThread(postId: string): Promise<void> {
  await redis.del(threadKey(postId));
}
