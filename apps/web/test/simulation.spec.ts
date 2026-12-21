import { testInfo, testDigest } from '../../../packages/solver/test/solver.js';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import fixture from '../../../library/cases/IEEE39/IEEE39.case.json' with { type: 'json' };
import { small, completedRun, runningRun, pageReply } from './fixtures/completed-run.js';
import { addCurvePoint, smoothCurve, caseCommand, downloadSolver, inputMenu, json, mappingMenu, mappingPicker, openFiles, closeMappings, editMapping, openMappings, showSection, showTable, traceAxisMenu } from './app.js';

async function openCase(page: Page, value: unknown = fixture) {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', value));
  await page.getByRole('button', { name: 'Model', exact: true }).click();
}
async function options(page: Page, name: string) {
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
  await page.getByRole('menu', { name: 'Downloads', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}

async function contextMenu(cell: Locator) {
  await cell.click();
  await cell.press('Shift+F10');
}
/** Colors the buses by `signal`, from the network's Mappings. */
async function mapBusColor(page: Page, group: 'Monitor' | 'Derived', signal: string) {
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: group, exact: true }).getByRole('menuitemradio', { name: signal, exact: true }).click();
}


for (const name of ['gridkit', 'gridkit-wasm', 'local']) {
  test(`About identifies the solver image for ${name}`, async ({ page }) => {
    const image = `ghcr.io/birchfieldresearchgroup/${name}:develop`;
    const engine = { GridKit: 'develop @ 1234567', Build: testDigest, SUNDIALS: '7.9.0', ...name !== 'local' && { Image: image } };
    await page.route('**/api/solvers/gridkit/', route => route.fulfill({
      json: { ...testInfo, engine }, headers: { 'Solver-Manifest': testDigest },
    }));
    await openCase(page, small);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await showSection(dialog, 'About');
    await expect(dialog.getByText('7.9.0', { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(testDigest);
    await expect(dialog).not.toContainText(engine.GridKit);
    const link = dialog.getByRole('link');
    if (name === 'local') await expect(link).toHaveCount(0);
    else {
      await expect(link).toHaveText(`${name}:develop`);
      await expect(link).toHaveAttribute('title', image);
      await expect(link).toHaveAttribute('href', `https://github.com/orgs/birchfieldresearchgroup/packages/container/package/${name}`);
    }
  });
}

test('Export draws the network from Model, State and Solver without changing pages', async ({ page }) => {
  await completedRun(page);
  await openCase(page, small);
  const trigger = page.getByRole('button', { name: 'Export', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  for (const name of ['Model', 'State', 'Solver'] as const) {
    const current = page.getByRole('button', { name: name === 'State' ? 'Model' : name, exact: true });
    if (name === 'Solver') await current.click();
    else await showTable(page, name);
    if (name === 'Solver') {
      await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    }
    await trigger.click();
    await expect(dialog.getByRole('img', { name: 'The picture as it will be saved' })).toBeVisible({ timeout: 15000 });
    await expect(dialog.locator('.summary')).toHaveText(/^[1-9]\d* × [1-9]\d* px$/);
    if (name === 'Solver') {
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
      } else await expect(dialog.getByRole('tabpanel')).toContainText('This browser cannot encode video.');
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(trigger).toBeFocused();
    await expect(page.getByLabel('Network view', { exact: true })).toBeHidden();
  }
});

test('Solver edits the next recording while the plot lists only the current run', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  const panel = page.getByRole('region', { name: 'Monitors', exact: true });
  const summary = (name: string) => panel.locator('summary').filter({ has: page.getByText(name, { exact: true }) });
  const bus = summary('Bus'), branch = summary('Branch'), derived = summary('Derived');
  const toggle = (name: string) => panel.getByRole('button', { name: new RegExp('^' + name + '\\b') });
  const picker = page.getByRole('button', { name: /^Plot signal/ });
  const plot = page.getByRole('menu', { name: 'Plot signal', exact: true });
  const show = (name: string) => plot.getByRole('menuitemradio', { name: new RegExp('^' + name + '\\b') });

  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('button')).toHaveCount(0);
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
  await start.click();
  await expect(picker).toHaveAccessibleName('Plot signal: Vm');

  await toggle('Va').click();
  await toggle('Vr').click();
  await expect(toggle('Vr')).toHaveAttribute('aria-pressed', 'true');
  await expect(bus).toContainText('2 / 4');
  await branch.click();
  await toggle('p1').click();
  await expect(branch).toContainText('1 /');
  await bus.click();
  await expect(toggle('Vr')).toHaveCount(0);
  await expect(bus).toContainText('Vr, Vm');

  await picker.click();
  await expect(plot.getByRole('menuitem', { name: 'Branch' })).toHaveCount(0);
  await plot.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect(show('Vm')).toBeChecked();
  await expect(show('Vr')).toHaveCount(0);
  await expect(plot.getByRole('menuitemcheckbox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await plot.getByRole('menuitem', { name: 'Derived' }).click();
  await show('Bus frequency').click();
  await expect(picker).toHaveAccessibleName('Plot signal: Bus frequency (Hz)');
  expect(run.submitted()).toBe(1);
  const selection = { Bus: { '*': ['Vm', 'Vr'] }, Branch: { '*': ['p1'] } };
  expect((await downloadSolver(page)).monitored_variables).toEqual(selection);

  await start.click();
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]!.monitored_variables).toEqual(selection);
  await expect(picker).toHaveAccessibleName('Plot signal: Vm');
  await picker.click();
  await expect(plot.getByRole('menuitem', { name: 'Derived' })).toHaveCount(0);
  await plot.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect(show('Va')).toHaveCount(0);
  await expect(show('Vr')).toBeVisible();
  await page.keyboard.press('Escape');
  await plot.getByRole('menuitem', { name: 'Branch' }).click();
  await show('p1').click();
  await expect(picker).toHaveAccessibleName(/p1/);
  await expect(picker).toBeFocused();
});

test('a shared signal plots only the chosen class and keeps it on rerun', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, { ...small, devices: [
    ...small.devices,
    { class: 'Genrou', id: 'round', ports: { bus: 1 }, params: {} },
    { class: 'Gensal', id: 'salient', ports: { bus: 2 }, params: {} },
  ] });
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  const picker = page.getByRole('button', { name: /^Plot signal/ });
  const menu = page.getByRole('menu', { name: 'Plot signal', exact: true });
  const show = menu.getByRole('menuitemradio', { name: /^omega\b/ });
  await start.click();
  for (const model of ['Genrou', 'Gensal']) {
    await picker.click();
    await menu.getByRole('menuitem', { name: model, exact: true }).click();
    await expect(show).not.toBeChecked();
    await show.click();
    await expect(picker).toHaveAccessibleName('Plot signal: ' + model + ' omega');
  }
  await start.click();
  await expect.poll(run.submitted).toBe(2);
  await expect(picker).toHaveAccessibleName('Plot signal: Gensal omega');
  await picker.click();
  await menu.getByRole('menuitem', { name: 'Gensal', exact: true }).click();
  await expect(show).toBeChecked();
});

test('invalid monitor settings disable signal toggles without hiding the recording', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  const picker = page.getByRole('button', { name: /^Plot signal/ });
  await start.click();
  await expect(picker).toHaveAccessibleName('Plot signal: Vm');
  const invalid = { tmax: 1, events: [], monitored_variables: { Bus: { '*': 'Vm' } } };
  const importer = page.locator('input[aria-label="Import solver file"]');
  await importer.setInputFiles(json('invalid.solver.json', invalid));
  await expect(start).toBeDisabled();
  const panel = page.getByRole('region', { name: 'Monitors' });
  await expect(panel.getByRole('alert')).toContainText('Invalid monitors');
  await panel.getByText('Bus', { exact: true }).click();
  const vm = panel.getByRole('button', { name: /^Vm\b/ });
  await expect(vm).toBeDisabled();
  await picker.click();
  const menu = page.getByRole('menu', { name: 'Plot signal', exact: true });
  await menu.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(0);
  await menu.getByRole('menuitemradio', { name: /^Va\b/ }).click();
  await expect(picker).toHaveAccessibleName('Plot signal: Va');
  expect(await downloadSolver(page)).toEqual(invalid);
  await importer.setInputFiles(json('corrected.solver.json', { ...invalid, monitored_variables: { Bus: { '*': ['Vm'] } } }));
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(start).toBeEnabled();
  await expect(vm).toBeEnabled();
  expect(run.submitted()).toBe(1);
});

