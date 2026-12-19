import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { small, completedRun } from './fixtures/completed-run.js';
import { caseCommand, inputMenu, json, packed, mappingMenu, openFiles, scalePanel, showSection } from './app.js';

/** Every service's first answer is in, so the welcome page shows what is there. */
const settled = (page: Page) => page.waitForFunction(() => performance.getEntriesByName('gridkit:services').length);

const ieee39 = { ...small, header: { ...small.header, case_name: 'IEEE39' } };
const state = (vr: number) => ({ header: { format_version: 0.2 }, buses: { 1: { Vr: vr, Vi: 0 }, 2: { Vr: 1.01, Vi: -0.01 } },
  devices: { 'line-1': { tap: 1, phase: 0 } } });
const fault = { system_model_file: 'IEEE39.case.msgpack', state_file: 'IEEE39.state.msgpack', tmax: 4, dt_monitor: 0.01,
  events: [{ time: 1, type: 'fault_on', bus: 1, R: 0, X: 0.01 }, { time: 1.15, type: 'fault_off', bus: 1 }] };
/** A library as GridKit keeps its cases: a folder for each case, with its states under states/. */
const kept = {
  'cases/TwoArea/TwoArea.case.msgpack': { ...small, header: { ...small.header, case_name: 'TwoArea' } },
  'cases/TwoArea/states/TwoArea.state.msgpack': state(1),
  'cases/IEEE/IEEE39/IEEE39.case.msgpack': ieee39,
  'cases/IEEE/IEEE39/states/IEEE39.state.msgpack': state(1.02),
  'cases/IEEE/IEEE39/states/IEEE39.peak.state.msgpack': state(0.97),
};

type Settings = { cases?: { favorites?: string[]; collections?: Record<string, string[]> } };
async function library(page: Page, files: Record<string, unknown>, settings: Settings = {}) {
  const reads: string[] = [];
  const bytes = new Map<string, Buffer>();
  const entries = Object.entries(files).map(([path, file]) => {
    const kind = path.split('.').at(-2)!;
    const dir = path.slice(0, path.lastIndexOf('/' + kind + 's/'));
    const owner = files[dir + '/' + dir.split('/').at(-1) + '.case.msgpack'];
    const { data, index } = packed(file, kind, owner);
    bytes.set(path, data);
    bytes.set(path.replace(/\.msgpack$/, '.index.msgpack'), index);
    return { path, size: data.length, indexSize: index.length };
  });
  await page.route('**/api/library/**', async route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice('/api/library/'.length));
    reads.push(path);
    if (path === 'index.json') {
      return route.fulfill({ json: { ...settings, files: entries } });
    }
    if (!bytes.has(path)) return route.fulfill({ status: 404, json: { code: 'missing', message: 'The library has no such file.' } });
    return route.fulfill({ contentType: 'application/msgpack', body: bytes.get(path)! });
  });
  return reads;
}
async function openLibrary(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Library', exact: true });
}

async function pickInputs(page: Page, kind: 'State' | 'Partition', ...files: ReturnType<typeof json>[]) {
  const menu = await inputMenu(page, kind);
  const ready = page.waitForEvent('filechooser');
  await menu.getByRole('menuitem', { name: `Open ${kind.toLowerCase()}…` }).press('Enter');
  const picker = await ready;
  expect(picker.isMultiple()).toBe(true);
  await picker.setFiles(files);
  await expect(menu).toBeHidden();
}

