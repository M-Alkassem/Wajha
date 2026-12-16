import { describe, expect, it } from 'vitest';
import { drawPicture, SUPERSAMPLE_FROM, supersampleFactor } from './downscale';
import { nodeEnv, pixel, solidImage, testCanvas } from './testing/canvas.node';
import type { Ctx2D, ImageLike, RenderEnv } from './types';

const whole = (img: ImageLike) => ({ x: 0, y: 0, w: img.width, h: img.height });

/** Counts the scratch canvases a draw asks for. */
function countingEnv(): RenderEnv & { sizes: [number, number][] } {
  const sizes: [number, number][] = [];
  return {
    sizes,
    createCanvas(w, h) {
      sizes.push([w, h]);
      return nodeEnv.createCanvas(w, h);
    },
  };
}

function page(size = 100): Ctx2D {
  const { ctx } = testCanvas(size, size);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  return ctx;
}

/** Left half red, right half blue. */
function twoTone(w: number, h: number): ImageLike {
  const { canvas, ctx } = testCanvas(w, h);
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(0, 0, w / 2, h);
  ctx.fillStyle = '#0000ff';
  ctx.fillRect(w / 2, 0, w / 2, h);
  return canvas;
}

describe('supersampleFactor', () => {
  it('follows the reduction in powers of two', () => {
    expect([1, 1.4, 1.5, 2, 2.7, 3, 4.16, 6, 9, NaN, Infinity].map((s) => supersampleFactor(s, 100, 100))).toEqual([1, 1, 2, 2, 2, 4, 4, 8, 8, 1, 1]);
  });

  it('stays affordable for huge pictures', () => {
    expect(supersampleFactor(4, 2880, 1800)).toBe(2);
    expect(supersampleFactor(4, 8000, 8000)).toBe(1);
  });
});

describe('drawPicture', () => {
  it('draws pictures near their own size directly', () => {
    const env = countingEnv();
    const img = solidImage(60, 60, '#00ff00');
    const side = Math.ceil(60 / SUPERSAMPLE_FROM) + 1;
    const ctx = page();
    drawPicture(ctx, img, whole(img), { x: 10, y: 10, w: side, h: side }, env);
    expect(env.sizes).toEqual([]);
    expect(pixel(ctx, 20, 20)).toEqual([0, 255, 0, 255]);
  });

  it('puts a reduced picture exactly where drawImage would', () => {
    const img = twoTone(800, 800);
    const ctx = page();
    drawPicture(ctx, img, whole(img), { x: 20, y: 30, w: 40, h: 40 }, nodeEnv);
    expect(pixel(ctx, 21, 31)).toEqual([255, 0, 0, 255]);
    expect(pixel(ctx, 58, 68)).toEqual([0, 0, 255, 255]);
    for (const [x, y] of [[19, 50], [60, 50], [40, 29], [40, 70]]) expect(pixel(ctx, x, y)).toEqual([255, 255, 255, 255]);
  });

  it('follows the transform: scale, flip and rotation', () => {
    const img = twoTone(800, 800);
    const flipped = page();
    flipped.translate(100, 0);
    flipped.scale(-2, 2);
    drawPicture(flipped, img, whole(img), { x: 10, y: 10, w: 20, h: 20 }, nodeEnv);
    expect(pixel(flipped, 75, 40)).toEqual([255, 0, 0, 255]);
    expect(pixel(flipped, 45, 40)).toEqual([0, 0, 255, 255]);

    const turned = page();
    turned.translate(50, 50);
    turned.rotate(Math.PI / 2);
    drawPicture(turned, img, whole(img), { x: -20, y: -20, w: 40, h: 40 }, nodeEnv);
    expect(pixel(turned, 50, 35)).toEqual([255, 0, 0, 255]);
    expect(pixel(turned, 50, 65)).toEqual([0, 0, 255, 255]);
    expect(turned.getTransform().b).toBeCloseTo(1);
  });

  it('keeps the clip and the opacity', () => {
    const img = solidImage(800, 800, '#000000');
    const ctx = page();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.rect(0, 0, 50, 100);
    ctx.clip();
    drawPicture(ctx, img, whole(img), { x: 20, y: 20, w: 60, h: 60 }, nodeEnv);
    expect(Math.abs(pixel(ctx, 40, 50)[0] - 128)).toBeLessThanOrEqual(1);
    expect(pixel(ctx, 55, 50)).toEqual([255, 255, 255, 255]);
    expect(ctx.globalAlpha).toBe(0.5);
  });

  it('draws only the source part it is given', () => {
    const img = twoTone(800, 800);
    const ctx = page();
    drawPicture(ctx, img, { x: 400, y: 0, w: 400, h: 800 }, { x: 10, y: 10, w: 40, h: 80 }, nodeEnv);
    expect(pixel(ctx, 12, 50)).toEqual([0, 0, 255, 255]);
    expect(pixel(ctx, 48, 50)).toEqual([0, 0, 255, 255]);
  });

  it('never makes a copy larger than the visible part needs', () => {
    const env = countingEnv();
    const img = solidImage(2000, 2000, '#00ff00');
    const ctx = page();
    drawPicture(ctx, img, whole(img), { x: -500, y: -500, w: 1000, h: 1000 }, env);
    expect(env.sizes).toEqual([[200, 200]]);
    expect(pixel(ctx, 99, 99)).toEqual([0, 255, 0, 255]);
  });

  it('draws directly when no copy can be made', () => {
    const img = solidImage(800, 800, '#00ff00');
    const ctx = page();
    const env: RenderEnv = {
      createCanvas() {
        throw new Error('no memory');
      },
    };
    drawPicture(ctx, img, whole(img), { x: 20, y: 20, w: 40, h: 40 }, env);
    expect(pixel(ctx, 40, 40)).toEqual([0, 255, 0, 255]);
  });
});
