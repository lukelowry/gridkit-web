// Start `pnpm -F @gridkit/ui exec vite --host 127.0.0.1 --port 4174`, then:
// node packages/ui/tests/performance.probe.ts [server URL] [--quick] [--app URL] [--case PATH] [--report FILE] [--opens N]
// For a previous release, copy performance.ts into the baseline checkout's packages/ui/tests directory,
// start its Vite server on a separate port, and run this same driver against each server with --quick.
// Measurements are machine-specific. The real case covers import and app opening; synthetic cases isolate rendering.
import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, resolve } from 'node:path';

const option = (name: string) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const software = process.argv.includes('--software');
const server = software ? await (await import('vite')).createServer({
  root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0, open: false },
}) : undefined;
await server?.listen();
const address = server?.resolvedUrls?.local[0] ?? (process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://127.0.0.1:4174/');
const app = option('--app') ?? address;
const quick = process.argv.includes('--quick'), budgetOnly = process.argv.includes('--budget-only');
const casePath = option('--case') ?? fileURLToPath(new URL('../../../library/WECC240/WECC240.case.json', import.meta.url));
const report = option('--report') ?? (quick ? 'latkit-quick.json' : budgetOnly ? 'latkit-budget.json' : 'latkit-performance.json');
const opens = Number(option('--opens') ?? 1);
if (!Number.isInteger(opens) || opens < 1) throw new RangeError('--opens must be a positive integer');
const browser = await chromium.launch({ channel: 'chromium', args: ['--force-device-scale-factor=1',
  ...software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const failures: string[] = [];
page.on('pageerror', error => failures.push(error.message));
await page.route('**/config.json', route => route.fulfill({ json: {} }));
// Synthetic measurements import the workload on a bare page. No app state or Vite hot reload can interrupt it.
const harness = new URL('__gridkit_benchmark__', address).href;
await page.route(harness, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
await page.addInitScript(() => {
  localStorage.setItem('gridkit.preferences', JSON.stringify({ geography: 'none', motion: 'reduce' }));
  localStorage.setItem('gridkit.renderer', JSON.stringify({ geography: 'none' }));
  document.addEventListener('change', event => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'file') return;
    performance.mark('gridkit-input');
    const observer = new MutationObserver(() => {
      const canvas = document.querySelector('canvas[aria-label="Network view"]');
      if (!canvas) return;
      if (!performance.getEntriesByName('gridkit-mounted').length) performance.mark('gridkit-mounted');
      if (canvas.getAttribute('data-ready') !== 'true') return;
      performance.mark('gridkit-ready');
      observer.disconnect();
    });
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-ready'], childList: true });
  }, true);
});
try {
  const caseOpenMs: number[] = [];
  const caseStages = [];
  for (let i = 0; i < opens; i++) {
    await page.goto(app);
    const picker = page.getByLabel(/^Open case files?$/);
    await picker.waitFor({ state: 'attached' });
    await picker.setInputFiles(resolve(casePath));
    await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    const timing = await page.evaluate(() => {
      const mark = (key: string) => performance.getEntriesByName('gridkit-' + key)[0]!.startTime;
      const input = mark('input'), mounted = mark('mounted'), ready = mark('ready');
      const resources = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter(e => e.responseEnd >= input && e.startTime <= ready);
      return { totalMs: ready - input, mountMs: mounted - input, rendererMs: ready - mounted, resourceCount: resources.length,
        wasm: resources.filter(e => new URL(e.name).pathname.endsWith('.wasm')).map(e => ({ ms: e.duration, bytes: e.encodedBodySize })) };
    });
    caseOpenMs.push(timing.totalMs);
    caseStages.push(timing);
  }
  const realCaseOpenMs = caseOpenMs[0]!;
  console.log(`${basename(casePath)} open (ms): ${caseOpenMs.join(', ')}`);
  const environment = await page.evaluate(() => {
    const gl = new OffscreenCanvas(2, 2).getContext('webgl2'), extension = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = extension ? String(gl!.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : 'unavailable';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return { userAgent: navigator.userAgent, pixelRatio: devicePixelRatio, renderer };
  });
  console.log(environment.renderer);
  const scenarios: Record<string, unknown>[] = [];
  const directory = new URL('../../../output/playwright/', import.meta.url);
  await mkdir(directory, { recursive: true });
  const metadata = await (await page.request.get(new URL('package.json', address).href)).json() as { dependencies: { latkit: string } };
  const release = metadata.dependencies.latkit;
  if (!['0.13.0', '0.14.0'].includes(release)) throw new Error(`Unknown benchmark runtime ${release}`);
  const version = release === '0.14.0' ? '0.14' : '0.13';
  if (software && !/swiftshader/i.test(environment.renderer)) throw new Error('Software smoke requires SwiftShader: ' + environment.renderer);
  const measurements = { release, environment, case: basename(casePath), realCaseOpenMs, caseOpenMs, caseStages, scenarios, failures };
  const save = () => writeFile(new URL(report, directory), JSON.stringify(measurements, null, 2));
  const workloads = software ? [[128, 32, 'plain', 'sampled']] as const : quick ? [[2000, 32, 'plain', 'sampled']] as const : [
    [100_000, 256, 'plain'], [1_000_000, 256, 'plain'],
    [1_000_000, 32, 'plain', 'vertices'], [1_000_000, 32, 'plain', 'edges'], [1_000_000, 32, 'plain', 'sampled'],
    [1_000_000, 256, 'markers'], [1_000_000, 256, 'halos'], [1_000_000, 256, 'labels'],
  ] as const;
  for (const [size, budget, detail, stage = 'playback' as const] of workloads) {
    if (budgetOnly && budget !== 32) continue;
    await page.goto(harness);
    try {
      const measured = await page.evaluate(async ({ size, budget, detail, stage }) => {
        const url = '/tests/performance.ts';
        const { measureNetwork } = await import(url) as typeof import('./performance.js');
        return measureNetwork(size, budget, detail, stage);
      }, { size, budget, detail, stage });
      scenarios.push(measured);
    } catch (error) {
      scenarios.push({ size, budgetMiB: budget, detail, stage, error: error instanceof Error ? error.message : String(error) });
    }
    console.log(JSON.stringify(scenarios.at(-1)));
    await save();
  }
  for (const tight of (software ? [true] : [false, true])) {
    await page.goto(harness);
    try {
      const monitor = await page.evaluate(async ({ version, tight, software }) => {
        const url = '/tests/performance.ts';
        const { measureMonitor } = await import(url) as typeof import('./performance.js');
        return software ? measureMonitor(version, tight, 16, 96) : measureMonitor(version, tight);
      }, { version: version as '0.13' | '0.14', tight, software });
      scenarios.push(monitor);
    } catch (cause) {
      scenarios.push({ version, tight, error: cause instanceof Error ? cause.message : String(cause) });
    }
    console.log(JSON.stringify(scenarios.at(-1)));
    await save();
  }
  if (failures.length || scenarios.some(s => 'error' in s)) throw new Error(`One or more browser scenarios failed. See ${report}.`);
  console.log(`Report: output/playwright/${report}`);
} finally { await browser.close(); await server?.close(); }