test('the case menu opens the first state and partition, runs with them and clears each independently', async ({ page }) => {
  const run = await completedRun(page);
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
  await page.goto('/');
  await openFiles(page, json('IEEE39.case.msgpack', ieee39));
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const editor = page.getByLabel('Solver JSON', { exact: true });
  const peak = json('IEEE39.peak.state.msgpack', state(0.97), ieee39);
  const cut = json('IEEE39.cut.partition.msgpack', { name: 'Cut', internal: [1, 2] }, ieee39);
  await pickInputs(page, 'State', peak, json('IEEE39.winter.state.msgpack', state(1), ieee39));
  await pickInputs(page, 'Partition', cut, json('other.partition.msgpack', { name: 'Other', internal: [1, 2] }, ieee39));
  await expect(editor).toHaveValue(/"state_file": "IEEE39\.peak\.state\.msgpack"/);
  await expect(editor).toHaveValue(/"partition_file": "IEEE39\.cut\.partition\.msgpack"/);
  const partitions = await inputMenu(page, 'Partition');
  await expect(partitions.getByRole('menuitemradio')).toHaveText(['None', 'cut', 'other']);
  await expect(partitions.getByRole('menuitemradio', { checked: true })).toHaveText('cut');
  const ready = page.waitForEvent('download');
  await partitions.getByRole('menuitem', { name: 'Download partition' }).click();
  const saved = await ready;
  expect(saved.suggestedFilename()).toBe(cut.name);
  const buffer = await readFile(await saved.path());
  expect(buffer).toEqual(cut.buffer);
  await pickInputs(page, 'Partition', { ...cut, buffer });
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toMatchObject({
    state_file: expect.stringMatching(/^[0-9a-f]{64}\.state\.msgpack$/),
    partition_file: expect.stringMatching(/^[0-9a-f]{64}\.partition\.msgpack$/),
  });
  const states = await inputMenu(page, 'State');
  await expect(states.getByRole('menuitemradio')).toHaveText(['None', 'peak', 'winter']);
  await states.getByRole('menuitemradio', { name: 'None' }).click();
  await expect(editor).not.toHaveValue(/state_file/);
  await expect(editor).toHaveValue(/partition_file/);
  await (await inputMenu(page, 'Partition')).getByRole('menuitemradio', { name: 'None' }).click();
  await expect(editor).not.toHaveValue(/partition_file/);
});

test('input pickers preserve the case on cancellation or wrong files and distinguish local and library states', async ({ page }) => {
  await completedRun(page);
  await library(page, kept);
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: 'IEEE39', exact: true }).click();
  await page.getByRole('button', { name: 'Default State', exact: true }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const editor = page.getByLabel('Solver JSON', { exact: true });
  const before = await editor.inputValue();
  await pickInputs(page, 'State');
  await expect(editor).toHaveValue(before);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const local = json('IEEE39.state.msgpack', state(0.9), ieee39);
  await pickInputs(page, 'State', json('bad.state.msgpack', state(1), ieee39), json('other.case.msgpack', small));
  await expect(page.getByRole('alert')).toContainText('.state.msgpack');
  await pickInputs(page, 'Partition', json('other.json', small));
  await expect(page.getByRole('alert')).toContainText('.partition.msgpack');
  await expect(editor).toHaveValue(before);
  await pickInputs(page, 'State', local);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const states = await inputMenu(page, 'State');
  await expect(states.getByRole('menuitemradio')).toHaveText(['None', 'states/IEEE39.state.msgpack', 'peak', local.name]);
  await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText(local.name);
  await states.getByRole('menuitemradio', { name: 'states/IEEE39.state.msgpack', exact: true }).click();
  await expect(editor).toHaveValue(before);
});

