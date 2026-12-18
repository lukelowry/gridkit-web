import type { DurableObjectNamespace, Request as WorkerRequest } from '@cloudflare/workers-types';

export const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const reject = (status: number, message: string) =>
  Response.json({ code: status === 403 ? 'forbidden' : 'unavailable', message }, { status, headers });

// Only solver API operations cross the socket. The path is relative to an in-process Go mux.
const run = /^runs\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}(?:\/(log|cancel))?$/;
export function allowed(method: string, path: string, search: string) {
  const match = run.exec(path);
  if (match && !match[1] && method === 'GET') return /^\?from=\d+$/.test(search);
  if (search) return false;
  if (match) return method === (match[1] === 'log' ? 'GET' : match[1] === 'cancel' ? 'POST' : 'PUT');
  if (method === 'GET') return !path;
  return method === 'PUT' && (path === 'prepare' || /^files\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(path));
}

export const route = /^\/api\/connect\/([a-f0-9]{32})\/(.*)$/;
export const denied = () => reject(403, 'Approve this browser in the gconnect terminal.');
export const unknown = () => reject(404, 'Unknown solver session or request.');
export const ended = (status: 403 | 404 | 410) => Response.json({
  code: 'session_ended',
  message: (status === 403 ? 'This browser is not authorized.' : 'This solver session has ended.')
    + ' Restart gconnect and paste the new URL into Add solver.',
}, { status, headers });
export const empty = () => new Response(null, { status: 204, headers });

export function routeRequest(request: WorkerRequest, env: { SESSIONS: DurableObjectNamespace }) {
  const url = new URL(request.url), match = route.exec(url.pathname);
  if (!match) return unknown();
  const origin = request.headers.get('Origin');
  if (match[2] === 'host') {
    if (origin || url.search || !(request.method === 'DELETE' ||
        request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket')) return denied();
  } else {
    if ((origin || request.method !== 'GET') && origin !== url.origin) return denied();
    if (!allowed(request.method, match[2]!, url.search)) return unknown();
  }
  const sessions = env.SESSIONS;
  return sessions.get(sessions.idFromName(match[1]!)).fetch(request, { signal: request.signal });
}
