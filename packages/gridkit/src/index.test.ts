import { afterEach, expect, it, vi } from 'vitest';
import { testModels } from 'formats/test/models.ts';
import { openGridKit } from './index.js';

const address = 'https://example.test/engine/DynamicSimulation.mjs', versions = { GridKit: 'test' };
afterEach(() => vi.unstubAllGlobals());

/** What the engine's image serves beside its module, and what was asked for. */
function serving(files: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: URL) => {
    const name = url.href.split('/').at(-1)!;
    asked.push(name);
    return name in files ? Response.json(files[name]) : new Response(null, { status: 404 });
  });
  return asked;
}
/** A worker that hears its run's first call. */
function heard() {
  const { port1, port2 } = new MessageChannel(), call = new Promise<{ name: string; args: unknown[] }>(resolve => { port1.onmessage = ({ data }) => resolve(data); });
  return { port: port2, call: call.finally(() => port1.close()) };
}
const input = { solver: {}, files: {}, baseHz: 60, events: [] };

it('describes GridKit from its image, and compiles it once, at the first run', async () => {
  const asked = serving({ 'versions.json': versions, 'component-manifest.json': [...testModels], 'DynamicSimulation.wasm': {} });
  const wasm = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)), compile = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(wasm);
  vi.stubGlobal('WebAssembly', { ...WebAssembly, compileStreaming: compile });
  const workers = [heard(), heard()], ports = workers.map(({ port }) => port), solver = await openGridKit(address, () => ports.shift()!, new AbortController().signal);
  expect(solver.versions).toEqual(versions);
  expect([...solver.models]).toEqual([...testModels]);
  expect(asked.sort()).toEqual(['component-manifest.json', 'versions.json']);
  expect(compile).not.toHaveBeenCalled();
  for (const { call } of workers) {
    solver.start(input, () => {});
    expect(await call).toMatchObject({ name: 'start', args: [{ address }, input] });
  }
  // A failed download is tried once more, then the module is shared.
  expect(compile).toHaveBeenCalledTimes(2);
});

it('says what an image lacks, and downloads GridKit again after a run that could not', async () => {
  const open = () => openGridKit(address, () => heard().port, new AbortController().signal);
  serving({ 'versions.json': versions });
  await expect(open()).rejects.toMatchObject({ code: 'missing', message: 'GridKit could not load component-manifest.json (404).' });
  serving({ 'versions.json': {}, 'component-manifest.json': [...testModels] });
  await expect(open()).rejects.toThrow('GridKit\'s versions.json is invalid.');
  serving({ 'versions.json': versions, 'component-manifest.json': [...testModels], 'DynamicSimulation.wasm': {} });
  const compile = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')), hear = vi.fn();
  vi.stubGlobal('WebAssembly', { ...WebAssembly, compileStreaming: compile });
  const solver = await open();
  for (const times of [1, 2]) {
    solver.start(input, hear);
    await vi.waitFor(() => expect(hear).toHaveBeenCalledTimes(times));
    expect(hear).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'failed', error: { code: 'unavailable', message: 'GridKit could not start: Failed to fetch' } }));
    expect(compile).toHaveBeenCalledTimes(2 * times);
  }
  // Another GridKit has taken its place on the site.
  serving({});
  solver.start(input, hear);
  await vi.waitFor(() => expect(hear).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'failed', error: { code: 'missing', message: 'GridKit could not load DynamicSimulation.wasm (404).' } })));
});
