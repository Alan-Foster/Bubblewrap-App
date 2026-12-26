import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  actAs,
  comments,
  deletedAccounts,
  listeners,
  posts,
  reddit,
  redis,
  settingValues,
} from '../local/devvit-server';
import { app } from '../src/server/app';
import { periodKey } from '../src/server/core/periods';
import type {
  HomeResponse,
  PopResponse,
  RaceMessage,
  RaceRoom,
  RaceSettled,
  RanksResponse,
  RushResult,
  RushStart,
} from '../src/shared/api';
import { Kind, neighbours, parcelBoard } from '../src/shared/board';
import { guessOptions, parcelItem } from '../src/shared/items';
import { dailyPopLimit } from '../src/shared/progress';
import { replay, RushGame, type Tap } from '../src/shared/rush';

const post = 't3_test';
const start = Date.UTC(2026, 11, 25, 12);
let sent: { channel: string; message: unknown }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  redis.clear();
  listeners.clear();
  comments.length = 0;
  posts.length = 0;
  deletedAccounts.clear();
  for (const name of Object.keys(settingValues)) delete settingValues[name];
  sent = [];
  listeners.add((channel, message) => sent.push({ channel, message }));
});

afterEach(() => void vi.restoreAllMocks());

const day = 86_400_000;
const pass = (ms: number): void => void vi.setSystemTime(Date.now() + ms);

async function call<T>(
  user: string | undefined,
  path: string,
  body?: unknown,
  on = post
) {
  const response = await actAs(user, on, () =>
    app.request(
      path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
          }
    )
  );
  return { status: response.status, body: (await response.json()) as T };
}

const home = async (user: string | undefined, on = post) =>
  (await call<HomeResponse>(user, '/api/home', undefined, on)).body;

const plainOnes = (n: number): number[] =>
  parcelBoard(post, n).kinds.flatMap((kind, i) =>
    kind === Kind.plain ? [i] : []
  );

/** Pops everything on a sheet, a few at a time. */
async function finishSheet(user: string, n: number, on = post) {
  await home(user, on);
  const { kinds } = parcelBoard(on, n);
  let last: PopResponse | undefined;
  for (let i = 0; i < kinds.length; i += 20) {
    pass(1000);
    const bubbles = kinds.map((_, k) => k).slice(i, i + 20);
    last = (await call<PopResponse>(user, '/api/pop', { n, bubbles }, on)).body;
  }
  return last;
}

function tapsAt(seed: string, clocks: boolean, gap: number): Tap[] {
  const game = new RushGame(seed, clocks);
  const taps: Tap[] = [];
  for (let t = gap; t < game.endsAt; t += gap) {
    const next = game.board.kinds.findIndex(
      (kind, i) => kind !== Kind.tape && !game.popped[i]
    );
    game.tap(t, next);
    taps.push([t, next]);
  }
  return taps;
}

