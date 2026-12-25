import { Kind } from '../shared/board';
import type { FilmId } from '../shared/progress';

type Shades = { light: string; mid: string; deep: string; edge: string };

const shades: Record<FilmId, Shades> = {
  clear: {
    light: '238,246,255',
    mid: '190,215,250',
    deep: '134,172,226',
    edge: '64,98,150',
  },
  pink: {
    light: '255,238,245',
    mid: '255,176,205',
    deep: '240,122,166',
    edge: '150,48,92',
  },
  green: {
    light: '236,252,230',
    mid: '172,226,158',
    deep: '110,184,96',
    edge: '42,104,40',
  },
  smoke: {
    light: '205,210,226',
    mid: '116,122,146',
    deep: '66,71,92',
    edge: '18,20,32',
  },
  foil: {
    light: '255,247,205',
    mid: '246,206,92',
    deep: '206,150,30',
    edge: '112,72,6',
  },
  soap: {
    light: '250,240,255',
    mid: '206,186,255',
    deep: '140,170,250',
    edge: '80,60,150',
  },
};
const gold: Shades = {
  light: '255,248,200',
  mid: '255,203,48',
  deep: '226,146,10',
  edge: '120,70,0',
};
const rainbow = [
  '#ff7eb6',
  '#ffc46b',
  '#fff59a',
  '#8df0b4',
  '#79c9ff',
  '#b996ff',
  '#ff7eb6',
];

export type Sprites = {
  /** Each sprite is this much wider than a bubble, to leave room for its shadow. */
  scale: number;
  dome: Record<Kind, HTMLCanvasElement>;
  flat: HTMLCanvasElement[];
  tint: string;
  edge: string;
};

const spare = 1.24;

function sprite(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, r: number) => void
) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.max(2, Math.ceil(size * spare));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    draw(ctx, size / 2);
  }
  return canvas;
}

