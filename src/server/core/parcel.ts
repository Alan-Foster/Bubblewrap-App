import { context, realtime, reddit, redis } from '@devvit/web/server';
import {
  parcelChannel,
  type GuessResponse,
  type HereResponse,
  type ParcelMessage,
  type ParcelState,
  type PopResponse,
} from '../../shared/api';
import { Kind, neighbours, parcelBoard } from '../../shared/board';
import {
  guessOptions,
  isItemId,
  parcelItem,
  type ItemId,
} from '../../shared/items';
import { guessXp, mvpXp, xpFor } from '../../shared/progress';
import { addToBoard, namesOf } from './boards';
import { UserError } from './errors';
import {
  award,
  filmOf,
  isKnown,
  loadMe,
  throttle,
  withinLimit,
  type Player,
} from './players';
import { ownerOf } from './posts';

/** Version 0.4 of Bubblewrap kept its count here too, so communities carry on from it. */
const totalKey = 'poppedBubbles';
const totalMember = 'total';
/** Versions before 0.4 kept a separate count for each post. */
const oldPostKey = (postId: string): string => `bubblewrap_post:${postId}`;
const importedKey = 'imported';

const keepSheetSeconds = 7 * 86_400;
/** With the week a finished sheet is kept, names go within the 30 days Reddit asks for. */
const keepNamesSeconds = 21 * 86_400;
const hereMs = 45_000;
const stuckMs = 5_000;
const wordBits = 32;

const parcelKey = (postId: string): string => `parcel:${postId}`;
const hereKey = (postId: string): string => `here:${postId}`;
const sheetKeys = (postId: string, n: number) => ({
  bits: `parcel:${postId}:${n}:bits`,
  count: `parcel:${postId}:${n}:count`,
  by: `parcel:${postId}:${n}:by`,
  guesses: `parcel:${postId}:${n}:guesses`,
});

type Bitfield = (
  key: string,
  ...commands: (string | number)[]
) => Promise<number[]>;
// Devvit's type for bitfield can't describe a list of commands built at run time.
const bitfield = redis.bitfield.bind(redis) as Bitfield;

/** Marks bubbles as popped and returns only those this call popped, so none count twice. */
async function claim(key: string, bubbles: number[]): Promise<number[]> {
  if (bubbles.length === 0) return [];
  const before = await bitfield(
    key,
    ...bubbles.flatMap((i) => ['set', 'u1', i, 1])
  );
  return bubbles.filter((_, i) => before[i] === 0);
}

async function readBits(key: string, size: number): Promise<number[]> {
  const offsets = Array.from(
    { length: Math.ceil(size / wordBits) },
    (_, i) => i * wordBits
  );
  const words = await bitfield(
    key,
    ...offsets.flatMap((at) => ['get', 'u32', at])
  );
  return Array.from({ length: size }, (_, i) => i).filter((i) => {
    const word = words[Math.floor(i / wordBits)] ?? 0;
    return Math.floor(word / 2 ** (wordBits - 1 - (i % wordBits))) % 2 === 1;
  });
}

/** Starts the clock on a list of names. Later pops and guesses don't restart it. */
async function expireOnce(key: string, seconds: number): Promise<void> {
  // Zero or less means no expiry has been set yet.
  if ((await redis.expireTime(key)) <= 0) await redis.expire(key, seconds);
}

/** Adds a post's count from before version 0.4 to the community's. Only ever counts once. */
async function importOldCount(postId: string): Promise<void> {
  const saved = await redis.get(oldPostKey(postId));
  if (!saved) return;
  const pops = oldCount(saved);
  if (pops > 0 && (await redis.hSetNX(importedKey, postId, String(pops))))
    await redis.zIncrBy(totalKey, totalMember, pops);
  await redis.del(oldPostKey(postId));
}

function oldCount(saved: string): number {
  try {
    const { poppedCount } = JSON.parse(saved) as { poppedCount?: unknown };
    return typeof poppedCount === 'number' && Number.isSafeInteger(poppedCount)
      ? poppedCount
      : 0;
  } catch {
    return 0;
  }
}

/** Brings over the counts of this community's old posts after an upgrade. */
export async function importOldCounts(): Promise<void> {
  const posts = await reddit
    .getPostsByUser({
      username: context.appName,
      sort: 'new',
      limit: 1000,
      pageSize: 100,
    })
    .all();
  for (const { id, subredditName } of posts) {
    if (subredditName === context.subredditName) await importOldCount(id);
  }
}

