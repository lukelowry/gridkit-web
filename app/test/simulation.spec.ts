import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import fixture from '../../library/cases/IEEE39/IEEE39.case.json' with { type: 'json' };
import gridkit from '../../packages/gridkit/node_modules/@birchfieldresearchgroup/gridkit-wasm/package.json' with { type: 'json' };
import { small, completedRun, engineFile, runningRun, runs } from './fixtures/completed-run.js';
import { addCurvePoint, smoothCurve, closeDialog, closeDock, openCurve, caseCommand, dockCommand, dockOpener, inputMenu, json, mappingMenu, mappingRow, openFiles, closeMappings, dockOptions, editMapping, monitorSignals, openDock, plotMenu, plotSignal, reload, showSection, showTable, runCase } from './app.js';

async function openCase(page: Page, value: unknown = fixture) {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', value));
  await openDock(page, 'Model');
}
/** Opens the small case with `study` as its solver file, and answers the Config panel. */
async function openSolverFile(page: Page, study: unknown) {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small), json('example.solver.json', study));
  return openDock(page, 'Config');
}

async function contextMenu(cell: Locator) {
  await cell.click();
  await cell.press('Shift+F10');
}
/** Colors the buses by `signal`, from the network's Mappings. */
async function mapBusColor(page: Page, group: 'Monitor' | 'Derived', signal: string) {
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: group, exact: true }).getByRole('menuitemradio', { name: signal, exact: true }).click();
}

test('About names the GridKit release the page runs, and links to it', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  await caseCommand(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await showSection(dialog, 'About');
  const link = dialog.getByRole('link');
  await expect(link).toHaveText(gridkit.version);
  await expect(link).toHaveAttribute('href', `https://github.com/BirchfieldResearchGroup/gridkit-dist/releases/tag/v${gridkit.version}`);
  await expect(dialog.getByText('SUNDIALS', { exact: true })).toBeVisible();
});

test('Export draws the network, with the plot of a run beside it, and leaves the dock as it was', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  for (const name of ['Model', 'Results'] as const) {
    if (name === 'Results') {
      await runCase(page);
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    }
    await caseCommand(page, 'Export');
    await expect(dialog.getByRole('img', { name: 'The picture as it will be saved' })).toBeVisible({ timeout: 15000 });
    await expect(dialog.locator('.summary')).toHaveText(/^[1-9]\d* × [1-9]\d* px$/);
    if (name === 'Results') {
      const handle = dialog.getByRole('separator', { name: 'Monitor plot size' });
      const initial = await handle.getAttribute('aria-valuenow');
      const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const right = await handle.getAttribute('aria-orientation') === 'vertical';
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - (right ? 25 : 0), y - (right ? 0 : 25), { steps: 4 });
      await page.mouse.up();
      await expect(handle).toHaveAttribute('aria-valuenow', String(Number(initial) + 25));
      await handle.press('Enter');
      await expect(handle).toHaveAttribute('aria-valuenow', initial!);
      const pan = dialog.getByRole('button', { name: 'Position network' });
      const bounds = (await pan.boundingBox())!;
      await page.mouse.move(bounds.x + 20, bounds.y + 20);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 40, bounds.y + 30, { steps: 4 });
      await page.mouse.up();
      await expect(dialog.getByRole('button', { name: 'Reset composition' })).toBeEnabled();
      await dialog.getByRole('tab', { name: 'Video' }).click();
      if (await page.evaluate(() => typeof VideoEncoder === 'function')) {
        const end = dialog.getByRole('spinbutton', { name: 'End', exact: true });
        await expect(end).toHaveValue('1');
        await expect(dialog.getByRole('button', { name: 'Reset composition' })).toBeEnabled();
        const size = dialog.getByLabel('Size', { exact: true });
        await expect(size.locator('optgroup[label="Paper"]')).toHaveCount(0);
        await size.selectOption('custom');
        for (const [label, value] of [['Width', '641'], ['Height', '361']] as const) {
          const field = dialog.getByLabel(label, { exact: true });
          await field.fill(value);
          await field.press('Tab');
          await expect(field).toHaveValue(String(Number(value) - 1));
        }
        await expect(dialog.locator('.summary')).toHaveText('640 × 360 px');
        await dialog.getByLabel('Speed', { exact: true }).selectOption('0.25');
        await expect(dialog.getByText('4 s video', { exact: true })).toBeVisible();
        await end.fill('0');
        await end.press('Tab');
        await expect(dialog.getByText('End must be after start.')).toBeVisible();
        await expect(dialog.getByRole('img')).toHaveCount(0);
        await expect(dialog.getByRole('button', { name: 'Render MP4' })).toBeDisabled();
        await dialog.getByRole('button', { name: 'Whole simulation' }).click();
        await expect(dialog.getByRole('button', { name: 'Render MP4' })).toBeEnabled();
        // In a window too short for the clip under its picture, the picture stays as tall as a still's.
        const window = page.viewportSize()!, height = () => dialog.locator('.picture-area').evaluate(area => area.clientHeight);
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(dialog.getByRole('slider', { name: 'Preview time' })).toBeInViewport({ ratio: 1 });
        const moving = await height();
        await dialog.getByRole('tab', { name: 'Image' }).click();
        expect(moving).toBe(await height());
        await page.setViewportSize(window);
      } else await expect(dialog.getByRole('tabpanel')).toContainText('This browser cannot encode video.');
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Case menu, / })).toBeFocused();
  }
});

