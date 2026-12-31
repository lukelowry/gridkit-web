// @vitest-environment node
import { expect, it } from 'vitest';
import { documentPolicy } from '../build/headers.js';

it('keeps document directives and drops header-only directives', () => {
  expect(documentPolicy("sandbox; default-src 'self'; REPORT-TO logs; frame-ancestors 'none'; report-uri /log; object-src 'none';"))
    .toBe("default-src 'self'; object-src 'none'");
});
