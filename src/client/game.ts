import type { HomeResponse, Me } from '../shared/api';
import { button, el } from './dom';
import { get, messageOf } from './net';
import { ParcelView } from './parcel';
import { raceScreen } from './race';
import { ranksScreen } from './ranks';
import { rushScreen } from './rush';
import type { Screen, ScreenContext } from './screens';
import { youScreen } from './you';

const tabs = {
  parcel: 'Parcel',
  rush: 'Rush',
  race: 'Race',
  ranks: 'Ranks',
  you: 'You',
} as const;
type Tab = keyof typeof tabs;
const tabIds = Object.keys(tabs) as Tab[];

let me: Me | undefined;
let canWrap = false;
let current: Screen | undefined;

const app: ScreenContext = {
  get me() {
    return me;
  },
  setMe(next) {
    me = next;
    current?.refresh?.();
  },
  setPlaying(playing) {
    document.body.classList.toggle('playing', playing);
  },
};

function makeScreen(tab: Tab): Screen {
  switch (tab) {
    case 'parcel': {
      const view = new ParcelView({
        inline: false,
        onMe: (next) => (me = next),
      });
      return { root: view.root, destroy: () => view.destroy() };
    }
    case 'rush':
      return rushScreen(app);
    case 'race':
      return raceScreen(app);
    case 'ranks':
      return ranksScreen(app);
    case 'you':
      return youScreen(app, () => canWrap);
  }
}

const main = el('main');
const buttons = new Map(
  tabIds.map((id) => [id, button(tabs[id], () => open(id), 'tab')])
);

function open(tab: Tab): void {
  current?.destroy();
  current = makeScreen(tab);
  main.replaceChildren(current.root);
  main.scrollTop = 0;
  for (const [id, node] of buttons) {
    if (id === tab) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
}

document
  .getElementById('app')
  ?.append(
    main,
    el('nav', { class: 'tabs', 'aria-label': 'Sections' }, ...buttons.values())
  );

const first =
  tabIds.find((id) => id === document.body.dataset.screen) ?? 'parcel';

/** Rush and Race need to know who is playing, and a failed load must not look like being logged out. */
async function load(): Promise<void> {
  try {
    const home = await get<HomeResponse>('home');
    canWrap = home.canWrap;
    me = home.me;
    document.body.classList.remove('playing');
    open(first);
  } catch (error) {
    main.replaceChildren(
      el(
        'div',
        { class: 'screen' },
        el(
          'section',
          { class: 'card' },
          el('p', { role: 'alert' }, messageOf(error)),
          button('Try again', () => void load(), 'button primary')
        )
      )
    );
  }
}

// The tabs stay hidden until there's something to show.
document.body.classList.add('playing');
void load();
