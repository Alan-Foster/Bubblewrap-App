/**
 * Stands in for `@devvit/web/client` in `npm run local`. Open the page with
 * `?user=alice` to play as someone, and with another name in a second tab to play together.
 */
const params = new URLSearchParams(location.search);
const user = params.get('user') ?? undefined;
const post = params.get('post') ?? 't3_local0';

export const context = {
  username: user,
  userId: user && `t2_${user}`,
  postId: post,
};

const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  if (user) headers.set('x-local-user', user);
  headers.set('x-local-post', post);
  return realFetch(input, { ...init, headers });
};

type Options = {
  channel: string;
  onConnect?: (channel: string) => void;
  onDisconnect?: (channel: string) => void;
  onMessage: (message: unknown) => void;
};
const sources = new Map<string, EventSource>();
export function connectRealtime(options: Options): void {
  const source = new EventSource(`/local/events?channel=${options.channel}`);
  source.onopen = () => options.onConnect?.(options.channel);
  source.onerror = () => options.onDisconnect?.(options.channel);
  source.onmessage = (event: MessageEvent<string>) =>
    options.onMessage(JSON.parse(event.data));
  sources.set(options.channel, source);
}
export function disconnectRealtime(channel: string): void {
  sources.get(channel)?.close();
  sources.delete(channel);
}

export function getWebViewMode(): 'inline' | 'expanded' {
  return location.pathname.includes('inline') ? 'inline' : 'expanded';
}
export function requestExpandedMode(_event: MouseEvent, entry: string): void {
  location.href = `/${entry}.html${location.search}`;
}
export function navigateTo(url: string): void {
  const target = new URL(url, location.href);
  if (user) target.searchParams.set('user', user);
  location.href = target.href;
}
export function showToast(toast: string | { text: string }): void {
  console.info('Toast:', typeof toast === 'string' ? toast : toast.text);
}
export function showLoginPrompt(): void {
  console.info('Login prompt');
}
