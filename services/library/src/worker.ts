import { readLibrary, type Bucket } from './r2.ts';

const methods = 'GET, HEAD, OPTIONS';

export default {
  async fetch(request: Request, env: { LIBRARY: Bucket }): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      Allow: methods, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Range, If-Match, If-None-Match, If-Modified-Since, If-Unmodified-Since, Cache-Control, Pragma',
      'Access-Control-Max-Age': '86400',
    } });
    let response: Response;
    if (request.method === 'GET' || request.method === 'HEAD') {
      try {
        response = await readLibrary(new URL(request.url).pathname, request.headers, env.LIBRARY);
      } catch (cause) {
        console.error('Library request failed', cause);
        response = failure('unavailable', 'The library is unavailable.', 503);
      }
    } else {
      response = failure('read-only', 'The library is read-only.', 405);
      response.headers.set('Allow', methods);
    }
    response.headers.set('Access-Control-Allow-Origin', '*');
    response.headers.set('Access-Control-Expose-Headers', 'ETag, Content-Range');
    if (request.method === 'HEAD' && response.body) {
      await response.body.cancel();
      return new Response(null, response);
    }
    return response;
  },
};

function failure(code: string, message: string, status: number) {
  return Response.json({ code, message }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
