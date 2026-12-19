import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { siteSettings } from 'web';

it('ships settings the app can load from a self-hosted directory', async () => {
  const config = await readFile(new URL('../../apps/web/dist/static/config.json', import.meta.url), 'utf8');
  const url = new URL('https://example.test/gridkit/config.json');
  const request = vi.fn().mockResolvedValue(new Response(config));
  const settings = await siteSettings(url, request)();
  expect(settings.libraryIssue).toBeUndefined();
  expect(settings.rendererIssue).toBeUndefined();
  expect(settings.library).toMatch(/^https:\/\//);
  expect(settings.solvers).toEqual([{
    name: 'GridKit', kind: 'wasm', address: expect.stringMatching(/^https:\/\/example\.test\/gridkit\/engines\/gridkit\/[0-9a-f]{64}\/DynamicSimulation\.mjs$/),
  }]);
  expect(request).toHaveBeenCalledOnce();
});