describe('the shared parcel', () => {
  it('starts with a full sheet, logged in or not', async () => {
    const guest = await home(undefined);
    expect(guest.me).toBeUndefined();
    expect(guest.parcel).toMatchObject({ n: 1, popped: [], total: 0 });
    expect((await home('ann')).me?.name).toBe('ann');
  });

  it('carries on from the counts older versions kept for each post', async () => {
    await redis.zAdd('poppedBubbles', { member: 'total', score: 100 });
    posts.push({ id: 't3_old', title: 'Old', deleted: false });
    const old = (poppedCount: unknown) => JSON.stringify({ poppedCount });
    await redis.set('bubblewrap_post:t3_old', old(40));
    await redis.set('bubblewrap_post:t3_missed', old(3));
    await redis.set('bubblewrap_post:t3_broken', 'not JSON');
    const upgrade = () => call(undefined, '/internal/trigger/app-upgrade', {});
    expect((await upgrade()).status).toBe(200);
    await upgrade();
    expect((await home('ann')).parcel.total).toBe(140);
    // One the upgrade didn't find counts when someone opens it, and only once.
    await Promise.all([home('ann', 't3_missed'), home('ben', 't3_missed')]);
    await home('ann', 't3_broken');
    expect((await home('ann')).parcel.total).toBe(143);
  });

  it('carries on from the pop count of version 0.4', async () => {
    await redis.zAdd('poppedBubbles', { member: 'total', score: 183 });
    const [i] = plainOnes(1);
    await call('ann', '/api/pop', { n: 1, bubbles: [i] });
    expect((await home('ann')).parcel.total).toBe(184);
  });

  it('counts each bubble once when people pop it together', async () => {
    const bubbles = plainOnes(1).slice(0, 10);
    const results = await Promise.all(
      ['ann', 'ben', 'cat'].map((user) =>
        call<PopResponse>(user, '/api/pop', { n: 1, bubbles })
      )
    );
    const claimed = results.flatMap(({ body }) => body.claimed);
    expect([...claimed].sort((a, b) => a - b)).toEqual(bubbles);
    const { parcel } = await home('ann');
    expect(parcel.popped).toEqual(bubbles);
    expect(parcel.total).toBe(10);
  });

  it('pops the neighbours of an air pocket', async () => {
    const board = parcelBoard(post, 1);
    const pocket = board.kinds.indexOf(Kind.pocket);
    const { body } = await call<PopResponse>('ann', '/api/pop', {
      n: 1,
      bubbles: [pocket],
    });
    expect(body.claimed).toEqual(
      expect.arrayContaining([pocket, ...neighbours(board, pocket)])
    );
  });

  it('brings in the next parcel once, and credits the top popper', async () => {
    const last = await finishSheet('ann', 1);
    expect(last?.parcel).toMatchObject({ n: 2, popped: [] });
    expect(last?.me.stats.mvps).toBe(1);
    const next = sent.filter(
      ({ message }) => (message as { t: string }).t === 'next'
    );
    expect(next).toHaveLength(1);
    expect(next[0]?.message).toMatchObject({
      n: 2,
      by: 'ann',
      mvp: 'ann',
      mvpPops: 64,
    });
  });

  it('handles several people finishing at the same moment', async () => {
    const { kinds } = parcelBoard(post, 1);
    const all = kinds.map((_, i) => i);
    await Promise.all(
      ['ann', 'ben', 'cat', 'dan'].map((user, k) =>
        call(user, '/api/pop', {
          n: 1,
          bubbles: all.filter((i) => i % 2 === k % 2),
        })
      )
    );
    expect((await home('ann')).parcel).toMatchObject({ n: 2, total: 64 });
    expect(
      sent.filter(({ message }) => (message as { t: string }).t === 'next')
    ).toHaveLength(1);
  });

  it('recovers if the last request died before the next parcel arrived', async () => {
    const all = parcelBoard(post, 1).kinds.map((_, i) => i);
    await redis.bitfield(
      `parcel:${post}:1:bits`,
      ...all.flatMap((i) => ['set', 'u1', i, 1])
    );
    expect((await home('ann')).parcel.n).toBe(1);
    pass(6000);
    expect((await home('ann')).parcel.n).toBe(2);
  });

  it('sends anyone on an old sheet to the current one', async () => {
    await finishSheet('ann', 1);
    const { body } = await call<PopResponse>('ben', '/api/pop', {
      n: 1,
      bubbles: [0],
    });
    expect(body.claimed).toEqual([]);
    expect(body.parcel?.n).toBe(2);
  });

  it('stops at the daily limit', async () => {
    const key = `board:pops:day:${periodKey('day', start)}`;
    await redis.zAdd(key, { member: 't2_ann', score: dailyPopLimit - 2 });
    const bubbles = plainOnes(1).slice(0, 5);
    const { body } = await call<PopResponse>('ann', '/api/pop', {
      n: 1,
      bubbles,
    });
    expect(body.claimed).toHaveLength(2);
    expect(body.limit).toBe(true);
    expect(body.me.today).toBe(dailyPopLimit);
    expect(body.parcel?.popped).toHaveLength(2);
  });

  it('sends the real sheet when an air pocket runs into the daily limit', async () => {
    const pocket = parcelBoard(post, 1).kinds.indexOf(Kind.pocket);
    const key = `board:pops:day:${periodKey('day', start)}`;
    await redis.zAdd(key, { member: 't2_ann', score: dailyPopLimit - 2 });
    const { body } = await call<PopResponse>('ann', '/api/pop', {
      n: 1,
      bubbles: [pocket],
    });
    expect(body.claimed).toHaveLength(2);
    expect(body.limit).toBe(true);
    expect(body.parcel?.popped).toHaveLength(2);
  });

  it('saves nothing new about a top popper who erased their data', async () => {
    await home('gone');
    await call('gone', '/api/pop', {
      n: 1,
      bubbles: plainOnes(1).slice(0, 40),
    });
    await call('gone', '/api/forget-me', {});
    await finishSheet('ann', 1);
    expect(redis.keys()).not.toContain('player:t2_gone');
  });

  it('needs an account and sensible input', async () => {
    expect(
      (await call(undefined, '/api/pop', { n: 1, bubbles: [0] })).status
    ).toBe(401);
    expect(
      (await call('ann', '/api/pop', { n: 1, bubbles: ['0'] })).status
    ).toBe(400);
    expect(
      (await call('ann', '/api/pop', { n: 1, bubbles: [-1] })).status
    ).toBe(400);
    expect((await call('ann', '/api/pop', { n: 0, bubbles: [0] })).status).toBe(
      400
    );
  });

  it('slows down scripts', async () => {
    const all = parcelBoard(post, 1)
      .kinds.map((_, i) => i)
      .slice(0, 60);
    const codes = [];
    for (let i = 0; i < 3; i++) {
      codes.push(
        (await call('bot', '/api/pop', { n: 1, bubbles: all })).status
      );
    }
    expect(codes).toEqual([200, 200, 429]);
  });
});

