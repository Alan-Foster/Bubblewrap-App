import { Kind, type Board } from '../shared/board';
import type { FilmId } from '../shared/progress';
import { calm } from './dom';
import { makeSprites, type Sprites } from './film';

type Options = {
  /**
   * `tap` waits for a finished tap, so the Reddit feed can still be scrolled from the sheet.
   * `press` pops the moment a finger lands. `swipe` also pops everything it slides over.
   */
  touch: 'tap' | 'press' | 'swipe';
  onPop: (bubble: number) => void;
  label: string;
};

type Effect = {
  kind: 'ring' | 'text' | 'spark' | 'row';
  x: number;
  y: number;
  start: number;
  length: number;
  colour: string;
  text?: string;
  dx?: number;
  dy?: number;
  size?: number;
};

const rowPitch = Math.sqrt(3) / 2;
const margin = 10;
const popMs = 170;
const font = "'Archivo Variable', system-ui, sans-serif";

const easeOut = (t: number): number => 1 - (1 - t) ** 3;
const clamp = (t: number): number => Math.max(0, Math.min(1, t));

/** A sheet of bubble wrap on a canvas, with whatever is underneath it. */
export class Sheet {
  readonly canvas = document.createElement('canvas');
  enabled = true;
  #options: Options;
  #ctx: CanvasRenderingContext2D | null;
  #board: Board = { rows: 1, cols: 1, kinds: [Kind.plain] };
  #film: FilmId = 'clear';
  #sprites: Sprites | undefined;
  #item: HTMLImageElement | undefined;
  #popped: boolean[] = [];
  #poppedAt: number[] = [];
  #effects: Effect[] = [];
  #pressed = new Map<number, number>();
  #lastSwipe = new Map<number, { x: number; y: number }>();
  #cursor = 0;
  #size = 40;
  #left = 0;
  #top = 0;
  #width = 0;
  #height = 0;
  #ratio = 1;
  #frame = 0;
  /** 0 is in place, -1 is off the top. */
  #lift = 0;
  #slide:
    | {
        from: number;
        to: number;
        start: number;
        length: number;
        done: () => void;
      }
    | undefined;
  #shakeAt = -Infinity;
  #observer: ResizeObserver;

