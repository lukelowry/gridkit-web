import { hash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { casePath } from 'library';
import { plan, snapshot } from '../../../cloudflare/library/catalog.ts';
import { cloudflare, pull, stage } from '../../../cloudflare/library/publish.ts';

const a = casePath('A'), b = casePath('Group/B'), state = 'cases/A/states/A.peak.state.json';
const file = (body: string) => ({ size: body.length, sha256: hash('sha256', body) });
const base = { [a]: file('one'), [state]: file('peak'), [b]: file('two') };

async function local(entries: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gridkit-plan-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const [path, value] of Object.entries(entries)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), value);
  }
  return root;
}

afterEach(() => vi.unstubAllGlobals());

it('merges only requested cases and requires explicit removals even inside an updated case', async () => {
  const root = await local({ [a]: 'edit', [casePath('Other')]: 'ignored' });
  const update = await plan(root, base, ['A'], []);
  expect(update.files).toEqual({ ...base, [a]: file('edit') });
  expect((await plan(root, base, [], [state])).files).toEqual({ [a]: base[a], [b]: base[b] });
  expect((await plan(root, base, [], ['A'])).files).toEqual({ [b]: base[b] });
  await expect(plan(root, base, ['Group/B'], [])).rejects.toThrow('Missing local');
  await expect(plan(root, base, [], ['typo'])).rejects.toThrow('Unknown');
  await writeFile(join(root, 'library.yml'), 'cases:\n  favorites: [A]\n');
  await expect(plan(root, base, [], ['A'])).rejects.toThrow('Missing configured case');
});

it('pulls only the named approved case and preserves local edits', async () => {
  const root = await local({});
  const fetch = vi.fn(async () => new Response('two'));
  vi.stubGlobal('fetch', fetch);
  await pull(root, base, 'Group/B');
  await pull(root, base, 'Group/B');
  expect(fetch).toHaveBeenCalledOnce();
  expect(await readFile(join(root, b), 'utf8')).toBe('two');
  await writeFile(join(root, b), 'changed');
  await expect(pull(root, base, 'Group/B')).rejects.toThrow('Local changes');
  await expect(pull(root, base, 'A')).rejects.toThrow('Unpublished');
  expect(await readFile(join(root, b), 'utf8')).toBe('changed');
});

const account = 'a'.repeat(32);
const settings = (bucket: string) => Response.json({
  result: { bindings: [{ type: 'r2_bucket', name: 'LIBRARY', bucket_name: bucket }] },
});

it('stages approved inputs, fetches missing cases publicly and resumes without overwriting', async () => {
  const root = await local({ [a]: 'edit' });
  const target = await plan(root, base, ['A'], [state]);
  const files = new Map<string, string>();
  let created = false, interrupt = true;
  const api = cloudflare(account, 'test');
  const buckets = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/r2/buckets';
  const destination = buckets + '/' + target.bucket;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('error');
    if (url === 'https://library.gridkit.us/' + b) {
      expect(init.headers).toBeUndefined();
      return new Response('two');
    }
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test');
    if (url.endsWith('/workers/scripts/gridkit-library/settings')) return settings('live');
    if (url === buckets) {
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toEqual({ name: target.bucket });
      expect(created).toBe(false);
      created = true;
      return Response.json({ success: true });
    }
    if (url === destination) return new Response(null, { status: created ? 200 : 404 });
    const prefix = destination + '/objects/';
    expect(url.startsWith(prefix)).toBe(true);
    const path = decodeURIComponent(url.slice(prefix.length));
    if (!init.method) return new Response(files.get(path), { status: files.has(path) ? 200 : 404 });
    expect(init.method).toBe('PUT');
    expect(created).toBe(true);
    expect(files.has(path)).toBe(false);
    if (path === b && interrupt) return new Response(null, { status: 503 });
    files.set(path, await new Response(init.body).text());
    return Response.json({ success: true });
  });
  await expect(stage(root, target, api)).rejects.toThrow('HTTP 503');
  expect([...files.keys()]).toEqual([a]);
  interrupt = false;
  await rm(join(root, a));
  expect(await stage(root, target, api)).toBe(2);
  expect(await stage(root, target, api)).toBe(0);
  expect(Object.fromEntries(files)).toEqual({ [a]: 'edit', [b]: 'two', 'index.json': target.index });
  files.set(a, 'bad');
  await expect(stage(root, target, api)).rejects.toThrow('Unexpected staged file');
});

it('refuses to write to the live bucket and stops if the binding cannot be read', async () => {
  const target = snapshot(base, {});
  const fetch = vi.fn().mockResolvedValueOnce(settings(target.bucket)).mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetch);
  const api = cloudflare(account, 'test');
  await expect(stage('.', target, api)).rejects.toThrow('already live');
  await expect(stage('.', target, api)).rejects.toThrow('HTTP 403');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('rejects orphaned inputs and unapproved local changes before uploading', async () => {
  expect(() => snapshot({ [b]: base[b]!, [state]: base[state]! }, {})).toThrow('needs its case');
  const root = await local({ [a]: 'different' });
  const api = vi.fn().mockResolvedValueOnce(settings('live')).mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(stage(root, snapshot({ [a]: base[a]! }, {}), api)).rejects.toThrow('Local changes');
  expect(api).toHaveBeenCalledTimes(2);
});