test('the plot offers what Config monitors and what the run shown recorded', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  const panel = await openDock(page, 'Config');
  const summary = (name: string) => panel.locator('summary').filter({ has: page.getByText(name, { exact: true }) });
  const bus = summary('Bus'), branch = summary('Branch'), derived = summary('Derived');
  const toggle = (name: string) => panel.getByRole('button', { name: new RegExp('^' + name + '\\b') });
  const picker = page.getByRole('button', { name: /^Plot Y: / });
  const plot = page.getByRole('menu', { name: 'Plot Y', exact: true });
  const show = (name: string) => plot.getByRole('menuitemradio', { name: new RegExp('^' + name + '\\b') });

  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.locator('details').getByRole('button')).toHaveCount(0);
  await expect(bus).toContainText('2 / 4');
  await expect(branch).toContainText('0 /');
  await expect(derived).toContainText('2 / 2');
  await bus.press('Enter');
  await expect(toggle('Vm')).toHaveAttribute('aria-pressed', 'true');
  await toggle('Vm').click();
  await expect(toggle('Vm')).toHaveAttribute('aria-pressed', 'false');
  await toggle('Va').click();
  await expect(bus).toContainText('0 / 4');
  await expect(derived).toContainText('0 / 2');
  await expect(start).toBeDisabled();
  await derived.click();
  await expect(toggle('Bus frequency')).toHaveAttribute('title', 'Add Va and both frequencies');
  await toggle('Bus frequency').click();
  await expect(toggle('Frequency deviation')).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle('Va')).toHaveAttribute('aria-pressed', 'true');
  await expect(bus).toContainText('1 / 4');
  await expect(start).toBeEnabled();
  await toggle('Vm').click();
  await runCase(page);
  await expect(picker).toHaveAccessibleName('Plot Y: Vm');
  const offered = () => plot.getByRole('menuitemradio').evaluateAll(items => items.map(item => item.querySelector('.c-action__label')!.textContent + (item.hasAttribute('data-muted') ? ' later' : '')));
  await picker.click();
  await expect(plot.getByRole('menuitem')).toHaveText([/Bus/, /Derived/, /IDA/, /Scale/]);
  await plot.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect.poll(offered).toEqual(['Va', 'Vm']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await openDock(page, 'Config');
  await toggle('Va').click();
  await toggle('Vr').click();
  await expect(toggle('Vr')).toHaveAttribute('aria-pressed', 'true');
  await expect(bus).toContainText('2 / 4');
  await branch.click();
  await toggle('p1').click();
  await expect(branch).toContainText('1 /');
  await bus.click();
  await expect(toggle('Vr')).toHaveCount(0);
  await expect(bus).toHaveText('Bus 2 / 4');

  // What the run did not record waits for the next, and nothing draws in its place. What it did stays though Config leaves it out.
  await openDock(page, 'Results');
  await picker.click();
  await expect(plot.getByRole('menuitem')).toHaveText([/Bus/, /Branch/, /Derived/, /IDA/, /Scale/]);
  await plot.getByRole('menuitem', { name: 'Branch', exact: true }).click();
  await expect.poll(offered).toEqual(['p1 later']);
  await page.keyboard.press('Escape');
  await plot.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect.poll(offered).toEqual(['Va', 'Vm', 'Vr later']);
  await expect(show('Vm')).toBeChecked();
  await expect(show('Vr')).toHaveAttribute('title', /Vr on next run$/);
  await show('Vr').click();
  await expect(picker).toHaveAccessibleName('Plot Y: Vr on next run');
  const canvas = page.getByRole('region', { name: 'Results', exact: true }).locator('.results-body');
  await expect(canvas.getByText('Vr on next run', { exact: true })).toBeVisible();
  await plotSignal(page, 'Y', 'Bus frequency', 'Derived');
  await expect(picker).toHaveAccessibleName('Plot Y: Bus frequency (Hz)');
  await expect(canvas.getByText(/on next run/)).toHaveCount(0);
  expect(run.submitted()).toBe(1);

  // Va is recorded for as long as the frequency is plotted, though Config left it out.
  await openDock(page, 'Config');
  await bus.click();
  await expect(toggle('Va')).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle('Va')).toHaveAttribute('title', /Mapped$/);
  await expect(toggle('Va')).toBeDisabled();
  const selection = { Bus: { '*': ['Va', 'Vm', 'Vr'] }, Branch: { '*': ['p1'] } };

  await runCase(page);
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]!.monitors).toEqual(selection);
  await expect(picker).toHaveAccessibleName('Plot Y: Bus frequency (Hz)');
  await plotSignal(page, 'Y', 'p1', 'Branch');
  await expect(picker).toHaveAccessibleName('Plot Y: p1');
  await expect(picker).toBeFocused();
  // Once nothing plots it, the solver file alone says so again.
  await openDock(page, 'Config');
  await expect(toggle('Va')).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle('Va')).toBeEnabled();
});

test('Results plots IDA\'s steps of a run, sums up its solve, and saves what IDA said', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  const summary = page.getByRole('region', { name: 'Results', exact: true }).getByRole('button', { name: 'Summary', exact: true });
  const rows = (table: Locator) => table.getByRole('row').evaluateAll(rows => rows.map(row => [...row.children].map(cell => cell.textContent)));
  await plotSignal(page, 'Y', 'Step', 'IDA');
  await runCase(page);
  const results = await openDock(page, 'Results');
  await expect(results.getByLabel('Step size plot (s), time in seconds', { exact: true })).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('button', { name: /^Plot Y: / })).toHaveAccessibleName('Plot Y: Step');
  // Its values are fitted afresh after any other's, also where they fill enough of the range shown to stay in it.
  const fittedAfter = async (other: string) => {
    await plotSignal(page, 'Y', other, 'IDA');
    await plotSignal(page, 'Y', 'Step', 'IDA');
    await expect(results.getByLabel('Step size plot (s), time in seconds', { exact: true })).toHaveAttribute('aria-busy', 'false');
    return results.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  };
  expect(await fittedAfter('Jacobian evaluations') === await fittedAfter('Order')).toBe(true);

  await summary.click();
  const shown = async (name: string) => (await rows(results.getByRole('table', { name, exact: true }))).slice(1).map(cells => cells.map(cell => cell!.trim()));
  expect(await shown('Timing')).toEqual([
    ['Initialization', '', '20.0', '', '20%'], ['Residual', '3', '10.0', '', '10%'], ['Jacobian', '1', '5.0', '', '5%'], ['Linear setup', '1', '0.0', '', '0%'], ['Linear solve', '3', '0.0', '', '0%'], ['Other', '', '5.0', '', '5%'],
    ['Integration', '', '80.0', '', '80%'], ['Residual', '6', '40.0', '', '40%'], ['Jacobian', '1', '20.0', '', '20%'], ['Linear setup', '1', '0.0', '', '0%'], ['Linear solve', '6', '0.0', '', '0%'], ['Other', '', '20.0', '', '20%'],
    ['Total', '', '100.0', '', ''],
  ]);
  expect(await shown('Steps')).toEqual([['Accepted', '2', '', '', '100%'], ['Error test failures', '0', '', '', '0%'], ['Step solve failures', '0', '', '', '0%']]);
  await expect(results.getByRole('table')).toHaveCount(2);
  // A bar is as long as its share of the width bars have.
  const bars = await results.getByRole('table', { name: 'Timing', exact: true }).locator('.bar').evaluateAll(bars => bars.map(bar => bar.getBoundingClientRect().width / bar.parentElement!.clientWidth));
  expect(bars.slice(0, 2).map(share => Math.round(share / bars[4]! * 80))).toEqual([20, 10]);
  // Its options are of the run alone, and the plot is as it was.
  await expect((await dockOptions(page, 'Results')).getByRole('menuitemcheckbox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const axis of ['Y', 'X', 'Color']) await expect(results.getByRole('button', { name: new RegExp(`^Plot ${axis}: `) })).toBeDisabled();
  await results.getByRole('button', { name: 'Plot', exact: true }).click();
  await expect(results.getByLabel('Step size plot (s), time in seconds', { exact: true })).toHaveAttribute('aria-busy', 'false');
  const download = page.waitForEvent('download');
  await dockCommand(page, 'Results', 'Download solver output');
  expect((await download).suggestedFilename()).toBe('example.solver.csv');

  // Each run opens with its plot.
  await summary.click();
  await expect(summary).toHaveAttribute('aria-pressed', 'true');
  await runCase(page);
  await expect(summary).toHaveAttribute('aria-pressed', 'false');
});

