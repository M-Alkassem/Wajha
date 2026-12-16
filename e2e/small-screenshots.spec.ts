/**
 * Screenshots on small devices in WebKit, the engine of the desktop app. A
 * Play feature graphic is 1024 x 500, so a phone on it shows its screenshot
 * at about a quarter of its size. WebKit's drawImage skips source pixels on
 * such a big reduction: thin lines turn into dashes and small text loses
 * strokes, in the exported file too. The engine supersamples these pictures
 * (src/engine/downscale.ts). Node's canvas filters them well enough on its
 * own, so only a real WebKit render catches a regression: this draws a
 * detailed screenshot small and rotated, and compares it with the same
 * drawing averaged down from eight times the size.
 */
import { expect, test } from './fixtures';
import type { DeviceElement } from '../src/model/types.ts';

type EngineModule = typeof import('../src/engine/index.ts');
type EnvModule = typeof import('../src/runtime/env.ts');
const ENGINE_URL = '/src/engine/index.ts';
const ENV_URL = '/src/runtime/env.ts';

/** Root mean square difference (0-255) allowed; a plain drawImage is at 25 or more. */
const MAX_ERROR = 12;

test('fine detail survives on a small rotated device', async ({ page }) => {
  await page.goto('/');
  const errors = await page.evaluate(
    async ({ url, envUrl }) => {
      const { drawDevice } = (await import(/* @vite-ignore */ url)) as EngineModule;
      const { browserEnv } = (await import(/* @vite-ignore */ envUrl)) as EnvModule;
      const surface = (width: number, height: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        return { canvas, ctx };
      };

      // A 786 x 1704 screenshot: a waveform of thin bars over hairlines.
      const shot = surface(786, 1704);
      shot.ctx.fillStyle = '#111111';
      for (let x = 40; x < 746; x += 7) {
        const half = 40 + 300 * Math.abs(Math.sin(x * 0.07) * Math.cos(x * 0.023));
        shot.ctx.fillRect(x, 480 - half, 3, 2 * half);
      }
      for (let y = 900; y < 1660; y += 23) shot.ctx.fillRect(40, y, 706, 2);

      const W = 230;
      const H = 440;
      const draw = (scale: number, rotation: number) => {
        const { ctx } = surface(W * scale, H * scale);
        const el: DeviceElement = {
          id: 'd', kind: 'device', x: 0.5, y: 0.5, rotation, opacity: 1, frame: 'none',
          style: { color: '#2b2b30', finish: 'metal', bezel: 'black' }, width: 0.4, slot: 'main', cornerRadius: 0, shadow: null,
        };
        ctx.scale(scale, scale);
        ctx.translate(W / 2, H / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        drawDevice(ctx, {
          el, widthPx: 189, unit: 500, screenAspect: 1704 / 786, screen: shot.canvas, placeholder: 'empty',
          mock: { seed: 0, palette: [], dark: false }, env: browserEnv(),
        });
        return ctx.getImageData(0, 0, W * scale, H * scale).data;
      };

      return [0, -4, 6].map((rotation) => {
        const K = 8;
        const big = draw(K, rotation);
        const small = draw(1, rotation);
        let sum = 0;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            let mean = 0;
            for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) mean += big[((y * K + j) * W * K + x * K + i) * 4];
            sum += (small[(y * W + x) * 4] - mean / (K * K)) ** 2;
          }
        }
        return { rotation, error: Math.sqrt(sum / (W * H)) };
      });
    },
    { url: ENGINE_URL, envUrl: ENV_URL },
  );
  for (const { rotation, error } of errors) expect(error, `error at ${rotation} degrees`).toBeLessThan(MAX_ERROR);
});