async function currentParcel(postId: string): Promise<number> {
  return Number((await redis.hGet(parcelKey(postId), 'n')) ?? 1);
}

async function send(postId: string, message: ParcelMessage): Promise<void> {
  try {
    await realtime.send(parcelChannel(postId), message);
  } catch (error) {
    // Everyone else catches up on their next check-in, so the pop itself still counts.
    console.error(`Couldn't send a live update: ${String(error)}`);
  }
}

async function countHere(
  postId: string,
  visitor: string | undefined,
  now: number
) {
  const key = hereKey(postId);
  if (visitor) await redis.zAdd(key, { member: visitor, score: now });
  await redis.zRemRangeByScore(key, 0, now - hereMs);
  await redis.expire(key, 3600);
  return Math.max(1, await redis.zCard(key));
}

/** Whether the request that finished a sheet died before bringing in the next one. */
async function isStuck(
  postId: string,
  n: number,
  now: number
): Promise<boolean> {
  await redis.hSetNX(parcelKey(postId), `full:${n}`, String(now));
  const since = Number(
    (await redis.hGet(parcelKey(postId), `full:${n}`)) ?? now
  );
  return now - since > stuckMs;
}

export async function readParcel(
  postId: string,
  userId: string | undefined,
  now: number
): Promise<ParcelState> {
  // Catches any old post the upgrade missed.
  await importOldCount(postId);
  let n = await currentParcel(postId);
  let popped = await readBits(
    sheetKeys(postId, n).bits,
    parcelBoard(postId, n).kinds.length
  );
  if (
    popped.length === parcelBoard(postId, n).kinds.length &&
    (await isStuck(postId, n, now))
  ) {
    n = await nextParcel(postId, n, undefined, now);
    popped = await readBits(
      sheetKeys(postId, n).bits,
      parcelBoard(postId, n).kinds.length
    );
  }
  const [total, here, owner, pick] = await Promise.all([
    redis.zScore(totalKey, totalMember),
    countHere(postId, userId, now),
    ownerOf(postId),
    userId ? redis.hGet(sheetKeys(postId, n).guesses, userId) : undefined,
  ]);
  return {
    postId,
    n,
    popped,
    total: Math.max(0, total ?? 0),
    here,
    ...(owner ? { owner: owner.name } : {}),
    ...(isItemId(pick)
      ? { guess: { pick, right: pick === parcelItem(postId, n) } }
      : {}),
  };
}

/** Moves a post on to its next parcel. Safe to call twice: rewards are paid only once. */
async function nextParcel(
  postId: string,
  n: number,
  finisher: Player | undefined,
  now: number
): Promise<number> {
  const keys = sheetKeys(postId, n);
  const first = await redis.hSetNX(parcelKey(postId), `done:${n}`, String(now));
  if ((await currentParcel(postId)) === n) {
    await redis.hSet(parcelKey(postId), { n: String(n + 1) });
  }
  if (first) {
    const [top] = await redis.zRange(keys.by, 0, 0, {
      by: 'rank',
      reverse: true,
    });
    // Paying someone who deleted their data would start saving it again.
    if (top && (await isKnown(top.member)))
      await award(top.member, { mvps: 1, xp: mvpXp }, now);
    const [mvp = 'someone'] = top ? await namesOf([top.member]) : [];
    await Promise.all([
      ...Object.values(keys).map((key) => redis.expire(key, keepSheetSeconds)),
      redis.hDel(parcelKey(postId), [
        `done:${n - 1}`,
        `full:${n - 1}`,
        `full:${n}`,
      ]),
      send(postId, {
        t: 'next',
        n: n + 1,
        by: finisher?.name ?? mvp,
        mvp,
        mvpPops: top?.score ?? 0,
      }),
    ]);
  }
  return currentParcel(postId);
}

