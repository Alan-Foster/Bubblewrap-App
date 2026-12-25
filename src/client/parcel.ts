import {
  connectRealtime,
  disconnectRealtime,
  showLoginPrompt,
} from '@devvit/web/client';
import {
  parcelChannel,
  type GuessResponse,
  type HereResponse,
  type HomeResponse,
  type Me,
  type ParcelMessage,
  type ParcelState,
  type PopResponse,
} from '../shared/api';
import { Kind, neighbours, parcelBoard, type Board } from '../shared/board';
import { guessOptions, items, parcelItem, type ItemId } from '../shared/items';
import { films } from '../shared/progress';
import { button, el, number, wait } from './dom';
import { itemPicture } from './items';
import { ApiError, get, messageOf, post } from './net';
import { Sheet } from './sheet';
import {
  buzz,
  isMuted,
  openSound,
  popSound,
  setMuted,
  specialSound,
} from './sound';

const flushMs = 160;
const checkInMs = 20_000;

/** The shared sheet: everyone looking at the post pops the same bubbles. */
export class ParcelView {
  readonly root: HTMLElement;
  me: Me | undefined;
  #onMe: (me: Me) => void;
  #sheet: Sheet;
  #state: ParcelState | undefined;
  #board: Board | undefined;
  /** Tapped here but not yet sent. */
  #waiting: number[] = [];
  #sending = false;
  #flushTimer = 0;
  #checkTimer = 0;
  /** True while one parcel is being opened and the next brought in. */
  #opening = false;
  #next: ParcelState | undefined;
  #credit: { by: string; mvp: string; mvpPops: number } | undefined;
  #channel: string | undefined;
  #gone = false;
  /** True while the sheet shows pops that never counted, because the server was out of reach. */
  #owesReset = false;
  #askedToLogIn = false;

  #parcelCell = el('strong');
  #owner = el('span', { class: 'cell-note' });
  #totalCell = el('strong');
  #hereCell = el('strong');
  #barcode = el('div', { class: 'barcode', 'aria-hidden': 'true' });
  #left = el('p', { class: 'left', role: 'status' });
  #stage = el('div', { class: 'stage' });
  #guess = el('div', { class: 'guess' });
  #notice = el('p', { class: 'notice', role: 'status' });

