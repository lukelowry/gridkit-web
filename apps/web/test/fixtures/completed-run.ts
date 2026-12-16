import { testInfo, testDigest } from '../../../../packages/solver/test/models.js';
import type { Page } from '@playwright/test';
import example from '../../../../packages/solver/test/small.case.json' with { type: 'json' };

// The case parser fixture includes an unknown device for inspection tests.
export const small = { ...example, devices: example.devices.filter(device => device.class === 'Branch'), signals: [] };

/**
 * A completed run with real binary rows; no runtime service required. As the service does, it holds no file until it is sent one,
 * and says which files a solver file names that it lacks. Answers the solver files it took, and how many files it was sent.
 */
export async function completedRun(page: Page, service = 'gridkit', offset = 0) {
  const taken: Record<string, unknown>[] = [], held = new Set<string>();
  const initial = new Map([['Bus_1_Vm', 1], ['Bus_2_Vm', 1.1], ['Bus_1_Va', 1.2], ['Bus_2_Va', 1.3]]);
  let sent = 0;
  await page.route(`**/api/solvers/${service}/**`, route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.includes('/files/')) {
      sent++;
      held.add(decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)));
      return route.fulfill({ status: 204 });
    }
    if (request.method() === 'PUT' && path.includes('/runs/')) {
      const solver = request.postDataJSON() as Record<string, unknown>;
      const missing = Object.entries(solver).filter(([key, name]) => key.endsWith('_file') && key !== 'output_file' && !held.has(String(name))).map(([, name]) => name);
      if (missing.length) return route.fulfill({ status: 409, json: { code: 'missing', message: 'The solver does not hold a file this run names.', files: missing } });
      taken.push(solver);
      return route.fulfill({ status: 201 });
    }
    if (/\/runs\/[^/]+$/.test(path)) return route.fulfill({ json: { sequence: 1, state: 'completed', rows: 2, range: [0, 1] } });
    // Two rows, at times 0 and 1: from a row, or the last at or before a time.
    if (path.endsWith('/rows')) {
      const query = request.postDataJSON(), first = query.at === undefined ? query.from ?? 0 : query.at >= 1 ? 1 : 0;
      const count = query.at < 0 ? 0 : Math.max(0, Math.min(query.count || 2, 2 - first));
      const header = Buffer.from(JSON.stringify({ rows: 2, state: 'completed', range: [0, 1], first, count }));
      const size = Buffer.alloc(4); size.writeUInt32LE(header.length);
      const data = Buffer.alloc(8 * count * (1 + query.columns.length));
      const start = query.columns.map((column: string) => {
        const value = initial.get(column) ?? 1 + initial.size * 0.1;
        initial.set(column, value);
        return value;
      });
      for (let row = 0; row < count; row++) {
        data.writeDoubleLE(first + row, row * 8);
        for (let column = 0; column < query.columns.length; column++)
          data.writeDoubleLE(start[column] + offset - (first + row) * 0.3, (count + row * query.columns.length + column) * 8);
      }
      return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.concat([size, header, data]) });
    }
    return route.fulfill({ json: testInfo, headers: { 'Solver-Manifest': testDigest } });
  });
  return { taken, submitted: () => taken.length, sent: () => sent };
}

/** Holds terminal status independently of the cancellation acknowledgement. */
export async function runningRun(page: Page) {
  const run = await completedRun(page);
  let cancellations = 0;
  let finish!: (state: 'completed' | 'cancelled') => void;
  const terminal = new Promise<'completed' | 'cancelled'>(resolve => { finish = resolve; });
  await page.route('**/api/solvers/gridkit/runs/*/cancel', route => {
    cancellations++;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/solvers/gridkit/runs/*?*', async route => {
    const first = new URL(route.request().url()).searchParams.get('after') === '-1';
    const state = first ? 'running' : await terminal;
    await route.fulfill({ json: { sequence: first ? 1 : 2, state,
      rows: state === 'completed' ? 2 : 0, range: state === 'completed' ? [0, 1] : null } });
  });
  return { ...run, finish, cancellations: () => cancellations };
}