describe('guessing', () => {
  it('pays more for an early right answer, and allows one guess', async () => {
    const pick = parcelItem(post, 1);
    const { body } = await call<{ right: boolean; xp: number }>(
      'ann',
      '/api/guess',
      { n: 1, pick }
    );
    expect(body).toMatchObject({ right: true, xp: 100 });
    expect((await call('ann', '/api/guess', { n: 1, pick })).status).toBe(409);
    expect((await home('ann')).parcel.guess).toEqual({ pick, right: true });
  });

  it('pays nothing for a wrong answer', async () => {
    const pick = guessOptions(post, 1).find((id) => id !== parcelItem(post, 1));
    const { body } = await call('ann', '/api/guess', { n: 1, pick });
    expect(body).toMatchObject({ right: false, xp: 0 });
  });
});

describe('tallies', () => {
  it('cover the day, week, month, year and all time', async () => {
    await call('ann', '/api/pop', { n: 1, bubbles: plainOnes(1).slice(0, 4) });
    pass(86_400_000);
    await call('ann', '/api/pop', { n: 1, bubbles: plainOnes(1).slice(4, 5) });
    const score = async (period: string) =>
      (
        await call<RanksResponse>(
          'ann',
          `/api/ranks?board=pops&period=${period}`
        )
      ).body.me?.score;
    expect(
      await Promise.all(['day', 'week', 'month', 'year', 'all'].map(score))
    ).toEqual([1, 5, 5, 5, 5]);
    expect((await home('ann')).me?.stats.streak).toBe(2);
  });

  it('puts the week of New Year in the right year', () => {
    expect(periodKey('week', Date.UTC(2027, 0, 1))).toBe('2026-W53');
    expect(periodKey('week', Date.UTC(2024, 11, 30))).toBe('2025-W01');
  });

  it('show your place when you are off the list', async () => {
    const key = `board:pops:all:all`;
    for (let i = 0; i < 30; i++)
      await redis.zAdd(key, { member: `t2_p${i}`, score: 100 + i });
    await redis.zAdd(key, { member: 't2_ann', score: 5 });
    const { body } = await call<RanksResponse>(
      'ann',
      '/api/ranks?board=pops&period=all'
    );
    expect(body.rows).toHaveLength(25);
    expect(body.rows[0]).toMatchObject({ rank: 1, score: 129 });
    expect(body.me).toMatchObject({ rank: 31, score: 5 });
  });
});

