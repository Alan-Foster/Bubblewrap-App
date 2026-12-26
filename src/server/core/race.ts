import { randomInt, randomUUID } from 'node:crypto';
import { realtime, redis } from '@devvit/web/server';
import {
  raceChannel,
  raceRules,
  type Ghost,
  type RaceFinishResponse,
  type RaceMessage,
  type RaceRoom,
  type RaceSettled,
  type Racer,
} from '../../shared/api';
import { shuffle } from '../../shared/board';
import { rushXp } from '../../shared/progress';
import { rushRules, type Tap } from '../../shared/rush';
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
import { check } from './rush';

/** Races reuse a few sheets, so finished runs can be raced against later. */
const tracks = 12;
const ghostsPerTrack = 8;
const ghostsPerRace = 3;
const keepRoomSeconds = 600;
const keepGhostSeconds = 30 * 86_400;
const openKey = 'race:open';
const roomKey = (id: string): string => `race:${id}`;
const racerField = (userId: string): string => `racer:${userId}`;
const ghostsKey = (track: number): string => `ghosts:${track}`;

type SavedRacer = Racer & { userId: string };
type SavedGhost = Ghost & { at: number };
type Room = {
  track: number;
  startAt: number;
  racers: SavedRacer[];
  ghosts: Ghost[];
};

async function readRoom(id: string): Promise<Room | undefined> {
  const saved = await redis.hGetAll(roomKey(id));
  if (!saved.track || !saved.startAt) return undefined;
  return {
    track: Number(saved.track),
    startAt: Number(saved.startAt),
    ghosts: JSON.parse(saved.ghosts ?? '[]') as Ghost[],
    racers: Object.entries(saved)
      .filter(([field]) => field.startsWith('racer:'))
      .map(([field, value]) => ({
        ...(JSON.parse(value) as Racer),
        userId: field.slice('racer:'.length),
      })),
  };
}

function publicRacers(racers: SavedRacer[]): Racer[] {
  return racers.map(({ name, film, score, done }) => ({
    name,
    film,
    score,
    done,
  }));
}

async function send(id: string, message: RaceMessage): Promise<void> {
  try {
    await realtime.send(raceChannel(id), message);
  } catch (error) {
    console.error(`Couldn't send a race update: ${String(error)}`);
  }
}

async function pickGhosts(track: number): Promise<Ghost[]> {
  const saved = Object.values(await redis.hGetAll(ghostsKey(track)));
  return shuffle(saved, Math.random)
    .slice(0, ghostsPerRace)
    .map((ghost) => {
      const { name, film, score, curve } = JSON.parse(ghost) as SavedGhost;
      return { name, film, score, curve };
    });
}

async function createRoom(now: number): Promise<string> {
  const id = randomUUID().replaceAll('-', '');
  const startAt = now + raceRules.lobbyMs;
  const track = randomInt(1, tracks + 1);
  await redis.hSet(roomKey(id), {
    track: String(track),
    startAt: String(startAt),
    ghosts: JSON.stringify(await pickGhosts(track)),
  });
  await redis.expire(roomKey(id), keepRoomSeconds);
  return id;
}

const lobbyEnd = (startAt: number): Date =>
  new Date(startAt - raceRules.closeMs);

/** Finds the lobby that's open now, or opens one. */
async function openRoom(now: number): Promise<string> {
  const id = await createRoom(now);
  await redis.set(openKey, id, {
    nx: true,
    expiration: lobbyEnd(now + raceRules.lobbyMs),
  });
  // If two people open a lobby at once, both end up in whichever was saved first.
  return (await redis.get(openKey)) ?? id;
}

/** The lobby that follows a full or closing one. Everyone turned away gets the same one. */
async function roomAfter(id: string, now: number): Promise<string> {
  const known = await redis.hGet(roomKey(id), 'next');
  if (known) return known;
  const next = await createRoom(now);
  await redis.hSetNX(roomKey(id), 'next', next);
  return (await redis.hGet(roomKey(id), 'next')) ?? next;
}

/** Finds a lobby this player can still get into. */
async function findRoom(
  userId: string,
  now: number
): Promise<{ id: string; room: Room } | undefined> {
  const first = (await redis.get(openKey)) ?? (await openRoom(now));
  let id = first;
  for (let tries = 0; tries < 10; tries++) {
    const room = await readRoom(id);
    if (!room) return undefined;
    const inRoom = room.racers.some((racer) => racer.userId === userId);
    const open = room.startAt - now >= raceRules.closeMs;
    if (open && (inRoom || room.racers.length < raceRules.maxRacers)) {
      if (id !== first)
        await redis.set(openKey, id, { expiration: lobbyEnd(room.startAt) });
      return { id, room };
    }
    id = await roomAfter(id, now);
  }
  return undefined;
}

export async function joinRace(player: Player, now: number): Promise<RaceRoom> {
  await throttle('race', player.id, 1, 12, 60, now);
  const found = await findRoom(player.id, now);
  if (!found)
    throw new UserError("The race couldn't be set up. Try again.", 409);
  const { id, room } = found;
  const racer: Racer = {
    name: player.name,
    film: await filmOf(player.id),
    score: 0,
    done: false,
  };
  await redis.hSet(roomKey(id), {
    [racerField(player.id)]: JSON.stringify(racer),
  });
  const racers = publicRacers((await readRoom(id))?.racers ?? []);
  await send(id, { t: 'join', racers });
  return {
    id,
    seed: `track-${room.track}`,
    startsIn: room.startAt - now,
    racers,
    ghosts: room.ghosts.filter((ghost) => ghost.name !== player.name),
  };
}

