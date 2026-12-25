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

async function isGone(id: CommentId): Promise<boolean> {
  try {
    return (await reddit.getCommentById(id)).authorName === '[deleted]';
  } catch (error) {
    // Devvit's words for a comment that doesn't exist. Anything else may be an outage.
    return error instanceof Error && error.message === 'not found';
  }
}

/** Replies under the pinned comment, and makes a new one if it has been deleted. */
async function replyInThread(postId: PostId, text: string): Promise<void> {
  const thread = await scoreThread(postId);
  try {
    await reddit.submitComment({ id: thread, text, runAs: 'USER' });
  } catch (error) {
    if (!(await isGone(thread))) throw error;
    // Someone else may have replaced it already.
    if ((await redis.get(threadKey(postId))) === thread)
      await forgetThread(postId);
    await reddit.submitComment({
      id: await scoreThread(postId),
      text,
      runAs: 'USER',
    });
  }
}

/** Comments a player's last Rush score from their own account. Works once per run. */
export async function shareLastRun(player: Player): Promise<void> {
  const saved = await redis.get(lastRunKey(player.id));
  if (!saved) throw new UserError('Finish a Rush first, then share it.');
  const run = JSON.parse(saved) as LastRun;
  await redis.del(lastRunKey(player.id));
  try {
    await replyInThread(
      run.postId as PostId,
      `I scored **${run.score.toLocaleString('en-US')}** in Bubblewrap Rush, with a ${run.bestStreak}-pop combo.`
    );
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