  constructor(options: Options) {
    this.#options = options;
    this.#ctx = this.canvas.getContext('2d');
    this.canvas.className = `sheet sheet-${options.touch}`;
    this.canvas.setAttribute(
      'role',
      options.touch === 'tap' ? 'img' : 'application'
    );
    this.canvas.setAttribute('aria-label', options.label);
    this.#observer = new ResizeObserver(() => this.#layout());
    this.#observer.observe(this.canvas);
    this.#listen();
    // The label font arrives after the first frame.
    void document.fonts?.ready.then(() => this.#draw());
  }

  destroy(): void {
    this.#observer.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#slide?.done();
  }

  set(
    board: Board,
    film: FilmId,
    popped: Iterable<number> = [],
    item?: HTMLImageElement
  ): void {
    this.#board = board;
    this.#popped = board.kinds.map(() => false);
    for (const i of popped) this.#popped[i] = true;
    this.#poppedAt = board.kinds.map(() => -Infinity);
    this.#effects = [];
    this.#pressed.clear();
    this.#cursor = Math.min(this.#cursor, board.kinds.length - 1);
    this.#item = item;
    if (item && !item.complete)
      item.addEventListener('load', () => this.#draw(), { once: true });
    const changed = film !== this.#film;
    this.#film = film;
    this.#layout(changed);
  }

  isPopped(i: number): boolean {
    return this.#popped[i] ?? true;
  }

  get poppedCount(): number {
    return this.#popped.filter(Boolean).length;
  }

  /** Marks bubbles popped without any fuss, to catch up with everyone else. */
  sync(popped: Iterable<number>): void {
    for (const i of popped) this.#popped[i] = true;
    this.#draw();
  }

  pop(
    i: number,
    options: { colour?: string; name?: string; delay?: number } = {}
  ): void {
    if (this.#popped[i]) return;
    this.#popped[i] = true;
    const start = performance.now() + (options.delay ?? 0);
    this.#poppedAt[i] = start;
    const { x, y } = this.#centre(i);
    const colour = options.colour ?? '#ffffff';
    this.#effects.push({ kind: 'ring', x, y, start, length: 320, colour });
    if (!calm()) {
      for (let k = 0; k < 5; k++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = this.#size * (0.45 + Math.random() * 0.5);
        this.#effects.push({
          kind: 'spark',
          x,
          y,
          start,
          length: 260 + Math.random() * 160,
          colour,
          dx: Math.cos(angle) * speed,
          dy: Math.sin(angle) * speed,
          size: this.#size * (0.04 + Math.random() * 0.05),
        });
      }
    }
    if (options.name) this.say(i, options.name, colour);
    this.#draw();
  }

  /** Floats a short label up from a bubble. */
  say(i: number, text: string, colour: string, size = 14): void {
    const { x, y } = this.#centre(i);
    this.#effects.push({
      kind: 'text',
      x,
      y: y - this.#size * 0.35,
      start: performance.now(),
      length: 900,
      colour,
      text,
      size,
    });
    this.#draw();
  }

  /** Runs a strip of light along a finished row. */
  flashRow(row: number): void {
    const { y } = this.#centre(row * this.#board.cols);
    this.#effects.push({
      kind: 'row',
      x: 0,
      y,
      start: performance.now(),
      length: 420,
      colour: '#ffffff',
    });
    this.#draw();
  }

  shake(): void {
    if (!calm()) this.#shakeAt = performance.now();
    this.#draw();
  }

  /** Pulls the wrap off and leaves what was inside. */
  leave(length = 620): Promise<void> {
    return this.#move(0, -1, length);
  }

  /** Drops the current sheet in from above. */
  arrive(length = 460): Promise<void> {
    return this.#move(-1, 0, length);
  }

  #move(from: number, to: number, length: number): Promise<void> {
    this.#slide?.done();
    return new Promise((resolve) => {
      const done = (): void => {
        this.#lift = to;
        this.#slide = undefined;
        resolve();
      };
      this.#slide = {
        from,
        to,
        start: performance.now(),
        length: calm() ? 1 : length,
        done,
      };
      this.#lift = from;
      this.#draw();
      // Frames stop while the page is hidden, but the game still has to move on.
      window.setTimeout(() => {
        if (this.#slide?.done === done) {
          done();
          this.#draw();
        }
      }, length + 250);
    });
  }

  #layout(redraw = false): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const { rows, cols } = this.#board;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const size = Math.min(
      (width - margin * 2) / (cols + 0.5),
      (height - margin * 2) / (1 + (rows - 1) * rowPitch),
      84
    );
    const resized =
      width !== this.#width || height !== this.#height || ratio !== this.#ratio;
    if (resized) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    if (
      redraw ||
      !this.#sprites ||
      size !== this.#size ||
      ratio !== this.#ratio
    ) {
      this.#sprites = makeSprites(this.#film, size * ratio);
    }
    this.#size = size;
    this.#ratio = ratio;
    this.#width = width;
    this.#height = height;
    this.#left = (width - size * (cols + 0.5)) / 2;
    this.#top = (height - size * (1 + (rows - 1) * rowPitch)) / 2;
    this.#paint();
  }

  #centre(i: number): { x: number; y: number } {
    const { cols } = this.#board;
    const row = Math.floor(i / cols);
    return {
      x: this.#left + this.#size * ((i % cols) + 0.5 + (row % 2) * 0.5),
      y: this.#top + this.#size * (0.5 + row * rowPitch),
    };
  }

  #hit(x: number, y: number): number | undefined {
    let best: number | undefined;
    let closest = this.#size * 0.62;
    for (let i = 0; i < this.#board.kinds.length; i++) {
      const centre = this.#centre(i);
      const distance = Math.hypot(centre.x - x, centre.y - y);
      if (distance < closest) {
        closest = distance;
        best = i;
      }
    }
    return best;
  }

  #at(event: MouseEvent): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  #try(i: number | undefined): void {
    if (i !== undefined && this.enabled && !this.#popped[i])
      this.#options.onPop(i);
  }

  #listen(): void {
    const { canvas } = this;
    const { touch } = this.#options;
    if (touch === 'tap') {
      // `click` never fires when a finger scrolls, so the feed moves freely.
      canvas.addEventListener('click', (event) => {
        const { x, y } = this.#at(event);
        this.#try(this.#hit(x, y));
      });
      return;
    }

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const at = this.#at(event);
      const i = this.#hit(at.x, at.y);
      if (touch === 'swipe') {
        canvas.setPointerCapture(event.pointerId);
        this.#lastSwipe.set(event.pointerId, at);
      }
      if (i !== undefined) this.#pressed.set(event.pointerId, i);
      this.#try(i);
      this.#draw();
    });
    canvas.addEventListener('pointermove', (event) => {
      const last = this.#lastSwipe.get(event.pointerId);
      if (!last) return;
      const at = this.#at(event);
      // Fast swipes skip pixels, so check every spot along the way.
      const steps = Math.ceil(
        Math.hypot(at.x - last.x, at.y - last.y) / (this.#size * 0.4)
      );
      for (let k = 1; k <= steps; k++) {
        const part = k / steps;
        this.#try(
          this.#hit(
            last.x + (at.x - last.x) * part,
            last.y + (at.y - last.y) * part
          )
        );
      }
      this.#lastSwipe.set(event.pointerId, at);
    });
    const release = (event: PointerEvent): void => {
      this.#lastSwipe.delete(event.pointerId);
      this.#pressed.delete(event.pointerId);
      this.#draw();
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    canvas.tabIndex = 0;
    canvas.addEventListener('focus', () => this.#draw());
    canvas.addEventListener('blur', () => this.#draw());
    canvas.addEventListener('keydown', (event) => {
      const { cols } = this.#board;
      const steps: Record<string, number> = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -cols,
        ArrowDown: cols,
      };
      const step = steps[event.key];
      if (step !== undefined) {
        const next = this.#cursor + step;
        if (next >= 0 && next < this.#board.kinds.length) this.#cursor = next;
      } else if (event.key === ' ' || event.key === 'Enter') {
        if (!event.repeat) this.#try(this.#cursor);
      } else return;
      event.preventDefault();
      this.#draw();
    });
  }

  #draw(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#paint();
    });
  }

  #paint(): void {
    const ctx = this.#ctx;
    const sprites = this.#sprites;
    if (!ctx || !sprites || this.#width === 0) return;
    const now = performance.now();
    const slide = this.#slide;
    if (slide) {
      const t = clamp((now - slide.start) / slide.length);
      this.#lift =
        slide.from +
        (slide.to - slide.from) * (slide.to < slide.from ? t ** 2 : easeOut(t));
      if (t >= 1) slide.done();
    }
    const arriving = slide !== undefined && slide.to === 0;

    ctx.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);
    ctx.clearRect(0, 0, this.#width, this.#height);
    const shake = clamp(1 - (now - this.#shakeAt) / 280);
    if (shake > 0) ctx.translate(Math.sin(now / 16) * 7 * shake, 0);

    const shift = this.#lift * (this.#height + 40);
    ctx.save();
    if (arriving) ctx.translate(0, shift);
    this.#paintItem(ctx);
    ctx.restore();

    if (this.#lift > -1) {
      ctx.save();
      ctx.translate(0, shift);
      ctx.rotate(this.#lift * -0.05);
      this.#paintFilm(ctx, sprites, now);
      ctx.restore();
      this.#paintEffects(ctx, now);
    }
    if (slide || shake > 0 || this.#effects.length > 0 || this.#isPopping(now))
      this.#draw();
  }

  #isPopping(now: number): boolean {
    return this.#poppedAt.some((at) => now - at < popMs);
  }

  #paintItem(ctx: CanvasRenderingContext2D): void {
    const item = this.#item;
    if (!item?.complete || item.naturalWidth === 0) return;
    const grow = 1 + 0.06 * -this.#lift;
    // No taller than the sheet, or the tip would give the answer away.
    const sheet = this.#size * (1 + (this.#board.rows - 1) * rowPitch);
    const size = Math.min(this.#width, sheet) * 0.94 * grow;
    ctx.drawImage(
      item,
      (this.#width - size) / 2,
      (this.#height - size) / 2,
      size,
      size
    );
  }

  #paintFilm(
    ctx: CanvasRenderingContext2D,
    sprites: Sprites,
    now: number
  ): void {
    const { rows, cols, kinds } = this.#board;
    const size = this.#size;
    const x = this.#left - 7;
    const y = this.#top - 7;
    const width = size * (cols + 0.5) + 14;
    const height = size * (1 + (rows - 1) * rowPitch) + 14;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 5);
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.fill();
    ctx.fillStyle = sprites.tint;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = sprites.edge;
    ctx.stroke();

    const span = size * sprites.scale;
    const pressed = new Set(this.#pressed.values());
    kinds.forEach((kind, i) => {
      const centre = this.#centre(i);
      const age = now - (this.#poppedAt[i] ?? -Infinity);
      let scale = 1;
      let picture = sprites.dome[kind];
      if (this.#popped[i] && age >= 0) {
        picture = sprites.flat[(i * 7) % sprites.flat.length] ?? picture;
        // Overshoots a touch, like plastic snapping flat.
        if (age < popMs) scale = 1 + 0.2 * (1 - age / popMs);
      } else if (pressed.has(i)) {
        scale = 0.92;
      }
      const drawn = span * scale;
      ctx.drawImage(
        picture,
        centre.x - drawn / 2,
        centre.y - drawn / 2,
        drawn,
        drawn
      );
    });

    if (
      document.activeElement === this.canvas &&
      this.canvas.matches(':focus-visible')
    ) {
      const { x: cx, y: cy } = this.#centre(this.#cursor);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#17130e';
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  #paintEffects(ctx: CanvasRenderingContext2D, now: number): void {
    this.#effects = this.#effects.filter(
      (effect) => now - effect.start < effect.length
    );
    for (const effect of this.#effects) {
      const t = (now - effect.start) / effect.length;
      if (t < 0) continue;
      const { x, y, colour } = effect;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      if (effect.kind === 'ring') {
        ctx.beginPath();
        ctx.arc(x, y, this.#size * (0.42 + 0.34 * easeOut(t)), 0, Math.PI * 2);
        ctx.lineWidth = this.#size * 0.11 * (1 - t);
        ctx.strokeStyle = colour;
        ctx.stroke();
      } else if (effect.kind === 'spark') {
        const reach = easeOut(t);
        ctx.beginPath();
        ctx.arc(
          x + (effect.dx ?? 0) * reach,
          y + (effect.dy ?? 0) * reach + 14 * t * t,
          (effect.size ?? 2) * (1 - t * 0.6),
          0,
          Math.PI * 2
        );
        ctx.fillStyle = colour;
        ctx.fill();
      } else if (effect.kind === 'row') {
        const width = this.#width * 0.35;
        const at = -width + (this.#width + width) * easeOut(t);
        const light = ctx.createLinearGradient(at, 0, at + width, 0);
        light.addColorStop(0, 'rgba(255,255,255,0)');
        light.addColorStop(0.6, 'rgba(255,255,255,.95)');
        light.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = light;
        ctx.fillRect(
          this.#left,
          y - this.#size * 0.42,
          this.#size * (this.#board.cols + 0.5),
          this.#size * 0.84
        );
      } else if (effect.text) {
        const size = effect.size ?? 14;
        ctx.globalAlpha = clamp((1 - t) * 2.5);
        ctx.font = `800 ${size}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const half = ctx.measureText(effect.text).width / 2 + size * 0.5;
        const middle = Math.max(half + 4, Math.min(this.#width - half - 4, x));
        const top = Math.max(size, y - easeOut(t) * 26);
        ctx.beginPath();
        ctx.roundRect(
          middle - half,
          top - size * 0.75,
          half * 2,
          size * 1.5,
          3
        );
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#17130e';
        ctx.stroke();
        ctx.fillStyle = '#17130e';
        ctx.fillText(effect.text, middle, top + size * 0.06);
      }
      ctx.restore();
    }
  }
}