test('reopens results after a storage error without submitting another study', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.evaluate(async () => {
    const getDirectory = StorageManager.prototype.getDirectory;
    StorageManager.prototype.getDirectory = async function () {
      StorageManager.prototype.getDirectory = getDirectory;
      throw new DOMException('Storage is temporarily unavailable.', 'QuotaExceededError');
    };
  });
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  const dock = page.getByRole('region', { name: 'Simulation', exact: true });
  await expect(page.getByRole('alert').filter({ hasText: 'Storage is temporarily unavailable.' })).toBeVisible();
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
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const form = page.getByRole('region', { name: 'Solver', exact: true });
  await expect(form.getByRole('heading')).toHaveText(['Events', 'Integration', 'Monitors']);
  const integration = form.getByRole('region', { name: 'Integration' });
  const monitors = form.getByRole('region', { name: 'Monitors' });
  const duration = integration.getByRole('spinbutton').first();
  await expect(duration).toHaveAccessibleName('Duration');
  await duration.fill('12');
  const interval = monitors.getByRole('spinbutton', { name: 'Output interval' });
  await expect(interval).toHaveValue('0.01');
  await expect(monitors.getByLabel('Estimated output size')).toContainText('1,201 samples');
  const tolerance = page.getByLabel('Relative tolerance', { exact: true });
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
  await page.getByRole('button', { name: 'Model', exact: true }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('12');
  await expect(form.locator('textarea')).toHaveCount(0);
  await page.getByLabel('Duration', { exact: true }).fill('15');
  const settings = await downloadSolver(page);
  expect(settings).toEqual({ system_model_file: 'example.case.msgpack', output_file: 'example.results.csv', output_format: 'csv', tmax: 15, dt_monitor: 0.01, rel_tol: 1e-7, abs_tol: 1e-5, dt_fixed: 0.005,
    max_steps: 0, max_order: 2, consistent_ic_type: 'ya_ydp', events: [expect.objectContaining({ time: 3, type: 'fault_on' }), expect.objectContaining({ time: 4, type: 'fault_off' })] });
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toEqual({ ...settings, system_model_file: expect.any(String), monitored_variables: expect.objectContaining({ Bus: { '*': ['Va', 'Vm'] } }) });
  const importer = page.locator('input[aria-label="Import solver file"]');
  await importer.setInputFiles(json('missing.solver.json', { tmax: 1 }));
  await expect(form.getByRole('alert')).toContainText('Use [] for no events');
  await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeDisabled();
  const imported = { tmax: 7, dt_monitor: 0.01, max_steps: 0, monitored_variables: { Bus: { '*': ['Va', 'Vm', 'Vr'] } }, future: { nested: [null, false] },
    events: [{ type: 'fault_off', bus: 1, time: 1, extra: { value: 0 } }, { type: 'future', time: 3, args: [1, 2] }] };
  await importer.setInputFiles(json('settings.json', imported));
  await expect(tolerance).toHaveAttribute('placeholder', 'Unspecified');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('7');
  await interval.fill('0.02');
  await expect(monitors.getByLabel('Estimated output size')).toContainText('351 samples');
  const changed = { ...imported, dt_monitor: 0.02 };
  expect(await downloadSolver(page)).toEqual(changed);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]).toEqual({ ...changed, system_model_file: run.taken[0]!.system_model_file });
  expect(run.sent()).toBe(1);
  const eventTime = page.getByLabel('Event 1 time (s)', { exact: true });
  await eventTime.fill('');
  expect((await downloadSolver(page)).events[0]).not.toHaveProperty('time');
  await eventTime.fill('2');
  expect((await downloadSolver(page)).events).toEqual([
    { ...imported.events[0], time: 2 }, imported.events[1],
  ]);
  await page.getByRole('button', { name: 'Remove event 2' }).click();
  expect((await downloadSolver(page)).events).toHaveLength(1);
  await page.getByRole('button', { name: 'Reset solver settings' }).click();
  expect(await downloadSolver(page)).toEqual(imported);
  expect(prompts).toEqual([]);
  expect(errors).toEqual([]);
});

