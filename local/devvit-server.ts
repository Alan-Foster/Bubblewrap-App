/** Stands in for `@devvit/web/server` in the tests and in `npm run local`. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { LocalRedis } from './redis';

type LocalContext = {
  userId: string | undefined;
  username: string | undefined;
  postId: string | undefined;
  subredditName: string;
  appName: string;
};

/** Vite loads this file again after an edit, and both copies must share what's saved here. */
const shared = globalThis as { bubblewrapLocal?: Map<string, unknown> };
function keep<T>(name: string, make: () => T): T {
  const saved = (shared.bubblewrapLocal ??= new Map<string, unknown>());
  if (!saved.has(name)) saved.set(name, make());
  return saved.get(name) as T;
}

const store = keep('store', () => new AsyncLocalStorage<LocalContext>());
export const context: LocalContext = new Proxy({} as LocalContext, {
  get: (_target, name) => store.getStore()?.[name as keyof LocalContext],
});

/** Runs code as if a logged-in player, or nobody, had opened a post. */
export function actAs<T>(
  name: string | undefined,
  postId: string,
  run: () => T
): T {
  return store.run(
    {
      userId: name ? `t2_${name}` : undefined,
      username: name,
      postId,
      subredditName: 'local',
      appName: 'bubblewrap-app',
    },
    run
  );
}

export const redis = keep('redis', () => new LocalRedis());

type Listener = (channel: string, message: unknown) => void;
export const listeners = keep('listeners', () => new Set<Listener>());
export const realtime = {
  async send(channel: string, message: unknown): Promise<void> {
    if (!/^\w+$/.test(channel)) throw new Error(`Invalid channel: ${channel}`);
    for (const listener of listeners)
      listener(channel, structuredClone(message));
  },
};

export const settingValues: Record<string, unknown> = {};
export const settings = {
  async get(name: string): Promise<unknown> {
    return settingValues[name];
  },
};

export const comments: {
  id: string;
  on: string;
  text: string;
  runAs: string;
  deleted: boolean;
}[] = [];
type LocalPost = { id: string; title: string; deleted: boolean };
export const posts = keep('posts', (): LocalPost[] => []);
export const deletedAccounts = new Set<string>();
export const reddit = {
  async submitCustomPost({ title }: { title: string }) {
    const post = { id: `t3_local${posts.length + 1}`, title, deleted: false };
    posts.push(post);
    return { id: post.id, url: `/game.html?post=${post.id}` };
  },
  async getPostById(id: string) {
    const post = posts.find((saved) => saved.id === id);
    if (!post) throw new Error(`no post ${id}`);
    return {
      authorName: post.deleted ? '[deleted]' : 'bubblewrap-app',
      async delete() {
        if (post.deleted) throw new Error('delete not allowed.');
        post.deleted = true;
      },
    };
  },
  getPostsByUser() {
    return {
      all: async () => posts.map(({ id }) => ({ id, subredditName: 'local' })),
    };
  },
  async submitComment({
    id,
    text,
    runAs,
  }: {
    id: string;
    text: string;
    runAs: string;
  }) {
    if (comments.some((saved) => saved.id === id && saved.deleted))
      throw new Error('failed to reply to comment');
    const comment = {
      id: `t1_local${comments.length + 1}`,
      on: id,
      text,
      runAs,
      deleted: false,
    };
    comments.push(comment);
    return { id: comment.id, distinguish: async () => {} };
  },
  async getCommentById(id: string) {
    const comment = comments.find((saved) => saved.id === id);
    if (!comment) throw new Error('not found');
    return { authorName: comment.deleted ? '[deleted]' : 'someone' };
  },
  async getUserById(id: string) {
    return deletedAccounts.has(id) ? undefined : { id };
  },
};