test('a summary lists what each interval between events took, and has no time to play', async ({ page }) => {
  await completedRun(page);
  await openSolverFile(page, { tmax: 1, dt_monitor: 0.01, monitors: { Branch: { '*': ['p1'] } },
    events: [{ type: 'fault_on', time: 0.5, bus: 1, R: 0, X: 0.01 }, { type: 'fault_off', time: 0.6, bus: 1 }] });
  await runCase(page);
  const results = await openDock(page, 'Results'), summary = results.getByRole('button', { name: 'Summary', exact: true });
  const playing = [results.getByRole('button', { name: 'Play', exact: true }), results.getByRole('slider', { name: 'Simulation time' }), results.getByLabel('Current simulation time')];
  for (const control of playing) await expect(control).toBeVisible();
  // An event's tick over the track says what it is, and goes to it.
  const tick = results.getByRole('button', { name: 'Clear fault 1 at 0.6 s', exact: true });
  await expect(tick).toHaveAttribute('title', 'Clear fault 1 at 0.6 s');
  await tick.click();
  await expect(results.getByLabel('Current simulation time')).toContainText('0.60');
  await summary.click();
  for (const control of playing) await expect(control).toHaveCount(0);
  const intervals = results.getByRole('table', { name: 'Simulated time s', exact: true });
  await expect(intervals.getByRole('rowheader')).toHaveText(['0–0.5', '0.5–0.6', '0.6–1']);
  await expect(intervals.getByRole('row').nth(3).getByRole('cell').first()).toHaveText('1');
  // Its columns line up with those of the tables above it.
  const edges = await results.getByRole('table').evaluateAll(tables => tables.map(table => [...table.querySelectorAll('tbody tr:first-child > *')].map(cell => Math.round(cell.getBoundingClientRect().right))));
  expect(edges).toEqual([edges[0], edges[0], edges[0]]);
  // It says when it was to who points at it and to who reaches it by key.
  const fault = results.getByRole('img', { name: 'Fault bus 1 at 0.5 s', exact: true }), tip = page.getByRole('tooltip');
  await expect(tip).toHaveCount(0);
  await fault.hover();
  await expect(tip).toHaveText('Fault bus 1 at 0.5 s');
  await results.getByRole('img', { name: 'Clear fault 1 at 0.6 s', exact: true }).hover();
  await expect(tip).toHaveText('Clear fault 1 at 0.6 s');
  await results.getByRole('rowheader', { name: 'Accepted', exact: true }).hover();
  await expect(tip).toHaveCount(0);
  await fault.focus();
  await expect(tip).toHaveText('Fault bus 1 at 0.5 s');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  // On the smallest phone all of it fits, and a bar runs along its row.
  await page.setViewportSize({ width: 320, height: 568 });
  const shown = results.getByRole('region', { name: 'Summary', exact: true });
  await expect.poll(() => shown.evaluate(region => region.scrollWidth - region.clientWidth)).toBe(0);
  expect(await results.getByRole('row', { name: /^Integration/ }).evaluate(row => Math.round(row.querySelector('.bar')!.getBoundingClientRect().width / row.clientWidth * 100))).toBe(80);
  // Text twice the size scrolls rather than breaks a word.
  await page.setViewportSize({ width: 1280, height: 800 });
  const enlarge = (size: string) => page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
  await enlarge('200%');
  await expect.poll(() => results.getByRole('rowheader', { name: 'Integration', exact: true }).evaluate(header => {
    const word = document.createRange();
    word.selectNodeContents(header);
    return word.getClientRects().length;
  })).toBe(1);
  await enlarge('');
  await results.getByRole('button', { name: 'Plot', exact: true }).click();
  for (const control of playing) await expect(control).toBeVisible();
});

