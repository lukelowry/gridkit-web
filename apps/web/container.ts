import { writeFileSync } from 'node:fs';
import { headers } from './src/document-policy.ts';

const policy = Object.entries(headers).map(([key, value]) => `\t${JSON.stringify(key)} ${JSON.stringify(value)}\n`);
writeFileSync(new URL('headers.caddy', import.meta.url), `header {\n${policy.join('')}}\n`);
