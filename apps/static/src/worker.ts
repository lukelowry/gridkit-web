interface Env {
  readonly LIBRARY: { fetch(request: Request): Promise<Response> };
}

const library = '/api/library';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === library || url.pathname.startsWith(library + '/')) {
      url.pathname = url.pathname.slice(library.length) || '/';
      try {
        return await env.LIBRARY.fetch(new Request(url, request));
      } catch (cause) {
        console.error('Library service request failed', cause);
        return failure(request, 503, 'unavailable', 'The library is unavailable.');
      }
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/'))
      return failure(request, 404, 'missing', 'Unknown service.');
    // Wrangler has already checked for a matching static asset.
    return new Response(null, { status: 404 });
  },
};

function failure(request: Request, status: number, code: string, message: string) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/json' };
  return new Response(request.method === 'HEAD' ? null : JSON.stringify({ code, message }), { status, headers });
}