test('what Config monitors can be mapped before a run, and stays mapped and monitored over a reload', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  const results = await openDock(page, 'Results');
  await expect(results.getByText('No results', { exact: true })).toBeVisible();
  await expect((await plotMenu(page, 'Y')).getByRole('menuitem', { name: 'Branch', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect((await mappingMenu(page, 'Branch', 'Color')).getByRole('group', { name: 'Monitor', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await monitorSignals(page, 'Branch', 'p1', 'p2', 'q1');
  await plotSignal(page, 'Y', 'p1', 'Branch');
  await plotSignal(page, 'Color', 'q1', 'Branch');
  await (await mappingMenu(page, 'Branch', 'Color')).getByRole('group', { name: 'Monitor', exact: true }).getByRole('menuitemradio', { name: 'p2', exact: true }).click();
  await reload(page, { plot: { y: expect.stringContaining('p1'), color: expect.stringContaining('q1') }, mappings: { branches: { color: { field: 'mon.p2' } } } });
  await openDock(page, 'Results');
  await expect(results.getByRole('button', { name: 'Plot Y: p1', exact: true })).toBeVisible();
  await expect(results.getByRole('button', { name: 'Plot Color: q1', exact: true })).toBeVisible();
  await runCase(page);
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]!.monitors).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Branch: { '*': ['p1', 'p2', 'q1'] } });
  await expect(results.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(results.locator('canvas')).toHaveAccessibleName(/^Active power into bus 1 plot/);
  await expect(results.getByRole('button', { name: 'Plot Color: q1', exact: true })).toBeVisible();
  await expect(results.locator('.earlier')).toHaveCount(0);
});

test('a shared signal plots only the chosen class and keeps it on rerun', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, { ...small, devices: [
    ...small.devices,
    { class: 'Genrou', id: 'round', ports: { bus: 1 }, params: {} },
    { class: 'Gensal', id: 'salient', ports: { bus: 2 }, params: {} },
  ] });
  const picker = page.getByRole('button', { name: /^Plot Y: / });
  const menu = page.getByRole('menu', { name: 'Plot Y', exact: true });
  const show = menu.getByRole('menuitemradio', { name: /^omega\b/ });
  await runCase(page);
  for (const model of ['Genrou', 'Gensal']) {
    await picker.click();
    await menu.getByRole('menuitem', { name: model, exact: true }).click();
    await expect(show).not.toBeChecked();
    await show.click();
    await expect(picker).toHaveAccessibleName('Plot Y: ' + model + ' omega');
  }
  await runCase(page);
  await expect.poll(run.submitted).toBe(2);
  await expect(picker).toHaveAccessibleName('Plot Y: Gensal omega');
  await picker.click();
  await menu.getByRole('menuitem', { name: 'Gensal', exact: true }).click();
  await expect(show).toBeChecked();
});

test('invalid monitor settings in a solver file disable recording controls', async ({ page }) => {
  const run = await completedRun(page);
  const invalid = { tmax: 1, events: [], monitors: { Bus: { '*': 'Vm' } } };
  const panel = await openSolverFile(page, invalid);
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  await expect(start).toBeDisabled();
  await expect(panel.getByRole('alert')).toContainText('Invalid monitors');
  await panel.getByText('Bus', { exact: true }).click();
  const vm = panel.getByRole('button', { name: /^Vm\b/ });
  await expect(vm).toBeDisabled();
  expect(run.submitted()).toBe(0);
});

test('reopens results after a storage error without submitting another study', async ({ page }) => {
  const run = await completedRun(page);
  // The run's worker keeps its rows and what is drawn of them. Only the second is refused, once.
  await page.route(/run\.worker-.*\.js$/, async route => {
    const response = await route.fetch(), refuse = () => {
      const { getDirectory } = StorageManager.prototype;
      let asked = 0;
      StorageManager.prototype.getDirectory = async function () {
        if (++asked === 2) throw new DOMException('Refused.', 'QuotaExceededError');
        return getDirectory.call(this);
      };
    };
    await route.fulfill({ response, body: `(${refuse})();${await response.text()}` });
  });
  await openCase(page, small);
  await runCase(page);
  const dock = page.getByRole('region', { name: 'Results', exact: true });
  await expect(page.getByRole('alert').filter({ hasText: 'no origin private file system' })).toBeVisible();
  await expect(dock.getByRole('slider', { name: 'Simulation time' })).toBeDisabled();
  await page.getByRole('button', { name: 'Retry opening results' }).click();
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(dock.getByRole('slider', { name: 'Simulation time' })).toBeEnabled();
  expect(run.submitted()).toBe(1);
});

test('solver fields take effect immediately, persist across navigation and export unchanged case data', async ({ page }) => {
  const run = await completedRun(page);
  const errors: string[] = [], prompts: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  await openCase(page, small);
  const form = await openDock(page, 'Config');
  await expect(page.getByRole('button', { name: 'Import solver file' })).toHaveCount(0);
  await expect(form.locator('input[type="file"]')).toHaveCount(0);
  await expect(form.getByRole('heading')).toHaveText(['Events', 'Signals', 'Integration']);
  const recording = form.getByRole('group', { name: 'Signals', exact: true });
  const interval = recording.getByRole('spinbutton');
  await expect(interval).toHaveAccessibleName('Output interval');
  await page.getByLabel('Duration', { exact: true }).fill('12');
  await expect(interval).toHaveValue('0.01');
  const estimate = recording.getByRole('status', { name: 'Estimated memory needed' });
  await expect(estimate).toHaveText('0.048 MB');
  await interval.fill('');
  await expect(estimate).toBeEmpty();
  await interval.fill('0.01');
  await expect(estimate).toHaveText('0.048 MB');
  await expect(recording.locator('summary').first()).toBeVisible();
  const integration = form.getByRole('group', { name: 'Integration' });
  const tolerance = integration.getByLabel('Relative tolerance', { exact: true });
  await expect(tolerance).toHaveValue('0.001');
  await tolerance.fill('0.0000001');
  await tolerance.fill('');
  await tolerance.blur();
  await expect(tolerance).toHaveValue('');
  await tolerance.fill('0.0000001');
  await page.getByLabel('Integration step', { exact: true }).fill('0.005');
  await expect(page.getByLabel('Maximum order', { exact: true })).toHaveValue('5');
  await page.getByLabel('Maximum order', { exact: true }).fill('2');
  await page.getByLabel('Maximum steps', { exact: true }).fill('0');
  await page.getByRole('button', { name: 'Add bus fault', exact: true }).click();
  await page.getByLabel('Event 1 time (s)', { exact: true }).fill('3');
  await page.getByLabel('Event 2 time (s)', { exact: true }).fill('4');
  await expect(page.locator('.app-header').getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  await openDock(page, 'Mappings');
  await openDock(page, 'Config');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('12');
  await expect(form.locator('textarea')).toHaveCount(0);
  await page.getByLabel('Duration', { exact: true }).fill('15');
  const settings = { output_file: 'example.results.csv', output_format: 'csv', tmax: 15, dt_monitor: 0.01, rel_tol: 1e-7, abs_tol: 1e-5, dt_fixed: 0.005,
    max_steps: 0, max_order: 2, events: [expect.objectContaining({ time: 3, type: 'fault_on' }), expect.objectContaining({ time: 4, type: 'fault_off' })] };
  await runCase(page);
  await expect.poll(run.submitted).toBe(1);
  // GridKit records where the page reads it, whatever the solver file says of its output.
  const { output_file, output_format, ...asked } = settings;
  expect(run.taken[0]).toEqual({ ...asked, system_model_file: expect.any(String), monitors: expect.objectContaining({ Bus: { '*': ['Va', 'Vm'] } }) });
  expect(prompts).toEqual([]);
  expect(errors).toEqual([]);
});

test('the solver reports an omitted event list when opening a case', async ({ page }) => {
  const form = await openSolverFile(page, { tmax: 1 });
  await expect(form.getByRole('alert')).toContainText('Use [] for no events');
  await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeDisabled();
});

test('solver edits preserve unknown fields through submission and event removal', async ({ page }) => {
  const run = await completedRun(page);
  const imported = { tmax: 7, dt_monitor: 0.01, max_steps: 0, monitors: { Bus: { '*': ['Va', 'Vm', 'Vr'] } }, future: { nested: [null, false] },
    events: [{ type: 'fault_off', bus: 1, time: 1, extra: { value: 0 } }, { type: 'future', time: 3, args: [1, 2] }] };
  const config = await openSolverFile(page, imported);
  await expect(page.getByLabel('Relative tolerance', { exact: true })).toHaveAttribute('placeholder', 'Unspecified');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('7');
  await config.getByRole('spinbutton', { name: 'Output interval' }).fill('0.02');
  await expect(config.getByLabel('Estimated memory needed')).toHaveText('0.0197 MB');
  const changed = { ...imported, dt_monitor: 0.02 };
  await runCase(page);
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toEqual({ ...changed, system_model_file: expect.any(String) });
  await openDock(page, 'Config');
  const eventTime = page.getByLabel('Event 1 time (s)', { exact: true });
  await eventTime.fill('');
  await expect(eventTime).toHaveValue('');
  await eventTime.fill('2');
  await page.getByRole('button', { name: 'Remove event 2' }).click();
  await expect(page.getByRole('button', { name: 'Remove event 2' })).toHaveCount(0);
  await runCase(page);
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]).toEqual({ ...changed, system_model_file: expect.any(String), events: [{ ...imported.events[0], time: 2 }] });
});

