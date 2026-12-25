import type { Me, RushResult, RushStart } from '../shared/api';
import { Kind } from '../shared/board';
import { button, el, number } from './dom';
import { bubblePicture } from './film';
import { messageOf, post } from './net';
import { TimedRun, type RunEnd } from './run';
import type { Screen, ScreenContext } from './screens';

const countdownMs = 3000;

const legend: [Kind, string][] = [
  [Kind.gold, 'Gold: 60 points'],
  [Kind.soap, 'Soap: 150 points'],
  [Kind.pocket, 'Air pocket: pops its neighbors'],
  [Kind.clock, 'Clock: 2 more seconds'],
  [Kind.tape, 'Taped: breaks your combo'],
];

/** Thirty seconds, alone, against the board. */
export function rushScreen(app: ScreenContext): Screen {
  const root = el('div', { class: 'screen' });
  let run: TimedRun | undefined;
  let gone = false;

  function intro(problem = ''): void {
    const best = app.me?.stats.rushBest ?? 0;
    const film = app.me?.film ?? 'clear';
    root.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h1', {}, 'Rush'),
        el(
          'p',
          {},
          'Pop as many as you can in 30 seconds. Keep popping quickly to build a combo of up to 5x. Finish a row or a whole sheet for a bonus.'
        ),
        el(
          'ul',
          { class: 'legend' },
          ...legend.map(([kind, text]) =>
            el('li', {}, bubblePicture(film, kind, 34), text)
          )
        ),
        best > 0 &&
          el(
            'p',
            { class: 'best' },
            'Your best: ',
            el('strong', {}, number(best))
          ),
        !app.me &&
          el('p', {}, "You're not logged in, so this score won't be saved."),
        problem !== '' && el('p', { class: 'problem', role: 'alert' }, problem),
        button('Start', () => void start(), 'button primary big')
      )
    );
  }

  async function start(): Promise<void> {
    root.querySelectorAll('button').forEach((node) => (node.disabled = true));
    let session: RushStart | undefined;
    if (app.me) {
      try {
        session = await post<RushStart>('rush/start');
      } catch (error) {
        if (!gone) intro(messageOf(error));
        return;
      }
    }
    if (gone) return;
    app.setPlaying(true);
    run = new TimedRun();
    root.replaceChildren(run.root);
    const end = await run.play({
      seed: session?.seed ?? String(Math.random()),
      clocks: true,
      film: app.me?.film ?? 'clear',
      startAt: performance.now() + countdownMs,
    });
    run.destroy();
    run = undefined;
    app.setPlaying(false);
    if (end && !gone) await finish(end, session);
  }

  async function finish(
    end: RunEnd,
    session: RushStart | undefined
  ): Promise<void> {
    const { game } = end;
    const extra = el('div', { class: 'result-more', role: 'status' });
    const again = button('Play again', () => void start(), 'button primary');
    root.replaceChildren(
      el(
        'section',
        { class: 'card result' },
        el('h1', {}, number(game.score)),
        el(
          'p',
          {},
          `points from ${number(game.pops)} bubbles. Longest combo ${number(game.bestStreak)}, full sheets ${game.sheet}.`
        ),
        extra,
        el('div', { class: 'actions' }, again)
      )
    );
    if (!session) {
      extra.append(
        el('p', {}, "This score wasn't saved because you're not logged in.")
      );
      return;
    }
    await save(end, session, extra);
  }

  async function save(
    end: RunEnd,
    session: RushStart,
    extra: HTMLElement
  ): Promise<void> {
    extra.replaceChildren(el('p', {}, 'Saving your score…'));
    try {
      const result = await post<RushResult>('rush/finish', {
        id: session.id,
        taps: end.taps,
      });
      app.setMe(result.me);
      showSaved(result, extra);
    } catch (error) {
      extra.replaceChildren(
        el('p', { class: 'problem' }, messageOf(error)),
        button('Try saving again', () => void save(end, session, extra))
      );
    }
  }

  function showSaved(result: RushResult, extra: HTMLElement): void {
    const place = result.rank
      ? `You're number ${number(result.rank)} on today's board. `
      : '';
    extra.replaceChildren(
      ...(result.best ? [el('p', { class: 'stamp' }, 'New best')] : []),
      el(
        'p',
        {},
        `${place}${result.xp > 0 ? `+${number(result.xp)} XP.` : ''}`
      ),
      ...(result.score > 0 ? [shareBox(result.me)] : [])
    );
  }

  function shareBox(me: Me): HTMLElement {
    const box = el('div', { class: 'share' });
    const share = button(`Comment my score as u/${me.name}`, () => {
      share.disabled = true;
      post('rush/share').then(
        () =>
          box.replaceChildren(el('p', {}, 'Your score is in the comments.')),
        (error: unknown) => {
          share.disabled = false;
          box.querySelector('.problem')?.remove();
          box.append(
            el('p', { class: 'problem', role: 'alert' }, messageOf(error))
          );
        }
      );
    });
    box.append(
      share,
      el(
        'p',
        { class: 'small' },
        'Posts a public comment on this post from your account.'
      )
    );
    return box;
  }

  intro();
  return {
    root,
    refresh: () => {
      if (root.querySelector('.legend')) intro();
    },
    destroy() {
      gone = true;
      run?.destroy();
      app.setPlaying(false);
    },
  };
}
