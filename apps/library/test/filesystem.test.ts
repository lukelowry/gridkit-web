import { expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readdir, rm, writeFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createLibrary } from '../src/handler.ts';

vi.mock('node:fs/promises', { spy: true });

it('shares a concurrent index read and starts fresh after completion or failure', async ({ onTestFinished }) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gridkit-scan-')));
  onTestFinished(() => rm(root, { recursive: true }));
  const serve = createLibrary(root);
  const ask = () => serve(new Request('http://library/index.json'));
  const list = vi.mocked(readdir).mockClear();
  const [a, b] = await Promise.all([ask(), ask()]);
  expect(await a.json()).toEqual({ files: [] });
  expect(await b.json()).toEqual({ files: [] });
  expect(list).toHaveBeenCalledOnce();

  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => error.mockRestore());
  list.mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOENT' }));
  expect((await ask()).status).toBe(503);
  expect((await ask()).status).toBe(200);
  expect(list).toHaveBeenCalledTimes(3);
});

it('keeps the remaining cases when a folder disappears during a scan', async ({ onTestFinished }) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gridkit-scan-')));
  onTestFinished(() => rm(root, { recursive: true }));
  const folder = join(root, 'cases');
  await mkdir(join(folder, 'A'), { recursive: true });
  await mkdir(join(folder, 'B'));
  await writeFile(join(folder, 'B', 'B.case.json'), '{}');
  const entries = await readdir(folder, { withFileTypes: true });
  await rm(join(folder, 'A'), { recursive: true });
  const list: (path: string, options: { withFileTypes: true }) => Promise<typeof entries> = readdir;
  vi.mocked(list).mockResolvedValueOnce(await readdir(root, { withFileTypes: true })).mockResolvedValueOnce(entries);
  const response = await createLibrary(root)(new Request('http://library/index.json'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ files: [{ path: 'cases/B/B.case.json', size: 2 }] });
});

it('refreshes on disk changes and supports conditional reads', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gridkit-library-')));
  try {
    const serve = createLibrary(root);
    const ask = (name: string, headers: HeadersInit = {}, method = 'GET') =>
      serve(new Request('http://library/' + name, { headers, method }));
    expect(await (await ask('index.json')).json()).toEqual({ files: [] });
    await mkdir(join(root, 'cases', 'Case'), { recursive: true });
    const key = 'cases/Case/Case.case.json';
    await writeFile(join(root, key), '0123456789');
    await writeFile(join(root, '.notes'), 'hidden');
    expect(await (await ask('index.json')).json()).toMatchObject({ files: [{ path: key, size: 10 }] });
    const head = await ask(key, {}, 'HEAD');
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(head.headers.get('Content-Type')).toBe('application/json');
    expect(head.body).toBeNull();
    const tag = head.headers.get('ETag')!;
    expect((await ask(key, { 'If-None-Match': tag })).status).toBe(304);
    expect((await ask(key, { 'If-Match': '"other"' })).status).toBe(412);
    expect(await (await ask(key)).text()).toBe('0123456789');
    expect((await ask(key, {}, 'PUT')).status).toBe(405);
    expect((await ask('.notes')).status).toBe(404);
    expect((await ask('cases%2F..%2F.notes')).status).toBe(404);
    expect((await ask('absent')).status).toBe(404);
  } finally { await rm(root, { recursive: true }); }
});