test('context simulations use current settings without confirmations and preserve the running snapshot', async ({ page }) => {
  const { taken: studies, submitted } = await completedRun(page), prompts: string[] = [];
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  const priorEvent = { type: 'custom', time: 0.5, payload: [false, 0] };
  const portable = { tmax: 10, dt_monitor: 0.01, system_model_file: './example.case.msgpack', reference_file: 'reference.csv',
    output_file: 'named.csv', output_format: 'csv', future: { known: false, values: [0, 1] }, events: [priorEvent] };
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small), json('test.solver.json', portable));
  await openDock(page, 'Config');
  await page.getByLabel('Duration', { exact: true }).fill('4');
  await openDock(page, 'Model');
  await contextMenu(page.getByRole('gridcell', { name: 'North', exact: true }));
  await page.getByRole('menuitem', { name: 'Simulate fault', exact: true }).click();
  await expect.poll(submitted).toBe(1);
  // The fault runs alone, in place of the event the solver file scheduled.
  expect(studies[0]).toMatchObject({ tmax: 4, future: portable.future,
    events: [expect.objectContaining({ type: 'fault_on' }), expect.objectContaining({ type: 'fault_off' })] });
  expect(studies[0]).not.toHaveProperty('rel_tol');
  await openDock(page, 'Config');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await page.getByLabel('Duration', { exact: true }).fill('5');
  expect(studies[0]).toMatchObject({ tmax: 4 });
  // Results says where it ran from, once the solver settings have left what it ran with.
  const earlier = page.getByRole('status').filter({ hasText: 'earlier solver settings' });
  await openDock(page, 'Results');
  await expect(earlier).toHaveText('Results from case initialization with earlier solver settings.');
  const submittedFile = page.waitForEvent('download');
  await dockCommand(page, 'Results', "Download run's solver file");
  const saved = await submittedFile;
  expect(saved.suggestedFilename()).toBe('example.solver.json');
  const original = await readFile((await saved.path())!);
  expect(JSON.parse(original.toString())).toMatchObject({ ...portable, tmax: 4, events: studies[0]!.events });
  // What the run made downloads beside what it was given.
  const log = page.waitForEvent('download');
  await dockCommand(page, 'Results', 'Download log');
  expect((await log).suggestedFilename()).toBe('example.run.log');
  await openDock(page, 'Config');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('5');
  await page.getByLabel('Duration', { exact: true }).fill('4');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await openDock(page, 'Results');
  await expect(page.getByRole('status', { includeHidden: true }).filter({ hasText: 'earlier solver settings' })).toHaveCount(0);
  await openDock(page, 'Config');
  await page.getByLabel('Duration', { exact: true }).fill('5');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('5');
  await openDock(page, 'Results');
  await expect(earlier).toBeVisible();
  await runCase(page);
  await expect.poll(submitted).toBe(2);
  expect(studies[1]).toMatchObject({ tmax: 5 });
  expect(prompts).toEqual([]);
});

