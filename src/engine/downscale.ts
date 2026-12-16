/**
 * Sharp pictures at small sizes. Canvas samplers (WebKit's above all) skip
 * source pixels when drawImage shrinks a picture a lot, so hairlines and
 * small text in a screenshot break up, the more so when it is rotated. Such
 * a picture is drawn at close to its own resolution first, already in place
 * and rotated, and then halved on the pixel grid down to the output.
 */
import type { Ctx2D, ImageLike, RenderEnv } from './types';
import { currentMatrix } from './devices/shadow';
import { intersect, type Rect } from './geometry';

/** Source pixels per output pixel from which a single drawImage visibly loses detail. */
export const SUPERSAMPLE_FROM = 1.5;
/** Largest scratch canvas, in pixels (128 MB); bigger pictures are supersampled less. */
const MAX_SCRATCH_PIXELS = 32 * 1024 * 1024;
/** Scratch canvases are emptied this many milliseconds after use. */
const RELEASE_MS = 200;

/**
 * Empties scratch canvases, which WebKit's garbage collector is slow to do,
 * but not right away: WebKit draws lazily, and emptying a canvas that a
 * pending drawImage reads from brings the skipped pixels back.
 */
function releaseLater(canvases: ImageLike[]): void {
  setTimeout(() => {
    for (const canvas of canvases) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, RELEASE_MS);
}

function scratch(env: RenderEnv, w: number, h: number): { canvas: ImageLike; ctx: Ctx2D } {
  const s = env.createCanvas(w, h);
  s.ctx.imageSmoothingEnabled = true;
  s.ctx.imageSmoothingQuality = 'high';
  return s;
}

/** Bounds of `r` under the matrix `m`, in whole pixels. */
function pixelBounds(m: { a: number; b: number; c: number; d: number; e: number; f: number }, r: Rect): Rect {
  const corners = [r.x, r.x + r.w].flatMap((x) => [r.y, r.y + r.h].map((y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const x = Math.floor(Math.min(...xs));
  const y = Math.floor(Math.min(...ys));
  return { x, y, w: Math.ceil(Math.max(...xs)) - x, h: Math.ceil(Math.max(...ys)) - y };
}

/** The power of two nearest to `shrink` that keeps a `w` x `h` scratch canvas affordable; 1 when none does. */
export function supersampleFactor(shrink: number, w: number, h: number): number {
  if (!(shrink >= SUPERSAMPLE_FROM) || !Number.isFinite(shrink)) return 1;
  let k = 2 ** Math.max(1, Math.round(Math.log2(shrink)));
  while (k > 1 && w * k * h * k > MAX_SCRATCH_PIXELS) k /= 2;
  return k;
}

/** Draws through a supersampled copy of the visible part. False when that is not needed or not possible. */
function drawSupersampled(ctx: Ctx2D, img: ImageLike, src: Rect, dst: Rect, env: RenderEnv): boolean {
  const m = currentMatrix(ctx);
  if (!m) return false;
  const shrink = Math.min(src.w / (dst.w * Math.hypot(m.a, m.b)), src.h / (dst.h * Math.hypot(m.c, m.d)));
  if (!(shrink >= SUPERSAMPLE_FROM)) return false;
  const box = intersect(pixelBounds(m, dst), { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height });
  if (!box) return true;
  let k = supersampleFactor(shrink, box.w, box.h);
  if (k === 1) return false;

  let copy = scratch(env, box.w * k, box.h * k);
  const used = [copy.canvas];
  copy.ctx.setTransform(k * m.a, k * m.b, k * m.c, k * m.d, k * (m.e - box.x), k * (m.f - box.y));
  copy.ctx.drawImage(img, src.x, src.y, src.w, src.h, dst.x, dst.y, dst.w, dst.h);
  for (; k > 2; k /= 2) {
    const half = scratch(env, (box.w * k) / 2, (box.h * k) / 2);
    half.ctx.drawImage(copy.canvas, 0, 0, (box.w * k) / 2, (box.h * k) / 2);
    used.push(half.canvas);
    copy = half;
  }

  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(copy.canvas, box.x, box.y, box.w, box.h);
  } finally {
    ctx.restore();
    releaseLater(used);
  }
  return true;
}

/**
 * drawImage for pictures that must stay legible: the `src` part of `img` into
 * `dst`, under the context's transform, clip and opacity. Throws like
 * drawImage for a closed bitmap.
 */
export function drawPicture(ctx: Ctx2D, img: ImageLike, src: Rect, dst: Rect, env: RenderEnv): void {
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
  let done = false;
  try {
    done = drawSupersampled(ctx, img, src, dst, env);
  } catch {
    // No memory for the copies: a plain draw still shows the picture.
  }
  if (!done) ctx.drawImage(img, src.x, src.y, src.w, src.h, dst.x, dst.y, dst.w, dst.h);
}
