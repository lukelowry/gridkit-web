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

it('names a state readably for a solver by its bytes, and as its case names it', async () => {
  const { library, read } = holding('{}'), entry = file('IEEE/IEEE39/IEEE39.peak.state.json');
  const state = stateFile(library, entry, 'IEEE/cases/model.case.json');
  expect(state.reference).toBe('../IEEE39/IEEE39.peak.state.json');
  expect(read).not.toHaveBeenCalled();
  const name = await state.name();
  expect(name).toMatch(/^IEEE39\.peak\.[0-9a-f]{16}\.state\.json$/);
  expect(read).toHaveBeenCalledOnce();
  // The same bytes keep their name wherever they are kept; other bytes take another, whatever their place, size or time.
  expect(await stateFile(holding('{}').library, file('elsewhere/IEEE39.peak.state.json', 99, null)).name()).toBe(name);
  expect(await stateFile(holding('{ }').library, entry).name()).not.toBe(name);
  expect(await stateFile(holding('{}').library, file('My cases/IEEE 39 (summer).state.json')).name()).toMatch(plain);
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