describe('personal wraps', () => {
  it('are one at a time, and credit their owner for other people’s pops', async () => {
    await home('ann');
    const first = await call<{ url: string; created: boolean }>(
      'ann',
      '/api/wrap',
      {}
    );
    const again = await call<{ url: string; created: boolean }>(
      'ann',
      '/api/wrap',
      {}
    );
    expect(first.body.created).toBe(true);
    expect(again.body).toEqual({ url: first.body.url, created: false });
    const wrap = posts[0]?.id ?? '';
    expect((await home('ben', wrap)).parcel.owner).toBe('ann');
    await call('ben', '/api/pop', { n: 1, bubbles: [0] }, wrap);
    await call('ann', '/api/pop', { n: 1, bubbles: [63] }, wrap);
    const { body } = await call<RanksResponse>(
      'ann',
      '/api/ranks?board=wraps&period=day'
    );
    const { popped } = (await home('ann', wrap)).parcel;
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]?.name).toBe('ann');
    expect(body.rows[0]?.score).toBeLessThan(popped.length);
  });

  it('can be replaced after a week', async () => {
    await call('ann', '/api/wrap', {});
    pass(8 * 86_400_000);
    expect((await call('ann', '/api/wrap', {})).body).toMatchObject({
      created: true,
    });
  });

  it('are all deleted with their owner’s data, including replaced ones', async () => {
    await call('ann', '/api/wrap', {});
    pass(8 * 86_400_000);
    await call('ann', '/api/wrap', {});
    await call('ann', '/api/forget-me', {});
    expect(posts.map(({ deleted }) => deleted)).toEqual([true, true]);
  });

  it('make one post from a double tap', async () => {
    await Promise.all([
      call('ann', '/api/wrap', {}),
      call('ann', '/api/wrap', {}),
    ]);
    expect(posts).toHaveLength(1);
  });

  it('can be turned off by moderators', async () => {
    settingValues.allowWraps = false;
    expect((await call('ann', '/api/wrap', {})).status).toBe(400);
    expect((await home('ann')).canWrap).toBe(false);
  });
});

describe('Rush', () => {
  it('works out the score itself and saves it once', async () => {
    const { body: run } = await call<RushStart>('ann', '/api/rush/start', {});
    const taps = tapsAt(run.seed, true, 220);
    pass(70_000);
    const done = await call<RushResult>('ann', '/api/rush/finish', {
      id: run.id,
      taps,
    });
    expect(done.status).toBe(200);
    expect(done.body.score).toBe(replay(run.seed, true, taps)?.score);
    expect(done.body).toMatchObject({ best: true, rank: 1 });
    // Sending it again, as after a lost reply, gives the same answer and pays nothing more.
    const again = await call('ann', '/api/rush/finish', { id: run.id, taps });
    expect(again).toEqual(done);
    expect((await home('ann')).me).toEqual(done.body.me);
  });

  it('can be saved again after a failure, and pays once', async () => {
    const { body: run } = await call<RushStart>('ann', '/api/rush/start', {});
    const body = { id: run.id, taps: tapsAt(run.seed, true, 220) };
    pass(70_000);
    vi.spyOn(redis, 'zAdd').mockRejectedValueOnce(new Error('down'));
    expect((await call('ann', '/api/rush/finish', body)).status).toBe(500);
    const done = await call<RushResult>('ann', '/api/rush/finish', body);
    expect(done.status).toBe(200);
    expect(done.body.rank).toBe(1);
    await call('ann', '/api/rush/finish', body);
    expect((await home('ann')).me?.stats.rushRuns).toBe(1);
  });

  it('rejects a run that finished before it could have', async () => {
    const { body: run } = await call<RushStart>('ann', '/api/rush/start', {});
    pass(5000);
    const taps = tapsAt(run.seed, true, 220);
    expect(
      (await call('ann', '/api/rush/finish', { id: run.id, taps })).status
    ).toBe(400);
  });

  it("rejects someone else's run", async () => {
    const { body: run } = await call<RushStart>('ann', '/api/rush/start', {});
    pass(40_000);
    expect(
      (await call('ben', '/api/rush/finish', { id: run.id, taps: [] })).status
    ).toBe(400);
  });

  it('shares a score as the player, under one pinned comment', async () => {
    for (const user of ['ann', 'ben']) {
      const { body: run } = await call<RushStart>(user, '/api/rush/start', {});
      pass(70_000);
      await call(user, '/api/rush/finish', {
        id: run.id,
        taps: tapsAt(run.seed, true, 220),
      });
      expect((await call(user, '/api/rush/share', {})).status).toBe(200);
      expect((await call(user, '/api/rush/share', {})).status).toBe(400);
    }
    expect(comments.map(({ runAs }) => runAs)).toEqual(['APP', 'USER', 'USER']);
    expect(comments[1]?.on).toBe(comments[0]?.id);
    expect(comments[2]?.on).toBe(comments[0]?.id);
  });
});

