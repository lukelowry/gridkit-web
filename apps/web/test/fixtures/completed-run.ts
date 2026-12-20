import { gzipSync } from 'node:zlib';
import { testInfo, testDigest } from '../../../../packages/solver/test/solver.js';
import type { Page } from '@playwright/test';
import example from '../../../../packages/formats/test/small.case.json' with { type: 'json' };

// The case parser fixture includes an unknown device for inspection tests.
export const small = { ...example, devices: example.devices.filter(device => device.class === 'Branch'), signals: [] };

export function pageReply(header: object, data = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify({ first: 0, count: 0, rows: 0, range: null, ...header }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(json.length);
  return { contentType: 'application/gzip', body: gzipSync(Buffer.concat([size, json, data])) };
}

/**
 * A completed run with real binary rows; no runtime service required. As the service does, it holds no file until it is sent one,
 * and says which files a solver file names that it lacks. Answers the solver files it took, and how many files it was sent.
 */
export async function completedRun(page: Page, service = 'gridkit', offset = 0) {
  const taken: Record<string, unknown>[] = [], held = new Set<string>();
  const initial = new Map([
    ['Bus_1_Vm', 1], ['Bus_2_Vm', 1.1], ['Bus_1_Va', 1.2], ['Bus_2_Va', 1.3],
    ['Bus_1_Vr', 1.4], ['Bus_2_Vr', 1.5], ['Bus_1_Vi', 1.6], ['Bus_2_Vi', 1.7], ['Branch_line-1_p1', 1.8],
    ['Genrou_round_omega', 0.01], ['Gensal_salient_omega', -0.02],
  ]);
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
    if (path.endsWith('/log')) return route.fulfill({ contentType: 'text/plain', body: 'Solver log' });
    if (path.includes('/runs/')) {
      const data = Buffer.alloc(16 * (1 + initial.size));
      let at = 0;
      for (const time of [0, 1]) {
        at = data.writeDoubleLE(time, at);
        for (const start of initial.values()) at = data.writeDoubleLE(start + offset - time * .3, at);
      }
      return route.fulfill(pageReply({ state: 'completed', rows: 2, count: 2, range: [0, 1],
        columns: [...initial.keys()] }, data));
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
  await page.route('**/api/solvers/gridkit/runs/*?from=*', async route => {
    if (await terminal === 'completed') return route.fallback();
    await route.fulfill(pageReply({ state: 'cancelled' }));
  });
  return { ...run, finish, cancellations: () => cancellations };
}
