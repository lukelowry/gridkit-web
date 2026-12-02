import type { Plugin } from 'vite';
import headers from '../headers.json' with { type: 'json' };

export function documentPolicy(csp: string) {
  return csp.split(';').map(part => part.trim())
    .filter(part => part && !/^(frame-ancestors|sandbox|report-uri|report-to)(?:\s|$)/i.test(part)).join('; ');
}

export const documentPolicyPlugin: Plugin = {
  name: 'document-policy',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: documentPolicy(headers['Content-Security-Policy']) }, injectTo: 'head-prepend' },
    { tag: 'meta', attrs: { name: 'referrer', content: headers['Referrer-Policy'] }, injectTo: 'head-prepend' },
  ],
};
