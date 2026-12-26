import {
  connectRealtime,
  disconnectRealtime,
  showLoginPrompt,
} from '@devvit/web/client';
import {
  raceChannel,
  type Ghost,
  type RaceFinishResponse,
  type RaceMessage,
  type Racer,
  type RaceRoom,
  type RaceSettled,
} from '../shared/api';
import { films } from '../shared/progress';
import type { Tap } from '../shared/rush';
import { button, el, number, wait } from './dom';
import { ApiError, messageOf, post } from './net';
import { TimedRun } from './run';
import type { Screen, ScreenContext } from './screens';

const progressMs = 1000;
/** Replays make up the numbers until this many are racing. */
const fullField = 4;

type Lane = Racer & { ghost?: Ghost };

/** Everyone gets the same sheets at the same moment. The best score after 30 seconds wins. */
export function raceScreen(app: ScreenContext): Screen {
  const root = el('div', { class: 'screen' });
  let gone = false;
  let run: TimedRun | undefined;
  let channel: string | undefined;
  let countdown = 0;

  function leave(): void {
    window.clearInterval(countdown);
    if (channel) disconnectRealtime(channel);
    channel = undefined;
    run?.destroy();
    run = undefined;
  }

  function intro(problem = ''): void {
    root.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h1', {}, 'Race'),
        el(
          'p',
          {},
          'Up to eight people pop the same sheets at the same time for 30 seconds. The highest score wins.'
        ),
        el(
          'p',
          {},
          'If the lobby is quiet, you also race replays of runs people finished earlier. Only live races count as wins.'
        ),
        problem !== '' && el('p', { class: 'problem', role: 'alert' }, problem),
        app.me
          ? button('Join a race', () => void join(), 'button primary big')
          : button(
              'Log in to race',
              () => showLoginPrompt(),
              'button primary big'
            )
      )
    );
  }

  async function join(): Promise<void> {
    root.querySelectorAll('button').forEach((node) => (node.disabled = true));
    const { me } = app;
    if (!me) return;
    let room: RaceRoom;
    try {
      room = await post<RaceRoom>('race/join');
    } catch (error) {
      if (!gone) intro(messageOf(error));
      return;
    }
    if (gone) return;
    const startAt = performance.now() + room.startsIn;
    let racers = room.racers;
    let standings: Racer[] | undefined;
    const lanes = el('ol', { class: 'lanes' });

    const field = (elapsed: number): Lane[] => {
      const ghosts = room.ghosts.slice(
        0,
        Math.max(0, fullField - racers.length)
      );
      return [
        ...racers,
        ...ghosts.map((ghost): Lane => {
          const second = Math.floor(elapsed / 1000) - 1;
          const score =
            elapsed <= 0
              ? 0
              : (ghost.curve[Math.min(second, ghost.curve.length - 1)] ?? 0);
          return {
            name: ghost.name,
            film: ghost.film,
            score,
            done: true,
            ghost,
          };
        }),
      ];
    };
    const showLanes = (elapsed: number): void => {
      const all = field(elapsed);
      const most = Math.max(1, ...all.map(({ score }) => score));
      lanes.replaceChildren(
        ...all.map((lane) => {
          const bar = el('i');
          bar.style.width = `${(lane.score / most) * 100}%`;
          bar.style.background = films[lane.film].colour;
          return el(
            'li',
            { class: !lane.ghost && lane.name === me.name ? 'mine' : '' },
            bar,
            el('span', {}, lane.name),
            lane.ghost && el('small', {}, 'replay'),
            el('strong', {}, number(lane.score))
          );
        })
      );
    };
    const update = (name: string, score: number, done: boolean): void => {
      racers = racers.map((racer) =>
        racer.name === name
          ? {
              ...racer,
              score: done ? score : Math.max(score, racer.score),
              done,
            }
          : racer
      );
    };

    channel = raceChannel(room.id);
    connectRealtime<RaceMessage>({
      channel,
      onMessage(message) {
        if (message.t === 'join') {
          racers = message.racers;
          showLanes(0);
        } else if (message.t === 'score') {
          if (message.by === me.name) return;
          // They may have joined before this page started listening.
          if (!racers.some(({ name }) => name === message.by)) {
            const { by: name, film, score, done } = message;
            racers = [...racers, { name, film, score, done }];
          } else update(message.by, message.score, message.done);
        } else standings = message.standings;
      },
    });

    // The lobby
    const clock = el('strong', { class: 'lobby-clock', role: 'timer' });
    root.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h1', {}, 'Race starts in ', clock),
        lanes
      )
    );
    showLanes(0);
    const showClock = (): void => {
      const left = Math.max(0, Math.ceil((startAt - performance.now()) / 1000));
      clock.textContent = String(left);
    };
    showClock();
    await new Promise<void>((resolve) => {
      countdown = window.setInterval(() => {
        showClock();
        if (gone || startAt - performance.now() <= 3000) {
          window.clearInterval(countdown);
          resolve();
        }
      }, 100);
    });
    if (gone) return;

    // The race
    app.setPlaying(true);
    run = new TimedRun(lanes);
    root.replaceChildren(run.root);
    let sentAt = 0;
    let shownAt = 0;
    const end = await run.play({
      seed: room.seed,
      clocks: false,
      film: me.film,
      startAt,
      onScore(score, elapsed) {
        update(me.name, score, false);
        if (elapsed - shownAt >= 200) {
          shownAt = elapsed;
          showLanes(elapsed);
        }
        if (elapsed - sentAt >= progressMs) {
          sentAt = elapsed;
          // Only for show, so one that gets lost doesn't matter.
          post('race/progress', { id: room.id, score }).catch(() => {});
        }
      },
    });
    run.destroy();
    run = undefined;
    app.setPlaying(false);
    if (!end || gone) return;

    // The finish
    root.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h1', {}, number(end.game.score)),
        el('p', { role: 'status' }, 'Waiting for everyone to finish…')
      )
    );
    try {
      await sendFinish(room.id, end.taps);
      const settled = await settle(room.id, () => standings !== undefined);
      if (gone) return;
      app.setMe(settled.me);
      showResult(
        settled,
        field(Infinity).filter((lane) => lane.ghost),
        me.name
      );
    } catch (error) {
      if (!gone) intro(messageOf(error));
    } finally {
      leave();
    }
  }

  /** Tries again if the connection drops, so a blip doesn't cost anyone the race. */
  async function sendFinish(id: string, taps: Tap[]): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await post<RaceFinishResponse>('race/finish', { id, taps });
        return;
      } catch (error) {
        // 429 means the first one did arrive and is still being saved.
        const again =
          error instanceof ApiError &&
          (error.status === 0 || error.status === 429 || error.status >= 500);
        if (!again || attempt >= 3) throw error;
        await wait(600);
      }
    }
  }

  async function settle(
    id: string,
    ready: () => boolean
  ): Promise<RaceSettled> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await post<RaceSettled>('race/settle', { id });
      } catch (error) {
        const waiting =
          error instanceof ApiError &&
          (error.status === 409 || error.status === 0);
        if (!waiting || attempt >= 12) throw error;
        for (let i = 0; i < 6 && !ready(); i++) await wait(150);
      }
    }
  }

  function showResult(
    settled: RaceSettled,
    ghosts: Lane[],
    name: string
  ): void {
    const live: Lane[] = settled.standings;
    const all = [...live, ...ghosts].sort((a, b) => b.score - a.score);
    const place = live.findIndex((racer) => racer.name === name) + 1;
    const alone = live.length < 2;
    const beaten = ghosts.filter(
      ({ score }) => score < (live[place - 1]?.score ?? 0)
    ).length;
    let title = place === 1 ? 'You won' : `You came ${ordinal(place)}`;
    if (alone)
      title =
        ghosts.length > 0
          ? `You beat ${beaten} of ${ghosts.length} replays`
          : 'Run saved';
    root.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h1', {}, title),
        el(
          'ol',
          { class: 'standings' },
          ...all.map((lane) =>
            el(
              'li',
              { class: !lane.ghost && lane.name === name ? 'mine' : '' },
              el('span', {}, lane.name),
              lane.ghost && el('small', {}, 'replay'),
              el('strong', {}, number(lane.score))
            )
          )
        ),
        settled.xp > 0 &&
          el('p', {}, `+${settled.xp} XP for the racers you beat.`),
        alone &&
          el(
            'p',
            {},
            'Nobody else joined this time. Others can now race your replay.'
          ),
        el(
          'div',
          { class: 'actions' },
          button('Race again', () => void join(), 'button primary')
        )
      )
    );
  }

  intro();
  return {
    root,
    refresh: () => {
      if (!channel && !root.querySelector('.standings')) intro();
    },
    destroy() {
      gone = true;
      leave();
      app.setPlaying(false);
    },
  };
}

function ordinal(place: number): string {
  return (
    [
      '',
      'first',
      'second',
      'third',
      'fourth',
      'fifth',
      'sixth',
      'seventh',
      'eighth',
    ][place] ?? 'last'
  );
}
