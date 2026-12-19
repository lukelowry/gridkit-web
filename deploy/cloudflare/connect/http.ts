import type { DurableObjectNamespace, Request as WorkerRequest } from '@cloudflare/workers-types';
import { match } from 'solver/protocol';

export const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const reject = (status: number, message: string) =>
  Response.json({ code: status === 403 ? 'forbidden' : 'unavailable', message }, { status, headers });

const route = /^\/api\/connect\/([a-f0-9]{32})\/(.*)$/;
export const denied = () => reject(403, 'Approve this browser in the gconnect terminal.');
export const unknown = () => reject(404, 'Unknown solver session or request.');
export const ended = (status: 403 | 404 | 410) => Response.json({
  code: 'session_ended',
  message: (status === 403 ? 'This browser is not authorized.' : 'This solver session has ended.')
    + ' Restart gconnect and paste the new URL into Add solver.',
}, { status, headers });
export const empty = () => new Response(null, { status: 204, headers });

// Validate again at the session boundary. Only the host endpoint bypasses the solver contract.
export function resolve(request: { url: string; method: string; headers: Pick<Headers, 'get'> }) {
  const url = new URL(request.url);
  const parts = route.exec(url.href.slice(url.origin.length));
  if (!parts) return unknown();
  const id = parts[1]!, target = parts[2]!, origin = request.headers.get('Origin');
  if (target === 'host') {
    if (origin || !(request.method === 'DELETE' ||
        request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket')) return denied();
    return { id, url, operation: null };
  }
  if ((origin || request.method !== 'GET') && origin !== url.origin) return denied();
  const operation = match(request.method, target);
  if (!operation) return unknown();
  return { id, url, operation };
}

export function routeRequest(request: WorkerRequest, env: { SESSIONS: DurableObjectNamespace }) {
  const result = resolve(request);
  if (!('operation' in result)) return result;
  const sessions = env.SESSIONS;
  return sessions.get(sessions.idFromName(result.id)).fetch(request, { signal: request.signal });
}