function circle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function drawDome(
  ctx: CanvasRenderingContext2D,
  size: number,
  s: Shades,
  rainbowed: boolean
): void {
  const r = size * 0.95;
  const shadow = ctx.createRadialGradient(
    r * 0.1,
    r * 0.22,
    r * 0.6,
    r * 0.1,
    r * 0.22,
    r * 1.12
  );
  shadow.addColorStop(0, `rgba(${s.edge},.42)`);
  shadow.addColorStop(1, `rgba(${s.edge},0)`);
  ctx.fillStyle = shadow;
  circle(ctx, r * 0.1, r * 0.22, r * 1.12);
  ctx.fill();

  const body = ctx.createRadialGradient(-r * 0.32, -r * 0.4, r * 0.05, 0, 0, r);
  body.addColorStop(0, `rgba(${s.light},.97)`);
  body.addColorStop(0.45, `rgba(${s.mid},.86)`);
  body.addColorStop(0.86, `rgba(${s.deep},.88)`);
  body.addColorStop(1, `rgba(${s.edge},.8)`);
  circle(ctx, 0, 0, r);
  ctx.fillStyle = body;
  ctx.fill();

  if (rainbowed) {
    const swirl = ctx.createConicGradient(0.7, r * 0.12, r * 0.08);
    rainbow.forEach((colour, i) =>
      swirl.addColorStop(i / (rainbow.length - 1), colour)
    );
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = swirl;
    ctx.fill();
    ctx.restore();
  }

  // Light coming through the far side, as it does in a real air bubble.
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(${s.light},.85)`;
  ctx.lineWidth = r * 0.09;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, 0.25, 1.25);
  ctx.stroke();
}

function drawShine(ctx: CanvasRenderingContext2D, size: number): void {
  const r = size * 0.95;
  ctx.save();
  ctx.translate(-r * 0.36, -r * 0.46);
  ctx.rotate(-0.68);
  ctx.scale(1, 0.52);
  const shine = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.4);
  shine.addColorStop(0, 'rgba(255,255,255,1)');
  shine.addColorStop(0.55, 'rgba(255,255,255,.85)');
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  circle(ctx, 0, 0, r * 0.4);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  circle(ctx, -r * 0.66, -r * 0.04, r * 0.06);
  ctx.fill();
}

function star(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const reach = i % 2 === 0 ? r : r * 0.44;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
  }
  ctx.closePath();
}

/** Specials are told apart by their mark as well as their colour. */
const marks: Partial<
  Record<Kind, (ctx: CanvasRenderingContext2D, r: number) => void>
> = {
  [Kind.gold](ctx, r) {
    star(ctx, r * 0.5);
    ctx.fillStyle = 'rgba(122,70,0,.82)';
    ctx.fill();
  },
  [Kind.pocket](ctx, r) {
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.strokeStyle = 'rgba(20,50,110,.9)';
    ctx.lineWidth = r * 0.09;
    for (const [x, y, size] of [
      [-0.26, 0.2, 0.25],
      [0.3, 0.26, 0.2],
      [0.08, -0.26, 0.28],
    ] as const) {
      circle(ctx, x * r, y * r, size * r);
      ctx.fill();
      ctx.stroke();
    }
  },
  [Kind.tape](ctx, r) {
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      ctx.save();
      ctx.rotate(angle);
      ctx.fillStyle = '#e5331b';
      ctx.fillRect(-r * 1.02, -r * 0.23, r * 2.04, r * 0.46);
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(-r * 1.02, -r * 0.23, r * 2.04, r * 0.1);
      ctx.restore();
    }
  },
  [Kind.clock](ctx, r) {
    circle(ctx, 0, r * 0.04, r * 0.52);
    ctx.fillStyle = 'rgba(255,255,255,.94)';
    ctx.fill();
    ctx.lineWidth = r * 0.12;
    ctx.strokeStyle = '#17130e';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.28);
    ctx.lineTo(0, r * 0.06);
    ctx.lineTo(r * 0.24, r * 0.16);
    ctx.stroke();
  },
};

/** A burst bubble: a loose, creased skin you can see through. */
function drawFlat(
  ctx: CanvasRenderingContext2D,
  size: number,
  s: Shades,
  variant: number
): void {
  const r = size * 0.93;
  ctx.rotate(variant * 1.35);
  circle(ctx, 0, 0, r);
  ctx.fillStyle = `rgba(${s.light},.16)`;
  ctx.fill();
  ctx.lineWidth = r * 0.07;
  ctx.strokeStyle = `rgba(${s.edge},.34)`;
  ctx.stroke();
  ctx.clip();
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const angle = i * 1.05 + variant * 0.4;
    const reach = r * (0.72 + ((i * 7 + variant * 3) % 5) * 0.07);
    const bend = angle + (i % 2 ? 0.5 : -0.42);
    const from = r * (0.1 + ((i + variant) % 3) * 0.08);
    for (const [colour, shift] of [
      [`rgba(${s.edge},.36)`, r * 0.045],
      ['rgba(255,255,255,.85)', 0],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(
        Math.cos(angle) * from + shift,
        Math.sin(angle) * from + shift
      );
      ctx.quadraticCurveTo(
        Math.cos(bend) * reach * 0.55 + shift,
        Math.sin(bend) * reach * 0.55 + shift,
        Math.cos(angle) * reach + shift,
        Math.sin(angle) * reach + shift
      );
      ctx.lineWidth = r * 0.055;
      ctx.strokeStyle = colour;
      ctx.stroke();
    }
  }
}

/** Draws every kind of bubble once for a film and size, so each frame only has to copy them. */
export function makeSprites(film: FilmId, size: number): Sprites {
  const s = shades[film];
  const dome = (kind: Kind): HTMLCanvasElement =>
    sprite(size, (ctx, r) => {
      const rainbowed =
        kind === Kind.soap || (film === 'soap' && kind === Kind.plain);
      drawDome(ctx, r, kind === Kind.gold ? gold : s, rainbowed);
      marks[kind]?.(ctx, r);
      drawShine(ctx, r);
    });
  return {
    scale: spare,
    dome: {
      [Kind.plain]: dome(Kind.plain),
      [Kind.gold]: dome(Kind.gold),
      [Kind.pocket]: dome(Kind.pocket),
      [Kind.soap]: dome(Kind.soap),
      [Kind.tape]: dome(Kind.tape),
      [Kind.clock]: dome(Kind.clock),
    },
    flat: [0, 1, 2, 3].map((variant) =>
      sprite(size, (ctx, r) => drawFlat(ctx, r, s, variant))
    ),
    tint: `rgba(${s.mid},.42)`,
    edge: `rgba(${s.edge},.4)`,
  };
}

/** One bubble on its own, for the legend and the film picker. */
export function bubblePicture(
  film: FilmId,
  kind: Kind,
  size: number
): HTMLCanvasElement {
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const canvas = sprite(size * ratio, (ctx, r) => {
    const rainbowed = kind === Kind.soap || film === 'soap';
    drawDome(ctx, r, kind === Kind.gold ? gold : shades[film], rainbowed);
    marks[kind]?.(ctx, r);
    drawShine(ctx, r);
  });
  canvas.style.width = canvas.style.height = `${Math.round(size * spare)}px`;
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}
