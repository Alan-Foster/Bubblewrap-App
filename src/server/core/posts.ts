import { context, reddit, redis, settings } from '@devvit/web/server';
import type { WrapResponse } from '../../shared/api';
import { UserError } from './errors';
import { once, type Player } from './players';

const week = 7 * 86_400_000;
const postKey = (postId: string): string => `post:${postId}`;
const wrapKey = (userId: string): string => `wrap:${userId}`;
/** Every wrap a member has made, since each has their name in its title. */
const allWrapsKey = (userId: string): string => `wraps:${userId}`;

export const defaultTitle =
  "Something's inside this bubble wrap. Pop it together to find out.";
const fallback =
  'Open this post on new Reddit or in the Reddit app to pop some bubble wrap.';

export function currentPostId(): string {
  const { postId } = context;
  if (!postId) throw new UserError('Open Bubblewrap from a Reddit post.');
  return postId;
}

export async function createCommunityPost(
  title: string
): Promise<{ id: string; url: string }> {
  const post = await reddit.submitCustomPost({
    subredditName: context.subredditName,
    title,
    entry: 'default',
    textFallback: { text: fallback },
  });
  return { id: post.id, url: post.url };
}

/** The member whose personal wrap a post is, or undefined for a community post. */
export async function ownerOf(postId: string): Promise<Player | undefined> {
  const saved = await redis.hGetAll(postKey(postId));
  return saved.ownerId && saved.ownerName
    ? { id: saved.ownerId, name: saved.ownerName }
    : undefined;
}

export async function wrapsAllowed(): Promise<boolean> {
  return (await settings.get<boolean>('allowWraps')) !== false;
}

type SavedWrap = { postId: string; url: string; at: number };

async function savedWrap(userId: string): Promise<SavedWrap | undefined> {
  const saved = await redis.hGetAll(wrapKey(userId));
  return saved.postId && saved.url
    ? { postId: saved.postId, url: saved.url, at: Number(saved.at) }
    : undefined;
}

/** Creates a member's own wrap, or finds the one they already have. */
export async function openWrap(
  player: Player,
  now: number
): Promise<WrapResponse> {
  const current = await savedWrap(player.id);
  if (current && now - current.at < week)
    return { url: current.url, created: false };
  if (!(await wrapsAllowed())) {
    throw new UserError('Personal wraps are turned off in this community.');
  }
  const lock = `${wrapKey(player.id)}:lock`;
  if (!(await once(lock, 30)))
    throw new UserError('Your wrap is already being made.', 409);
  try {
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title: `u/${player.name}'s bubble wrap. Every bubble you pop counts for them too.`,
      entry: 'default',
      textFallback: { text: fallback },
    });
    await Promise.all([
      redis.hSet(postKey(post.id), {
        ownerId: player.id,
        ownerName: player.name,
      }),
      redis.hSet(wrapKey(player.id), {
        postId: post.id,
        url: post.url,
        at: String(now),
      }),
      redis.hSet(allWrapsKey(player.id), { [post.id]: String(now) }),
    ]);
    return { url: post.url, created: true };
  } finally {
    await redis.del(lock);
  }
}

/** Clears what a post stored about its owner. */
export async function forgetPost(postId: string): Promise<void> {
  const owner = await ownerOf(postId);
  if (owner && (await savedWrap(owner.id))?.postId === postId)
    await redis.del(wrapKey(owner.id));
  if (owner) await redis.hDel(allWrapsKey(owner.id), [postId]);
  await redis.del(postKey(postId));
}

/** Deletes every wrap a member made. Their name is in the titles, so the posts have to go. */
export async function forgetOwner(userId: string): Promise<void> {
  let failure: unknown;
  for (const postId of await redis.hKeys(allWrapsKey(userId))) {
    try {
      await deletePost(postId as `t3_${string}`);
      await redis.del(postKey(postId));
      // Taken off one at a time, so another try only has to do what's left.
      await redis.hDel(allWrapsKey(userId), [postId]);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
  await redis.del(wrapKey(userId), allWrapsKey(userId));
}

/** Deletes a post, unless it's already gone. Devvit refuses to delete one twice. */
async function deletePost(postId: `t3_${string}`): Promise<void> {
  const post = await reddit.getPostById(postId).catch((error: unknown) => {
    // Devvit's words for a post that doesn't exist. Anything else may be an outage.
    if (error instanceof Error && error.message.startsWith('no post'))
      return undefined;
    throw error;
  });
  if (post && post.authorName !== '[deleted]') await post.delete();
}