test('a file drop cannot replace a running case or apply part of a mixed selection', async ({ page }) => {
  const { submitted, stopped } = await runningRun(page);
  await openCase(page, small);
  await runCase(page);
  await expect.poll(submitted).toBe(1);
  const name = page.getByRole('button', { name: /^Case menu, / });
  const before = await name.getAttribute('aria-label');
  const prevented = await page.evaluate(model => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['{}'], 'Next.state.msgpack'));
    dataTransfer.items.add(new File([JSON.stringify(model)], 'Next.case.msgpack'));
    return !window.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
  }, { ...small, header: { ...small.header, case_name: 'Next' } });
  expect(prevented).toBe(true);
  await expect(name).toHaveAttribute('aria-label', before!);
  await expect(page.getByRole('button', { name: 'Stop simulation' })).toBeEnabled();
  await expect(page.getByRole('alert')).toContainText('Choose state or partition files.');
  expect(stopped()).toBe(0);
  await caseCommand(page, 'Close case');
  await expect.poll(stopped).toBe(1);
  await openFiles(page, json('Next.case.msgpack', { ...small, header: { ...small.header, case_name: 'Next' } }));
  await expect(page.getByRole('button', { name: 'Case menu, Next', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toHaveCount(0);
});

test('Run gives its place to Stop in Config, Results stops it beside its playback, and Stop cancels the run', async ({ page }) => {
  const { submitted, stopped } = await runningRun(page);
  await openCase(page, small);
  await openDock(page, 'Config');
  const run = page.getByRole('button', { name: 'Run simulation', exact: true }), stop = page.getByRole('button', { name: 'Stop simulation', exact: true });
  const results = page.getByRole('tab', { name: 'Results', exact: true });
  await expect(run).toBeEnabled();
  const place = (await run.boundingBox())!;
  await run.press('Enter');
  await expect(results).toBeFocused();
  const middle = async (item: Locator) => { const box = (await item.boundingBox())!; return box.y + box.height / 2; };
  for (const tab of ['Results', 'Config', 'Results'] as const) {
    const panel = await openDock(page, tab);
    if (tab === 'Config') await expect.poll(() => stop.boundingBox()).toEqual(place);
    else expect(await middle(stop)).toBeCloseTo(await middle(panel.getByRole('slider', { name: 'Simulation time' })), 0);
  }
  await expect.poll(submitted).toBe(1);
  await stop.press('Enter');
  await expect.poll(stopped).toBe(1);
  await expect(stop).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).toBeFocused();
  await openDock(page, 'Config');
  await expect(run).toBeEnabled();
  expect(await run.boundingBox()).toEqual(place);
});

test('closing a running case stops its run', async ({ page }) => {
  const { submitted, stopped } = await runningRun(page);
  await openCase(page, small);
  await runCase(page);
  await expect.poll(submitted).toBe(1);
  await caseCommand(page, 'Close case');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await expect.poll(stopped).toBe(1);
});

test('solver connection recovery retries from its notice and keeps Run in place', async ({ page }) => {
  let offline = true;
  await completedRun(page);
  await page.route(engineFile('component-manifest.json'), route => offline ? route.fulfill({ status: 503 }) : route.fallback());
  await openCase(page, small);
  const notice = page.getByRole('region', { name: 'Notifications' });
  // Config shows solver connection errors while it is open.
  await expect(notice).toHaveCount(0);
  await openDock(page, 'Config');
  await expect(notice.getByRole('alert')).toContainText('GridKit could not load component-manifest.json (503).');
  const run = page.getByRole('button', { name: 'Run simulation', exact: true });
  const bounds = await run.boundingBox();
  const retry = notice.getByRole('button', { name: 'Retry connection', exact: true });
  await retry.focus();
  offline = false;
  await page.keyboard.press('Enter');
  await expect(run).toBeEnabled();
  await expect.poll(() => run.boundingBox()).toEqual(bounds);
  await expect(notice).toHaveCount(0);
});