test('context simulations use current settings without confirmations, preserve the running snapshot, and send the case once', async ({ page }) => {
  const { taken: studies, submitted, sent } = await completedRun(page), prompts: string[] = [];
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  const priorEvent = { type: 'custom', time: 0.5, payload: [false, 0] };
  const portable = { tmax: 10, dt_monitor: 0.01, system_model_file: './example.case.msgpack', aux_file: './aux.json',
    output_file: 'named.csv', output_format: 'csv', future: { known: false, values: [0, 1] }, events: [priorEvent] };
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small), json('aux.json', { value: 0 }), json('test.solver.json', portable));
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByLabel('Duration', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Model', exact: true }).click();
  await contextMenu(page.getByRole('gridcell', { name: 'North', exact: true }));
  await page.getByRole('menuitem', { name: 'Simulate fault', exact: true }).click();
  await expect.poll(submitted).toBe(1);
  // The fault runs alone, in place of the event the solver file scheduled.
  expect(studies[0]).toMatchObject({ tmax: 4, future: portable.future, aux_file: expect.stringMatching(/^[a-f0-9]+\.json$/),
    events: [expect.objectContaining({ type: 'fault_on' }), expect.objectContaining({ type: 'fault_off' })] });
  expect(studies[0]).not.toHaveProperty('rel_tol');
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await page.getByLabel('Duration', { exact: true }).fill('5');
  expect(studies[0]).toMatchObject({ tmax: 4 });
  await expect(page.getByRole('status').filter({ hasText: 'Results from case initialization with earlier solver settings.' })).toBeVisible();
  const submittedFile = page.waitForEvent('download');
  await options(page, "Download run's solver file");
  const saved = await submittedFile;
  expect(saved.suggestedFilename()).toBe('example.solver.json');
  const original = await readFile((await saved.path())!);
  expect(JSON.parse(original.toString())).toMatchObject({ ...portable, tmax: 4, events: studies[0]!.events });
  // What the run made downloads beside what it was given.
  const log = page.waitForEvent('download');
  await options(page, 'Download log');
  expect((await log).suggestedFilename()).toBe('example.run.log');
  const editorFile = page.waitForEvent('download');
  await options(page, 'Download solver file');
  const edited = await readFile((await (await editorFile).path())!);
  expect(JSON.parse(edited.toString())).toMatchObject({ ...portable, tmax: 5, events: studies[0]!.events });
  const importer = page.locator('input[type="file"][aria-label="Import solver file"]');
  await importer.setInputFiles({ name: saved.suggestedFilename(), mimeType: 'application/json', buffer: original });
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await expect(page.getByRole('status').filter({ hasText: 'earlier solver settings' })).toHaveCount(0);
  const submittedStudy = JSON.parse(original.toString());
  await importer.setInputFiles(json('reordered.solver.json', { ...submittedStudy, future: { values: [0, 1], known: false } }));
  await expect(page.getByRole('status').filter({ hasText: 'earlier solver settings' })).toHaveCount(0);
  await importer.setInputFiles(json('edited.solver.json', { ...submittedStudy, future: { known: true, values: [0, 1] } }));
  await expect(page.getByRole('status').filter({ hasText: 'earlier solver settings' })).toBeVisible();
  await importer.setInputFiles({ name: saved.suggestedFilename(), mimeType: 'application/json', buffer: edited });
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('5');
  await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(submitted).toBe(2);
  expect(studies[1]).toMatchObject({ tmax: 5 });
  // The case and its auxiliary input are each sent once across both runs.
  expect(studies[1]!.system_model_file).toBe(studies[0]!.system_model_file);
  expect(sent()).toBe(2);
  expect(prompts).toEqual([]);
});