describe('sharing after the pinned comment is gone', () => {
  async function share(user: string) {
    const { body: run } = await call<RushStart>(user, '/api/rush/start', {});
    pass(70_000);
    await call(user, '/api/rush/finish', {
      id: run.id,
      taps: tapsAt(run.seed, true, 220),
    });
    return (await call(user, '/api/rush/share', {})).status;
  }

  it('starts a new one', async () => {
    expect(await share('ann')).toBe(200);
    const [pinned] = comments;
    if (pinned) pinned.deleted = true;
    expect(await share('ben')).toBe(200);
    expect(await share('cat')).toBe(200);
    expect(comments.map(({ runAs }) => runAs)).toEqual([
      'APP',
      'USER',
      'APP',
      'USER',
      'USER',
    ]);
    expect(comments[3]?.on).toBe(comments[2]?.id);
    expect(comments[4]?.on).toBe(comments[2]?.id);
  });

  it('keeps the old one if Reddit only had a hiccup', async () => {
    expect(await share('ann')).toBe(200);
    vi.spyOn(reddit, 'submitComment').mockRejectedValueOnce(new Error('503'));
    expect(await share('ben')).toBe(500);
    expect((await call('ben', '/api/rush/share', {})).status).toBe(200);
    expect(comments.filter(({ runAs }) => runAs === 'APP')).toHaveLength(1);
  });
});