export async function popBubbles(
  postId: string,
  player: Player,
  n: number,
  requested: number[],
  now: number
): Promise<PopResponse> {
  const board = parcelBoard(postId, n);
  const size = board.kinds.length;
  const wanted = [...new Set(requested)].filter((i) => i < size);
  await throttle('pop', player.id, wanted.length, 120, 2, now);
  if ((await currentParcel(postId)) !== n) {
    const [parcel, me] = await Promise.all([
      readParcel(postId, player.id, now),
      loadMe(player, now),
    ]);
    return { parcel, claimed: [], me, limit: false };
  }

  const keys = sheetKeys(postId, n);
  const allowed = await withinLimit(player.id, size, now);
  const claimed: number[] = [];
  let limit = allowed < wanted.length;
  let wave = wanted.slice(0, allowed);
  while (wave.length > 0) {
    const won = await claim(keys.bits, wave);
    claimed.push(...won);
    // Air pockets take their neighbours with them, and may set off other pockets.
    const next = won
      .filter((i) => board.kinds[i] === Kind.pocket)
      .flatMap((i) => neighbours(board, i));
    const chain = [...new Set(next)];
    wave = chain.slice(0, Math.max(0, allowed - claimed.length));
    if (wave.length < chain.length) limit = true;
  }

  if (claimed.length === 0) {
    const [parcel, me] = await Promise.all([
      readParcel(postId, player.id, now),
      loadMe(player, now),
    ]);
    return { parcel, claimed, me, limit };
  }

  const xp = claimed.reduce(
    (sum, i) => sum + xpFor[board.kinds[i] ?? Kind.plain],
    0
  );
  const [poppedCount, total, film, owner] = await Promise.all([
    redis.incrBy(keys.count, claimed.length),
    redis.zIncrBy(totalKey, totalMember, claimed.length),
    filmOf(player.id),
    ownerOf(postId),
    redis
      .zIncrBy(keys.by, player.id, claimed.length)
      .then(() => expireOnce(keys.by, keepNamesSeconds)),
    award(player.id, { pops: claimed.length, xp }, now),
  ]);
  if (owner && owner.id !== player.id)
    await addToBoard('wraps', owner.id, claimed.length, now);
  await send(postId, {
    t: 'pop',
    n,
    bubbles: claimed,
    by: player.name,
    film,
    total,
    poppedCount,
  });
  // Every bubble is claimed once, so exactly one request brings the count to the full size.
  const parcel =
    poppedCount >= size
      ? await nextParcel(postId, n, player, now).then(() =>
          readParcel(postId, player.id, now)
        )
      : // Bubbles over the limit popped on their screen, so send the real sheet.
        limit
        ? await readParcel(postId, player.id, now)
        : undefined;
  const me = await loadMe(player, now);
  return parcel ? { parcel, claimed, me, limit } : { claimed, me, limit };
}

export async function guess(
  postId: string,
  player: Player,
  n: number,
  pick: ItemId,
  now: number
): Promise<GuessResponse> {
  if ((await currentParcel(postId)) !== n) {
    throw new UserError('That parcel has already been opened.', 409);
  }
  if (!guessOptions(postId, n).includes(pick))
    throw new UserError("That isn't one of the choices.");
  const keys = sheetKeys(postId, n);
  if (!(await redis.hSetNX(keys.guesses, player.id, pick))) {
    throw new UserError('You already guessed this one.', 409);
  }
  await expireOnce(keys.guesses, keepNamesSeconds);
  const answer = parcelItem(postId, n);
  const right = pick === answer;
  const popped = Number((await redis.get(keys.count)) ?? 0);
  const xp = right
    ? guessXp(1 - popped / parcelBoard(postId, n).kinds.length)
    : 0;
  if (right) {
    await award(player.id, { guesses: 1, xp }, now);
    await send(postId, { t: 'guess', n, by: player.name });
  }
  return { right, answer, xp, me: await loadMe(player, now) };
}

export async function checkIn(
  postId: string,
  userId: string | undefined,
  now: number
): Promise<HereResponse> {
  const n = await currentParcel(postId);
  const [here, popped] = await Promise.all([
    countHere(postId, userId, now),
    redis.get(sheetKeys(postId, n).count),
  ]);
  return { n, poppedCount: Number(popped ?? 0), here };
}

export async function forgetParcel(postId: string): Promise<void> {
  const n = await currentParcel(postId);
  await redis.del(
    parcelKey(postId),
    hereKey(postId),
    ...Object.values(sheetKeys(postId, n)),
    ...Object.values(sheetKeys(postId, Math.max(1, n - 1)))
  );
}
