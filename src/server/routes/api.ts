import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  boardNames,
  periodNames,
  type ErrorResponse,
  type GuessResponse,
  type HereResponse,
  type HomeResponse,
  type Me,
  type PopResponse,
  type RaceFinishResponse,
  type RaceRoom,
  type RaceSettled,
  type RanksResponse,
  type RushResult,
  type RushStart,
  type WrapResponse,
} from '../../shared/api';
import { isItemId } from '../../shared/items';
import { films, isFilmId, levelFor } from '../../shared/progress';
import { rushRules, type Tap } from '../../shared/rush';
import { readBoard } from '../core/boards';
import { UserError } from '../core/errors';
import { forgetPlayer } from '../core/forget';
import { checkIn, guess, popBubbles, readParcel } from '../core/parcel';
import {
  currentPlayer,
  isKnown,
  loadMe,
  meet,
  meetIfNew,
  requirePlayer,
  setFilm,
  type Player,
} from '../core/players';
import { currentPostId, openWrap, wrapsAllowed } from '../core/posts';
import { finishRace, joinRace, raceProgress, settleRace } from '../core/race';
import { finishRush, startRush } from '../core/rush';
import { shareLastRun } from '../core/share';

/** Endpoints the game calls. */
export const api = new Hono();

api.onError((error, c) => {
  if (error instanceof UserError) {
    const status: ContentfulStatusCode = error.status;
    return c.json<ErrorResponse>({ error: error.message }, status);
  }
  console.error(`${c.req.path} failed: ${error.stack ?? String(error)}`);
  return c.json<ErrorResponse>(
    { error: 'Something went wrong. Try again.' },
    500
  );
});

const bad = (): UserError => new UserError("That request didn't make sense.");

function whole(value: unknown, least: number, most: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < least ||
    value > most
  ) {
    throw bad();
  }
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value)) throw bad();
  return value;
}

function tapsFrom(value: unknown): Tap[] {
  const most = (rushRules.maxMs / 1000) * rushRules.maxTapsPerSecond;
  if (!Array.isArray(value) || value.length > most) throw bad();
  return value.map((tap: unknown): Tap => {
    if (!Array.isArray(tap)) throw bad();
    return [whole(tap[0], 0, rushRules.maxMs), whole(tap[1], 0, 200)];
  });
}

/** The player behind a request that saves something. */
async function savedPlayer(): Promise<Player> {
  const player = requirePlayer();
  await meetIfNew(player, Date.now());
  return player;
}

type Body = Record<string, unknown>;
async function bodyOf(request: { json(): Promise<unknown> }): Promise<Body> {
  const body = await request.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null) throw bad();
  return body as Body;
}

api.get('/home', async (c) => {
  const now = Date.now();
  const player = currentPlayer();
  if (player && (await isKnown(player.id))) await meet(player, now);
  const [parcel, me, canWrap] = await Promise.all([
    readParcel(currentPostId(), player?.id, now),
    player ? loadMe(player, now) : undefined,
    wrapsAllowed(),
  ]);
  return c.json<HomeResponse>({ parcel, canWrap, ...(me ? { me } : {}) });
});

api.post('/pop', async (c) => {
  const body = await bodyOf(c.req);
  if (!Array.isArray(body.bubbles) || body.bubbles.length > 60) throw bad();
  const bubbles = body.bubbles.map((i) => whole(i, 0, 200));
  const n = whole(body.n, 1, 1e9);
  return c.json<PopResponse>(
    await popBubbles(
      currentPostId(),
      await savedPlayer(),
      n,
      bubbles,
      Date.now()
    )
  );
});

api.post('/guess', async (c) => {
  const { n, pick } = await bodyOf(c.req);
  if (!isItemId(pick)) throw bad();
  return c.json<GuessResponse>(
    await guess(
      currentPostId(),
      await savedPlayer(),
      whole(n, 1, 1e9),
      pick,
      Date.now()
    )
  );
});

api.post('/here', async (c) =>
  c.json<HereResponse>(
    await checkIn(currentPostId(), currentPlayer()?.id, Date.now())
  )
);

api.post('/rush/start', async (c) =>
  c.json<RushStart>(await startRush(await savedPlayer(), Date.now()))
);

api.post('/rush/finish', async (c) => {
  const { id, taps } = await bodyOf(c.req);
  return c.json<RushResult>(
    await finishRush(
      await savedPlayer(),
      currentPostId(),
      text(id),
      tapsFrom(taps),
      Date.now()
    )
  );
});

api.post('/rush/share', async (c) => {
  await shareLastRun(requirePlayer());
  return c.json({});
});

api.post('/race/join', async (c) => {
  const now = Date.now();
  const room = await joinRace(await savedPlayer(), now);
  // Take off the time spent here, or slower joiners would start late.
  const startsIn = room.startsIn - (Date.now() - now);
  return c.json<RaceRoom>({ ...room, startsIn });
});

api.post('/race/progress', async (c) => {
  const { id, score } = await bodyOf(c.req);
  await raceProgress(text(id), requirePlayer(), whole(score, 0, 1_000_000));
  return c.json({});
});

api.post('/race/finish', async (c) => {
  const { id, taps } = await bodyOf(c.req);
  return c.json<RaceFinishResponse>(
    await finishRace(await savedPlayer(), text(id), tapsFrom(taps), Date.now())
  );
});

api.post('/race/settle', async (c) => {
  const { id } = await bodyOf(c.req);
  return c.json<RaceSettled>(
    await settleRace(requirePlayer(), text(id), Date.now())
  );
});

api.get('/ranks', async (c) => {
  const board = boardNames.find((name) => name === c.req.query('board'));
  const period = periodNames.find((name) => name === c.req.query('period'));
  if (!board || !period) throw bad();
  return c.json<RanksResponse>(
    await readBoard(board, period, currentPlayer()?.id, Date.now())
  );
});

api.post('/film', async (c) => {
  const { film } = await bodyOf(c.req);
  if (!isFilmId(film)) throw bad();
  const player = await savedPlayer();
  const me = await loadMe(player, Date.now());
  if (levelFor(me.stats.xp) < films[film].level) {
    throw new UserError(`Reach level ${films[film].level} to use this film.`);
  }
  await setFilm(player.id, film);
  return c.json<Me>({ ...me, film });
});

api.post('/wrap', async (c) =>
  c.json<WrapResponse>(await openWrap(await savedPlayer(), Date.now()))
);

api.post('/forget-me', async (c) => {
  await forgetPlayer(requirePlayer().id, Date.now());
  return c.json({});
});