test('a file drop cannot replace a running case or apply part of a mixed selection', async ({ page }) => {
  const { submitted, finish, cancellations } = await runningRun(page);
  try {
    await openCase(page, small);
    await page.getByRole('button', { name: 'Solver', exact: true }).click();
    await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
    await expect.poll(submitted).toBe(1);
    const before = await downloadSolver(page);
    const prevented = await page.evaluate(model => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['{}'], 'Next.state.msgpack'));
      dataTransfer.items.add(new File([JSON.stringify(model)], 'Next.case.msgpack'));
      return !window.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }, { ...small, header: { ...small.header, case_name: 'Next' } });
    expect(prevented).toBe(true);
    expect(await downloadSolver(page)).toEqual(before);
    await expect(page.getByRole('button', { name: 'Stop simulation' })).toBeEnabled();
    await expect(page.getByRole('alert')).toContainText('Choose compiled .state.msgpack or .partition.msgpack files.');
    expect(cancellations()).toBe(0);
    await caseCommand(page, 'Close case');
    await expect.poll(cancellations).toBe(1);
    await openFiles(page, json('Next.case.msgpack', { ...small, header: { ...small.header, case_name: 'Next' } }));
    await expect(page.getByRole('button', { name: 'Case menu, Next', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toHaveCount(0);
  } finally { finish('cancelled'); }
});

