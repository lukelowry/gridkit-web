import { hash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { casePath } from 'library';
import { plan, snapshot } from '../../../cloudflare/library/catalog.ts';
import { pull, stage } from '../../../cloudflare/library/publish.ts';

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

it('copies unchanged data conditionally, resumes partial staging and never writes to the live bucket', async () => {
  const root = await local({ [a]: 'edit' });
  const target = await plan(root, base, ['A'], [state]);
  const live = new Map([[a, 'one'], [b, 'two'], [state, 'peak']]);
  const staged = new Map<string, string>();
  let interrupted = true;
  const store: Parameters<typeof stage>[3] = async (bucket, path, init) => {
    const files = bucket === 'live' ? live : staged;
    if (init?.method === 'HEAD') return new Response(null, { status: staged.size ? 200 : 404 });
    if (init?.method !== 'PUT') return files.has(path)
      ? new Response(files.get(path), { headers: { ETag: '"etag"' } }) : new Response(null, { status: 404 });
    expect(bucket).toBe(target.bucket);
    if (!path) return new Response(null);
    expect(staged.has(path)).toBe(false);
    if (path === b) {
      expect(new Headers(init.headers).get('x-amz-copy-source')).toBe('/live/' + b);
      expect(new Headers(init.headers).get('x-amz-copy-source-if-match')).toBe('"etag"');
      if (interrupted) return new Response(null, { status: 412 });
      staged.set(path, live.get(path)!);
    } else staged.set(path, await new Response(init.body).text());
    return new Response(null);
  };
  await expect(stage(root, target, target.bucket, store)).rejects.toThrow('already live');
  await expect(stage(root, target, 'live', store)).rejects.toThrow('Cannot stage');
  expect([...staged.keys()]).toEqual([a]);
  interrupted = false;
  await rm(join(root, a));
  expect(await stage(root, target, 'live', store)).toEqual({ copied: 1, uploaded: 1 });
  expect(await stage(root, target, 'live', store)).toEqual({ copied: 0, uploaded: 0 });
  expect(Object.fromEntries(staged)).toEqual({ [a]: 'edit', [b]: 'two', 'index.json': target.index });
  staged.set(a, 'bad');
  await expect(stage(root, target, 'live', store)).rejects.toThrow('Unexpected staged file');
  expect(live.get(a)).toBe('one');
});

it('rejects orphaned inputs and unapproved local changes before staging', async () => {
  expect(() => snapshot({ [b]: base[b]!, [state]: base[state]! }, {})).toThrow('needs its case');
  const root = await local({ [a]: 'different' });
  const read = vi.fn(async () => new Response(null, { status: 404 }));
  await expect(stage(root, snapshot({ [a]: base[a]! }, {}), 'live', read)).rejects.toThrow('Missing approved bytes');
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith('live', a);
});
