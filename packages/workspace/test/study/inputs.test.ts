import { expect, it, vi } from 'vitest';
import { LibraryError, type FileSource } from 'library';
import { studyInput } from '../../src/study/inputs.js';

const holding = (text: string) => {
  const read = vi.fn<FileSource['read']>(async path => new File([text], path));
  return { library: { read } satisfies FileSource, read };
};
it('names a solver input from its inspected bytes and reuses its payload', async () => {
  const { library, read } = holding('input');
  const state = studyInput('state', library, 'IEEE/IEEE39/IEEE39.peak.state.msgpack', 'IEEE/cases/model.case.msgpack');
  expect(state.reference).toBe('../IEEE39/IEEE39.peak.state.msgpack');
  expect(read).not.toHaveBeenCalled();
  await state.inspect(async () => ({ digest: 'a'.repeat(64), size: 3, value: true }), new AbortController().signal);
  const file = state.solverFile();
  expect(file.name).toBe('a'.repeat(64) + '.state.msgpack');
  expect(await (await file.open()).text()).toBe('put');
  expect(state.solverFile()).toBe(file);
  expect(read).toHaveBeenCalledOnce();
});

it('reads its file once, only when asked', async () => {
  const { library, read } = holding('{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}');
  const state = studyInput('state', library, 'IEEE39.state.msgpack');
  expect(read).not.toHaveBeenCalled();
  const file = await state.open();
  expect(await file.text()).toContain('Vr');
  expect(await state.open()).toBe(file);
  expect(read).toHaveBeenCalledOnce();
});

it('reads again after a failed read', async () => {
  const read = vi.fn<FileSource['read']>().mockRejectedValueOnce(new LibraryError('unavailable', 'Offline.'))
    .mockResolvedValue(new File(['{}'], 'IEEE39.state.msgpack'));
  const state = studyInput('state', { read }, 'IEEE39.state.msgpack');
  await expect(state.open()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await (await state.open()).text()).toBe('{}');
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps a shared download alive when its inspection is cancelled', async () => {
  let complete!: (file: File) => void;
  const read = vi.fn<FileSource['read']>(() => new Promise(resolve => { complete = resolve; }));
  const state = studyInput('state', { read }, 'example.state.msgpack');
  const controller = new AbortController();
  const inspection = state.open(controller.signal);
  const download = state.open();
  controller.abort();
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(false);
  const file = new File(['{}'], 'example.state.msgpack');
  complete(file);
  await expect(inspection).rejects.toMatchObject({ name: 'AbortError' });
  expect(await download).toBe(file);
  expect(await state.open()).toBe(file);
  expect(read).toHaveBeenCalledOnce();
});