async function requireRacer(
  id: string,
  player: Player
): Promise<{ room: Room; racer: SavedRacer }> {
  const room = await readRoom(id);
  const racer = room?.racers.find(({ userId }) => userId === player.id);
  if (!room || !racer) throw new UserError('This race is over.', 409);
  return { room, racer };
}

/** Passes on a live score. It's only for show: the finish decides the result. */
export async function raceProgress(
  id: string,
  player: Player,
  score: number
): Promise<void> {
  const { racer } = await requireRacer(id, player);
  if (racer.done) return;
  await send(id, {
    t: 'score',
    by: player.name,
    film: racer.film,
    score,
    done: false,
  });
}

const raceMs = rushRules.baseMs;

export async function finishRace(
  player: Player,
  id: string,
  taps: Tap[],
  now: number
): Promise<RaceFinishResponse> {
  const { room, racer } = await requireRacer(id, player);
  // The first answer got lost on its way back, so give it again.
  if (racer.done) return { score: racer.score, pops: 0 };
  const finished = `finished:${player.id}`;
  const saving = (): UserError =>
    new UserError('Your result is still being saved.', 429);
  if (await redis.hGet(roomKey(id), finished)) throw saving();
  if (now > room.startAt + raceMs + raceRules.graceMs)
    throw new UserError('Your result arrived too late to count.', 409);
  const run = check(`track-${room.track}`, false, taps, now - room.startAt);
  if (!(await redis.hSetNX(roomKey(id), finished, '1'))) throw saving();
  const done: Racer = {
    name: racer.name,
    film: racer.film,
    score: run.score,
    done: true,
  };
  let pops: number;
  try {
    pops = await withinLimit(player.id, run.pops, now);
    await redis.hSet(roomKey(id), {
      [racerField(player.id)]: JSON.stringify(done),
    });
  } catch (error) {
    // Let them try again, or the result would be stuck as still being saved.
    await redis.hDel(roomKey(id), [finished]);
    throw error;
  }
  await Promise.all([
    award(player.id, { pops, xp: rushXp(run.score) }, now),
    run.score > 0
      ? saveGhost(room.track, player, { ...done, curve: run.curve }, now)
      : undefined,
  ]);
  await send(id, {
    t: 'score',
    by: player.name,
    film: racer.film,
    score: run.score,
    done: true,
  });
  return { score: run.score, pops: run.pops };
}

async function saveGhost(
  track: number,
  player: Player,
  { name, film, score, curve }: Racer & { curve: number[] },
  now: number
): Promise<void> {
  const key = ghostsKey(track);
  const ghost: SavedGhost = { name, film, score, curve, at: now };
  await redis.hSet(key, { [player.id]: JSON.stringify(ghost) });
  await redis.expire(key, keepGhostSeconds);
  const others = (await redis.hKeys(key)).filter(
    (userId) => userId !== player.id
  );
  const extra = others.length + 1 - ghostsPerTrack;
  if (extra > 0)
    await redis.hDel(key, shuffle(others, Math.random).slice(0, extra));
}

/** Decides the places. Anyone in the race may ask, and it's only paid out once. */
export async function settleRace(
  player: Player,
  id: string,
  now: number
): Promise<RaceSettled> {
  const { room } = await requireRacer(id, player);
  const over = now >= room.startAt + raceMs + raceRules.graceMs;
  if (!over && !room.racers.every((racer) => racer.done)) {
    throw new UserError('Waiting for the others to finish.', 409);
  }
  const standings = room.racers
    .filter((racer) => racer.done)
    .sort((a, b) => b.score - a.score);
  const winnings = (userId: string): number => {
    const mine = standings.find((racer) => racer.userId === userId);
    return mine
      ? standings.filter((racer) => racer.score < mine.score).length * 25
      : 0;
  };
  if (await redis.hSetNX(roomKey(id), 'settled', '1')) {
    const top = standings[0]?.score ?? 0;
    await Promise.all(
      standings.map(async ({ userId, score }) => {
        // Paying someone who deleted their data would start saving it again.
        if (!(await isKnown(userId))) return;
        await award(
          userId,
          {
            xp: winnings(userId),
            raceWins:
              standings.length > 1 && score === top && score > 0 ? 1 : 0,
          },
          now
        );
      })
    );
    await send(id, { t: 'settled', standings: publicRacers(standings) });
  }
  return {
    standings: publicRacers(standings),
    xp: winnings(player.id),
    me: await loadMe(player, now),
  };
}

/** Drops old replays. Their list only expires by itself once nobody races on that track. */
export async function forgetOldGhosts(now: number): Promise<void> {
  for (let track = 1; track <= tracks; track++) {
    const saved = Object.entries(await redis.hGetAll(ghostsKey(track)));
    const old = saved
      .filter(
        ([, ghost]) =>
          (JSON.parse(ghost) as SavedGhost).at <= now - keepGhostSeconds * 1000
      )
      .map(([userId]) => userId);
    if (old.length > 0) await redis.hDel(ghostsKey(track), old);
  }
}

export async function forgetGhosts(userId: string): Promise<void> {
  await Promise.all(
    Array.from({ length: tracks }, (_, i) =>
      redis.hDel(ghostsKey(i + 1), [userId])
    )
  );
}
