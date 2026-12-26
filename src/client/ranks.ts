import {
  boardNames,
  periodNames,
  type BoardName,
  type PeriodName,
  type RankRow,
  type RanksResponse,
} from '../shared/api';
import { button, el, number } from './dom';
import { get, messageOf } from './net';
import type { Screen, ScreenContext } from './screens';

const boards: Record<
  BoardName,
  { name: string; about: string; empty: string }
> = {
  pops: {
    name: 'Pops',
    about: 'Bubbles popped, up to 5,000 a day each.',
    empty: 'Nobody has popped a bubble yet. Yours would be the first.',
  },
  rush: {
    name: 'Rush',
    about: "Each player's best Rush score.",
    empty: 'No Rush scores yet. Set the first one.',
  },
  wraps: {
    name: 'Wraps',
    about: 'Bubbles other people popped on your own wrap.',
    empty: 'No personal wraps have been popped yet.',
  },
};
const periods: Record<PeriodName, string> = {
  day: 'Today',
  week: 'Week',
  month: 'Month',
  year: 'Year',
  all: 'All time',
};

export function ranksScreen(app: ScreenContext): Screen {
  let board: BoardName = 'pops';
  let period: PeriodName = 'day';
  let asked = 0;
  const about = el('p');
  const list = el('div', { class: 'ranks', 'aria-live': 'polite' });
  const boardRow = el('div', {
    class: 'choices',
    role: 'group',
    'aria-label': 'Leaderboard',
  });
  const periodRow = el('div', {
    class: 'choices thin',
    role: 'group',
    'aria-label': 'Period',
  });
  const root = el(
    'div',
    { class: 'screen' },
    el(
      'section',
      { class: 'card' },
      el('h1', {}, 'Ranks'),
      boardRow,
      periodRow,
      about,
      list
    )
  );

  const choices = <T extends string>(
    row: HTMLElement,
    names: readonly T[],
    label: (name: T) => string,
    current: T,
    choose: (name: T) => void
  ): void => {
    row.replaceChildren(
      ...names.map((name) => {
        const choice = button(label(name), () => choose(name), 'choice');
        choice.setAttribute('aria-pressed', String(name === current));
        return choice;
      })
    );
  };

  const line = (row: RankRow): HTMLElement =>
    el(
      'li',
      { class: row.name === app.me?.name ? 'mine' : '' },
      el('b', {}, String(row.rank)),
      el('span', {}, row.name),
      el('strong', {}, number(row.score))
    );

  async function load(): Promise<void> {
    const turn = ++asked;
    choices(
      boardRow,
      boardNames,
      (name) => boards[name].name,
      board,
      (name) => {
        board = name;
        void load();
      }
    );
    choices(
      periodRow,
      periodNames,
      (name) => periods[name],
      period,
      (name) => {
        period = name;
        void load();
      }
    );
    about.textContent = boards[board].about;
    list.classList.add('loading');
    try {
      const { rows, me } = await get<RanksResponse>(
        `ranks?board=${board}&period=${period}`
      );
      if (turn !== asked) return;
      const listed = rows.some(({ rank }) => rank === me?.rank);
      list.replaceChildren(
        ...(rows.length > 0
          ? [el('ol', {}, ...rows.map(line))]
          : [el('p', { class: 'empty' }, boards[board].empty)]),
        ...(me && !listed ? [el('ol', { class: 'off-list' }, line(me))] : [])
      );
    } catch (error) {
      if (turn !== asked) return;
      list.replaceChildren(
        el('p', { class: 'problem' }, messageOf(error)),
        button('Try again', () => void load())
      );
    } finally {
      if (turn === asked) list.classList.remove('loading');
    }
  }

  void load();
  return {
    root,
    destroy() {
      asked++;
    },
  };
}
