import { inventoryFile, libraryPath } from 'library';
import { readFile } from './filesystem.ts';
import { headers } from './response.ts';

const failure = (code: string, message: string, status: number) =>
  Response.json({ code, message }, { status, headers: { ...headers, 'Cache-Control': 'no-store' } });

async function read(root: string, request: Request) {
  let key: string;
  try { key = decodeURIComponent(new URL(request.url).pathname.slice(1)); }
  catch { return failure('invalid', 'Invalid path.', 400); }
  if (key === 'health') return new Response(null, { status: 204 });
  const result = key === inventoryFile || libraryPath(key) ? await readFile(root, key, request) : null;
  return result ?? failure('missing', 'The library has no such file.', 404);
}

export function createLibrary(root: string) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const response = failure('read-only', 'The library is read-only.', 405);
      response.headers.set('Allow', 'GET, HEAD');
      return response;
    }
    let response: Response;
    try { response = await read(root, request); }
    catch (cause) {
      if (!request.signal.aborted) console.error('Library request failed', cause);
      response = failure('unavailable', 'The library is unavailable.', 503);
    }
    if (request.method !== 'HEAD' || !response.body) return response;
    await response.body.cancel();
    return new Response(null, response);
  };
}
