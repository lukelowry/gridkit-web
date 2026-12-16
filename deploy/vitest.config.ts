import { defineProject } from 'vitest/config';

export default defineProject({ test: { include: ['cloudflare/**/*.test.ts'] } });
