import { Kind, neighbours, rushBoard, type Board } from './board';

/**
 * The rules for a timed run. The browser plays them live and the server plays the
 * recorded taps again, so a score is never taken from the browser on trust.
 */
export const rushRules = {
  baseMs: 30_000,
  clockMs: 2_000,
  maxMs: 60_000,
  /** Leave a longer gap than this between pops and the combo resets. */
  comboGapMs: 800,
  /** Pops in a row for each step up in multiplier. */
  comboStep: 8,
  maxMultiplier: 5,
  rowBonus: 50,
  sheetBonus: 300,
  /** Faster than ten fingers. */
  maxTapsPerSecond: 24,
} as const;

const points: Record<Kind, number> = {
  [Kind.plain]: 10,
  [Kind.gold]: 60,
  [Kind.pocket]: 10,
  [Kind.soap]: 150,
  [Kind.tape]: 0,
  [Kind.clock]: 10,
};

/** One tap: milliseconds since the start, then the bubble. */
export type Tap = [time: number, bubble: number];

export type TapResult = {
  popped: number[];
  gained: number;
  taped: boolean;
  clock: boolean;
  /** Rows finished by this tap. */
  rows: number[];
  cleared: boolean;
};

export class RushGame {
  readonly seed: string;
  readonly clocks: boolean;
  board: Board;
  sheet = 0;
  score = 0;
  pops = 0;
  streak = 0;
  bestStreak = 0;
  endsAt: number = rushRules.baseMs;
  popped: boolean[];
  #lastPop = -Infinity;

  constructor(seed: string, clocks: boolean) {
    this.seed = seed;
    this.clocks = clocks;
    this.board = rushBoard(seed, 0, clocks);
    this.popped = this.board.kinds.map(() => false);
  }

  get multiplier(): number {
    return Math.min(
      1 + Math.floor(this.streak / rushRules.comboStep),
      rushRules.maxMultiplier
    );
  }

  /** Drops the combo if the gap has run out by time t. */
  settle(t: number): void {
    if (t - this.#lastPop > rushRules.comboGapMs) this.streak = 0;
  }

  /** Returns undefined if the tap does nothing. */
  tap(t: number, i: number): TapResult | undefined {
    const kind = this.board.kinds[i];
    if (kind === undefined || this.popped[i] || t < 0 || t >= this.endsAt)
      return undefined;
    this.settle(t);
    if (kind === Kind.tape) {
      this.streak = 0;
      return {
        popped: [],
        gained: 0,
        taped: true,
        clock: false,
        rows: [],
        cleared: false,
      };
    }

    const { cols } = this.board;
    const popped: number[] = [];
    const queue = [i];
    let clock = false;
    let gained = 0;
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    this.#lastPop = t;
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const nextKind = this.board.kinds[next];
      if (nextKind === undefined || nextKind === Kind.tape || this.popped[next])
        continue;
      this.popped[next] = true;
      popped.push(next);
      gained += points[nextKind] * this.multiplier;
      if (nextKind === Kind.pocket) queue.push(...neighbours(this.board, next));
      if (nextKind === Kind.clock) {
        clock = true;
        this.endsAt = Math.min(
          this.endsAt + rushRules.clockMs,
          rushRules.maxMs
        );
      }
    }

    const rows = [...new Set(popped.map((p) => Math.floor(p / cols)))].filter(
      (row) =>
        this.board.kinds
          .slice(row * cols, (row + 1) * cols)
          .every((k, col) => k === Kind.tape || this.popped[row * cols + col])
    );
    gained += rows.length * rushRules.rowBonus * this.multiplier;
    const cleared = this.board.kinds.every(
      (k, p) => k === Kind.tape || this.popped[p]
    );
    if (cleared) gained += rushRules.sheetBonus;
    this.score += gained;
    this.pops += popped.length;
    if (cleared) {
      this.sheet++;
      this.board = rushBoard(this.seed, this.sheet, this.clocks);
      this.popped = this.board.kinds.map(() => false);
    }
    return { popped, gained, taped: false, clock, rows, cleared };
  }
}

export type Replay = {
  score: number;
  pops: number;
  bestStreak: number;
  sheets: number;
  /** The score at the end of each second. */
  curve: number[];
  /** When the last tap landed. */
  lastTap: number;
};

/** Plays recorded taps again. Returns undefined if no person could have made them. */
export function replay(
  seed: string,
  clocks: boolean,
  taps: readonly Tap[]
): Replay | undefined {
  const game = new RushGame(seed, clocks);
  const curve: number[] = [];
  let last = 0;
  for (const [index, [t, bubble]] of taps.entries()) {
    if (!Number.isInteger(t) || !Number.isInteger(bubble) || t < last)
      return undefined;
    const earlier = taps[index - rushRules.maxTapsPerSecond];
    if (earlier && t - earlier[0] < 1000) return undefined;
    while ((curve.length + 1) * 1000 <= t) curve.push(game.score);
    if (!game.tap(t, bubble)) return undefined;
    last = t;
  }
  while (curve.length * 1000 < game.endsAt) curve.push(game.score);
  return {
    score: game.score,
    pops: game.pops,
    bestStreak: game.bestStreak,
    sheets: game.sheet,
    curve,
    lastTap: last,
  };
}
