import { describe, expect, it } from 'vitest';
import { Kind, neighbours, parcelBoard, rushBoard } from '../src/shared/board';
import { guessOptions, itemIds, parcelItem } from '../src/shared/items';
import { levelFor, xpForLevel } from '../src/shared/progress';
import { replay, rushRules, RushGame, type Tap } from '../src/shared/rush';

/** Taps good bubbles in reading order at a steady pace. */
export function steadyTaps(seed: string, clocks: boolean, gap: number): Tap[] {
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

describe('sheets', () => {
  it('are the same everywhere for the same post and number', () => {
    expect(parcelBoard('t3_a', 3)).toEqual(parcelBoard('t3_a', 3));
    expect(parcelBoard('t3_a', 3).kinds).not.toEqual(
      parcelBoard('t3_a', 4).kinds
    );
  });

  it('never put tape or clocks on a shared parcel', () => {
    for (let n = 1; n < 40; n++) {
      const { kinds } = parcelBoard('t3_a', n);
      expect(kinds).not.toContain(Kind.tape);
      expect(kinds).not.toContain(Kind.clock);
    }
  });

  it('agree on which bubbles touch', () => {
    const board = parcelBoard('t3_a', 5);
    board.kinds.forEach((_, i) => {
      const near = neighbours(board, i);
      expect(near.length).toBeGreaterThanOrEqual(2);
      for (const other of near) expect(neighbours(board, other)).toContain(i);
    });
  });
});

describe('parcels', () => {
  it('show every item once before repeating', () => {
    const seen = itemIds.map((_, i) => parcelItem('t3_a', i + 1));
    expect(new Set(seen).size).toBe(itemIds.length);
  });

  it('offer four different choices that include the answer', () => {
    for (let n = 1; n < 60; n++) {
      const options = guessOptions('t3_b', n);
      expect(new Set(options).size).toBe(4);
      expect(options).toContain(parcelItem('t3_b', n));
    }
  });
});

describe('levels', () => {
  it('start exactly at their threshold', () => {
    for (let level = 2; level < 40; level++) {
      expect(levelFor(xpForLevel(level))).toBe(level);
      expect(levelFor(xpForLevel(level) - 1)).toBe(level - 1);
    }
  });
});

describe('timed runs', () => {
  it('score the same when played again', () => {
    const game = new RushGame('seed', true);
    const taps = steadyTaps('seed', true, 180);
    for (const [t, i] of taps) game.tap(t, i);
    const run = replay('seed', true, taps);
    expect(run?.score).toBe(game.score);
    expect(run?.sheets).toBe(game.sheet);
    expect(run?.curve.at(-1)).toBe(game.score);
    expect(run?.curve).toHaveLength(Math.ceil(game.endsAt / 1000));
  });

  it('reward keeping a combo', () => {
    const quick =
      replay('seed', false, steadyTaps('seed', false, 200))?.score ?? 0;
    const slow =
      replay('seed', false, steadyTaps('seed', false, 820))?.score ?? 0;
    expect(quick / slow).toBeGreaterThan(5);
  });

  it('lose the combo on tape', () => {
    const game = new RushGame('seed', false);
    const good = game.board.kinds.flatMap((kind, i) =>
      kind === Kind.plain ? [i] : []
    );
    good.slice(0, 10).forEach((i, k) => game.tap(100 + k * 100, i));
    expect(game.multiplier).toBe(2);
    const taped = game.tap(1200, game.board.kinds.indexOf(Kind.tape));
    expect(taped).toMatchObject({ taped: true, gained: 0 });
    expect(game.multiplier).toBe(1);
  });

  it('never run past the longest time', () => {
    const game = new RushGame('seed', true);
    for (const [t, i] of steadyTaps('seed', true, 50)) game.tap(t, i);
    expect(game.endsAt).toBeLessThanOrEqual(rushRules.maxMs);
  });

  it('are rejected when impossible', () => {
    const taps = steadyTaps('seed', false, 200);
    expect(replay('seed', false, [...taps].reverse())).toBeUndefined();
    expect(replay('seed', false, [[30_000, 0]])).toBeUndefined();
    expect(replay('seed', false, [[0.5, 0]])).toBeUndefined();
    expect(
      replay('seed', false, steadyTaps('seed', false, 30))
    ).toBeUndefined();
    const [first] = taps;
    if (first) expect(replay('seed', false, [first, first])).toBeUndefined();
  });

  it('have more tape on later sheets', () => {
    const tape = (k: number): number =>
      rushBoard('seed', k, true).kinds.filter((kind) => kind === Kind.tape)
        .length;
    expect(tape(3)).toBeGreaterThan(tape(0));
    expect(tape(50)).toBe(10);
  });
});
