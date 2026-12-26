import { Kind } from '../shared/board';
import { films, type FilmId } from '../shared/progress';
import { RushGame, rushRules, type Tap } from '../shared/rush';
import { el, number } from './dom';
import { Sheet } from './sheet';
import {
  buzz,
  openSound,
  popSound,
  specialSound,
  tapeSound,
  tickSound,
} from './sound';

type RunOptions = {
  seed: string;
  clocks: boolean;
  film: FilmId;
  /** When play starts, on the `performance.now()` clock. */
  startAt: number;
  onScore?: (score: number, elapsed: number) => void;
};
export type RunEnd = { taps: Tap[]; game: RushGame };

/** Plays one timed run: the countdown, the sheet, and the score, combo and clock above it. */
export class TimedRun {
  readonly root: HTMLElement;
  #sheet: Sheet;
  #game: RushGame | undefined;
  #options: RunOptions | undefined;
  #taps: Tap[] = [];
  #timer = 0;
  #changing = false;
  #counted = 0;
  #finish: ((end: RunEnd | undefined) => void) | undefined;

  #score = el('strong', { class: 'run-score' }, '0');
  #combo = el('span', { class: 'run-combo' });
  #time = el('span', { class: 'run-time' });
  #tape = el('i');
  #count = el('div', { class: 'count', role: 'status' });

  constructor(above?: HTMLElement) {
    this.#sheet = new Sheet({
      touch: 'press',
      label: 'Timed bubble wrap. Use the arrow keys to move and Space to pop.',
      onPop: (i) => this.#tap(i),
    });
    this.#sheet.enabled = false;
    this.root = el(
      'section',
      { class: 'run', 'aria-label': 'Timed run' },
      above,
      el('div', { class: 'hud' }, this.#score, this.#combo, this.#time),
      el('div', { class: 'tape', 'aria-hidden': 'true' }, this.#tape),
      el('div', { class: 'stage' }, this.#sheet.canvas, this.#count)
    );
  }

  /** Resolves with undefined if the screen closes before the end. */
  play(options: RunOptions): Promise<RunEnd | undefined> {
    this.#options = options;
    this.#game = new RushGame(options.seed, options.clocks);
    this.#sheet.set(this.#game.board, options.film);
    this.#timer = window.setInterval(() => this.#tick(), 50);
    this.#tick();
    return new Promise((resolve) => {
      this.#finish = resolve;
    });
  }

  destroy(): void {
    this.#end(undefined);
    this.#sheet.destroy();
  }

  #end(result: RunEnd | undefined): void {
    window.clearInterval(this.#timer);
    this.#sheet.enabled = false;
    this.#finish?.(result);
    this.#finish = undefined;
  }

  get #elapsed(): number {
    return Math.floor(performance.now() - (this.#options?.startAt ?? 0));
  }

  #tick(): void {
    const game = this.#game;
    const options = this.#options;
    if (!game || !options) return;
    const elapsed = this.#elapsed;
    if (elapsed < 0) {
      const seconds = Math.ceil(-elapsed / 1000);
      if (seconds !== this.#counted && seconds <= 3) tickSound();
      this.#counted = seconds;
      this.#count.textContent = String(seconds);
    } else if (!this.#sheet.enabled && !this.#changing) {
      this.#sheet.enabled = true;
      this.#sheet.canvas.focus({ preventScroll: true });
      this.#count.textContent = '';
      tickSound(true);
    }
    game.settle(elapsed);
    const left = Math.max(0, game.endsAt - Math.max(0, elapsed));
    this.#time.textContent = `${(left / 1000).toFixed(1)}s`;
    this.#tape.style.width = `${Math.min(100, (left / rushRules.baseMs) * 100)}%`;
    this.#tape.classList.toggle('low', left < 6000);
    this.#score.textContent = number(game.score);
    this.#combo.textContent =
      game.multiplier > 1 ? `${game.multiplier}x combo` : '';
    if (elapsed >= 0) options.onScore?.(game.score, elapsed);
    if (elapsed >= game.endsAt) {
      tickSound(true);
      this.#end({ taps: this.#taps, game });
    }
  }

  #tap(i: number): void {
    const game = this.#game;
    const options = this.#options;
    if (!game || !options || this.#changing) return;
    const t = this.#elapsed;
    // The server turns down anything faster than this, so it can't be allowed to count here.
    const earlier = this.#taps[this.#taps.length - rushRules.maxTapsPerSecond];
    if (earlier && t - earlier[0] < 1000) return;
    const kind = game.board.kinds[i];
    const result = game.tap(t, i);
    if (!result) return;
    this.#taps.push([t, i]);
    if (result.taped) {
      tapeSound();
      buzz(60);
      this.#sheet.shake();
      this.#sheet.say(i, 'Combo lost', '#ff8b76');
      this.#tick();
      return;
    }
    const { colour } = films[options.film];
    result.popped.forEach((bubble, k) => {
      this.#sheet.pop(bubble, { colour, delay: k * 24 });
      popSound(game.multiplier - 1, k * 0.024);
    });
    buzz(8);
    if (kind === Kind.gold || kind === Kind.soap || result.clock)
      specialSound();
    for (const row of result.rows) this.#sheet.flashRow(row);
    const big = result.rows.length > 0 || kind !== Kind.plain;
    if (big) {
      const extra = result.clock ? ', +2s' : '';
      this.#sheet.say(i, `+${number(result.gained)}${extra}`, '#ffcb30', 16);
    }
    this.#tick();
    if (result.cleared) void this.#nextSheet(options.film);
  }

  async #nextSheet(film: FilmId): Promise<void> {
    const game = this.#game;
    if (!game) return;
    this.#changing = true;
    openSound();
    await this.#sheet.leave(170);
    this.#sheet.set(game.board, film);
    await this.#sheet.arrive(200);
    this.#changing = false;
  }
}
