/** What a bubble does when it pops. */
export const Kind = {
  plain: 0,
  gold: 1,
  /** An air pocket: takes its neighbours with it. */
  pocket: 2,
  soap: 3,
  /** Taped over: breaks your combo. Rush and Race only. */
  tape: 4,
  /** Adds time. Rush only. */
  clock: 5,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export type Board = { rows: number; cols: number; kinds: Kind[] };

/** Turns text into a repeatable stream of numbers from 0 up to 1. */
export function random(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  let a = (h ^ (h >>> 16)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** Places special bubbles at random spots on a plain sheet. */
function fill(
  rows: number,
  cols: number,
  seed: string,
  specials: [Kind, number][]
): Board {
  const kinds: Kind[] = new Array<Kind>(rows * cols).fill(Kind.plain);
  const spots = shuffle(
    kinds.map((_, i) => i),
    random(seed)
  );
  let used = 0;
  for (const [kind, count] of specials) {
    for (let i = 0; i < count; i++) {
      const spot = spots[used++];
      if (spot !== undefined) kinds[spot] = kind;
    }
  }
  return { rows, cols, kinds };
}

/** The shared sheet for a post's nth parcel. Every fifth one is oversized. */
export function parcelBoard(postId: string, n: number): Board {
  const big = n % 5 === 0;
  return fill(big ? 10 : 8, big ? 9 : 8, `parcel:${postId}:${n}`, [
    [Kind.gold, big ? 5 : 3],
    [Kind.pocket, big ? 5 : 3],
    [Kind.soap, 1],
  ]);
}

/** The kth sheet of a timed run. Later sheets have more tape. */
export function rushBoard(seed: string, k: number, clocks: boolean): Board {
  return fill(8, 6, `rush:${seed}:${k}`, [
    [Kind.gold, 3],
    [Kind.pocket, 3],
    [Kind.tape, Math.min(3 + k * 2, 10)],
    [Kind.clock, clocks ? 1 : 0],
    [Kind.soap, k > 0 ? 1 : 0],
  ]);
}

/** Bubbles touching bubble i. Odd rows sit half a bubble to the right. */
export function neighbours(board: Board, i: number): number[] {
  const { rows, cols } = board;
  const row = Math.floor(i / cols);
  const col = i % cols;
  const shift = row % 2 === 1 ? 0 : -1;
  const spots: [number, number][] = [
    [row, col - 1],
    [row, col + 1],
    [row - 1, col + shift],
    [row - 1, col + shift + 1],
    [row + 1, col + shift],
    [row + 1, col + shift + 1],
  ];
  return spots
    .filter(([r, c]) => r >= 0 && r < rows && c >= 0 && c < cols)
    .map(([r, c]) => r * cols + c);
}
