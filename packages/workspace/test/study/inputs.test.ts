import { expect, it, vi } from 'vitest';
import { LibraryError, type Library } from 'library';
import { studyInput } from '../../src/study/inputs.js';

const holding = (text: string) => {
  const read = vi.fn<Library['read']>(async path => new File([text], path));
  return { library: { inventory: { files: [] }, refresh: async () => ({ files: [] }), read } satisfies Library, read };
};
const plain = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

it('names a state readably for a solver by its bytes, and as its case names it', async () => {
  const { library, read } = holding('{}'), entry = 'IEEE/IEEE39/IEEE39.peak.state.json';
  const state = studyInput('state', library, entry, 'IEEE/cases/model.case.json');
  expect(state.reference).toBe('../IEEE39/IEEE39.peak.state.json');
  expect(read).not.toHaveBeenCalled();
  const name = await state.name();
  expect(name).toMatch(/^IEEE39\.peak\.[0-9a-f]{16}\.state\.json$/);
  expect(read).toHaveBeenCalledOnce();
  // Moving the file preserves its content-based name.
  expect(await studyInput('state', holding('{}').library, 'elsewhere/IEEE39.peak.state.json').name()).toBe(name);
  expect(await studyInput('state', holding('{ }').library, entry).name()).not.toBe(name);
  expect(await studyInput('state', holding('{}').library, 'My cases/IEEE 39 (summer).state.json').name()).toMatch(plain);
});

it('reads its file once, only when asked', async () => {
  const { library, read } = holding('{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}');
  const state = studyInput('state', library, 'IEEE39.state.json');
  expect(read).not.toHaveBeenCalled();
  const file = await state.open();
  expect(await file.text()).toContain('Vr');
  expect(await state.open()).toBe(file);
  expect(read).toHaveBeenCalledOnce();
});

it('reads again after a failed read', async () => {
  const read = vi.fn<Library['read']>().mockRejectedValueOnce(new LibraryError('unavailable', 'Offline.'))
    .mockResolvedValue(new File(['{}'], 'IEEE39.state.json'));
  const state = studyInput('state', { inventory: { files: [] }, refresh: async () => ({ files: [] }), read }, 'IEEE39.state.json');
  await expect(state.open()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await (await state.open()).text()).toBe('{}');
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps a shared download alive when its inspection is cancelled', async () => {
  let complete!: (file: File) => void;
  const read = vi.fn<Library['read']>(() => new Promise(resolve => { complete = resolve; }));
  const state = studyInput('state', { ...holding('{}').library, read }, 'example.state.json');
  const controller = new AbortController();
  const inspection = state.open(controller.signal);
  const download = state.open();
  controller.abort();
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(false);
  const file = new File(['{}'], 'example.state.json');
  complete(file);
  await expect(inspection).rejects.toMatchObject({ name: 'AbortError' });
  expect(await download).toBe(file);
  expect(await state.open()).toBe(file);
  expect(read).toHaveBeenCalledOnce();
});
