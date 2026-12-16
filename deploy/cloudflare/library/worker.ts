import { createLibrary } from '@gridkit/library-service';
import { r2, type Bucket } from '@gridkit/library-service/r2';

const methods = 'GET, HEAD, OPTIONS';

export default {
  async fetch(request: Request, env: { LIBRARY: Bucket }): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      Allow: methods, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Range, If-Match, If-None-Match, If-Modified-Since, If-Unmodified-Since, Cache-Control, Pragma',
      'Access-Control-Max-Age': '86400',
    } });
    const response = await createLibrary(r2(env.LIBRARY))(request);
    if (response.status === 405) response.headers.set('Allow', methods);
    response.headers.set('Access-Control-Allow-Origin', '*');
    response.headers.set('Access-Control-Expose-Headers', 'ETag, Content-Range');
    return response;
  },
};
