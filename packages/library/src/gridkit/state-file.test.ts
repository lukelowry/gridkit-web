import { expect, it, vi } from 'vitest';
import { LibraryError, type Library, type LibraryFile } from '../library.js';
import { stateFile } from './index.js';

const file = (path: string, size = 10, modified: Date | null = new Date(Date.UTC(2026, 11, 1))): LibraryFile =>
  ({ path, stem: path.slice(path.lastIndexOf('/') + 1).replace(/\.state\.json$/, ''), size, modified });
const holding = (text: string) => {
  const read = vi.fn<Library['read']>(async path => new File([text], path));
  return { library: { list: async () => [], read } satisfies Library, read };
};
const plain = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

it('names a state readably for a solver, anew whenever its place, size or time changes', () => {
  const { library } = holding('{}'), named = stateFile(library, file('IEEE/IEEE39/IEEE39.peak.state.json')).name;
  expect(named).toMatch(/^IEEE39\.peak\.[0-9a-z]+\.state\.json$/);
  expect(named).toMatch(plain);
  expect(stateFile(library, file('IEEE/IEEE39/IEEE39.peak.state.json')).name).toBe(named);
  for (const changed of [file('IEEE39/IEEE39.peak.state.json'), file('IEEE/IEEE39/IEEE39.peak.state.json', 11),
    file('IEEE/IEEE39/IEEE39.peak.state.json', 10, new Date(0)), file('IEEE/IEEE39/IEEE39.peak.state.json', 10, null)])
    expect(stateFile(library, changed).name).not.toBe(named);
  expect(stateFile(library, file('My cases/IEEE 39 (summer).state.json')).name).toMatch(plain);
});

it('reads its file once, only when asked, and its values from that read', async () => {
  const { library, read } = holding('{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}');
  const state = stateFile(library, file('IEEE39.state.json'));
  expect(read).not.toHaveBeenCalled();
  const values = await state.values();
  expect(values.buses['1']).toEqual({ Vr: 1.02, Vi: -0.1 });
  expect(await state.values()).toBe(values);
  expect(await (await state.open()).text()).toContain('Vr');
  expect(read).toHaveBeenCalledOnce();
});

it('reads again after a failed read, and says why its values cannot be read', async () => {
  const read = vi.fn<Library['read']>().mockRejectedValueOnce(new LibraryError('unavailable', 'Offline.'))
    .mockResolvedValue(new File(['[]'], 'IEEE39.state.json'));
  const state = stateFile({ list: async () => [], read }, file('IEEE39.state.json'));
  await expect(state.values()).rejects.toMatchObject({ code: 'unavailable' });
  await expect(state.values()).rejects.toThrow('state: Expected an object.');
  expect(read).toHaveBeenCalledTimes(2);
});
