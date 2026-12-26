/**
 * An in-memory stand-in for the parts of Devvit's Redis client this app uses.
 * Used by the tests and by `npm run local`. Never part of the uploaded app.
 */
type Entry = {
  text?: string;
  bits?: Uint8Array;
  hash?: Map<string, string>;
  sorted?: Map<string, number>;
  expires?: number;
};

export class LocalRedis {
  #data = new Map<string, Entry>();

  #entry(key: string): Entry | undefined {
    const entry = this.#data.get(key);
    if (entry?.expires !== undefined && entry.expires <= Date.now()) {
      this.#data.delete(key);
      return undefined;
    }
    return entry;
  }

  #open(key: string): Entry {
    const entry = this.#entry(key) ?? {};
    this.#data.set(key, entry);
    return entry;
  }

  clear(): void {
    this.#data.clear();
  }

  keys(): string[] {
    return [...this.#data.keys()].filter((key) => this.#entry(key));
  }

  /** Everything saved, as text, for checking that nothing is left behind. */
  dump(): string {
    return JSON.stringify(
      this.keys().map((key) => {
        const { text, hash, sorted } = this.#data.get(key) ?? {};
        return [key, text, hash && [...hash], sorted && [...sorted]];
      })
    );
  }

  async get(key: string): Promise<string | undefined> {
    return this.#entry(key)?.text;
  }

  async set(
    key: string,
    value: string,
    options?: { nx?: boolean; expiration?: Date }
  ): Promise<string> {
    if (options?.nx && this.#entry(key)) return '';
    this.#data.set(key, {
      text: value,
      ...(options?.expiration ? { expires: options.expiration.getTime() } : {}),
    });
    return 'OK';
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) this.#data.delete(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    const entry = this.#entry(key);
    if (entry) entry.expires = Date.now() + seconds * 1000;
  }

  /** In seconds, like Redis: -1 when it never expires, -2 when there's no such key. */
  async expireTime(key: string): Promise<number> {
    const entry = this.#entry(key);
    if (!entry) return -2;
    return entry.expires === undefined ? -1 : Math.floor(entry.expires / 1000);
  }

  async incrBy(key: string, amount: number): Promise<number> {
    const entry = this.#open(key);
    entry.text = String(Number(entry.text ?? 0) + amount);
    return Number(entry.text);
  }

  async hSet(key: string, values: Record<string, string>): Promise<number> {
    const hash = (this.#open(key).hash ??= new Map());
    let added = 0;
    for (const [field, value] of Object.entries(values)) {
      if (!hash.has(field)) added++;
      hash.set(field, value);
    }
    return added;
  }

  async hSetNX(key: string, field: string, value: string): Promise<number> {
    const hash = (this.#open(key).hash ??= new Map());
    if (hash.has(field)) return 0;
    hash.set(field, value);
    return 1;
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    return this.#entry(key)?.hash?.get(field);
  }

  async hMGet(key: string, fields: string[]): Promise<(string | null)[]> {
    const hash = this.#entry(key)?.hash;
    return fields.map((field) => hash?.get(field) ?? null);
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.#entry(key)?.hash ?? []);
  }

  async hKeys(key: string): Promise<string[]> {
    return [...(this.#entry(key)?.hash?.keys() ?? [])];
  }

  async hDel(key: string, fields: string[]): Promise<number> {
    const hash = this.#entry(key)?.hash;
    const removed = fields.filter((field) => hash?.delete(field)).length;
    if (hash?.size === 0) this.#data.delete(key);
    return removed;
  }

  async hIncrBy(key: string, field: string, amount: number): Promise<number> {
    const hash = (this.#open(key).hash ??= new Map());
    const value = Number(hash.get(field) ?? 0) + amount;
    hash.set(field, String(value));
    return value;
  }

  #ranked(key: string): { member: string; score: number }[] {
    return [...(this.#entry(key)?.sorted ?? [])]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : 1));
  }

  async zAdd(
    key: string,
    ...members: { member: string; score: number }[]
  ): Promise<number> {
    const sorted = (this.#open(key).sorted ??= new Map());
    for (const { member, score } of members) sorted.set(member, score);
    return members.length;
  }

  async zIncrBy(key: string, member: string, amount: number): Promise<number> {
    const sorted = (this.#open(key).sorted ??= new Map());
    const score = (sorted.get(member) ?? 0) + amount;
    sorted.set(member, score);
    return score;
  }

  async zScore(key: string, member: string): Promise<number | undefined> {
    return this.#entry(key)?.sorted?.get(member);
  }

  async zCard(key: string): Promise<number> {
    return this.#entry(key)?.sorted?.size ?? 0;
  }

  async zRank(key: string, member: string): Promise<number | undefined> {
    const rank = this.#ranked(key).findIndex(
      (entry) => entry.member === member
    );
    return rank < 0 ? undefined : rank;
  }

  async zRange(
    key: string,
    start: number,
    stop: number,
    options?: { by: string; reverse?: boolean }
  ): Promise<{ member: string; score: number }[]> {
    const ranked = this.#ranked(key);
    if (options?.reverse) ranked.reverse();
    return ranked.slice(start, stop + 1);
  }

  async zRem(key: string, members: string[]): Promise<number> {
    const sorted = this.#entry(key)?.sorted;
    const removed = members.filter((member) => sorted?.delete(member)).length;
    if (sorted?.size === 0) this.#data.delete(key);
    return removed;
  }

  async zRemRangeByScore(
    key: string,
    min: number,
    max: number
  ): Promise<number> {
    const gone = this.#ranked(key).filter(
      ({ score }) => score >= min && score <= max
    );
    return this.zRem(
      key,
      gone.map(({ member }) => member)
    );
  }

  /** Supports `get` and `set` with unsigned numbers. */
  async bitfield(
    key: string,
    ...commands: (string | number)[]
  ): Promise<number[]> {
    const entry = this.#open(key);
    const bits = (entry.bits ??= new Uint8Array(512));
    const out: number[] = [];
    let at = 0;
    while (at < commands.length) {
      const command = commands[at++];
      const width = Number(String(commands[at++]).slice(1));
      const offset = Number(commands[at++]);
      let before = 0;
      for (let i = 0; i < width; i++)
        before = before * 2 + (bits[offset + i] ?? 0);
      out.push(before);
      if (command === 'set') {
        const value = Number(commands[at++]);
        for (let i = 0; i < width; i++) {
          bits[offset + i] = Math.floor(value / 2 ** (width - 1 - i)) % 2;
        }
      }
    }
    return out;
  }
}
