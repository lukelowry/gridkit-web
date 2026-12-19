import { inventoryFile, libraryPath } from 'library';
import { scan } from './inventory.ts';
import { readFile } from './filesystem.ts';
import { headers } from './response.ts';

const failure = (code: string, message: string, status: number) =>
  Response.json({ code, message }, { status, headers: { ...headers, 'Cache-Control': 'no-store' } });

export function createLibrary(root: string) {
  // Share only an in-flight scan. The next request sees edits on disk.
  let pending: ReturnType<typeof scan> | undefined;

  async function read(request: Request) {
    let key: string;
    try { key = decodeURIComponent(new URL(request.url).pathname.slice(1)); }
    catch { return failure('invalid', 'Invalid path.', 400); }
    if (key === 'health') return new Response(null, { status: 204 });
    if (key === inventoryFile) {
      pending ??= scan(root).finally(() => { pending = undefined; });
      return Response.json(await pending, { headers: { 'Cache-Control': 'no-store' } });
    }
    const file = libraryPath(key) ? await readFile(root, key, request) : null;
    return file ?? failure('missing', 'The library has no such file.', 404);
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const response = failure('read-only', 'The library is read-only.', 405);
      response.headers.set('Allow', 'GET, HEAD');
      return response;
    }
    let response: Response;
    try { response = await read(request); }
    catch (cause) {
      if (!request.signal.aborted) console.error('Library request failed', cause);
      response = failure('unavailable', 'The library is unavailable.', 503);
    }
    if (request.method !== 'HEAD' || !response.body) return response;
    await response.body.cancel();
    return new Response(null, response);
  };
}