test('Run becomes Stop at a fixed width and cancels the run', async ({ page }) => {
  const { submitted, cancellations, finish } = await runningRun(page);
  // Keep the solver pane at the same width when results open.
  await page.addInitScript(() => localStorage.setItem('gridkit.preferences', JSON.stringify({ dockSide: 'bottom' })));
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const run = page.getByRole('button', { name: 'Run simulation', exact: true });
  const duration = page.getByLabel('Duration', { exact: true });
  const more = page.getByRole('button', { name: 'Downloads', exact: true });
  await expect(run).toBeEnabled();
  const baseline = await Promise.all([run, duration, more].map(control => control.boundingBox()));
  await run.click();
  const stop = page.getByRole('button', { name: 'Stop simulation', exact: true });
  await expect(stop).toBeEnabled();
  expect(await Promise.all([stop, duration, more].map(control => control.boundingBox()))).toEqual(baseline);
  await expect(page.getByRole('region', { name: 'Simulation', exact: true }).getByRole('button', { name: 'Stop simulation', exact: true })).toHaveCount(0);
  await expect.poll(submitted).toBe(1);
  await stop.click();
  await expect.poll(cancellations).toBe(1);
  finish('cancelled');
  await expect(run).toBeEnabled();
  expect(await Promise.all([run, duration, more].map(control => control.boundingBox()))).toEqual(baseline);
});

test('closing a running case requests cancellation once even before terminal status arrives', async ({ page }) => {
  const { submitted, cancellations, finish } = await runningRun(page);
  try {
    await openCase(page, small);
    await page.getByRole('button', { name: 'Solver', exact: true }).click();
    await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
    await expect.poll(submitted).toBe(1);
    await caseCommand(page, 'Close case');
    await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
    await expect.poll(cancellations).toBe(1);
  } finally { finish('cancelled'); }
});

