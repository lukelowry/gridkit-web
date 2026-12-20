import { testInfo, testDigest } from '../../../packages/solver/test/solver.js';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import fixture from '../../../library/cases/IEEE39/IEEE39.case.json' with { type: 'json' };
import { small, completedRun, runningRun, pageReply } from './fixtures/completed-run.js';
import { caseCommand, inputMenu, json, mappingMenu, openFiles, scalePanel, traceAxisMenu } from './app.js';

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
  await page.keyboard.press('Escape');
}


test('the plot menu queues by class and only offers Show for recorded signals', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  await start.click();
  const picker = page.getByRole('button', { name: /^Plot signal/ });
  await picker.click();
  const classes = page.getByRole('menu', { name: 'Plot signal', exact: true });
  const bus = classes.getByRole('menuitem', { name: 'Bus', exact: true });
  const branch = classes.getByRole('menuitem', { name: 'Branch', exact: true });
  const derived = classes.getByRole('menuitem', { name: 'Derived', exact: true });
  const queue = (name: string) => classes.getByRole('menuitemcheckbox', { name: 'Queue ' + name, exact: true });
  const dequeue = (name: string) => classes.getByRole('menuitemcheckbox', { name: 'Dequeue ' + name, exact: true });
  const show = (name: string) => classes.getByRole('menuitemradio', { name: 'Show ' + name, exact: true });
  await expect(classes.locator('.c-options__label')).toHaveCount(0);
  await expect(bus.locator('small')).toHaveText('2');
  await expect(branch.locator('small')).toHaveText('0');
  await expect(derived.locator('small')).toHaveText('2');
  await bus.click();
  await expect(show('Vm')).toBeChecked();
  await expect(show('Vr')).toHaveCount(0);
  await dequeue('Vm').click();
  await expect(show('Vm')).toBeChecked();
  await expect(queue('Vm')).not.toBeChecked();
  await dequeue('Va').click();
  await expect(bus.locator('small')).toHaveText('0');
  await expect(derived.locator('small')).toHaveText('0');
  await expect(start).toBeDisabled();
  await page.keyboard.press('Escape');
  await derived.click();
  await expect(show('Bus frequency')).toBeVisible();
  await expect(queue('Bus frequency')).toHaveAttribute('title', 'Queue Va and both frequency signals');
  await queue('Bus frequency').click();
  await expect(dequeue('Frequency deviation')).toBeChecked();
  await expect(bus.locator('small')).toHaveText('1');
  await expect(start).toBeEnabled();
  await dequeue('Frequency deviation').click();
  await page.keyboard.press('Escape');
  await bus.click();
  await queue('Vm').click();
  await queue('Vr').click();
  await expect(dequeue('Vr')).toBeChecked();
  await expect(show('Vr')).toHaveCount(0);
  await expect(bus.locator('small')).toHaveText('2');
  await page.keyboard.press('Escape');
  await branch.click();
  await queue('p1').click();
  await expect(branch.locator('small')).toHaveText('1');
  await expect(show('p1')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(run.submitted()).toBe(1);
  const selection = { Bus: { '*': ['Vm', 'Vr'] }, Branch: { '*': ['p1'] } };
  const editor = page.getByLabel('Solver JSON', { exact: true });
  if (!await editor.isVisible()) await page.getByRole('button', { name: 'JSON', exact: true }).click();
  expect(JSON.parse(await editor.inputValue()).monitored_variables).toEqual(selection);
  await start.click();
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]!.monitored_variables).toEqual(selection);
  await picker.click();
  await derived.click();
  await expect(show('Bus frequency')).toHaveCount(0);
  await expect(queue('Bus frequency')).toBeVisible();
  await page.keyboard.press('Escape');
  await branch.click();
  await expect(dequeue('p1')).toBeChecked();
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
  const show = menu.getByRole('menuitemradio', { name: 'Show omega', exact: true });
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

