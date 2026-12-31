import { afterEach, expect, it, vi } from 'vitest';
import { copy, downloadBlob, generatedBlob } from './files.js';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it.each(['video/mp4', 'text/csv', 'text/plain'] as const)('downloads a complete %s without requesting filesystem permission', async type => {
  const picker = vi.fn(() => { throw new DOMException('Denied', 'NotAllowedError'); });
  const link = { click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('window', { showSaveFilePicker: picker });
  vi.stubGlobal('document', { createElement: () => link, body: { append() {} } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const blob = await generatedBlob(type, async output => {
    const writer = output.getWriter();
    try {
      await writer.write(Uint8Array.of(1, 2));
      await writer.write(Uint8Array.of(3));
      await writer.close();
    } finally { writer.releaseLock(); }
  });
  expect(blob.type).toBe(type);
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
  vi.useFakeTimers();
  const name = type === 'video/mp4' ? 'network.mp4' : type === 'text/csv' ? 'results.csv' : 'run.log';
  downloadBlob(name, blob);
  expect(picker).not.toHaveBeenCalled();
  expect(link).toMatchObject({ href: 'blob:test', download: name });
  expect(link.click).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledWith('blob:test');
});

it('keeps encoder failures and cancellation distinct and never offers a partial download', async () => {
  const urls = vi.spyOn(URL, 'createObjectURL');
  for (const cause of [new Error('Codec unavailable'), new DOMException('Stopped', 'AbortError')]) {
    await expect(generatedBlob('video/mp4', async output => {
      const writer = output.getWriter();
      try {
        await writer.write(Uint8Array.of(1));
        if (cause.name === 'AbortError') await writer.abort(cause);
        throw cause;
      } finally { writer.releaseLock(); }
    })).rejects.toBe(cause);
  }
  expect(urls).not.toHaveBeenCalled();
});

it('gives the clipboard a PNG while it is still being made, and its failure if making it fails', async () => {
  const items: Record<string, Promise<Blob>>[] = [];
  vi.stubGlobal('ClipboardItem', class { constructor(data: Record<string, Promise<Blob>>) { items.push(data); } });
  vi.stubGlobal('navigator', { clipboard: { write: vi.fn(async () => {}) } });
  let finish!: () => void;
  const drawn = new Promise<void>(resolve => { finish = resolve; });
  await copy(async () => { await drawn; return new Blob([Uint8Array.of(137, 80)], { type: 'image/png' }); });
  finish();
  const png = await items[0]!['image/png']!;
  expect([png.type, [...new Uint8Array(await png.arrayBuffer())]]).toEqual(['image/png', [137, 80]]);

  const failure = new Error('The view stopped drawing.');
  await copy(async () => { throw failure; });
  await expect(items[1]!['image/png']).rejects.toBe(failure);
});

it('rejects unsupported and throwing clipboard writes before drawing', async () => {
  const make = vi.fn(async () => new Blob());
  vi.stubGlobal('navigator', {});
  await expect(copy(make)).rejects.toThrow('Clipboard unavailable. Use Download.');

  vi.stubGlobal('ClipboardItem', class {});
  vi.stubGlobal('navigator', { clipboard: {
    write() { throw new DOMException('Denied', 'NotAllowedError'); },
  } });
  await expect(copy(make)).rejects.toThrow('Denied');
  expect(make).not.toHaveBeenCalled();
});