test('solver connection recovery retries from its notice and keeps Run in place', async ({ page }) => {
  let offline = true;
  await page.route('**/api/solvers/gridkit/', route => offline
    ? route.fulfill({ status: 503, json: { code: 'unavailable', message: 'Solver offline.' } })
    : route.fulfill({ json: testInfo, headers: { 'Solver-Manifest': testDigest } }));
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const notice = page.getByRole('region', { name: 'Notifications' });
  await expect(notice.getByRole('alert')).toContainText('Solver offline.');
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

test('a failed run offers its log, and a new run clears the failure even when started from the header', async ({ page }) => {
  await completedRun(page);
  let failed = false;
  await page.route('**/api/solvers/gridkit/runs/*?from=*', route => {
    if (failed) return route.fallback();
    failed = true;
    return route.fulfill(pageReply({ state: 'failed', error: { code: 'simulation', message: 'Test run failed.' } }));
  });
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Test run failed.');
  // The log comes after the failure; a run that recorded nothing closes once it has been offered.
  await expect(page.getByRole('alert').getByRole('link', { name: 'Download log', exact: true })).toHaveAttribute('href', /^blob:/);
  await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toBeVisible();
});

test('replacing a state with matching metadata sends its new bytes once', async ({ page }) => {
  const runs = await completedRun(page);
  await openCase(page, small);
  const picker = page.getByLabel('Open state files', { exact: true });
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  for (const [index, voltage] of ['1.00', '0.95', null].entries()) {
    if (voltage !== null) {
      await picker.evaluate((input: HTMLInputElement, bytes) => {
        const items = new DataTransfer();
        items.items.add(new File([Uint8Array.from(bytes)], 'example.state.msgpack', { lastModified: 1000 }));
        input.files = items.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, [...json('example.state.msgpack', { header: {}, buses: { 1: { Vr: Number(voltage), Vi: 0 } } }, small).buffer]);
    }
    const states = await inputMenu(page, 'State');
    await expect(states.getByRole('menuitemradio')).toHaveText(['None', 'Default State']);
    await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('Default State');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Solver', exact: true }).click();
    await start.click();
    await expect.poll(runs.submitted).toBe(index + 1);
  }
  expect(runs.sent()).toBe(3); // One case and both versions of its state.
  expect(runs.taken[1]!.state_file).not.toBe(runs.taken[0]!.state_file);
  expect(runs.taken[2]!.state_file).toBe(runs.taken[1]!.state_file);
});

test('State shows what the run recorded of the class shown at the time shown, in the order asked', async ({ page }) => {
  await completedRun(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toBeVisible();
  await showTable(page, 'State');
  const grid = page.getByRole('region', { name: 'State', exact: true }).getByRole('grid', { name: 'Bus', exact: true });
  const row = (name: string) => grid.getByRole('row').filter({ has: page.getByRole('gridcell', { name, exact: true }) });
  await expect(grid.getByRole('columnheader')).toHaveText(['ID', 'Name', 'Va', 'Vm']);
  // The run ends at 1 s, where each bus's Va and Vm have fallen by 0.3.
  await expect(row('North').getByRole('gridcell')).toHaveText(['1', 'North', '0.9', '0.7']);
  await expect(row('South').getByRole('gridcell')).toHaveText(['2', 'South', '1', '0.8']);
  const sort = grid.getByRole('button', { name: 'Sort by Monitor Vm', exact: true });
  await sort.click();
  await sort.click();
  await expect(grid.getByRole('row').nth(1)).toContainText('South');
});

test('starting a run and hiding the dock preserves playback, size and the mappings editor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const run = await completedRun(page);
  await openCase(page, small);
  const dock = await editMapping(page, 'Bus', 'Color');
  const handle = page.getByRole('separator', { name: 'Resize mappings width' });
  const width = Number(await handle.getAttribute('aria-valuenow')) + 40;
  await handle.press('Shift+ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await expect(dock.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  const results = page.getByRole('region', { name: 'Simulation', exact: true });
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
  await expect(dock.getByRole('button', { name: 'Back to mappings' })).toBeVisible();
  await tabs.getByRole('tab', { name: 'Results' }).click();
  await expect(slider).toHaveValue(time);
  expect(run.submitted()).toBe(1);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  const toggle = page.getByRole('button', { name: 'Results', exact: true });
  await toggle.click();
  await expect(tabs).toBeHidden();
  await toggle.click();
  await expect(slider).toHaveValue(time);
  await mappingsTab.click();
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await expect(dock.getByRole('button', { name: 'Back to mappings' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('separator', { name: 'Resize mappings height' })).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Mapping plot' })).toBeInViewport();
  expect(await dock.getByRole('region').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await closeMappings(page);
});

test('a mapping of a recordable output waits for a run and the recording supplies its values', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await showTable(page, 'State');
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('button', { name: 'Show Monitor Vr', exact: true }).click();
  await page.keyboard.press('Escape');
  // An output with no values yet, which the case does not monitor, reads grayed and can still be chosen.
  const monitor = async () => (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Monitor', exact: true });
  let outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio', { name: 'Vm', exact: true })).not.toHaveAttribute('data-muted');
  await expect(outputs.getByRole('menuitemradio', { name: 'Vr', exact: true })).toHaveAttribute('data-muted', 'true');
  await outputs.getByRole('menuitemradio', { name: 'Vr', exact: true }).click();
  expect(run.submitted()).toBe(0);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toBeVisible();
  await showTable(page, 'State');
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await expect.poll(async () => {
    const heads = await grid.getByRole('columnheader').allTextContents();
    const cells = await grid.getByRole('row').filter({ hasText: 'North' }).getByRole('gridcell').allTextContents();
    return cells[heads.findIndex(head => head.trim() === 'Vr')];
  }).toMatch(/^-?\d/);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await mapBusColor(page, 'Monitor', 'Vi');
  const picker = await mappingPicker(page, 'Bus');
  const pending = picker.getByTitle('Vi on next run', { exact: true });
  await expect(pending).toBeVisible();
  await expect(pending).toHaveAccessibleDescription('Vi on next run.');
  outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio', { name: 'Vr', exact: true })).not.toHaveAttribute('data-muted');
  await expect(outputs.getByRole('menuitemradio', { name: 'Vi', exact: true })).toHaveAttribute('data-muted', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Results' }).click();
  const results = page.getByRole('region', { name: 'Simulation', exact: true });
  const time = results.getByRole('slider', { name: 'Simulation time' });
  const position = await time.inputValue();
  const canvas = await results.locator('canvas').elementHandle();
  const extents = (await editMapping(page, 'Bus', 'Color')).getByRole('combobox', { name: 'Extents' });
  await expect(extents).toHaveValue('all');
  await expect(page.getByText('No samples', { exact: true })).toBeVisible();
  await closeMappings(page);
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await mappingPicker(page, 'Bus');
  await expect(pending).toHaveCount(0);
  await page.keyboard.press('Escape');
  const dock = await openMappings(page);
  await expect(dock.locator('.c-ramp')).toHaveCount(0);
  await expect(dock.getByText('Least', { exact: true })).toHaveCount(0);
  await dock.getByRole('group', { name: 'Bus', exact: true }).getByRole('button', { name: /^Color/ }).click();
  const group = dock.getByRole('region', { name: 'Bus color', exact: true });
  await expect(group.getByRole('checkbox')).toHaveCount(0);
  await expect(group.getByRole('radio')).toHaveCount(0);
  const ramp = group.locator('.c-ramp');
  const plot = group.getByRole('button', { name: 'Mapping plot' });
  const signal = group.getByRole('combobox', { name: 'Signal' });
  const chart = (await plot.boundingBox())!, bar = (await ramp.boundingBox())!;
  expect(bar.y).toBeCloseTo(chart.y, 0);
  expect(bar.height).toBeCloseTo(chart.height, 0);
  expect(bar.x + bar.width).toBeLessThan(chart.x);
  expect((await signal.boundingBox())!.y).toBeGreaterThan(chart.y + chart.height);
  const colors = await ramp.evaluate(node => getComputedStyle(node).backgroundImage);
  expect(colors).toMatch(/to top|0deg/);
  await expect(extents).toHaveValue('all');
  const center = group.getByRole('spinbutton', { name: 'Center' });
  await expect(center).toHaveValue('0');
  await extents.selectOption('shown');
  await addCurvePoint(group);
  await smoothCurve(group);
  const mid = group.getByRole('button', { name: /^Point 2,/ });
  await mid.press('ArrowUp');
  await expect(mid).toHaveAccessibleName('Point 2, 0 Hz → 51%');
  await expect(ramp).toHaveCSS('background-image', colors);
  await extents.selectOption('fixed');
  await expect(center).toHaveCount(0);
  await expect(mid).toHaveAccessibleName(/Hz → 51%/);
  await extents.selectOption('all');
  await expect(mid).toHaveAccessibleName('Point 2, 0 Hz → 51%');
  await expect(center).toHaveValue('0');
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Mappings');
  const resultsTab = tabs.getByRole('tab', { name: 'Results' });
  await resultsTab.click();
  await expect(results).toBeVisible();
  await expect(time).toHaveValue(position);
  expect(await canvas!.evaluate(node => node.isConnected)).toBe(true);
  await resultsTab.press('ArrowRight');
  await expect(mid).toHaveAccessibleName('Point 2, 0 Hz → 51%');
  await closeMappings(page);
  await expect(tabs).toBeHidden();
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  await expect(results).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  const elevation = await mappingMenu(page, 'Bus', 'Elevation');
  await elevation.getByRole('group', { name: 'Monitor' }).getByRole('menuitemradio', { name: 'Vm', exact: true }).click();
  const panel = await editMapping(page, 'Bus', 'Elevation');
  await expect(panel.getByRole('combobox', { name: 'Extents' })).toHaveValue('all');
  await expect(panel.locator('.xtick')).toHaveText(['0.7', '0.9', '1.1']);
  const maximum = panel.getByRole('button', { name: /^Point 2,/ });
  await expect(maximum).toHaveAccessibleName(/^Point 2, 1\.1[^%]* → 2$/);
  await maximum.press('ArrowDown');
  await expect(maximum).toHaveAccessibleName(/^Point 2, 1\.1[^%]* → 1\.97$/);
  await panel.getByRole('button', { name: 'Reset mapping', exact: true }).click();
  await expect(maximum).toHaveAccessibleName(/^Point 2, 1\.1[^%]* → 2$/);
  await panel.getByRole('combobox', { name: 'Extents' }).selectOption('shown');
  for (const [key, ticks] of [['Home', ['1', '1.05', '1.1']], ['End', ['0.7', '0.75', '0.8']]] as const) {
    await resultsTab.click();
    await time.press(key);
    await tabs.getByRole('tab', { name: 'Mappings' }).click();
    await expect(panel.locator('.xtick')).toHaveText([...ticks]);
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
  await expect(busColor.getByRole('group', { name: 'Derived' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  const dock = page.getByRole('region', { name: 'Simulation', exact: true });
  const title = dock.getByRole('button', { name: /^Plot signal:/ });
  await title.click();
  const signals = dock.getByRole('menu', { name: 'Plot signal', exact: true });
  await expect(signals.getByRole('menuitem', { name: 'Derived' })).toBeVisible();
  await page.keyboard.press('Escape');
  const values = await traceAxisMenu(page);
  const derived = values.getByRole('group', { name: 'Derived', exact: true });
  await expect(derived).toBeVisible();
  const frequency = derived.getByRole('menuitemradio', { name: 'Bus frequency (Hz)', exact: true });
  await expect(frequency).toHaveAttribute('title', 'Bus frequency');
  await expect(derived.getByRole('menuitemradio', { name: 'Frequency deviation (Hz)', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const mappings = dock.getByRole('dialog', { name: 'Trace mappings' });
  await expect(mappings.locator('.c-action__label')).toHaveText(['Y', 'X', 'Color']);
  await page.keyboard.press('Escape');
  await title.click();
  await signals.getByRole('menuitem', { name: 'Derived' }).click();
  await signals.getByRole('menuitemradio', { name: 'Bus frequency' }).click();
  await expect(title).toHaveAccessibleName('Plot signal: Bus frequency (Hz)');
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await page.getByRole('tab', { name: 'Results' }).click();
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await showTable(page, 'State');
  await expect(page.getByRole('row').filter({ hasText: 'North' })).toContainText('49.9523');
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  // During a rerun the chart keeps its axes and clears only the previous run's samples.
  const canvas = await dock.locator('canvas').elementHandle();
  const rows = '**/api/solvers/gridkit/runs/*?from=*';
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route(rows, async route => { await waiting; await route.fallback(); }, { times: 1 });
  try {
    const reading = page.waitForRequest(rows);
    await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
    await reading;
    await expect(dock.locator('canvas')).toBeVisible();
    expect(await canvas.evaluate(node => node.isConnected)).toBe(true);
    await expect(dock.locator('.plot-canvas')).toHaveText('');
    await expect(dock.locator('.dock-toolbar .run-source')).toHaveCount(0);
  } finally { release(); }
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(title).toBeEnabled();
  expect(await canvas.evaluate(node => node.isConnected)).toBe(true);
  await expect(title).toHaveAccessibleName('Plot signal: Bus frequency (Hz)');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('button', { name: 'Mappings', exact: true })).toBeEnabled();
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

test('shows partial class selections and raw size for sparse monitors in a solver file', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Monitors', exact: true });
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  const sparse = { tmax: 1, dt_monitor: 0.01, events: [], monitored_variables: { Bus: { 1: ['Va', 'Vm'] } } };
  await page.locator('input[aria-label="Import solver file"]').setInputFiles(json('sparse.solver.json', sparse));
  const estimate = panel.getByLabel('Estimated output size');
  await expect(estimate).toContainText('2 signals');
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]?.monitored_variables).toEqual({ Bus: { '1': ['Va', 'Vm'] } });
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await panel.getByText('Bus', { exact: true }).click();
  const vm = panel.getByRole('button', { name: /^Vm\b/ });
  await expect(vm).toHaveAttribute('aria-pressed', 'mixed');
  await vm.click();
  await expect(estimate).not.toContainText('2 signals');
  await expect(vm).toHaveAttribute('aria-pressed', 'true');
});