test('invalid monitor settings block queue edits without hiding the recording', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const start = page.getByRole('button', { name: 'Run simulation', exact: true });
  const picker = page.getByRole('button', { name: /^Plot signal/ });
  await start.click();
  await expect(picker).toHaveAccessibleName('Plot signal: Vm');
  const editor = page.getByLabel('Solver JSON', { exact: true });
  if (!await editor.isVisible()) await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const original = await editor.inputValue();
  const invalid = { ...JSON.parse(original), monitored_variables: { Bus: { '*': 'Vm' } } };
  await editor.fill(JSON.stringify(invalid));
  await expect(start).toBeDisabled();
  await picker.click();
  const menu = page.getByRole('menu', { name: 'Plot signal', exact: true });
  await menu.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Queue Va' })).toBeDisabled();
  await menu.getByRole('menuitemradio', { name: 'Show Va' }).click();
  await expect(picker).toHaveAccessibleName('Plot signal: Va');
  expect(JSON.parse(await editor.inputValue())).toEqual(invalid);
  await editor.fill(original);
  await expect(start).toBeEnabled();
  await picker.click();
  await menu.getByRole('menuitem', { name: 'Bus', exact: true }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Dequeue Va' })).toBeEnabled();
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

test('solver fields and JSON take effect immediately, persist across navigation and export unchanged case data', async ({ page }) => {
  const run = await completedRun(page);
  const errors: string[] = [], prompts: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const form = page.getByRole('region', { name: 'Solver', exact: true });
  await page.getByLabel('Duration', { exact: true }).fill('12');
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
  const editor = page.getByLabel('Solver JSON', { exact: true });
  async function showEditor() {
    if (!await editor.isVisible()) await form.getByRole('button', { name: 'JSON', exact: true }).click();
  }
  await showEditor();
  const current = JSON.parse(await editor.inputValue());
  await editor.fill(JSON.stringify({ ...current, tmax: 15 }));
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('15');
  const download = page.waitForEvent('download');
  await options(page, 'Download solver file');
  const saved = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  const settings = JSON.parse(await editor.inputValue());
  expect(settings).toEqual({ system_model_file: 'example.case.msgpack', output_file: 'example.results.csv', output_format: 'csv', tmax: 15, dt_monitor: 0.01, rel_tol: 1e-7, abs_tol: 1e-5, dt_fixed: 0.005,
    max_steps: 0, max_order: 2, consistent_ic_type: 'ya_ydp', events: current.events });
  expect(saved).toEqual(settings);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toEqual({ ...settings, system_model_file: expect.any(String), monitored_variables: expect.objectContaining({ Bus: { '*': ['Va', 'Vm'] } }) });
  expect(saved.events[0]).toMatchObject({ time: 3, type: 'fault_on' });
  // Opening results on the right can switch the solver to its narrow layout.
  await showEditor();
  await editor.fill('{"tmax":1}');
  await expect(editor).toHaveAccessibleDescription(/Use \[\] for no events/);
  await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeDisabled();
  await editor.fill('{ invalid');
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('alert')).toContainText('Enter valid JSON');
  await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeDisabled();
  await editor.fill(JSON.stringify(saved));
  await expect(editor).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: /Apply JSON|Discard JSON/ })).toHaveCount(0);
  const imported = { tmax: 7, dt_monitor: 0.01, max_steps: 0, monitored_variables: { Bus: { '*': ['Va', 'Vm', 'Vr'] } }, future: { nested: [null, false] },
    events: [{ type: 'fault_off', bus: 1, time: 1, extra: { value: 0 } }, { type: 'future', time: 3, args: [1, 2] }] };
  await page.locator('input[type="file"][aria-label="Import solver file"]').setInputFiles(json('settings.json', imported));
  await expect(tolerance).toHaveAttribute('placeholder', 'Unspecified');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('7');
  await page.getByLabel('Output interval', { exact: true }).fill('0.02');
  const changed = { ...imported, dt_monitor: 0.02 };
  await expect.poll(async () => JSON.parse(await editor.inputValue())).toEqual(changed);
  const exported = page.waitForEvent('download');
  await options(page, 'Download solver file');
  expect(JSON.parse(await readFile((await (await exported).path())!, 'utf8'))).toEqual(changed);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(2);
  expect(run.taken[1]).toEqual({ ...changed, system_model_file: run.taken[0]!.system_model_file });
  expect(run.sent()).toBe(1);
  const eventTime = page.getByLabel('Event 1 time (s)', { exact: true });
  await eventTime.fill('');
  await expect.poll(async () => 'time' in JSON.parse(await editor.inputValue()).events[0]).toBe(false);
  await eventTime.fill('2');
  await expect.poll(async () => JSON.parse(await editor.inputValue()).events).toEqual([
    { ...imported.events[0], time: 2 }, imported.events[1],
  ]);
  await page.getByRole('button', { name: 'Reset solver settings' }).click();
  await expect.poll(async () => JSON.parse(await editor.inputValue())).toEqual(imported);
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
    const editor = page.getByLabel('Solver JSON', { exact: true });
    const before = await editor.inputValue();
    const prevented = await page.evaluate(model => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['{}'], 'Next.state.msgpack'));
      dataTransfer.items.add(new File([JSON.stringify(model)], 'Next.case.msgpack'));
      return !window.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }, { ...small, header: { ...small.header, case_name: 'Next' } });
    expect(prevented).toBe(true);
    await expect(editor).toHaveValue(before);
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
  await page.addInitScript(() => localStorage.setItem('gridkit.preferences', JSON.stringify({ resultsDock: 'bottom' })));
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