test('lists every case of the library by folder, finds one by what it starts from, and opens it from there', async ({ page }) => {
  const reads = await library(page, kept), run = await completedRun(page);
  const dialog = await openLibrary(page);
  const rows = dialog.locator('.library__entry');
  await expect(rows.locator('.library__title')).toHaveText(['TwoArea', 'IEEE39']);
  await expect(rows).toHaveText(['TwoArea', 'IEEE39']);
  await expect(dialog.getByRole('heading', { name: 'IEEE', exact: true })).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: '2 cases' })).toBeVisible();
  // Only the index is read until a case opens.
  expect(reads).toEqual(['index.json']);

  const search = dialog.getByRole('searchbox', { name: 'Find a case, state or partition' });
  await search.fill('fault');
  await expect(rows).toHaveCount(0);
  await search.fill('Default State');
  await expect(rows).toHaveCount(2);
  await search.fill('IEEE39');
  await expect(rows.locator('.library__title')).toHaveText(['IEEE39']);
  await rows.first().click();
  const detail = page.getByRole('dialog', { name: 'IEEE39', exact: true });
  await expect(detail.getByRole('button', { name: 'Back to library' })).toBeFocused();
  const states = detail.getByRole('region', { name: 'State', exact: true });
  await expect(states.getByRole('button')).toHaveText(['Default State', 'peak']);
  await detail.press('Escape');
  await expect(search).toHaveValue('IEEE39');
  await expect(rows.first()).toBeFocused();
  await rows.first().press('Enter');
  await expect(detail.getByRole('radio')).toHaveCount(0);
  await states.getByRole('button', { name: 'Default State' }).click();
  await expect(detail).not.toBeVisible();

  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('10');
  // The case menu chooses the state from any view.
  const chosen = await inputMenu(page, 'State');
  await expect(page.getByRole('button', { name: 'Solver', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(chosen.getByRole('menuitemradio', { checked: true })).toHaveText('Default State');
  await expect(chosen.getByRole('menuitemradio', { checked: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chosen).toBeHidden();
  await expect(page.getByRole('menuitem', { name: /^State/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toMatchObject({ tmax: 10, state_file: expect.stringMatching(/^[0-9a-f]{64}\.state\.msgpack$/) });
  expect(run.sent()).toBe(2);
  expect(reads).not.toContain('cases/IEEE/IEEE39/states/IEEE39.peak.state.msgpack');
  expect(reads).toContain('cases/IEEE/IEEE39/states/IEEE39.state.msgpack');
});

test('chooses the partition file once and maps its buses without changing the study', async ({ page }) => {
  const path = 'cases/IEEE/IEEE39/partitions/IEEE39.partition.msgpack';
  const reads = await library(page, { ...kept, [path]: { name: 'Grid', partitions: [
    { name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] } });
  const dialog = await openLibrary(page);
  await dialog.getByRole('searchbox').fill('partition');
  const row = dialog.getByRole('button', { name: 'IEEE39', exact: true });
  await expect(row).toHaveText('IEEE39');
  await row.click();
  const detail = page.getByRole('dialog', { name: 'IEEE39', exact: true });
  await expect(detail.locator('.library__content')).not.toContainText(/partition/i);
  await detail.getByRole('button', { name: 'Default State', exact: true }).click();
  const menu = await inputMenu(page, 'Partition');
  await expect(menu.getByRole('menuitemradio')).toHaveText(['None', 'Default Partition']);
  await expect(menu.getByRole('menuitem')).toHaveText(['Open partition…', 'Download partition']);
  expect(reads).not.toContain(path);
  await menu.getByRole('menuitemradio', { name: 'Default Partition' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Partition loaded' })).toBeVisible();
  await caseCommand(page, 'Case information');
  const info = page.getByRole('dialog', { name: 'Case information', exact: true });
  await showSection(info, 'Partition');
  const table = info.getByRole('table', { name: 'Partition membership' });
  await expect(table.getByRole('rowheader')).toHaveText(['East', 'West']);
  await expect(table.getByRole('cell')).toHaveText(['1', '1', '0', '1']);
  await expect(table.locator('caption')).toHaveText('2 buses, 1 shared bus');
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  const panel = await scalePanel(page, 'Bus', 'Color');
  await expect(panel.getByLabel('Category 1 label')).toHaveValue('East');
  await expect(panel.getByLabel('Category 3 label')).toHaveValue('External');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const visible = await mappingMenu(page, 'Bus', 'Visibility');
  await visible.getByRole('menuitemradio', { name: 'East', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Branch Mappings' })).toContainText('East');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const editor = page.getByLabel('Solver JSON', { exact: true });
  await expect(editor).toHaveValue(/partitions\/IEEE39\.partition\.msgpack/);
  await (await inputMenu(page, 'Partition')).getByRole('menuitemradio', { name: 'None', exact: true }).click();
  await expect(editor).not.toHaveValue(/partition_file/);
  await caseCommand(page, 'Case information');
  await expect(info).toBeVisible();
  await expect(info.getByRole('button', { name: 'Partition', exact: true })).toHaveCount(0);
  await expect(table).toHaveCount(0);
  expect(reads.filter(read => read === path)).toHaveLength(1);
});

test('downloaded case, state and solver files reopen together under their original names', async ({ page }) => {
  await completedRun(page);
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
  await library(page, { 'cases/regional/regional.case.msgpack': ieee39, 'cases/regional/states/regional.state.msgpack': state(0.97) });
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: 'regional', exact: true }).click();
  await page.getByRole('dialog', { name: 'regional', exact: true }).getByRole('button', { name: 'Default State', exact: true }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const duration = page.getByLabel('Duration', { exact: true });
  await duration.fill('7');
  async function download(name: string) {
    const ready = page.waitForEvent('download');
    await page.getByRole('menuitem', { name, exact: true }).click();
    const result = await ready;
    return { name: result.suggestedFilename(), mimeType: result.suggestedFilename().endsWith('.json') ? 'application/json' : 'application/msgpack', buffer: await readFile((await result.path())!) };
  }
  await page.getByRole('button', { name: 'Case menu, IEEE39', exact: true }).click();
  const model = await download('Download case');
  await inputMenu(page, 'State');
  const from = await download('Download state');
  await page.getByRole('button', { name: 'Downloads' }).click();
  const solver = await download('Download solver file');
  expect([model.name, from.name, solver.name]).toEqual(['regional.case.msgpack', 'regional.state.msgpack', 'regional.solver.json']);
  expect(from.buffer).toEqual(packed(state(0.97), 'state', ieee39).file);
  expect(model.buffer).toEqual(packed(ieee39).file);
  expect(JSON.parse(solver.buffer.toString()).state_file).toBe(from.name);
  await caseCommand(page, 'Close case');
  const picker = page.getByLabel('Open case files', { exact: true });
  await picker.setInputFiles([model, from, solver, { ...solver, name: 'another.solver.json' }]);
  await expect(page.getByRole('alert')).toContainText('Choose one solver file');
  await expect(duration).toHaveCount(0);
  await picker.setInputFiles([model, from, solver]);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(duration).toHaveValue('7');
  await expect((await inputMenu(page, 'State')).getByRole('menuitemradio', { checked: true })).toHaveText('Default State');
});

test('favorite cases open with their default state', async ({ page }) => {
  await library(page, kept, { cases: { favorites: ['IEEE/IEEE39', 'TwoArea', 'gone', 'TwoArea'] } });
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('button', { name: /^Collection,/ })).toHaveCount(0);
  const favorites = dialog.getByRole('list', { name: 'Favorites', exact: true });
  await expect(favorites.locator('.library__title')).toHaveText(['IEEE39', 'TwoArea']);
  await expect(dialog.locator('.library__entry')).toHaveCount(2);
  await favorites.getByRole('button', { name: 'IEEE39', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'IEEE39', exact: true });
  await detail.getByRole('button', { name: 'Default State', exact: true }).click();
  await expect(detail).not.toBeVisible();
  const states = await inputMenu(page, 'State');
  await expect(states.getByRole('menuitemradio')).toHaveText(['None', 'Default State', 'peak']);
  await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('Default State');
  await expect(states.getByRole('menuitem')).toHaveText(['Open state…', 'Download state']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('10');
});

test('collections keep their order, scope search and retain the selection when returning from a case', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const reads = await library(page, kept, { cases: {
    favorites: ['TwoArea'],
    collections: { IEEE: ['IEEE/IEEE39'], Missing: ['gone'], 'Mixed Systems': ['IEEE/IEEE39', 'gone', 'TwoArea', 'IEEE/IEEE39'] },
  } });
  const dialog = await openLibrary(page);
  const button = dialog.getByRole('button', { name: /^Collection,/ });
  const rows = dialog.locator('.library__title');
  const search = dialog.getByRole('searchbox');
  await expect(button).toHaveAccessibleName('Collection, All cases');
  await expect(rows).toHaveText(['TwoArea', 'IEEE39']);
  await button.press('ArrowDown');
  const menu = dialog.getByRole('menu', { name: 'Collection' });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['All cases', 'Favorites', 'IEEE', 'Mixed Systems']);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(button).toHaveAccessibleName('Collection, Mixed Systems');
  await expect(rows).toHaveText(['IEEE39', 'TwoArea']);
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await search.fill('peak');
  await expect(rows).toHaveText(['IEEE39']);
  await button.click();
  await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveText('Mixed Systems');
  await menu.getByRole('menuitemradio', { name: 'Favorites' }).click();
  await expect(dialog.getByText('No matching cases.')).toBeVisible();
  await search.clear();
  await expect(rows).toHaveText(['TwoArea']);
  await button.click();
  await menu.getByRole('menuitemradio', { name: 'IEEE', exact: true }).click();
  await expect(rows).toHaveText(['IEEE39']);
  await rows.first().click();
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(button).toHaveAccessibleName('Collection, IEEE');
  await expect(dialog.getByRole('button', { name: 'IEEE39' })).toBeFocused();
  await button.click();
  await menu.getByRole('menuitemradio', { name: 'All cases' }).click();
  await expect(rows).toHaveText(['TwoArea', 'IEEE39']);
  expect(reads).toEqual(['index.json']);
});

test('loads one index per visit and none on startup', async ({ page }) => {
  const settings: Settings = {};
  const reads = await library(page, kept, settings);
  await page.goto('/');
  await settled(page);
  expect(reads).toEqual([]);
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Library', exact: true });
  await expect(dialog.locator('.library__title')).toHaveText(['TwoArea', 'IEEE39']);
  await dialog.getByRole('button', { name: 'Close library' }).click();
  expect(reads).toEqual(['index.json']);
  settings.cases = { favorites: ['TwoArea'] };
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  await expect(dialog.getByRole('list', { name: 'Favorites', exact: true }).locator('.library__title')).toHaveText(['TwoArea']);
  expect(reads).toEqual(['index.json', 'index.json']);
});

test('a UI without a library offers none', async ({ page }) => {
  await page.route('**/config.json', route => route.fulfill({ json: { solvers: [{ name: 'GridKit', kind: 'http', address: 'api/solvers/gridkit/' }], library: null } }));
  await page.goto('/');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Open files…', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toHaveCount(0);
});

test('shows a library that cannot be reached in the words given, and lists it once it answers', async ({ page }) => {
  let reachable = false;
  await page.route('**/api/library/index.json', route => reachable ? route.fulfill({ json: { files: [] } })
    : route.fulfill({ status: 502, json: { code: 'unavailable', message: 'Cannot reach the library service at https://library.example.' } }));
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toHaveText(/Cannot reach the library service at https:\/\/library\.example\./);
  reachable = true;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByText('No cases here.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close library' }).click();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toBeFocused();
});

test('an index that cannot be read says so, and is read again when asked, keeping the search', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/library/index.json', route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { message: 'Temporarily unavailable.' } })
    : route.fulfill({ json: { files: [{ path: 'cases/Nested/example/example.case.msgpack', size: 100, indexSize: 1 }] } }));
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toHaveText(/Temporarily unavailable\./);
  const search = dialog.getByRole('searchbox', { name: 'Find a case, state or partition' });
  await search.fill('example');
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.locator('.library__title')).toHaveText(['example']);
  await expect(search).toHaveValue('example');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('a large library stays within the dialog, and opens the first match with Enter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const folder = 'TransmissionStudy'.repeat(5), files: Record<string, unknown> = {};
  for (let index = 0; index < 2500; index++) {
    const name = 'Case' + String(index).padStart(4, '0');
    files[`cases/${folder}/${name}/${name}.case.msgpack`] = small;
  }
  await library(page, files);
  const dialog = await openLibrary(page);
  const rows = dialog.locator('.library__entry');
  await expect(rows.first()).toHaveText('Case0000');
  expect(await rows.count()).toBeLessThan(40);
  await rows.first().focus();
  await page.keyboard.press('End');
  await expect(rows.getByText('Case2499', { exact: true }).locator('..')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(rows.first()).toBeFocused();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const search = dialog.getByRole('searchbox', { name: 'Find a case, state or partition' });
  await search.fill('Case2499');
  await expect(rows.locator('.library__title')).toHaveText(['Case2499']);
  await search.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: `Case menu, ${small.header.case_name}`, exact: true })).toBeVisible();
});

test('closing the library while a case downloads opens nothing later', async ({ page }) => {
  await page.route('**/api/library/index.json', route => route.fulfill({ json: { files: [{ path: 'cases/example/example.case.msgpack', size: 1426, indexSize: 1 }] } }));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/cases/example/example.case.msgpack', async route => {
    await waiting;
    await route.fulfill({ body: packed(small).data }).catch(() => {});
  });
  const dialog = await openLibrary(page);
  const download = page.waitForRequest('**/api/library/cases/example/example.case.msgpack');
  await dialog.getByRole('button', { name: /^example/ }).click();
  await download;
  await dialog.getByRole('button', { name: 'Close library' }).click();
  release();
  await expect(page.getByRole('region', { name: 'Welcome', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Case menu, / })).toHaveCount(0);
});

test('files picked together open as a library opens them, and states picked later are offered to the open case', async ({ page }) => {
  await page.goto('/');
  // A state alone opens nothing.
  await openFiles(page, json('IEEE39.state.msgpack', state(1.02), ieee39));
  await expect(page.getByRole('alert')).toHaveText('Choose a compiled .case.msgpack file.');
  await openFiles(page, json('IEEE39.peak.state.msgpack', state(0.97), ieee39), json('IEEE39.case.msgpack', ieee39), json('IEEE39.state.msgpack', state(1.02), ieee39));
  await expect(page.getByRole('button', { name: 'Case menu, IEEE39', exact: true })).toBeVisible();
  await expect(page.getByLabel('Network view', { exact: true })).toBeFocused();
  // Each try says only why it failed: a case opened leaves no earlier failure.
  await expect(page.getByRole('alert')).toHaveCount(0);
  const states = await inputMenu(page, 'State'), choices = states.getByRole('menuitemradio');
  await expect(choices).toHaveText(['None', 'Default State', 'peak']);
  await expect(page.getByRole('menuitem', { name: /^State/ })).toContainText('Default State');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await pickInputs(page, 'State', json('IEEE39.winter.state.msgpack', { header: {}, buses: { 99: { Vr: 1, Vi: 0 } } }, ieee39));
  await expect(page.getByRole('status').filter({ hasText: '2 buses have no state.' })).toContainText('such as bus 99.');
  await expect(page.getByRole('button', { name: 'Case menu, IEEE39', exact: true })).toHaveAttribute('title', /2 buses have no state\./);
  await inputMenu(page, 'State');
  await expect(choices).toHaveText(['None', 'Default State', 'peak', 'winter']);
  await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('winter');
  await choices.filter({ hasText: 'Default State' }).click();
  await expect(states).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'no state' })).toHaveCount(0);
  await expect((await inputMenu(page, 'State')).getByRole('menuitem', { name: 'Download state', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  // A solver file opens what it names among the files picked with it.
  await openFiles(page, json('IEEE39.fault.solver.json', { ...fault, state_file: 'IEEE39.peak.state.msgpack' }),
    json('IEEE39.case.msgpack', ieee39), json('IEEE39.peak.state.msgpack', state(0.97), ieee39));
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await expect((await inputMenu(page, 'State')).getByRole('menuitemradio', { checked: true })).toHaveText('peak');
});
