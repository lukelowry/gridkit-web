import { expect, it, vi } from 'vitest';
import { favoritesOf, folderOf, LibraryError } from '../index.js';
import { connect, picked } from './index.js';

type Tree = { readonly [name: string]: File | Tree };
const modified = Date.UTC(2026, 10, 1);
const text = (name: string, content: string) => new File([content], name, { lastModified: modified });

/** A folder as the browser hands one over, holding `tree`; each file's getFile is a spy. */
function folder(name: string, tree: Tree): FileSystemDirectoryHandle {
  const child = (key: string, kind: FileSystemHandleKind) => {
    const value = tree[key];
    if (value === undefined) throw new DOMException(`${key} is not here.`, 'NotFoundError');
    if ((value instanceof File) !== (kind === 'file')) throw new DOMException(`${key} is not a ${kind}.`, 'TypeMismatchError');
    return value instanceof File ? handles.get(value)! : folder(key, value);
  };
  return {
    kind: 'directory', name,
    getDirectoryHandle: async (key: string) => child(key, 'directory'),
    getFileHandle: async (key: string) => child(key, 'file'),
    async *values() { for (const [key, value] of Object.entries(tree)) yield child(key, value instanceof File ? 'file' : 'directory'); },
  } as unknown as FileSystemDirectoryHandle;
}
const handles = new Map<File, { kind: 'file'; name: string; getFile: () => Promise<File> }>();
function files(tree: Tree): Tree {
  for (const value of Object.values(tree)) {
    if (value instanceof File) handles.set(value, { kind: 'file', name: value.name, getFile: vi.fn(async () => value) });
    else files(value);
  }
  return tree;
}

const ieee39 = text('IEEE39.case.json', '{"header":{}}'), state = text('IEEE39.state.json', '{}'), notes = text('notes.txt', 'not a case');
const solver = text('IEEE39.solver.json', '{}');
const tree = files({
  'library.json': text('library.json', '{"favorites":["IEEE39/IEEE39.case.json"]}'), 'notes.txt': notes,
  IEEE39: { 'IEEE39.case.json': ieee39, 'IEEE39.state.json': state, 'IEEE39.solver.json': solver, 'README.md': text('README.md', '#') },
  'TwoArea.case.json': text('TwoArea.case.json', '{"buses":[]}'),
});

it('lists a folder as any library does, reading nothing it does not show', async () => {
  const library = (await connect({ directory: folder('cases', tree) }))!;
  expect(await library.list('')).toEqual([
    { name: 'IEEE39', folder: true, size: 0, modified: null },
    { name: 'TwoArea.case.json', folder: false, size: 12, modified: new Date(modified) },
  ]);
  expect(handles.get(notes)!.getFile).not.toHaveBeenCalled();
  const read = folderOf('IEEE39/', await library.list('IEEE39/'));
  expect(handles.get(solver)!.getFile).not.toHaveBeenCalled();
  expect(read.cases.map(entry => [entry.path, entry.folder, entry.states.map(item => item.path)])).toEqual([
    ['IEEE39/IEEE39.case.json', '', ['IEEE39/IEEE39.state.json']]]);
});

it('reads a file as the file itself, never a copy, and says what it cannot find', async () => {
  const library = (await connect({ directory: folder('cases', tree) }))!;
  expect(await library.read('IEEE39/IEEE39.case.json')).toBe(ieee39);
  expect(await favoritesOf(library)).toEqual(['IEEE39/IEEE39.case.json']);
  await expect(library.read('IEEE39/missing.case.json')).rejects.toEqual(new LibraryError('missing', 'The library has no such file.'));
  await expect(library.list('TwoArea.case.json/')).rejects.toEqual(new LibraryError('missing', 'The library has no such folder.'));
  const denied = Object.assign(folder('cases', {}), { getFileHandle: async () => { throw new DOMException('Denied', 'NotAllowedError'); } });
  await expect((await connect({ directory: denied }))!.read('library.json')).rejects.toMatchObject({ code: 'unavailable' });
});

it('asks to read a folder the page may not read yet, and is no library where that is refused', async () => {
  const asked = (answer: PermissionState) => Object.assign(folder('cases', tree), {
    queryPermission: vi.fn(async () => 'prompt' as const), requestPermission: vi.fn(async () => answer) });
  const refused = asked('denied');
  expect(await connect({ directory: refused })).toBeNull();
  expect(refused.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
  expect(await connect({ directory: asked('granted') })).not.toBeNull();
});

it('takes files picked together as a library of one folder', async () => {
  const library = picked([ieee39, text(state.name, 'earlier copy'), state, notes]);
  const read = folderOf('', await library.list(''));
  expect(read.cases.map(entry => [entry.path, entry.states.map(item => item.path)])).toEqual([['IEEE39.case.json', ['IEEE39.state.json']]]);
  expect(await library.read('IEEE39.state.json')).toBe(state);
  await expect(library.read('IEEE39.peak.state.json')).rejects.toMatchObject({ code: 'missing' });
  await expect(library.list('IEEE39/')).rejects.toMatchObject({ code: 'missing' });
});