test('an offline solver leaves its peers runnable and can reconnect', async ({ page }) => {
  const gridkit = await completedRun(page);
  let online = false;
  await page.route('**/api/solvers/lab/**', route => {
    if (!online) return route.fulfill({ status: 503, json: { message: 'Lab offline.' } });
    return route.fulfill({ json: testInfo,
      headers: { 'Solver-Manifest': 'b'.repeat(64) } });
  });
  await page.route('**/config.json', route => route.fulfill({ json: { library: null, solvers: [
    { name: 'GridKit', kind: 'http', address: 'api/solvers/gridkit/' },
    { name: 'Lab', kind: 'http', address: 'api/solvers/lab/' },
  ] } }));
  await openCase(page, small);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const run = page.getByRole('button', { name: 'Run simulation', exact: true });
  await page.getByRole('button', { name: 'Run GridKit', exact: true }).click();
  const time = page.getByRole('slider', { name: 'Simulation time' });
  await expect(time).toHaveValue('1');
  const notice = page.getByRole('alert').filter({ hasText: 'Lab offline.' });
  await expect(notice.getByRole('button', { name: 'Retry connection' })).toBeVisible();
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run Lab', exact: true })).toBeEnabled();
  await expect(run).toBeEnabled();
  await expect(time).toHaveValue('1');
  expect(gridkit.submitted()).toBe(1);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  const colors = await mappingMenu(page, 'Bus', 'Color');
  await expect(colors.getByRole('group', { name: 'Monitor' }).getByRole('menuitemradio', { name: 'Vm', exact: true })).toBeVisible();
  await expect(colors.getByRole('group', { name: /^(Solver|Error)$/ })).toHaveCount(0);
});