  constructor(options: { inline: boolean; onMe?: (me: Me) => void }) {
    this.#onMe = options.onMe ?? (() => {});
    this.#sheet = new Sheet({
      touch: options.inline ? 'tap' : 'swipe',
      label: 'Shared bubble wrap. Use the arrow keys to move and Space to pop.',
      onPop: (i) => this.#pop(i),
    });
    const mute = button(
      isMuted() ? 'Sound off' : 'Sound on',
      () => {
        setMuted(!isMuted());
        mute.textContent = isMuted() ? 'Sound off' : 'Sound on';
      },
      'mute'
    );
    this.#stage.append(this.#sheet.canvas, this.#notice);
    this.root = el(
      'section',
      { class: 'parcel', 'aria-label': 'Shared parcel' },
      el(
        'header',
        { class: 'label' },
        el(
          'div',
          { class: 'cells' },
          el(
            'div',
            { class: 'cell cell-main' },
            el('span', {}, 'Parcel'),
            this.#parcelCell,
            this.#owner
          ),
          el(
            'div',
            { class: 'cell' },
            el('span', {}, 'Community pops'),
            this.#totalCell
          ),
          el(
            'div',
            { class: 'cell' },
            el('span', {}, 'Popping now'),
            this.#hereCell
          )
        ),
        el('div', { class: 'scan' }, this.#barcode, this.#left, mute)
      ),
      this.#stage,
      this.#guess
    );
    this.#note('Loading the sheet…');
    void this.#load();
    document.addEventListener('visibilitychange', this.#onVisible);
    window.addEventListener('online', this.#onVisible);
    this.#checkTimer = window.setInterval(
      () => void this.#checkIn(),
      checkInMs
    );
  }

  destroy(): void {
    this.#gone = true;
    void this.#flush();
    window.clearInterval(this.#checkTimer);
    document.removeEventListener('visibilitychange', this.#onVisible);
    window.removeEventListener('online', this.#onVisible);
    if (this.#channel) disconnectRealtime(this.#channel);
    this.#sheet.destroy();
  }

  #onVisible = (): void => {
    if (document.visibilityState === 'visible') void this.#checkIn();
  };

  #note(text: string, action?: HTMLElement): void {
    this.#notice.replaceChildren(text, ...(action ? [' ', action] : []));
    this.#notice.hidden = !text;
  }

  #setMe(me: Me): void {
    this.me = me;
    this.#onMe(me);
  }

  async #load(): Promise<void> {
    try {
      const { parcel, me } = await get<HomeResponse>('home');
      if (this.#gone) return;
      if (me) this.#setMe(me);
      const first = !this.#state;
      if (!first && parcel.n > (this.#state?.n ?? 0)) {
        this.#next = parcel;
        await this.#open();
        return;
      }
      this.#show(parcel);
      this.#note('');
      if (first) {
        void this.#sheet.arrive();
        this.#listen(parcel.postId);
      }
    } catch (error) {
      this.#note(
        messageOf(error),
        button('Try again', () => void this.#load(), 'link')
      );
    }
  }

  #listen(postId: string): void {
    this.#channel = parcelChannel(postId);
    connectRealtime<ParcelMessage>({
      channel: this.#channel,
      onMessage: (message) => this.#receive(message),
      // Anything popped before the connection opened, or while it was down, is fetched now.
      onConnect: () => void this.#checkIn(),
    });
  }

  #show(state: ParcelState): void {
    const same = this.#state?.n === state.n;
    this.#state = state;
    this.#board = parcelBoard(state.postId, state.n);
    if (same) this.#sheet.sync(state.popped);
    else {
      this.#sheet.set(
        this.#board,
        'clear',
        state.popped,
        itemPicture(parcelItem(state.postId, state.n))
      );
      this.#showGuess();
    }
    this.#showLabel();
  }

  #showLabel(): void {
    const state = this.#state;
    const board = this.#board;
    if (!state || !board) return;
    const size = board.kinds.length;
    const popped = this.#sheet.poppedCount;
    this.#parcelCell.textContent = `No. ${number(state.n)}`;
    this.#owner.textContent = state.owner ? `u/${state.owner}'s wrap` : '';
    this.#totalCell.textContent = number(state.total);
    this.#hereCell.textContent = number(state.here);
    const left = size - popped;
    this.#left.textContent = left === 1 ? '1 bubble left' : `${left} left`;
    if (this.#barcode.childElementCount !== size) {
      this.#barcode.replaceChildren(
        ...board.kinds.map((_, i) => {
          const bar = el('i');
          bar.style.flexGrow = String(1 + ((i * 7 + state.n * 3) % 3));
          return bar;
        })
      );
    }
    [...this.#barcode.children].forEach((bar, i) =>
      bar.classList.toggle('on', i < popped)
    );
  }

  // Popping

  #pop(i: number): void {
    const { me } = this;
    const board = this.#board;
    const state = this.#state;
    if (!board || !state || this.#opening) return;
    if (!me) {
      this.#note(
        'Log in to pop with everyone.',
        button('Log in', () => showLoginPrompt(), 'link')
      );
      if (!this.#askedToLogIn) showLoginPrompt();
      this.#askedToLogIn = true;
      return;
    }
    const wave = [i];
    const seen = new Set(wave);
    for (const next of wave) {
      if (this.#sheet.isPopped(next)) continue;
      const kind = board.kinds[next];
      const delay = (seen.size > 1 ? wave.indexOf(next) : 0) * 32;
      this.#sheet.pop(next, { delay, colour: films[me.film].colour });
      state.total++;
      popSound(0, delay / 1000);
      if (kind === Kind.gold) this.#sheet.say(next, '+5 XP', '#ffcb30');
      if (kind === Kind.soap) this.#sheet.say(next, '+25 XP', '#c3a6ff');
      if (kind === Kind.gold || kind === Kind.soap) specialSound();
      if (kind === Kind.pocket) {
        for (const near of neighbours(board, next)) {
          if (!seen.has(near)) {
            seen.add(near);
            wave.push(near);
          }
        }
      }
    }
    buzz(8);
    this.#waiting.push(i);
    this.#showLabel();
    if (!this.#flushTimer) {
      this.#flushTimer = window.setTimeout(() => void this.#flush(), flushMs);
    }
  }

  async #flush(): Promise<void> {
    window.clearTimeout(this.#flushTimer);
    this.#flushTimer = 0;
    const n = this.#state?.n;
    if (this.#sending || this.#waiting.length === 0 || n === undefined) return;
    this.#sending = true;
    const bubbles = this.#waiting.splice(0, 50);
    try {
      const result = await post<PopResponse>('pop', { n, bubbles });
      this.#setMe(result.me);
      if (result.limit)
        this.#note("That's 5,000 pops today. Come back tomorrow for more.");
      if (result.parcel) this.#catchUp(result.parcel, result.limit);
    } catch (error) {
      // Put the sheet back to what the server has.
      this.#waiting = [];
      this.#note(messageOf(error));
      if (error instanceof ApiError && error.status !== 0) await wait(800);
      await this.#reset();
    } finally {
      this.#sending = false;
      if (this.#waiting.length > 0) void this.#flush();
    }
  }

  /** Redraws the sheet from the server, dropping pops that didn't count. */
  async #reset(): Promise<void> {
    const { parcel } = await get<HomeResponse>('home').catch(() => ({
      parcel: undefined,
    }));
    this.#owesReset = !parcel;
    if (!parcel || this.#gone || this.#opening) return;
    if (this.#state && parcel.n === this.#state.n) this.#redraw(parcel);
    else this.#catchUp(parcel);
  }

  #redraw(parcel: ParcelState): void {
    this.#state = parcel;
    if (!this.#board) return;
    const picture = itemPicture(parcelItem(parcel.postId, parcel.n));
    this.#sheet.set(this.#board, 'clear', parcel.popped, picture);
    this.#showLabel();
  }

  #catchUp(parcel: ParcelState, exact = false): void {
    if (parcel.n > (this.#state?.n ?? 0)) {
      this.#next = parcel;
      void this.#open();
    } else if (exact) this.#redraw(parcel);
    else if (!this.#opening) this.#show(parcel);
  }

  // Other people

  #receive(message: ParcelMessage): void {
    const state = this.#state;
    if (!state || this.#gone) return;
    if (message.t === 'next') {
      if (message.n <= state.n) return;
      this.#credit = message;
      void this.#open();
      return;
    }
    if (message.n !== state.n || this.#opening) return;
    if (message.t === 'guess') {
      if (message.by !== this.me?.name)
        this.#note(`${message.by} guessed what's inside.`);
      return;
    }
    state.total = Math.max(state.total, message.total);
    const mine = message.by === this.me?.name;
    const fresh = message.bubbles.filter((i) => !this.#sheet.isPopped(i));
    fresh.forEach((i, k) =>
      this.#sheet.pop(i, {
        colour: films[message.film].colour,
        delay: k * 28,
        ...(k === 0 && !mine ? { name: message.by } : {}),
      })
    );
    if (fresh.length > 0 && !this.me) this.#note('');
    this.#showLabel();
    if (
      this.#waiting.length === 0 &&
      message.poppedCount > this.#sheet.poppedCount
    ) {
      void this.#load();
    }
  }

  async #checkIn(): Promise<void> {
    if (document.visibilityState !== 'visible' || !this.#state || this.#opening)
      return;
    const check = await post<HereResponse>('here').catch(() => undefined);
    const state = this.#state;
    if (!check || this.#gone) return;
    state.here = check.here;
    this.#showLabel();
    if (this.#owesReset) {
      if (!this.#sending && this.#waiting.length === 0) {
        await this.#reset();
        if (!this.#owesReset) this.#note('');
      }
      return;
    }
    const behind =
      check.n > state.n ||
      check.poppedCount > this.#sheet.poppedCount ||
      // A finished sheet that never opened: loading it brings in the next one.
      this.#sheet.poppedCount === this.#board?.kinds.length;
    if (behind && !this.#opening && this.#waiting.length === 0)
      void this.#load();
  }

  // Opening the parcel

  async #open(): Promise<void> {
    const state = this.#state;
    const board = this.#board;
    if (this.#opening || !state || !board) return;
    this.#opening = true;
    this.#owesReset = false;
    this.#sheet.enabled = false;
    this.#waiting = [];
    this.#sheet.sync(board.kinds.keys());
    this.#showLabel();
    await wait(260);
    openSound();
    buzz(40);
    await this.#sheet.leave();
    const item = parcelItem(state.postId, state.n);
    // The finisher's own request can beat the live message that names the top popper.
    if (!this.#credit) await wait(500);
    const credit = this.#credit;
    const card = el(
      'div',
      { class: 'opened', role: 'status' },
      el('strong', {}, items[item]),
      credit
        ? credit.by === credit.mvp
          ? `${credit.by} popped the last bubble, and the most: ${credit.mvpPops}.`
          : `${credit.by} popped the last bubble. ${credit.mvp} popped the most: ${credit.mvpPops}.`
        : 'Opened by everyone who popped it.'
    );
    this.#guess.replaceChildren(card);
    this.#note('');
    const [next] = await Promise.all([this.#fetchNext(state.n), wait(2600)]);
    this.#credit = undefined;
    this.#next = undefined;
    this.#opening = false;
    this.#sheet.enabled = true;
    if (this.#gone) return;
    if (!next) {
      this.#note(
        "Couldn't load the next parcel.",
        button('Try again', () => void this.#load(), 'link')
      );
      return;
    }
    this.#show(next);
    await this.#sheet.arrive();
    void this.#checkIn();
  }

  async #fetchNext(after: number): Promise<ParcelState | undefined> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const next =
        this.#next ??
        (await get<HomeResponse>('home')
          .then(({ parcel }) => parcel)
          .catch(() => undefined));
      if (next && next.n > after) return next;
      this.#next = undefined;
      await wait(700);
    }
    return undefined;
  }

  // Guessing

  #showGuess(): void {
    const state = this.#state;
    if (!state) return;
    if (state.guess) {
      this.#showGuessed(state.guess.pick, state.guess.right);
      return;
    }
    const options = guessOptions(state.postId, state.n).map((id) =>
      button(items[id], () => void this.#sendGuess(id), 'option')
    );
    this.#guess.replaceChildren(
      el('p', {}, "What's inside? The earlier you guess, the more XP."),
      el('div', { class: 'options' }, ...options)
    );
  }

  #showGuessed(pick: ItemId, right: boolean, xp = 0): void {
    const text = right
      ? `You got it: ${items[pick].toLowerCase()}.${xp ? ` +${xp} XP` : ''}`
      : `You guessed ${items[pick].toLowerCase()}. That's not it.`;
    this.#guess.replaceChildren(
      el(
        'p',
        { class: right ? 'guessed right' : 'guessed', role: 'status' },
        text
      )
    );
  }

  async #sendGuess(pick: ItemId): Promise<void> {
    const state = this.#state;
    if (!state) return;
    if (!this.me) {
      showLoginPrompt();
      return;
    }
    this.#guess
      .querySelectorAll('button')
      .forEach((option) => (option.disabled = true));
    try {
      const result = await post<GuessResponse>('guess', { n: state.n, pick });
      state.guess = { pick, right: result.right };
      this.#setMe(result.me);
      if (this.#state?.n !== state.n || this.#opening) return;
      this.#showGuessed(pick, result.right, result.xp);
      if (result.right) specialSound();
    } catch (error) {
      this.#note(messageOf(error));
      this.#showGuess();
    }
  }
}
