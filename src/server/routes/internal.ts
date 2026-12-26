import { redis, settings } from '@devvit/web/server';
import type {
  OnPostDeleteRequest,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared';
import { Hono } from 'hono';
import { UserError } from '../core/errors';
import { forgetDeletedAccounts } from '../core/forget';
import { forgetParcel, importOldCounts } from '../core/parcel';
import { once } from '../core/players';
import { createCommunityPost, defaultTitle, forgetPost } from '../core/posts';
import { dayOf } from '../core/periods';
import { forgetOldGhosts } from '../core/race';
import { forgetThread } from '../core/share';

/** Endpoints Reddit calls for menu items, forms, triggers and scheduled jobs. */
export const internal = new Hono();

internal.onError((error, c) => {
  if (error instanceof UserError)
    return c.json<UiResponse>({ showToast: error.message });
  console.error(`${c.req.path} failed: ${error.stack ?? String(error)}`);
  // Reddit shows this to moderators. Triggers and jobs ignore it but still see the failure.
  return c.json<UiResponse>(
    { showToast: 'Something went wrong. Try again.' },
    500
  );
});

internal.post('/menu/create-post', (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'createPostForm',
      form: {
        title: 'Add a Bubblewrap post',
        description: 'Everyone in the community pops the same sheet together.',
        fields: [
          {
            type: 'string',
            name: 'title',
            label: 'Post title',
            defaultValue: defaultTitle,
            required: true,
          },
        ],
        acceptLabel: 'Create post',
      },
    },
  })
);

internal.post('/form/create-post', async (c) => {
  const { title } = await c.req.json<{ title?: string }>();
  const trimmed = title?.trim() ?? '';
  if (!trimmed || trimmed.length > 300) {
    throw new UserError('Enter a title of up to 300 characters.');
  }
  const { url } = await createCommunityPost(trimmed);
  return c.json<UiResponse>({
    showToast: { text: 'Bubblewrap post created', appearance: 'success' },
    navigateTo: url,
  });
});

internal.post('/trigger/post-delete', async (c) => {
  const { postId } = await c.req.json<OnPostDeleteRequest>();
  if (postId) {
    await Promise.all([
      forgetParcel(postId),
      forgetPost(postId),
      forgetThread(postId),
    ]);
  }
  return c.json<TriggerResponse>({});
});

internal.post('/trigger/app-upgrade', async (c) => {
  await importOldCounts();
  return c.json<TriggerResponse>({});
});

const autoPostTries = 3;

/** Runs every hour from 14:00 UTC, so a post that failed gets another try the same day. */
internal.post('/scheduler/auto-post', async (c) => {
  // A select setting arrives as a list with one choice in it.
  const saved = await settings.get<string | string[]>('autoPost');
  const often = Array.isArray(saved) ? saved[0] : saved;
  const now = Date.now();
  const due =
    often === 'daily' ||
    (often === 'weekly' && new Date(now).getUTCDay() === 1);
  const key = `auto-post:${dayOf(now)}`;
  if (due && (await once(key, 2 * 86_400))) {
    try {
      await createCommunityPost(defaultTitle);
    } catch (error) {
      const failures = await redis.incrBy(`${key}:failed`, 1);
      await redis.expire(`${key}:failed`, 2 * 86_400);
      if (failures < autoPostTries) await redis.del(key);
      throw error;
    }
  }
  return c.json({});
});

internal.post('/scheduler/forget-deleted', async (c) => {
  const now = Date.now();
  const forgotten = await forgetDeletedAccounts(now);
  if (forgotten > 0)
    console.log(`Removed saved data for ${forgotten} deleted accounts`);
  await forgetOldGhosts(now);
  return c.json({});
});
