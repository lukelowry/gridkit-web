import type { Plugin } from 'vite';
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The same bytes run before first paint and are authorized by all three delivery paths.
const startup = readFileSync(new URL('../src/startup.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim();
const digest = hash('sha256', startup, 'base64');
export const headers = {
  'Content-Security-Policy': `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-${digest}'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; connect-src 'self' https:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function documentPolicy(csp: string) {
  return csp.split(';').map(part => part.trim())
    .filter(part => part && !/^(frame-ancestors|sandbox|report-uri|report-to)(?:\s|$)/i.test(part)).join('; ');
}

export const documentPolicyPlugin: Plugin = {
  name: 'document-policy',
  transformIndexHtml: (_, context) => [
    ...context.bundle ? [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: documentPolicy(headers['Content-Security-Policy']) }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: headers['Referrer-Policy'] }, injectTo: 'head-prepend' },
    ] as const : [],
    { tag: 'script', children: startup, injectTo: 'head' },
  ],
};
