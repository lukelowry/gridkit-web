// Usage: `pnpm preview:pages`, then node packages/ui/tests/monitor.probe.ts [site URL] [--trail] [--tmax seconds] [--geography name].
// Runs WECC240 in
// the built site, on the real GPU, and measures the monitor plot while the run records and while it plays back: how evenly frames
// come, what held up the long ones, and how many tiles the plot asked for at each level. Measurements are machine-specific.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

type Script = { duration: number; invoker: string; invokerType: string; sourceFunctionName: string; sourceURL: string; sourceCharPosition: number };
type Frame = { duration: number; blockingDuration: number; scripts: Script[] };
type Probe = { phase: string; frames: Record<string, number[]>; long: (Frame & { phase: string })[]; tiles: Record<string, number>; last: number };

const option = (name: string) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const address = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://127.0.0.1:4174/gridkit-web/';
const trail = process.argv.includes('--trail'), tmax = Number(option('--tmax') ?? 60), geography = option('--geography');
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

const browser = await chromium.launch({ channel: 'chromium', args: ['--force-device-scale-factor=1', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const failures: string[] = [];
page.on('pageerror', error => failures.push(error.message));
await page.addInitScript(({ trail, geography }) => {
  if (trail) localStorage.setItem('gridkit.renderer', JSON.stringify({ mappings: { plot: { follow: 'trail', windowSeconds: 2 } } }));
  if (geography) localStorage.setItem('gridkit.preferences', JSON.stringify({ geography }));
  const probe: Probe = (window as unknown as { probe: Probe }).probe = { phase: 'open', frames: {}, long: [], tiles: {}, last: 0 };
  // The plot's tiles, as the page asks its results worker for each: its manifest, its base, and each level's spans.
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (this: Worker, message: { kind?: string; path?: string } | null, ...rest: unknown[]) {
    if (message?.kind === 'tile' && message.path) {
      const level = /^\d+(?=\/)/.exec(message.path)?.[0], key = `${probe.phase} ${level === undefined ? message.path : `level ${level}`}`;
      probe.tiles[key] = (probe.tiles[key] ?? 0) + 1;
    }
    return Reflect.apply(post, this, [message, ...rest]);
  } as Worker['postMessage'];
  const frame = (now: number) => {
    if (probe.last) (probe.frames[probe.phase] ??= []).push(now - probe.last);
    probe.last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  new PerformanceObserver(list => {
    for (const entry of list.getEntries() as unknown as Frame[]) probe.long.push({ phase: probe.phase, duration: entry.duration,
      blockingDuration: entry.blockingDuration, scripts: entry.scripts.map(({ duration, invoker, invokerType, sourceFunctionName, sourceURL, sourceCharPosition }) =>
        ({ duration, invoker, invokerType, sourceFunctionName, sourceURL, sourceCharPosition })) });
  }).observe({ type: 'long-animation-frame', buffered: true });
}, { trail, geography });
const phase = (name: string) => page.evaluate(name => { (window as unknown as { probe: Probe }).probe.phase = name; }, name);

await page.goto(address);
await page.getByLabel('Open case files', { exact: true }).setInputFiles(['case', 'state']
  .map(kind => fileURLToPath(new URL(`../../../library/WECC240/WECC240.${kind}.json`, import.meta.url))));
await page.getByRole('button', { name: 'Solver', exact: true }).click();
await page.getByLabel('Import solver file', { exact: true }).setInputFiles({ name: 'probe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(
  { tmax, dt_monitor: 0.001, events: [{ type: 'fault_on', time: 1, bus: 4005, R: 0.001, X: 0.02 }, { type: 'fault_off', time: 1.15, bus: 4005 }] })) });
const run = page.getByRole('button', { name: 'Run simulation', exact: true });
while (!(await run.isEnabled())) await sleep(100);
const results = page.getByRole('region', { name: 'Simulation', exact: true });
await phase('recording');
await run.click();
await page.getByRole('button', { name: 'Network', exact: true }).click();
await results.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 120_000 });
await phase('settling');
await sleep(1500);
await phase('playing');
await results.getByRole('button', { name: 'Play', exact: true }).click();
await sleep(6000);
await phase('done');
const probe = await page.evaluate(() => (window as unknown as { probe: Probe }).probe);
await browser.close();

const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))] ?? 0;
console.log(JSON.stringify({ trail, tmax, geography: geography ?? 'default', failures, tiles: probe.tiles }));
for (const name of ['recording', 'settling', 'playing']) {
  const frames = probe.frames[name] ?? [], long = probe.long.filter(entry => entry.phase === name);
  const scripts = new Map<string, number>();
  for (const { invokerType, invoker, sourceFunctionName, sourceURL, sourceCharPosition, duration } of long.flatMap(entry => entry.scripts)) {
    const key = `${invokerType} ${invoker} | ${sourceFunctionName || '?'} @ ${sourceURL.split('/').pop()}:${sourceCharPosition}`;
    scripts.set(key, (scripts.get(key) ?? 0) + duration);
  }
  console.log(JSON.stringify({ phase: name, frames: frames.length, fps: +(1000 * frames.length / frames.reduce((a, b) => a + b, 0)).toFixed(1),
    p50: +quantile(frames, .5).toFixed(1), p95: +quantile(frames, .95).toFixed(1), worst: +Math.max(0, ...frames).toFixed(1),
    over20: frames.filter(ms => ms > 20).length, longMs: Math.round(long.reduce((sum, entry) => sum + entry.duration, 0)),
    scripts: [...scripts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([key, ms]) => `${Math.round(ms)}ms ${key}`) }));
}
if (failures.length) process.exit(1);