describe('Race', () => {
  it('puts people who join together in one room and pays the winner once', async () => {
    const [ann, ben] = await Promise.all([
      call<RaceRoom>('ann', '/api/race/join', {}),
      call<RaceRoom>('ben', '/api/race/join', {}),
    ]);
    const { id, seed } = ann.body;
    expect(ben.body.id).toBe(id);
    pass(10_000 + 30_500);
    await call('ann', '/api/race/finish', {
      id,
      taps: tapsAt(seed, false, 200),
    });
    expect((await call('ann', '/api/race/settle', { id })).status).toBe(409);
    await call('ben', '/api/race/finish', {
      id,
      taps: tapsAt(seed, false, 400),
    });
    const [a, b] = await Promise.all([
      call<RaceSettled>('ann', '/api/race/settle', { id }),
      call<RaceSettled>('ben', '/api/race/settle', { id }),
    ]);
    expect(a.body.standings.map(({ name }) => name)).toEqual(['ann', 'ben']);
    expect([a.body.xp, b.body.xp]).toEqual([25, 0]);
    expect((await home('ann')).me?.stats.raceWins).toBe(1);
    expect((await home('ben')).me?.stats.raceWins).toBe(0);
    const settled = sent.filter(
      ({ message }) => (message as RaceMessage).t === 'settled'
    );
    expect(settled).toHaveLength(1);
  });

  it('opens a new room once the last one has started', async () => {
    const first = await call<RaceRoom>('ann', '/api/race/join', {});
    pass(9000);
    const second = await call<RaceRoom>('ben', '/api/race/join', {});
    expect(second.body.id).not.toBe(first.body.id);
  });

  it("doesn't count a race alone as a win, but keeps it as a replay", async () => {
    const { body: room } = await call<RaceRoom>('ann', '/api/race/join', {});
    pass(41_000);
    await call('ann', '/api/race/finish', {
      id: room.id,
      taps: tapsAt(room.seed, false, 200),
    });
    const { body } = await call<RaceSettled>('ann', '/api/race/settle', {
      id: room.id,
    });
    expect(body.me.stats.raceWins).toBe(0);
    expect(redis.keys().some((key) => key.startsWith('ghosts:'))).toBe(true);
  });

  it('settles without someone who left', async () => {
    const { body: room } = await call<RaceRoom>('ann', '/api/race/join', {});
    await call('ben', '/api/race/join', {});
    pass(41_000);
    await call('ann', '/api/race/finish', {
      id: room.id,
      taps: tapsAt(room.seed, false, 200),
    });
    pass(5000);
    const { body } = await call<RaceSettled>('ann', '/api/race/settle', {
      id: room.id,
    });
    expect(body.standings).toHaveLength(1);
  });

  it('gives the same answer again if the first one got lost', async () => {
    const { body: room } = await call<RaceRoom>('ann', '/api/race/join', {});
    pass(41_000);
    const body = { id: room.id, taps: tapsAt(room.seed, false, 200) };
    const first = await call<{ score: number }>(
      'ann',
      '/api/race/finish',
      body
    );
    const pops = (await home('ann')).me?.stats.pops;
    pass(10_000);
    const again = await call<{ score: number }>(
      'ann',
      '/api/race/finish',
      body
    );
    expect(again.status).toBe(200);
    expect(again.body.score).toBe(first.body.score);
    expect((await home('ann')).me?.stats.pops).toBe(pops);
  });

  it('can save a result again after a failure', async () => {
    const { body: room } = await call<RaceRoom>('ann', '/api/race/join', {});
    pass(41_000);
    const body = { id: room.id, taps: tapsAt(room.seed, false, 200) };
    vi.spyOn(redis, 'hSet').mockRejectedValueOnce(new Error('down'));
    expect((await call('ann', '/api/race/finish', body)).status).toBe(500);
    expect((await call('ann', '/api/race/finish', body)).status).toBe(200);
    const settled = await call<RaceSettled>('ann', '/api/race/settle', {
      id: room.id,
    });
    expect(settled.body.standings).toHaveLength(1);
  });

  it('says so when a result is too late', async () => {
    const { body: room } = await call<RaceRoom>('ann', '/api/race/join', {});
    pass(10_000 + 30_000 + 4_001);
    const late = await call<{ error: string }>('ann', '/api/race/finish', {
      id: room.id,
      taps: tapsAt(room.seed, false, 200),
    });
    expect(late.status).toBe(409);
    expect(late.body.error).toContain('too late');
  });

  it('keeps people turned away from a full lobby together', async () => {
    for (let i = 0; i < 8; i++) await call(`p${i}`, '/api/race/join', {});
    const full = await redis.get('race:open');
    const ann = await call<RaceRoom>('ann', '/api/race/join', {});
    // Ben looked at the same moment as Ann, so he still sees the full lobby.
    vi.spyOn(redis, 'get').mockResolvedValueOnce(full);
    const ben = await call<RaceRoom>('ben', '/api/race/join', {});
    const cat = await call<RaceRoom>('cat', '/api/race/join', {});
    expect(ann.body.id).not.toBe(full);
    expect(ben.body.id).toBe(ann.body.id);
    expect(cat.body.id).toBe(ann.body.id);
  });

  it('holds eight', async () => {
    const rooms = [];
    for (let i = 0; i < 9; i++) {
      rooms.push((await call<RaceRoom>(`p${i}`, '/api/race/join', {})).body.id);
    }
    expect(new Set(rooms.slice(0, 8)).size).toBe(1);
    expect(rooms[8]).not.toBe(rooms[0]);
  });
});

describe('films', () => {
  it('unlock with levels', async () => {
    await home('ann');
    expect((await call('ann', '/api/film', { film: 'pink' })).status).toBe(400);
    await redis.hSet('player:t2_ann', { xp: '200' });
    expect((await call('ann', '/api/film', { film: 'pink' })).status).toBe(200);
    expect((await home('ann')).me?.film).toBe('pink');
  });
});

