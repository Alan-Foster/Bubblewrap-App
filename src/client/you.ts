import { navigateTo, showLoginPrompt } from '@devvit/web/client';
import type { Me, WrapResponse } from '../shared/api';
import { Kind } from '../shared/board';
import {
  badges,
  dailyPopLimit,
  filmIds,
  films,
  levelFor,
  xpForLevel,
  type FilmId,
} from '../shared/progress';
import { button, el, number } from './dom';
import { bubblePicture } from './film';
import { messageOf, post } from './net';
import type { Screen, ScreenContext } from './screens';

export function youScreen(app: ScreenContext, canWrap: () => boolean): Screen {
  const root = el('div', { class: 'screen' });
  let gone = false;

  function show(): void {
    const { me } = app;
    root.replaceChildren(
      ...(me
        ? [
            profile(me),
            filmPicker(me),
            ...(canWrap() ? [wrapCard()] : []),
            badgeCard(me),
            dataCard(),
          ]
        : [
            el(
              'section',
              { class: 'card' },
              el('h1', {}, 'You'),
              el('p', {}, 'Log in to keep your level, films and badges.'),
              button('Log in', () => showLoginPrompt(), 'button primary')
            ),
          ])
    );
  }

  function profile({ name, stats, today }: Me): HTMLElement {
    const level = levelFor(stats.xp);
    const from = xpForLevel(level);
    const to = xpForLevel(level + 1);
    const bar = el('i');
    bar.style.width = `${((stats.xp - from) / (to - from)) * 100}%`;
    const fact = (label: string, value: string): HTMLElement =>
      el('div', {}, el('dt', {}, label), el('dd', {}, value));
    return el(
      'section',
      { class: 'card' },
      el('h1', {}, `u/${name}`),
      el(
        'p',
        {},
        `Level ${level}. ${number(to - stats.xp)} XP to level ${level + 1}.`
      ),
      el('div', { class: 'meter', 'aria-hidden': 'true' }, bar),
      el(
        'dl',
        { class: 'facts' },
        fact('Bubbles popped', number(stats.pops)),
        fact('Today', `${number(today)} of ${number(dailyPopLimit)}`),
        fact('Days in a row', number(stats.streak)),
        fact('Best Rush', number(stats.rushBest)),
        fact('Races won', number(stats.raceWins)),
        fact('Right guesses', number(stats.guesses))
      )
    );
  }

  function filmPicker(me: Me): HTMLElement {
    const level = levelFor(me.stats.xp);
    const problem = el('p', { class: 'problem', role: 'alert' });
    const choose = (film: FilmId): void => {
      post<Me>('film', { film }).then(
        (next) => app.setMe(next),
        (error: unknown) => (problem.textContent = messageOf(error))
      );
    };
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Your film'),
      el(
        'p',
        {},
        "What your Rush and Race sheets are made of. It's also the color others see when you pop."
      ),
      el(
        'div',
        { class: 'films' },
        ...filmIds.map((id) => {
          const locked = level < films[id].level;
          const choice = el(
            'button',
            {
              type: 'button',
              class: 'film',
              disabled: locked,
              'aria-pressed': String(me.film === id),
              onclick: () => choose(id),
            },
            bubblePicture(id, Kind.plain, 44),
            el('span', {}, films[id].name),
            locked && el('small', {}, `Level ${films[id].level}`)
          );
          return choice;
        })
      ),
      problem
    );
  }

  function wrapCard(): HTMLElement {
    const problem = el('p', { class: 'problem', role: 'alert' });
    const make = button('Open my wrap', () => {
      make.disabled = true;
      problem.textContent = '';
      post<WrapResponse>('wrap').then(
        ({ url }) => navigateTo(url),
        (error: unknown) => {
          make.disabled = false;
          problem.textContent = messageOf(error);
        }
      );
    });
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Your own wrap'),
      el(
        'p',
        {},
        "A post of your own in this community, with your username in the title. Bubbles other people pop there count for you on the Wraps board. If you don't have one from the last 7 days, this creates it."
      ),
      make,
      problem
    );
  }

  function badgeCard({ stats }: Me): HTMLElement {
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Badges'),
      el(
        'ul',
        { class: 'badges' },
        ...badges(stats).map(({ name, how, goal, have }) => {
          const earned = have >= goal;
          const progress =
            goal > 1 && !earned ? ` (${number(have)} of ${number(goal)})` : '';
          return el(
            'li',
            { class: earned ? 'earned' : '' },
            el('strong', {}, name),
            el('span', {}, `${how}${progress}`),
            earned && el('em', {}, 'Earned')
          );
        })
      )
    );
  }

  function dataCard(): HTMLElement {
    const box = el('section', { class: 'card quiet' });
    const ask = (): void =>
      box.replaceChildren(
        el(
          'p',
          {},
          'This permanently erases your level, badges, scores and your own wrap post. Comments you shared stay on Reddit until you delete them there.'
        ),
        el(
          'div',
          { class: 'actions' },
          button('Delete my data', () => void erase(), 'button danger'),
          button('Keep it', idle)
        )
      );
    const idle = (): void =>
      box.replaceChildren(button('Delete my Bubblewrap data', ask, 'link'));
    const erase = async (): Promise<void> => {
      box.querySelectorAll('button').forEach((node) => (node.disabled = true));
      try {
        await post('forget-me');
        if (!gone) location.reload();
      } catch (error) {
        idle();
        box.append(
          el('p', { class: 'problem', role: 'alert' }, messageOf(error))
        );
      }
    };
    idle();
    return box;
  }

  show();
  return {
    root,
    refresh: show,
    destroy() {
      gone = true;
    },
  };
}