test('a failed run offers its log, and a new run clears the failure', async ({ page }) => {
  await completedRun(page);
  let failed = false;
  await page.route(runs, route => {
    if (failed) return route.fallback();
    failed = true;
    return route.fulfill({ status: 500, body: 'Test run failed.' });
  });
  await openCase(page, small);
  await runCase(page);
  await expect(page.getByRole('alert')).toContainText('Test run failed.');
  const download = page.waitForEvent('download');
  await page.getByRole('alert').getByRole('button', { name: 'Download log', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('example.run.log');
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Config', exact: true })).toBeVisible();
  await runCase(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible();
});

test('a case opens on a site without HTTPS', async ({ page, baseURL }) => {
  await page.route('http://192.0.2.1/**', async (route, request) => route.fulfill({ response: await route.fetch({ url: new URL(new URL(request.url()).pathname, baseURL).href }) }));
  await page.goto('http://192.0.2.1/');
  expect(await page.evaluate(() => isSecureContext)).toBe(false);
  await openFiles(page, json('example.case.msgpack', small));
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
});

test('replacing a state with matching metadata runs with its new bytes', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  const picker = page.getByLabel('Open state files', { exact: true });
  for (const [index, voltage] of ['1.00', '0.95', null].entries()) {
    if (voltage !== null) {
      await picker.evaluate((input: HTMLInputElement, bytes) => {
        const items = new DataTransfer();
        items.items.add(new File([Uint8Array.from(bytes)], 'example.state.msgpack', { lastModified: 1000 }));
        input.files = items.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, [...json('example.state.msgpack', { header: {}, buses: { 1: { Vr: Number(voltage), Vi: 0 } } }).buffer]);
    }
    const states = await inputMenu(page, 'State');
    await expect(states.getByRole('menuitemradio')).toHaveText(['None', 'Default State']);
    await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('Default State');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await runCase(page);
    await expect.poll(run.submitted).toBe(index + 1);
  }
  expect(run.files()).toBe(3); // One case and both versions of its state.
  const [first, second, third] = run.contents.map(read => read['study.state.msgpack']);
  expect(second).not.toBe(first);
  expect(third).toBe(second);
});

test('State shows what the run recorded of the class shown at the time shown, in the order asked', async ({ page }) => {
  await completedRun(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCase(page, small);
  await runCase(page);
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible();
  const grid = (await showTable(page, 'State')).getByRole('grid', { name: 'Bus', exact: true });
  const row = (name: string) => grid.getByRole('row').filter({ has: page.getByRole('gridcell', { name, exact: true }) });
  await expect(grid.getByRole('columnheader')).toHaveText(['ID', 'Name', 'Va', 'Vm']);
  // The run ends at 1 s, where each bus's Va and Vm have fallen by 0.3.
  await expect(row('North').getByRole('gridcell')).toHaveText(['1', 'North', '0.90000', '0.70000']);
  await expect(row('South').getByRole('gridcell')).toHaveText(['2', 'South', '1.00000', '0.80000']);
  const sort = grid.getByRole('button', { name: 'Sort by Monitor Vm', exact: true });
  await sort.click();
  await sort.click();
  await expect(grid.getByRole('row').nth(1)).toContainText('South');
});

test('starting a run and hiding the dock preserves playback, size and the mappings editor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const run = await completedRun(page);
  await openCase(page, small);
  const editor = await editMapping(page, 'Bus', 'Color');
  const dock = await openDock(page, 'Mappings');
  const handle = page.getByRole('separator', { name: 'Resize mappings width' });
  const width = Number(await handle.getAttribute('aria-valuenow')) + 40;
  await handle.press('Shift+ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await expect(dock.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await runCase(page);
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await expect(results.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(results.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await expect(page.getByRole('separator', { name: 'Resize results width' })).toHaveAttribute('aria-valuenow', String(width));
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  const slider = results.getByRole('slider', { name: 'Simulation time' });
  await slider.press('Home');
  await slider.press('ArrowRight');
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0);
  const time = await slider.inputValue();
  const mappingsTab = tabs.getByRole('tab', { name: 'Mappings' });
  expect((await mappingsTab.boundingBox())!.width).toBeLessThan(width / 2);
  await mappingsTab.click();
  await expect(editor).toBeVisible();
  await tabs.getByRole('tab', { name: 'Results' }).click();
  await expect(slider).toHaveValue(time);
  expect(run.submitted()).toBe(1);
  await closeDock(page);
  await dockOpener(page).click();
  await expect(slider).toHaveValue(time);
  await mappingsTab.click();
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await expect(editor).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('separator', { name: 'Resize mappings height' })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^Curve: / })).toBeInViewport();
  expect(await editor.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await closeMappings(page);
});

test('a mapping of a monitored output waits for a run and the recording supplies its values', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await showTable(page, 'State');
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('button', { name: 'Show Monitor Vr', exact: true }).click();
  await page.keyboard.press('Escape');
  // Only what is monitored is there to choose, though no run has given it values.
  const monitor = async () => (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Monitor', exact: true });
  let outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio')).toHaveText(['Vm', 'Va']);
  await page.keyboard.press('Escape');
  await monitorSignals(page, 'Bus', 'Vr');
  outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio')).toHaveText(['Vr', 'Vm', 'Va']);
  await expect(outputs.locator('[data-muted]')).toHaveCount(0);
  await outputs.getByRole('menuitemradio', { name: 'Vr', exact: true }).click();
  expect(run.submitted()).toBe(0);
  await runCase(page);
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible();
  await showTable(page, 'State');
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await expect.poll(async () => {
    const heads = await grid.getByRole('columnheader').allTextContents();
    const cells = await grid.getByRole('row').filter({ hasText: 'North' }).getByRole('gridcell').allTextContents();
    return cells[heads.findIndex(head => head.trim() === 'Vr')];
  }).toMatch(/^-?\d/);
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await monitorSignals(page, 'Bus', 'Vi');
  await mapBusColor(page, 'Monitor', 'Vi');
  const pending = await mappingRow(page, 'Bus', 'Color');
  await expect(pending).toHaveAttribute('title', 'Vi on next run');
  await expect(pending).toHaveAccessibleDescription('Vi on next run.');
  outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio', { name: 'Vr', exact: true })).not.toHaveAttribute('data-muted');
  await expect(outputs.getByRole('menuitemradio', { name: 'Vi', exact: true })).toHaveAttribute('data-muted', 'true');
  await page.keyboard.press('Escape');
  const group = await editMapping(page, 'Bus', 'Color');
  await expect(group.getByRole('combobox', { name: 'Extents' })).toHaveValue('all');
  const curve = await openCurve(group);
  await expect(curve.getByText('No samples', { exact: true })).toBeVisible();
  await closeDialog(curve);
  await closeMappings(page);
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await expect(pending).not.toHaveAttribute('title');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a mapping of what a run recorded keeps its curve across extents and tabs, and the plot its place', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  await runCase(page);
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await expect(results).toBeVisible();
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await page.getByRole('tab', { name: 'Results' }).click();
  const time = results.getByRole('slider', { name: 'Simulation time' });
  const position = await time.inputValue();
  const canvas = await results.locator('canvas').elementHandle();
  const group = await editMapping(page, 'Bus', 'Color');
  const extents = group.getByRole('combobox', { name: 'Extents' });
  const dock = await openDock(page, 'Mappings');
  await expect(dock.locator('summary .c-ramp')).toHaveCount(0);
  await expect(dock.getByText('Least', { exact: true })).toHaveCount(0);
  await expect(group).toBeVisible();
  await expect(group.getByRole('checkbox')).toHaveCount(0);
  await expect(group.getByRole('radio')).toHaveCount(0);
  await expect(extents).toHaveValue('all');
  const curve = await openCurve(group);
  const ramp = curve.locator('.plot .c-ramp');
  const plot = curve.getByRole('button', { name: 'Mapping plot' });
  const chart = (await plot.boundingBox())!, bar = (await ramp.boundingBox())!;
  expect(bar.y).toBeCloseTo(chart.y, 0);
  expect(bar.height).toBeCloseTo(chart.height, 0);
  expect(bar.x + bar.width).toBeLessThan(chart.x);
  const colors = await ramp.evaluate(node => getComputedStyle(node).backgroundImage);
  expect(colors).toMatch(/to top|0deg/);
  const center = curve.getByRole('spinbutton', { name: 'Center' });
  await expect(center).toHaveValue('0');
  await closeDialog(curve);
  await extents.selectOption('shown');
  await openCurve(group);
  await addCurvePoint(curve);
  await smoothCurve(curve);
  const mid = curve.getByRole('button', { name: /^Point 2,/ });
  await mid.press('ArrowUp');
  await expect(mid).toHaveAccessibleName('Point 2, 0 Hz → 51%');
  await expect(ramp).toHaveCSS('background-image', colors);
  await closeDialog(curve);
  await extents.selectOption('fixed');
  await openCurve(group);
  await expect(center).toHaveCount(0);
  await expect(mid).toHaveAccessibleName(/Hz → 51%/);
  await closeDialog(curve);
  await extents.selectOption('all');
  await openCurve(group);
  await expect(mid).toHaveAccessibleName('Point 2, 0 Hz → 51%');
  await expect(center).toHaveValue('0');
  await closeDialog(curve);
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Mappings');
  const resultsTab = tabs.getByRole('tab', { name: 'Results' });
  await resultsTab.click();
  await expect(results).toBeVisible();
  await expect(time).toHaveValue(position);
  expect(await canvas!.evaluate(node => node.isConnected)).toBe(true);
  await resultsTab.press('ArrowRight');
  await expect(group.getByRole('button', { name: 'Curve: Smooth', exact: true })).toBeVisible();
  await closeMappings(page);
  await expect(tabs).toBeHidden();
  await dockOpener(page).click();
  await expect(group).toBeVisible();
  await resultsTab.click();
  await expect(results).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an elevation mapped by what a run recorded spans the whole run, or the time shown', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  await runCase(page);
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  const time = page.getByRole('region', { name: 'Results', exact: true }).getByRole('slider', { name: 'Simulation time' });
  await expect(time).toBeVisible();
  const elevation = await mappingMenu(page, 'Bus', 'Elevation');
  await elevation.getByRole('group', { name: 'Monitor' }).getByRole('menuitemradio', { name: 'Vm', exact: true }).click();
  const panel = await editMapping(page, 'Bus', 'Elevation');
  await expect(panel.getByRole('combobox', { name: 'Extents' })).toHaveValue('all');
  const height = await openCurve(panel);
  await expect(height.locator('.xtick')).toHaveText(['0.7', '0.9', '1.1']);
  const maximum = height.getByRole('button', { name: /^Point 2,/ });
  await expect(maximum).toHaveAccessibleName(/^Point 2, 1\.1[^%]* → 2$/);
  await maximum.press('ArrowDown');
  await expect(maximum).toHaveAccessibleName(/^Point 2, 1\.1[^%]* → 1\.98$/);
  await closeDialog(height);
  await panel.getByRole('combobox', { name: 'Extents' }).selectOption('shown');
  for (const [key, ticks] of [['Home', ['1', '1.05', '1.1']], ['End', ['0.7', '0.75', '0.8']]] as const) {
    await tabs.getByRole('tab', { name: 'Results' }).click();
    await time.press(key);
    await tabs.getByRole('tab', { name: 'Mappings' }).click();
    await openCurve(panel);
    await expect(height.locator('.xtick')).toHaveText([...ticks]);
    await closeDialog(height);
  }
  await closeMappings(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Bus frequency uses the case base in State and the plot with frequency deviation mapped on the network', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await completedRun(page);
  await openCase(page, { ...small, params: { ...small.params, freq_base: 50 } });
  await showTable(page, 'State');
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('button', { name: 'Show Derived Bus frequency', exact: true }).click();
  await page.keyboard.press('Escape');
  const header = page.getByRole('button', { name: 'Sort by Derived Bus frequency', exact: true });
  await header.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Calculation details' }).click();
  const details = page.getByRole('dialog', { name: 'Bus frequency' });
  await expect(details).toContainText('50 Hz');
  await expect(details).toContainText('τ = 20 ms');
  await details.getByRole('button', { name: 'Close', exact: true }).click();
  const busColor = await mappingMenu(page, 'Bus', 'Color');
  await expect(busColor.getByRole('group', { name: 'Derived' }).getByRole('menuitemradio')).toHaveText(['Bus frequency (Hz)', 'Frequency deviation (Hz)']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await runCase(page);
  const dock = page.getByRole('region', { name: 'Results', exact: true });
  const title = dock.getByRole('button', { name: /^Plot Y: / });
  const values = await plotMenu(page, 'X');
  await values.getByRole('menuitem', { name: 'Derived', exact: true }).click();
  await expect(values.getByRole('menuitemradio', { name: /^Bus frequency\b/ })).toHaveAttribute('title', /^f₀ \+ /);
  await expect(values.getByRole('menuitemradio', { name: /^Frequency deviation\b/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await plotSignal(page, 'Y', 'Bus frequency', 'Derived');
  await expect(title).toHaveAccessibleName('Plot Y: Bus frequency (Hz)');
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await page.getByRole('tab', { name: 'Results' }).click();
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await showTable(page, 'State');
  await expect(page.getByRole('row').filter({ hasText: 'North' })).toContainText('49.9523');
  await openDock(page, 'Results');
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  // During a rerun the chart keeps its axes and clears only the previous run's samples.
  const canvas = await dock.locator('canvas').elementHandle();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route(runs, async route => { await waiting; await route.fallback(); }, { times: 1 });
  try {
    const started = page.waitForRequest(runs);
    await runCase(page);
    await started;
    await expect(dock.locator('canvas')).toBeVisible();
    expect(await canvas.evaluate(node => node.isConnected)).toBe(true);
    await expect(dock.locator('.plot-canvas')).toHaveText('');
    await expect(dock.locator('.earlier')).toHaveCount(0);
  } finally { release(); }
  await expect(title).toBeEnabled();
  expect(await canvas.evaluate(node => node.isConnected)).toBe(true);
  await expect(title).toHaveAccessibleName('Plot Y: Bus frequency (Hz)');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await mappingMenu(page, 'Bus', 'Color');
  await expect(busColor.getByRole('menuitemradio', { name: 'Frequency deviation (Hz)' })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await openFiles(page, json('example.case.msgpack', small));
  await showTable(page, 'State');
  await expect(header).toHaveCount(0);
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show Derived Bus frequency', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows partial class selections and estimated memory for sparse monitors in a solver file', async ({ page }) => {
  const run = await completedRun(page);
  const sparse = { tmax: 1, dt_monitor: 0.01, events: [], monitors: { Bus: { 1: ['Va', 'Vm'] } } };
  const panel = await openSolverFile(page, sparse);
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  const estimate = panel.getByLabel('Estimated memory needed');
  await expect(estimate).toHaveText('0.00242 MB');
  await runCase(page);
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]?.monitors).toEqual({ Bus: { '1': ['Va', 'Vm'] } });
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await openDock(page, 'Config');
  await panel.getByText('Bus', { exact: true }).click();
  const vm = panel.getByRole('button', { name: /^Vm\b/ });
  await expect(vm).toHaveAttribute('aria-pressed', 'mixed');
  await vm.click();
  await expect(estimate).toHaveText('0.00323 MB');
  await expect(vm).toHaveAttribute('aria-pressed', 'true');
});