describe('forgetting', () => {
  async function playEverything(user: string) {
    await home(user);
    await call(user, '/api/pop', { n: 1, bubbles: plainOnes(1).slice(0, 3) });
    await call(user, '/api/wrap', {});
    const { body: run } = await call<RushStart>(user, '/api/rush/start', {});
    const { body: room } = await call<RaceRoom>(user, '/api/race/join', {});
    pass(70_000 - 28_000);
    await call(user, '/api/race/finish', {
      id: room.id,
      taps: tapsAt(room.seed, false, 300),
    });
    pass(28_000);
    await call(user, '/api/rush/finish', {
      id: run.id,
      taps: tapsAt(run.seed, true, 300),
    });
  }

  /** Runs the cleanup job a few times a day, for a number of days. */
  async function cleanUp(days: number) {
    for (let i = 0; i < days * 4; i++) {
      pass(day / 4);
      const { status } = await call(
        undefined,
        '/internal/scheduler/forget-deleted',
        {}
      );
      expect(status).toBe(200);
    }
  }

  it('removes deleted accounts and leaves everyone else', async () => {
    await playEverything('gone');
    await playEverything('ann');
    deletedAccounts.add('t2_gone');
    await cleanUp(29);
    expect(redis.dump()).not.toContain('gone');
    expect(redis.dump()).toContain('t2_ann');
    expect(posts.filter(({ deleted }) => deleted)).toHaveLength(1);
  });

  it('keeps players whose accounts come back', async () => {
    await playEverything('ann');
    deletedAccounts.add('t2_ann');
    await cleanUp(13);
    deletedAccounts.clear();
    await cleanUp(10);
    // A second absence starts from zero.
    deletedAccounts.add('t2_ann');
    await cleanUp(10);
    expect((await home('ann')).me?.stats.pops).toBeGreaterThan(0);
    expect(posts.some(({ deleted }) => deleted)).toBe(false);
  });

  it('gets through a very large community in time', async () => {
    const players = Array.from({ length: 30_000 }, (_, i) => ({
      member: `t2_p${i}`,
      score: start,
    }));
    await redis.zAdd('players', ...players);
    const asked = new Set<string>();
    vi.spyOn(reddit, 'getUserById').mockImplementation(async (id) => {
      asked.add(id);
      return { id };
    });
    pass(7 * day);
    // Every ten minutes for three and a half days.
    for (let i = 0; i < 504; i++) {
      pass(600_000);
      await call(undefined, '/internal/scheduler/forget-deleted', {});
    }
    expect(asked.size).toBe(30_000);
  }, 60_000);

  it('finishes a deletion that failed half way', async () => {
    await call('ann', '/api/wrap', {});
    pass(8 * day);
    await call('ann', '/api/wrap', {});
    const real = reddit.getPostById;
    vi.spyOn(reddit, 'getPostById')
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error('503'));
    expect((await call('ann', '/api/forget-me', {})).status).toBe(500);
    expect(posts.map(({ deleted }) => deleted)).toEqual([true, false]);
    expect((await call('ann', '/api/forget-me', {})).status).toBe(200);
    expect(posts.map(({ deleted }) => deleted)).toEqual([true, true]);
    expect(redis.dump()).not.toContain('ann');
  });

  it('copes with a wrap that is already deleted', async () => {
    await call('ann', '/api/wrap', {});
    for (const saved of posts) saved.deleted = true;
    expect((await call('ann', '/api/forget-me', {})).status).toBe(200);
    expect(redis.dump()).not.toContain('ann');
  });

  it('carries on past an account that fails', async () => {
    await call('bad', '/api/rush/start', {});
    await call('gone', '/api/rush/start', {});
    deletedAccounts.add('t2_gone');
    const real = reddit.getUserById;
    vi.spyOn(reddit, 'getUserById').mockImplementation(async (id) => {
      if (id === 't2_bad') throw new Error('503');
      return real(id);
    });
    await cleanUp(29);
    expect(redis.dump()).not.toContain('gone');
    expect(redis.dump()).toContain('t2_bad');
  });

  it('drops names from a sheet in time, even if others keep popping it', async () => {
    const [a, b, c, d] = plainOnes(1);
    await call('gone', '/api/pop', { n: 1, bubbles: [a] });
    await call('gone', '/api/guess', { n: 1, pick: guessOptions(post, 1)[0] });
    await call('gone', '/api/forget-me', {});
    for (const bubble of [b, c, d]) {
      pass(10 * day - 1);
      await call('ann', '/api/pop', { n: 1, bubbles: [bubble] });
    }
    expect(redis.dump()).not.toContain('gone');
  });

  it('drops names in time when the sheet is finished late', async () => {
    await call('gone', '/api/pop', { n: 1, bubbles: plainOnes(1).slice(0, 1) });
    await call('gone', '/api/forget-me', {});
    pass(27 * day);
    await finishSheet('ann', 1);
    pass(3 * day);
    expect(redis.dump()).not.toContain('gone');
  });

  it('saves nothing about someone who only looks, even after erasing their data', async () => {
    await home('gone');
    expect(redis.dump()).not.toContain('"gone"');
    await playEverything('gone');
    await call('gone', '/api/forget-me', {});
    // The page loads again straight after.
    await home('gone');
    expect(await redis.zScore('players', 't2_gone')).toBeUndefined();
    expect(await redis.hGet('names', 't2_gone')).toBeUndefined();
  });

  it('pays nothing to a racer who erased their data before the end', async () => {
    const { body: room } = await call<RaceRoom>('gone', '/api/race/join', {});
    await call('ann', '/api/race/join', {});
    pass(41_000);
    for (const [user, gap] of [
      ['gone', 200],
      ['ann', 400],
    ] as const) {
      const taps = tapsAt(room.seed, false, gap);
      await call(user, '/api/race/finish', { id: room.id, taps });
    }
    await call('gone', '/api/forget-me', {});
    await call('ann', '/api/race/settle', { id: room.id });
    expect(await redis.hGetAll('player:t2_gone')).toEqual({});
  });

  it('drops a replay after 30 days, even if others keep racing', async () => {
    const ghost = (at: number) =>
      JSON.stringify({ name: 'x', film: 'clear', score: 1, curve: [1], at });
    await redis.hSet('ghosts:1', {
      t2_old: ghost(start - 30 * day),
      t2_new: ghost(start - 29 * day),
    });
    await call(undefined, '/internal/scheduler/forget-deleted', {});
    expect(await redis.hKeys('ghosts:1')).toEqual(['t2_new']);
  });

  it('removes what a deleted post stored', async () => {
    await call('ann', '/api/pop', { n: 1, bubbles: [0] });
    await call(undefined, '/internal/trigger/post-delete', {
      postId: post,
      type: 'PostDelete',
    });
    expect(redis.keys().filter((key) => key.includes(post))).toEqual([]);
  });
});

describe('scheduled posts', () => {
  it('follow the setting and never double up', async () => {
    const run = () => call(undefined, '/internal/scheduler/auto-post', {});
    await run();
    expect(posts).toHaveLength(0);
    settingValues.autoPost = ['daily'];
    await run();
    await run();
    expect(posts).toHaveLength(1);
    pass(86_400_000);
    await run();
    expect(posts).toHaveLength(2);
  });

  it('try again later the same day after a failure, but not forever', async () => {
    const run = () => call(undefined, '/internal/scheduler/auto-post', {});
    settingValues.autoPost = ['daily'];
    const submit = vi
      .spyOn(reddit, 'submitCustomPost')
      .mockRejectedValueOnce(new Error('503'));
    expect((await run()).status).toBe(500);
    expect((await run()).status).toBe(200);
    await run();
    expect(posts).toHaveLength(1);
    pass(day);
    submit.mockClear();
    submit.mockRejectedValue(new Error('503'));
    for (let i = 0; i < 6; i++) await run();
    expect(submit).toHaveBeenCalledTimes(3);
  });
});
