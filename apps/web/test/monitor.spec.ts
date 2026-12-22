import config from '../public/config.json' with { type: 'json' };
import { expect, test, type Locator, type Page } from '@playwright/test';
import { small, completedRun } from './fixtures/completed-run.js';
import { addCurvePoint, closeDialog, editMapping, json, mappingMenu, openCurve, openDock, openFiles, smoothCurve } from './app.js';
import type { MonitorOptions } from 'workspace';

async function mapMonitor(page: Page, property: 'X' | 'Color', signal: string) {
  const menu = await mappingMenu(page, 'Monitor', property);
  await menu.getByRole('menuitemradio', { name: signal, exact: true }).click();
  await openDock(page, 'Results');
}

async function plotSignal(page: Page, signal: string, scope = 'Bus') {
  const dock = await openDock(page, 'Results');
  await dock.getByRole('button', { name: /^Plot signal:/ }).click();
  const menu = dock.getByRole('menu', { name: 'Plot signal', exact: true });
  if (signal !== 'Time') await menu.getByRole('menuitem', { name: scope, exact: true }).click();
  await menu.getByRole('menuitemradio', { name: new RegExp('^' + signal + '\\b') }).click();
}

async function startRun(page: Page, edge = false, plot: Partial<MonitorOptions> = {}) {
  await page.addInitScript(plot => {
    localStorage.setItem('gridkit.preferences', JSON.stringify({ theme: 'light' }));
    localStorage.setItem('gridkit.renderer', JSON.stringify({ geography: 'none', plot }));
  }, plot);
  await completedRun(page);
  await page.goto('/');
  const files = [json('monitor.case.msgpack', small)];
  if (edge) files.push(json('monitor.solver.json', { tmax: 1, dt_monitor: 0.01, events: [], system_model_file: 'monitor.case.msgpack',
    monitored_variables: { Bus: { '*': ['Va', 'Vm'] }, Branch: { '*': ['p1'] } } }));
  await openFiles(page, ...files);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Results', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

async function openResults(page: Page, edge = false, plot: Partial<MonitorOptions> = {}) {
  const panel = await startRun(page, edge, plot);
  await expect(panel.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  if (edge) await plotSignal(page, 'p1', 'Branch');
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  return panel;
}

// Inspect the drawn pixels in the browser, returning one point instead of transferring them all. latkit copies each frame
// into the canvas's 2D context.
async function drawnPoint(canvas: Locator, kind: 'blue' | 'red' | 'south' | 'edge', limit?: number) {
  const bounds = (await canvas.boundingBox())!;
  const inspect = () => canvas.evaluate((canvas: HTMLCanvasElement, { kind, limit }) => {
    const { width, height } = canvas, data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const right = limit === undefined ? width : limit * width / canvas.clientWidth;
    let point: [number, number] | null = null, score = Infinity;
    const colored: [number, number][] = [];
    for (let y = 16; y < height - 30; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      // Separate the network from the light grid even when a bus has one bright color channel.
      const matches = kind === 'edge' || kind === 'south' ? data[i + 3]! > 127 && (r + g + b) / 3 < 175
        : kind === 'blue' ? b > r + 40 && g > r + 20 : r > g + 35 && r > b + 20;
      if (!matches || x < 10 || x > right - 20) continue;
      if (kind === 'south' || kind === 'edge') { colored.push([x, y]); continue; }
      if (x < 35 || y < 30) continue;
      const next = Math.abs(y - height * .4) + Math.abs(x - width * .3);
      if (next < score) { point = [x, y]; score = next; }
    }
    if (kind === 'south' || kind === 'edge') {
      // Two vertices joined by one straight branch; the southern vertex is Bus 2.
      const bottom = colored.at(-1)?.[1] ?? 0;
      const middle = Math.round(((colored[0]?.[1] ?? 0) + bottom) / 2);
      const points = colored.filter(p => kind === 'edge' ? Math.abs(p[1] - middle) < 2 : p[1] > bottom - 8);
      if (points.length) point = [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
    }
    return { point, width, height };
  }, { kind, limit: limit === undefined ? undefined : limit - bounds.x });
  let result: Awaited<ReturnType<typeof inspect>>;
  await expect.poll(async () => (result = await inspect()).point, { message: 'the renderer draws the requested trace or element' }).not.toBeNull();
  const { point, width, height } = result!;
  return [bounds.x + point![0] * bounds.width / width, bounds.y + point![1] * bounds.height / height] as const;
}

for (const edge of [false, true]) test('monitor and network mirror hover and clicks for ' + (edge ? 'edges' : 'vertices'), async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const panel = await openResults(page, edge), plot = panel.locator('canvas'), network = page.getByLabel('Network view', { exact: true });
  const readout = panel.getByLabel('Hovered series', { exact: true });
  const controls = [panel.getByRole('slider', { name: 'Simulation time' }), panel.getByLabel('Current simulation time'), panel.getByRole('button', { name: 'Play', exact: true }), panel.getByRole('combobox', { name: 'Playback speed' })];
  const before = await Promise.all(controls.map(control => control.boundingBox()));
  const point = await drawnPoint(plot, edge ? 'red' : 'blue'), identity = edge ? 'Branch line-1' : 'Bus 2';
  await page.mouse.move(...point);
  await expect(readout).toContainText(identity);
  await expect(network).toHaveAccessibleDescription(new RegExp('Hovered: ' + identity));
  expect(await Promise.all(controls.map(control => control.boundingBox()))).toEqual(before);
  await page.mouse.click(...point);
  await expect(network).toHaveAccessibleDescription(new RegExp('Selected: ' + identity));
  await expect(plot).toHaveAccessibleDescription(new RegExp('Selected: ' + identity));
  await page.mouse.click(...point, { button: 'right' });
  const menu = page.getByRole('menu', { name: identity, exact: true });
  await expect(menu.getByRole('menuitem').last()).toHaveAccessibleName('Properties');
  await menu.getByRole('menuitem', { name: 'Properties' }).click();
  await page.getByRole('button', { name: 'Close element' }).click();
  const location = await drawnPoint(network, edge ? 'edge' : 'south', (await panel.boundingBox())!.x);
  await page.mouse.move(10, 10);
  await expect(readout).toHaveText('');
  await page.mouse.move(...location);
  await expect(readout).toContainText(identity);
  await expect(plot).toHaveAccessibleDescription(new RegExp('Hovered: ' + identity));
  const rect = (await plot.boundingBox())!;
  await page.mouse.click(rect.x + rect.width * .85, rect.y + rect.height * .3);
  await expect(plot).not.toHaveAccessibleDescription(/Selected:/);
  await page.mouse.click(...location);
  await expect(plot).toHaveAccessibleDescription(new RegExp('Selected: ' + identity));
  await page.mouse.move(10, 10);
  await expect(readout).toHaveText('');
  if (edge) {
    await mapMonitor(page, 'X', 'p1');
    const title = panel.getByRole('button', { name: 'Plot signal: p1 vs p1', exact: true });
    await title.press('ArrowDown');
    const signals = panel.getByRole('menu', { name: 'Plot signal', exact: true });
    await expect(signals.getByRole('menuitemradio', { name: 'Time', exact: true })).toHaveCount(1);
    await signals.getByRole('menuitem', { name: 'Bus', exact: true }).press('ArrowRight');
    await page.keyboard.type('vm');
    await expect(signals.getByRole('menuitemradio', { name: /^Vm\b/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('button', { name: 'Plot signal: Vm', exact: true })).toBeFocused();
    await expect(plot).toHaveAccessibleName(/time in seconds/);
    const horizontal = await mappingMenu(page, 'Monitor', 'X');
    await expect(horizontal.getByRole('menuitemradio', { name: 'Time', exact: true })).toBeChecked();
    await expect(horizontal.getByRole('menuitemradio', { name: 'p1', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await openDock(page, 'Results');
  }
  await panel.getByRole('button', { name: 'Results options' }).click();
  await panel.getByRole('menuitem', { name: 'Discard results' }).click();
  await expect(panel).toBeHidden();
  await expect(network).not.toHaveAccessibleDescription(/Hovered:/);
});

test('X and Y pair bus samples and can each show Time', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const dock = await openResults(page);
  await expect(dock.getByRole('button', { name: /^Trace/ })).toHaveCount(0);
  await mapMonitor(page, 'X', 'Va');
  const plot = dock.getByLabel('Vm (p.u.) against Va (rad)', { exact: true });
  await expect(plot).toHaveAttribute('aria-busy', 'false');
  const scrubber = dock.getByRole('slider', { name: 'Simulation time' });
  const duration = await scrubber.getAttribute('max');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const point = await drawnPoint(plot, 'blue');
  await page.mouse.move(...point);
  const readout = dock.getByLabel('Hovered series');
  await expect(readout).toHaveText(/Bus 2.*Va.*Vm.* s/);
  const at = Number((await readout.innerText()).match(/([\d.]+) s\b/)![1]);
  await page.mouse.click(...point, { button: 'right' });
  await expect(page.getByRole('menu', { name: 'Bus 2', exact: true }).getByRole('menuitem').last()).toHaveAccessibleName('Properties');
  await page.keyboard.press('Escape');
  await scrubber.press(at > .5 ? 'Home' : 'End');
  await expect.poll(async () => Number(await scrubber.inputValue())).toBe(at > .5 ? 0 : 1);
  await page.mouse.click(...point);
  await expect.poll(async () => Number(await scrubber.inputValue())).toBeCloseTo(at, 2);
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAccessibleDescription(/Selected: Bus 2/);
  const x = await editMapping(page, 'Monitor', 'X');
  await x.getByRole('combobox', { name: 'Extents' }).selectOption('fixed');
  await x.getByRole('spinbutton', { name: 'Minimum' }).fill('0');
  await x.getByRole('spinbutton', { name: 'Maximum' }).fill('2');
  await x.getByRole('spinbutton', { name: 'Maximum' }).press('Tab');
  await openDock(page, 'Results');
  await expect(scrubber).toHaveAttribute('max', duration!);
  await plotSignal(page, 'Time');
  const vertical = dock.getByLabel('Time (s) against Va (rad)', { exact: true });
  await expect(vertical).toHaveAttribute('aria-busy', 'false');
  await page.mouse.move(...await drawnPoint(vertical, 'blue'));
  await expect(dock.getByLabel('Hovered series')).toHaveText(/Bus 2.*Va.*rad.* s/);
  await plotSignal(page, 'Vm');
  await mapMonitor(page, 'X', 'Time');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Voltage magnitude plot.*time in seconds/);
  await plotSignal(page, 'Va');
  const angle = dock.getByLabel(/Voltage angle plot.*time in seconds/);
  await expect(angle).toHaveAttribute('aria-busy', 'false');
  await mapMonitor(page, 'X', 'Va');
  await openDock(page, 'Mappings');
  await expect(x.getByRole('spinbutton', { name: 'Maximum' })).toHaveValue('2');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Monitor mappings share the curve editor and keep X when Plot signal changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dock = await openResults(page);
  await plotSignal(page, 'Va');
  await mapMonitor(page, 'Color', 'Vm');
  await expect(dock.getByLabel(/Voltage angle plot.*time in seconds/)).toHaveAttribute('aria-busy', 'false');
  const color = await editMapping(page, 'Monitor', 'Color');
  const extents = color.getByRole('combobox', { name: 'Extents' });
  await expect(extents.locator('option')).toHaveText(['Whole simulation', 'Fixed']);
  await extents.selectOption('fixed');
  await color.getByRole('spinbutton', { name: 'Minimum' }).fill('0.9');
  await color.getByRole('spinbutton', { name: 'Maximum' }).fill('1.1');
  await color.getByRole('spinbutton', { name: 'Maximum' }).press('Tab');
  const curve = await openCurve(color);
  await addCurvePoint(curve);
  await smoothCurve(curve);
  await curve.getByRole('button', { name: /^Point 2,/ }).press('ArrowUp');
  await closeDialog(curve);
  await mapMonitor(page, 'X', 'Va');
  await expect(dock.getByLabel('Va (rad) against Va (rad)', { exact: true })).toHaveAttribute('aria-busy', 'false');
  const horizontal = await editMapping(page, 'Monitor', 'X');
  await expect(horizontal.getByRole('button', { name: 'Signal: Va', exact: true })).toBeVisible();
  await expect(horizontal.getByRole('button', { name: /^Curve: / })).toHaveCount(0);
  await horizontal.getByRole('combobox', { name: 'Extents' }).selectOption('fixed');
  await horizontal.getByRole('spinbutton', { name: 'Minimum' }).fill('0');
  await horizontal.getByRole('spinbutton', { name: 'Maximum' }).fill('3');
  await horizontal.getByRole('spinbutton', { name: 'Maximum' }).press('Tab');
  await expect(color.getByRole('spinbutton', { name: 'Minimum' })).toHaveValue('0.9');
  await plotSignal(page, 'Vm');
  await expect(dock.getByLabel('Vm (p.u.) against Va (rad)')).toHaveAttribute('aria-busy', 'false');
  await openDock(page, 'Mappings');
  await expect(horizontal.getByRole('spinbutton', { name: 'Maximum' })).toHaveValue('3');
  // Monitor's own properties stay, and read their default.
  const mappings = await openDock(page, 'Mappings');
  await mappings.getByRole('button', { name: 'Remove mapping, Monitor X' }).click();
  await expect(horizontal.getByRole('button', { name: 'Signal: Time', exact: true })).toBeVisible();
  await expect(mappings.getByRole('button', { name: 'Remove mapping, Monitor X' })).toHaveCount(0);
  await mappings.getByRole('button', { name: 'Remove mapping, Monitor color' }).click();
  await expect(color.getByRole('button', { name: 'Signal: Series', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const [mode, display] of [['Time', 'lines'], ['Time', 'range'], ['X', 'lines']] as const) test(mode + ' colors the recorded path with ' + display + ' display and persisted touch gestures', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dock = await openResults(page, false, {
    controls: { gestures: { twist: 'pan', 'shift+twist': 'pan', slide: 'tilt' } },
    palette: { kind: 'sequential', colors: mode === 'X'
      ? [[0, 'red'], [.3, 'red'], [.7, '#0040ff'], [1, '#0040ff']]
      : [[0, '#e00000'], [.09, '#0040ff'], [1, '#0040ff']] },
    ...mode === 'X' && { colors: { time: { curve: { domain: 'fixed', anchors: [[0, 0], [0.5, 0.45], [1, 1]], interpolation: 'pchip' },
      colormap: { kind: 'sequential', colors: [[0, 'red'], [.3, 'red'], [.7, '#0040ff'], [1, '#0040ff']] } } } },
    width: 4, display, xRange: { time: [0, 1] },
  });
  await mapMonitor(page, 'Color', mode);
  // Both fixture buses change throughout [0, 1]. A row colored only at the playhead would have one hue throughout.
  const colors = (reverse: boolean) => dock.locator('canvas').evaluate((canvas: HTMLCanvasElement, reverse) => {
    const { width, height } = canvas, pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const red = [0, 0], blue = [0, 0];
    for (let y = 10; y < height - 20; y++) for (let x = 0; x < width; x++) {
      const part = x < width * .45 ? 0 : x > width * .65 ? 1 : -1;
      if (part < 0) continue;
      const i = (y * width + x) * 4, r = pixels[i]!, b = pixels[i + 2]!;
      if (r > b + 70) red[part]!++;
      if (b > r + 70) blue[part]!++;
    }
    const early = reverse ? 1 : 0, late = 1 - early;
    return red[early]! > 8 && red[early]! > red[late]! * 2 && blue[late]! > 8 && blue[late]! > blue[early]! * 2;
  }, reverse);
  await expect.poll(() => colors(false)).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await mapMonitor(page, 'X', 'Va');
  await expect(dock.getByLabel('Vm (p.u.) against Va (rad)')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(() => colors(mode === 'Time')).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a Network rerun clears results immediately and draws only the new samples', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The desktop Network menu opens with a right-click.');
  await page.setViewportSize({ width: 1440, height: 900 });
  const dock = await openResults(page), network = page.getByLabel('Network view', { exact: true });
  const clock = dock.getByLabel('Current simulation time');
  await expect(clock).toContainText('1.00');
  const right = (await dock.boundingBox())!.x;
  const point = await drawnPoint(network, 'south', right);
  await page.mouse.move(...point);
  await expect(network).toHaveAccessibleDescription(/Hovered: Bus 2/);
  await page.mouse.click(...point, { button: 'right' });

  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/solvers/gridkit/runs/*?from=*', async route => { await waiting; await route.fallback(); });
  try {
    const firstRead = page.waitForRequest('**/api/solvers/gridkit/runs/*?from=*');
    await page.getByRole('menuitem', { name: 'Simulate fault', exact: true }).click();
    await firstRead;
    await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'true');
    await expect(clock).toHaveText(/^0\.00\b/);
    await expect(dock.getByRole('slider', { name: 'Simulation time' })).toBeDisabled();
    await drawnPoint(network, 'south', right);
  } finally { release(); }
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(dock.getByRole('button', { name: /^Plot signal: Vm/ })).toBeEnabled();
  await drawnPoint(network, 'south', right);
});

test('the dock reserves space on the right and at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const panel = await startRun(page);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  const box = async (item: Locator) => (await item.boundingBox())!;
  const header = await box(page.getByRole('banner')), dock = await box(panel), network = await box(page.getByLabel('Network view', { exact: true }));
  expect([dock.y, dock.y + dock.height]).toEqual([0, 900]);
  expect(header.x + header.width).toBe(dock.x);
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  const clock = panel.getByLabel('Current simulation time');
  const signal = panel.getByRole('button', { name: /^Plot signal:/ });
  const play = panel.getByRole('button', { name: 'Play', exact: true });
  const slider = panel.getByRole('slider', { name: 'Simulation time' });
  const speed = panel.getByRole('combobox', { name: 'Playback speed' });
  const aligned = async () => {
    const banner = await box(page.getByRole('banner'));
    const toolbar = await box(panel.locator('.dock-toolbar'));
    expect(toolbar.height).toBe(banner.height);
    await expect(clock).toHaveText(/^\d+\.\d{2}\b/);
    const [picker, time, start, rail, rate] = await Promise.all([box(signal), box(clock), box(play), box(slider), box(speed)]);
    const middle = (rect: typeof dock) => rect.y + rect.height / 2;
    expect(middle(time)).toBeCloseTo(middle(picker), 0);
    expect(time.x).toBeGreaterThan(picker.x + picker.width);
    const bounds = await box(panel);
    expect(bounds.x + bounds.width - time.x - time.width).toBeLessThanOrEqual(16);
    expect(middle(start)).toBeCloseTo(middle(rail), 0);
    expect(middle(rate)).toBeCloseTo(middle(rail), 0);
    expect(start.x + start.width).toBeLessThanOrEqual(rail.x);
    expect(rail.x + rail.width).toBeLessThanOrEqual(rate.x);
    expect(rail.y + rail.height).toBeCloseTo(bounds.y + bounds.height, 0);
    for (const tab of await tabs.getByRole('tab').all()) {
      const { y, height } = await box(tab);
      expect([y, height]).toEqual([toolbar.y, banner.height]);
    }
  };
  expect((await box(tabs)).y).toBe(header.y);
  await aligned();
  expect(network.x + network.width).toBe(dock.x);
  const canvas = page.getByLabel('Network view', { exact: true });
  await expect(panel.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  const options = panel.getByRole('button', { name: 'Results options' });
  await options.press('ArrowDown');
  await panel.getByRole('menuitem', { name: 'Dock bottom' }).press('Enter');
  await expect(panel).toHaveClass(/bottom/);
  await aligned();
  await expect(clock).toHaveText(/^\d+\.\d{2} \/ \d+\.\d{2} s$/);
  await expect(options).toBeFocused();
  await options.click();
  await panel.getByRole('menuitem', { name: 'Dock right' }).click();
  await expect(panel).toHaveClass(/right/);
  await page.setViewportSize({ width: 390, height: 844 });
  const bottom = async (item: Locator) => { const rect = await box(item); return rect.y + rect.height; };
  await expect.poll(async () => (await box(panel)).y - await bottom(canvas)).toBe(0);
  await aligned();
  await options.click();
  await expect(panel.getByRole('menuitem', { name: 'Dock right' })).toHaveCount(0);
  await panel.getByRole('menuitem', { name: 'Collapse dock' }).click();
  await expect(panel.locator('canvas')).toBeHidden();
  await expect.poll(async () => (await box(panel)).y - await bottom(canvas)).toBe(0);
  await page.getByRole('tab', { name: 'Results' }).click();
  await expect(panel.locator('canvas')).toBeVisible();
  const workspaceBottom = await bottom(panel);
  await page.getByRole('button', { name: 'Dock', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect.poll(() => bottom(canvas)).toBe(workspaceBottom);
});

test('the monitor options set how the plot draws over the deployment defaults, at once, and reset to them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/config.json', route => route.fulfill({ json: { ...config, renderer: { plot: { follow: 'trail', windowSeconds: 12 } } } }));
  const panel = await openResults(page), options = panel.getByRole('button', { name: 'Results options' });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('gridkit.renderer') ?? '{}').plot);
  const open = async (name: string) => {
    await options.click();
    await page.getByRole('menuitem', { name: new RegExp('^' + name) }).press('ArrowRight');
    return page.getByRole('menu', { name, exact: true });
  };
  let follow = await open('Time range');
  await expect(follow.getByRole('menuitemradio', { name: 'Trail', exact: true })).toBeChecked();
  await expect(follow.getByRole('menuitemradio', { name: '12 s', exact: true })).toBeChecked();
  await follow.getByRole('menuitemradio', { name: 'Page', exact: true }).click();
  await expect(follow).toBeHidden();
  expect(await saved()).toEqual({ follow: 'page' });
  const grid = page.getByRole('menuitemcheckbox', { name: 'Grid lines', exact: true });
  await options.click();
  await expect(grid).toBeChecked();
  await grid.click();
  await expect(grid).toBeHidden();
  expect(await saved()).toEqual({ follow: 'page', grid: false });
  await options.click();
  await expect(grid).not.toBeChecked();
  const menu = panel.getByRole('menu', { name: 'Results options', exact: true });
  const range = menu.getByRole('menuitem', { name: 'Show range and mean', exact: true });
  const lines = menu.getByRole('menuitem', { name: 'Show individual lines', exact: true });
  await range.press('Enter');
  await expect(options).toBeFocused();
  expect(await saved()).toMatchObject({ display: 'range' });
  await options.click();
  await lines.click();
  expect(await saved()).toMatchObject({ display: 'lines' });
  await options.click();
  await expect(menu.getByRole('menuitem', { name: 'Trace', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Fit plot' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: 'Follow live' })).toBeDisabled();
  const automatic = menu.getByRole('menuitemcheckbox', { name: 'Automatic display' });
  await expect(automatic).not.toBeChecked();
  await automatic.click();
  expect(await saved()).toMatchObject({ display: 'auto' });
  // A range suppresses the baseline. Both the automatic policy and the line style survive independent changes.
  const lineStyle = await open('Lines');
  const fill = lineStyle.getByRole('menuitemcheckbox', { name: 'Fill to zero' });
  await fill.click();
  expect(await saved()).toMatchObject({ display: 'auto', fillToZero: true });
  await options.click();
  await range.click();
  expect(await saved()).toMatchObject({ display: 'range', fillToZero: true });
  await open('Lines');
  await expect(fill).toBeDisabled();
  await expect(fill).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await options.click();
  await lines.click();
  await open('Lines');
  await expect(fill).toBeChecked();
  await page.keyboard.press('Escape');
  await automatic.click();
  await open('Lines');
  await fill.click();
  expect(await saved()).toMatchObject({ display: 'auto', fillToZero: false });
  // Mappings come first: across another quantity, the series draw as lines and no band can.
  await mapMonitor(page, 'X', 'Va');
  await options.click();
  await expect(range).toBeDisabled();
  await expect(automatic).toBeDisabled();
  await page.keyboard.press('Escape');
  await open('Lines');
  await expect(fill).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await options.click();
  await page.getByRole('menuitem', { name: 'Reset plot settings', exact: true }).click();
  expect(await saved()).toBeUndefined();
  follow = await open('Time range');
  await expect(follow.getByRole('menuitemradio', { name: 'Trail', exact: true })).toBeChecked();
});

test('the plot records the run from its first row, and playback speed opens once the run has ended', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const transfer = page.waitForRequest('**/api/solvers/gridkit/runs/*?from=*');
  const panel = await openResults(page);
  expect(new URL((await transfer).url()).searchParams.get('from')).toBe('0');
  const speed = panel.getByRole('combobox', { name: 'Playback speed' });
  await expect(speed).toBeEnabled();
  await speed.selectOption({ label: '2×' });
  await expect(speed).toHaveValue('2');
});

test('the plot measures each series from its value at the reference, without fetching more rows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const reads: string[] = [];
  page.on('request', request => { if (request.url().includes('?from=')) reads.push(request.url()); });
  const panel = await openResults(page), plot = panel.locator('canvas'), readout = panel.getByLabel('Hovered series', { exact: true });
  const choose = async (role: 'radio' | 'button', name: string) => {
    await panel.getByRole('button', { name: 'Results options' }).click();
    await panel.getByRole('menuitem', { name: 'Y axis', exact: true }).press('ArrowRight');
    const axis = panel.getByRole('dialog', { name: 'Y axis', exact: true });
    await axis.getByRole(role, { name, exact: true }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  };
  /** Waits until the plot reads out of Bus 2's trace, where it is drawn, the value `measure` gives of the time there, in `unit`. */
  const readsOut = async (unit: string, measure: (at: number) => number) => expect(async () => {
    await page.mouse.move(10, 10);
    await page.mouse.move(...await drawnPoint(plot, 'blue'));
    const shown = /(-?[\d.]+) (\S+) ([\d.]+) s$/;
    await expect(readout).toHaveText(shown, { timeout: 2000 });
    const [, value, drawn, at] = shown.exec((await readout.textContent())!.trim())!;
    expect(drawn).toBe(unit);
    // The time shown is the hit's own, to the millisecond, within which the measure moves.
    expect(Math.abs(Number(value) - measure(Number(at)))).toBeLessThan(Math.abs(measure(1) - measure(0)) * 5e-4 + 1e-3);
  }).toPass({ timeout: 10_000 });
  // Bus 2 records 1.1 at the first row and 0.8 a second on, where the run ends and the time shown rests.
  const asked = reads.length;
  await choose('radio', 'Percent change');
  await readsOut('%', at => -0.3 / 1.1 * 100 * at);
  await choose('button', 'From current time');
  await readsOut('%', at => 0.3 / 0.8 * 100 * (1 - at));
  await choose('radio', 'Change');
  await readsOut('p.u.', at => 0.3 * (1 - at));
  // Each measure read one row of the run, at its reference: nothing of it was read again.
  expect(reads).toHaveLength(asked);
});

test('a grouped monitor follows the native clock and reports the drawn time window to its scrubber', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const panel = await openResults(page, false, { display: 'range', groupBy: 'class', follow: 'trail', windowSeconds: 1, ahead: false });
  const scrubber = panel.getByRole('slider', { name: 'Simulation time' });
  await expect(scrubber).toHaveAttribute('aria-valuetext', '1.00 seconds');
  await expect.poll(() => scrubber.evaluate((el: HTMLInputElement) => Number(el.max))).toBeCloseTo(1, 3);
  await scrubber.evaluate((el: HTMLInputElement) => {
    el.valueAsNumber = 0.5;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(scrubber).toHaveAttribute('aria-valuetext', '0.50 seconds');
  await expect.poll(() => scrubber.evaluate((el: HTMLInputElement) => Number(el.max))).toBeCloseTo(0.5, 3);
  await expect.poll(() => scrubber.evaluate((el: HTMLInputElement) => Number(el.min))).toBeCloseTo(-0.5, 3);
});

test('Monitor series uses the shared palette picker without a curve', async ({ page }) => {
  await openResults(page);
  const color = await editMapping(page, 'Monitor', 'Color');
  await expect(color.getByRole('button', { name: /^Curve: / })).toHaveCount(0);
  const palette = color.getByRole('button', { name: /^Colormap:/ });
  await palette.click();
  const chosen = color.getByRole('dialog', { name: 'Colormap' }).getByRole('radio').last();
  await chosen.click();
  await expect(palette).toBeFocused();
  await palette.click();
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeInViewport({ ratio: 1 });
});
