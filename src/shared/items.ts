import { random, shuffle } from './board';

/** Everything that can be inside a parcel. Each has a drawing in src/client/items. */
export const items = {
  teapot: 'Teapot',
  cactus: 'Cactus',
  duck: 'Duck',
  robot: 'Robot',
  guitar: 'Guitar',
  lamp: 'Lamp',
  clock: 'Clock',
  mushroom: 'Mushroom',
  camera: 'Camera',
  boot: 'Boot',
  fishbowl: 'Fishbowl',
  cake: 'Cake',
  radio: 'Radio',
  vase: 'Vase',
  rocket: 'Rocket',
  pineapple: 'Pineapple',
  crown: 'Crown',
  umbrella: 'Umbrella',
  globe: 'Globe',
  phone: 'Phone',
  gnome: 'Gnome',
  balloon: 'Balloon',
  burger: 'Burger',
  roll: 'More wrap',
} as const;
export type ItemId = keyof typeof items;
export const itemIds = Object.keys(items) as ItemId[];

export function isItemId(value: unknown): value is ItemId {
  return typeof value === 'string' && Object.hasOwn(items, value);
}

/** What's inside a post's nth parcel. A post never repeats one until it has had them all. */
export function parcelItem(postId: string, n: number): ItemId {
  const round = Math.floor((n - 1) / itemIds.length);
  const order = shuffle(itemIds, random(`items:${postId}:${round}`));
  return order[(n - 1) % itemIds.length] ?? 'duck';
}

/** Four choices for the guessing game, one of them right. */
export function guessOptions(postId: string, n: number): ItemId[] {
  const next = random(`guess:${postId}:${n}`);
  const right = parcelItem(postId, n);
  const wrong = shuffle(
    itemIds.filter((id) => id !== right),
    next
  ).slice(0, 3);
  return shuffle([right, ...wrong], next);
}
