import { expect, test } from '@playwright/test';
import { createServer } from 'vite';
import { compile } from '../../../packages/formats/test/compile.js';
import small from '../../../packages/formats/test/small.case.json' with { type: 'json' };

test('bus height follows subthreshold samples independently of the color mapping', async ({ page }) => {
  // Serve the actual scene builder and latkit to a canvas with a known recording and camera.
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false }, logLevel: 'error' });
  try {
    await server.listen();
    const url = new URL('motion.html', server.resolvedUrls!.local[0]);
    await page.route(url.href, route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><canvas style="width:800px;height:600px"></canvas>' }));
    await page.goto(url.href);
    const bytes = compile('case', { ...small, buses: small.buses.slice(0, 1), devices: [], signals: [] });
    const { y, failures } = await page.evaluate(async ({ path, bytes }) => {
      const fixture: typeof import('./fixtures/network-motion.js') = await import(path);
      return fixture.busPositions(document.querySelector('canvas')!, new File([Uint8Array.from(bytes)], 'motion.case.msgpack'));
    }, { path: '/test/fixtures/network-motion.ts', bytes: [...bytes] });
    expect(failures).toEqual([]);
    expect(y[0]! - y[1]!).toBeGreaterThan(0.1);
    expect(y[1]! - y[2]!).toBeGreaterThan(0.1);
    expect(y[3]!).toBeCloseTo(y[1]!, 2);
  } finally {
    await server.close();
  }
});
