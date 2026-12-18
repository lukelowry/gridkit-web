import { writeFileSync } from 'node:fs';
import headers from './headers.json' with { type: 'json' };

const policy = Object.entries(headers).map(([key, value]) => `\t${JSON.stringify(key)} ${JSON.stringify(value)}\n`);
writeFileSync(new URL('headers.caddy', import.meta.url), `header {\n${policy.join('')}}\n`);