test('compares independent recordings in the same monitor, changes reference and inspects the worst error', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  const a = await completedRun(page), b = await completedRun(page, 'lab', 0.125);
  await page.route('**/config.json', route => route.fulfill({ json: { library: null, solvers: [
    { name: 'GridKit', kind: 'http', address: 'api/solvers/gridkit/' },
    { name: 'Lab', kind: 'http', address: 'api/solvers/lab/' },
  ] } }));
  await openCase(page, small);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Solver').click();
  const validation = page.getByRole('region', { name: 'Validation', exact: true });
  await page.getByLabel('Duration', { exact: true }).fill('1');
  await page.getByLabel('Output interval', { exact: true }).fill('1');
  await button('Run GridKit').click();
  await expect(validation.getByTitle('Solver runtime', { exact: true })).toHaveCount(1);
  await button('Run Lab').click();
  const panel = page.getByRole('region', { name: 'Simulation', exact: true });
  const view = panel.getByRole('button', { name: /^Results view:/ });
  const plots = panel.locator('canvas');
  await expect(plots).toHaveCount(2);
  await expect(plots.first()).toHaveAccessibleName(/^GridKit, /);
  await expect(plots.last()).toHaveAccessibleName(/^Lab, /);
  const [top, bottom] = await Promise.all([plots.first().boundingBox(), plots.last().boundingBox()]);
  expect(bottom!.y).toBeGreaterThanOrEqual(top!.y + top!.height);
  await expect(validation.getByTitle('Solver runtime', { exact: true })).toHaveCount(2);
  await expect(panel.getByText(/^Completed in /)).toHaveCount(0);
  const attempts: string[] = [];
  const services = '**/api/solvers/**';
  await page.route(services, route => {
    attempts.push(route.request().url());
    return route.fulfill({ status: 410, json: { code: 'expired', message: 'This simulation has expired.' } });
  });
  await view.click();
  await page.getByRole('menuitemradio', { name: 'Error', exact: true }).click();
  await expect(panel.locator('canvas[aria-busy=false]')).toHaveCount(1);
  await button('Network').click();
  const errorColumn = 'Signed error (Lab vs. GridKit, Vm)';
  const menu = await mappingMenu(page, 'Bus', 'Color');
  await expect(menu.getByRole('group', { name: 'Solver', exact: true })).toHaveCount(0);
  const monitor = menu.getByRole('group', { name: 'Monitor', exact: true });
  await monitor.getByRole('menuitem', { name: 'Vm', exact: true }).press('ArrowRight');
  const sources = page.getByRole('menu', { name: 'Vm', exact: true });
  await expect(sources.getByRole('menuitemradio')).toHaveText(['Follow reference', 'GridKit', 'Lab']);
  await sources.getByRole('menuitemradio', { name: 'Lab' }).click();
  await page.keyboard.press('Escape');
  async function errorMenu(parent: Locator) {
    await parent.getByRole('menuitem', { name: 'Vm', exact: true }).click();
    await expect(sources.getByRole('menuitem')).toHaveText(['Lab vs. GridKit']);
    await sources.getByRole('menuitem', { name: 'Lab vs. GridKit', exact: true }).click();
    return page.getByRole('menu', { name: 'Lab vs. GridKit', exact: true });
  }
  const errorFields = async () => (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Error', exact: true });
  const measures = await errorMenu(await errorFields());
  await expect(measures.getByRole('menuitemradio')).toHaveText(['Signed', 'Absolute', 'Relative (%)', 'Tolerance margin']);
  await measures.getByRole('menuitemradio', { name: 'Signed', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await view.click();
  await page.getByRole('menuitemradio', { name: 'Validation', exact: true }).click();
  const reportView = panel.getByRole('group', { name: 'Validation results' });
  await expect(reportView.getByText('Fail', { exact: true })).toBeVisible();
  await expect(reportView.getByRole('definition').filter({ hasText: /^0\.125/ })).toHaveCount(3);
  const tolerance = panel.getByRole('spinbutton', { name: /Absolute tolerance/ });
  await expect(tolerance).toHaveValue('0.00001');
  await expect(panel.getByRole('spinbutton', { name: 'Relative tolerance' })).toHaveValue('0.001');
  await tolerance.fill('0.2');
  await tolerance.blur();
  await expect(reportView.getByText('Pass', { exact: true })).toBeVisible();
  await panel.getByRole('combobox', { name: 'Reference' }).selectOption({ label: 'Lab' });
  await expect(reportView.getByText(/^-0\.125/)).toBeVisible();
  const download = page.waitForEvent('download');
  await button('Download report').click();
  const report = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(report).toMatchObject({ reference: 'Lab', tolerance: { absolute: 0.2, relative: 0.001 }, results: [{ solver: 'GridKit', verdict: 'Pass', bias: -0.125 }] });
  await reportView.getByRole('button').click();
  await expect(view).toHaveAccessibleName('Results view: Error');
  await expect(plots).toHaveAccessibleName(/^GridKit vs\. Lab, /);
  await view.click();
  await page.getByRole('menuitemradio', { name: 'Values', exact: true }).click();
  await expect(plots).toHaveCount(2);
  const mapped = await errorMenu(await errorFields());
  await expect(mapped.getByRole('menuitemradio', { name: 'Signed' })).toBeChecked();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
  await button('State').click();
  await button('Columns').click();
  await page.getByRole('dialog', { name: 'Columns', exact: true }).getByRole('button', { name: 'Error', exact: true }).click();
  const columnMenu = await errorMenu(page.getByRole('menu', { name: 'Error', exact: true }));
  await columnMenu.getByRole('menuitemcheckbox', { name: 'Signed', exact: true }).click();
  await page.keyboard.press('Escape');
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await expect.poll(async () => {
    const headings = await grid.getByRole('columnheader').allTextContents();
    const cells = await grid.getByRole('row').filter({ hasText: 'North' }).getByRole('gridcell').allTextContents();
    return cells[headings.findIndex(heading => heading.trim() === errorColumn)];
  }).toBe('0.125');
  expect(attempts).toEqual([]);
  await page.unroute(services);
  await button('Solver').click();
  await view.click();
  await page.getByRole('menuitemradio', { name: 'Validation', exact: true }).click();
  await expect(reportView.getByText('Pass', { exact: true })).toBeVisible();
  const rows = '**/api/solvers/*/runs/*?from=*';
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route(rows, async route => { await waiting; await route.fallback(); });
  try {
    const reading = page.waitForRequest(rows);
    await button('Run simulation').click();
    await reading;
    expect(errors.map(e => e.message)).toEqual([]);
    await panel.getByRole('button', { name: /^Plot signal:/ }).click();
    const signals = panel.getByRole('menu', { name: 'Plot signal', exact: true });
    await signals.getByRole('menuitem', { name: 'Bus', exact: true }).click();
    await expect(signals.getByRole('menuitemradio')).toHaveCount(0);
    await expect(signals.getByRole('menuitemcheckbox', { name: 'Dequeue Vm' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(tolerance).toBeDisabled();
    await expect(reportView.getByText('Pending', { exact: true })).toBeVisible();
    await expect(reportView.getByRole('definition')).toHaveCount(0);
  } finally { release(); }
  await expect.poll(() => [a.submitted(), b.submitted()]).toEqual([2, 2]);
  await expect(validation.getByTitle('Solver runtime', { exact: true })).toHaveCount(2);
  await expect(reportView.getByText('Pass', { exact: true })).toBeVisible();
  await expect(tolerance).toHaveValue('0.2');
  await expect(panel.getByRole('combobox', { name: 'Reference' })).toHaveValue(new URL('/api/solvers/lab/', page.url()).href);
  expect(errors).toEqual([]);
});

test('a pasted solver URL is read only on Add and removed when the session ends', async ({ page }) => {
  await completedRun(page);
  const requests: string[] = [];
  const path = '/api/connect/0123456789abcdef0123456789abcdef/';
  let approve!: () => void;
  const approval = new Promise<void>(resolve => { approve = resolve; });
  await page.route('**' + path, route => {
    requests.push(route.request().method());
    if (requests.length === 1) return route.fulfill({ status: 202, headers: { 'Retry-After': '1', 'Solver-Approval': '482913' } });
    expect(route.request().headers()['solver-approval']).toBe('482913');
    return approval.then(() => route.fulfill({ json: testInfo, headers: { 'Solver-Manifest': testDigest } }));
  });
  await openCase(page, small);
  const menu = await inputMenu(page, 'Solvers');
  await menu.getByRole('menuitem', { name: 'Add solver…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add solver' });
  const address = dialog.getByLabel('Solver URL');
  await expect(address).toHaveValue('');
  await address.fill(new URL(path, page.url()).href);
  await expect(dialog.getByRole('textbox')).toHaveCount(1);
  expect(requests).toEqual([]);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  try { await expect(dialog.getByText('Approve 482913 in gconnect.', { exact: true })).toBeVisible(); }
  finally { approve(); }
  await expect(dialog).toHaveCount(0);
  expect(requests).toEqual(['GET', 'GET']);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const include = page.getByRole('checkbox', { name: 'Include GridKit 2 in Run' });
  await expect(include).not.toBeChecked();
  expect(requests).toEqual(['GET', 'GET']);

  await page.route('**' + path + 'runs/**', route => route.fulfill({
    status: 404, json: { code: 'session_ended', message: 'Start gconnect again.' },
  }));
  await include.check();
  await page.getByRole('button', { name: 'Run GridKit 2', exact: true }).click();
  await expect(include).toBeDisabled();
  await expect(include).not.toBeChecked();
  await expect(page.getByRole('img', { name: /Start gconnect again/ })).toBeVisible();
  await page.getByRole('button', { name: 'Remove GridKit 2', exact: true }).click();
  await expect(include).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run GridKit', exact: true })).toBeEnabled();
});

test('add solver checks the URL and shares the case menu selection with Validation', async ({ page }) => {
  await completedRun(page);
  const requests: string[] = [];
  await page.route('**/other/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/other/') return route.fulfill({ json: testInfo,
      headers: { 'Solver-Manifest': 'c'.repeat(64) } });
    requests.push(path);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/');
  const state = { header: {}, buses: { 1: { Vr: 1, Vi: 0 }, 2: { Vr: 1, Vi: 0 } } };
  await openFiles(page, json('example.case.msgpack', small), json('example.state.msgpack', state, small), json('example.peak.state.msgpack', state, small));
  const menu = await inputMenu(page, 'Solvers');
  await expect(menu.getByRole('menuitemcheckbox', { name: 'GridKit' })).toBeChecked();
  const add = menu.getByRole('menuitem', { name: 'Add solver…' });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add solver' });
  await dialog.getByLabel('Solver URL').fill('http://untrusted.example/');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('HTTPS');
  await dialog.getByLabel('Solver URL').fill(new URL('/other/', page.url()).href);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await inputMenu(page, 'Solvers');
  const lab = menu.getByRole('menuitemcheckbox', { name: 'GridKit 2' });
  await expect(lab).not.toBeChecked();
  await add.click();
  await expect(dialog.locator('form')).toHaveText('Solver URL');
  await page.keyboard.press('Escape');
  const states = await inputMenu(page, 'State');
  await states.getByRole('menuitemradio', { name: 'peak' }).click();
  expect(requests).toEqual([]);
  await inputMenu(page, 'Solvers');
  await lab.click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run GridKit 2', exact: true })).toBeEnabled();
  const include = page.getByRole('checkbox', { name: 'Include GridKit 2 in Run' });
  await expect(include).toBeChecked();
  expect(requests).toEqual([]);
  await include.uncheck();
  await inputMenu(page, 'Solvers');
  await expect(lab).not.toBeChecked();
  await menu.getByRole('menuitem', { name: 'Remove solver' }).click();
  await page.getByRole('menu', { name: 'Remove solver' }).getByRole('menuitem', { name: 'GridKit 2' }).click();
  await expect(include).toHaveCount(0);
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
  await page.getByRole('button', { name: 'State', exact: true }).click();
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

test('a mapping of a recordable output waits for a run and the recording supplies its values', async ({ page }) => {
  const run = await completedRun(page);
  await openCase(page, small);
  await page.getByRole('button', { name: 'State', exact: true }).click();
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('button', { name: 'Show Monitor Vr', exact: true }).click();
  await page.keyboard.press('Escape');
  // An output with no values yet, which the case does not monitor, reads grayed and can still be chosen.
  const monitor = async () => (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Monitor', exact: true });
  let outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio', { name: 'Vm', exact: true })).not.toHaveAttribute('data-muted');
  await expect(outputs.getByRole('menuitemradio', { name: 'Vr', exact: true })).toHaveAttribute('data-muted', 'true');
  await outputs.getByRole('menuitemradio', { name: 'Vr', exact: true }).click();
  await page.keyboard.press('Escape');
  expect(run.submitted()).toBe(0);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Simulation', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'State', exact: true }).click();
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await expect.poll(async () => {
    const heads = await grid.getByRole('columnheader').allTextContents();
    const cells = await grid.getByRole('row').filter({ hasText: 'North' }).getByRole('gridcell').allTextContents();
    return cells[heads.findIndex(head => head.trim() === 'Vr')];
  }).toMatch(/^-?\d/);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await mapBusColor(page, 'Monitor', 'Vi');
  await page.getByRole('button', { name: 'Mappings', exact: true }).click();
  const pending = page.getByRole('dialog', { name: 'Mappings' }).getByTitle('Vi monitored from the next run', { exact: true });
  await expect(pending).toBeVisible();
  await expect(pending).toHaveAccessibleDescription('Vi monitored from the next run.');
  outputs = await monitor();
  await expect(outputs.getByRole('menuitemradio', { name: 'Vr', exact: true })).not.toHaveAttribute('data-muted');
  await expect(outputs.getByRole('menuitemradio', { name: 'Vi', exact: true })).toHaveAttribute('data-muted', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const extents = async () => (await scalePanel(page, 'Bus', 'Color')).getByRole('group', { name: 'Extents', exact: true });
  await expect((await extents()).getByRole('radio', { name: 'Whole simulation', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await page.getByRole('button', { name: 'Mappings', exact: true }).click();
  await expect(pending).toHaveCount(0);
  await page.keyboard.press('Escape');
  const group = await extents();
  await expect(group.getByRole('radio', { name: 'Whole simulation', exact: true })).toBeChecked();
  await expect(group.getByRole('spinbutton', { name: 'Center', exact: true })).toHaveValue('0');
  await expect(group.getByText('Hz', { exact: true }).first()).toBeVisible();
  await group.getByRole('radio', { name: 'Fixed', exact: true }).check();
  await group.getByRole('spinbutton', { name: 'Minimum' }).fill('-0.4');
  await group.getByRole('spinbutton', { name: 'Maximum' }).fill('0.4');
  await expect(group.getByRole('radio', { name: 'Fixed', exact: true })).toBeChecked();
  await group.getByRole('radio', { name: 'Whole simulation', exact: true }).check();
  await expect(group.getByRole('spinbutton', { name: 'Center', exact: true })).toHaveValue('0');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const elevation = await mappingMenu(page, 'Bus', 'Elevation');
  await elevation.getByRole('group', { name: 'Monitor' }).getByRole('menuitemradio', { name: 'Vm', exact: true }).click();
  const panel = await scalePanel(page, 'Bus', 'Elevation');
  const output = panel.getByRole('group', { name: 'Elevation', exact: true });
  await expect(panel.getByRole('radio', { name: 'Whole simulation' })).toBeChecked();
  await expect(output.getByRole('spinbutton', { name: 'Minimum' })).toHaveValue('0');
  const maximum = output.getByRole('spinbutton', { name: 'Maximum' });
  await expect(maximum).toHaveValue('2');
  await maximum.fill('1');
  await panel.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(maximum).toHaveValue('2');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Bus frequency uses the case base in State and the plot with frequency deviation mapped on the network', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await completedRun(page);
  await openCase(page, { ...small, params: { ...small.params, freq_base: 50 } });
  await page.getByRole('button', { name: 'State', exact: true }).click();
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
  await signals.getByRole('menuitemradio', { name: 'Show Bus frequency' }).click();
  await expect(title).toHaveAccessibleName('Plot signal: Bus frequency (Hz)');
  await mapBusColor(page, 'Derived', 'Frequency deviation (Hz)');
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await page.getByRole('button', { name: 'State', exact: true }).click();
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
    await expect(dock.locator('.results-toolbar .run-source')).toHaveCount(0);
  } finally { release(); }
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(title).toBeEnabled();
  expect(await canvas.evaluate(node => node.isConnected)).toBe(true);
  await expect(title).toHaveAccessibleName('Plot signal: Bus frequency (Hz)');
  await expect(dock.locator('canvas')).toHaveAccessibleName(/Bus frequency plot \(Hz\)/);
  await expect(dock.locator('canvas')).toHaveAttribute('aria-busy', 'false');
  const scales = page.getByRole('button', { name: 'Scales', exact: true });
  await expect(scales).toBeEnabled();
  await mappingMenu(page, 'Bus', 'Color');
  await expect(busColor.getByRole('menuitemradio', { name: 'Frequency deviation (Hz)' })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await openFiles(page, json('example.case.msgpack', small));
  await page.getByRole('button', { name: 'State', exact: true }).click();
  await expect(header).toHaveCount(0);
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show Derived Bus frequency', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
