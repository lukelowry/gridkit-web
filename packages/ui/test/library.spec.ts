import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import small from '../../library/test/small.case.json' with { type: 'json' };
import { completedRun } from './fixtures/completed-run.js';

/** Every service's first answer is in, so the welcome page shows what is there. */
const settled = (page: Page) => page.waitForFunction(() => performance.getEntriesByName('gridkit:services').length);

const ieee39 = { ...small, header: { ...small.header, case_name: 'IEEE39' } };
const state = (vr: number) => ({ header: { format_version: 0.2 }, buses: { 1: { Vr: vr, Vi: 0 }, 2: { Vr: 1.01, Vi: -0.01 } },
  devices: { 'line-1': { tap: 1, phase: 0 } } });
const fault = { system_model_file: 'IEEE39.case.json', state_file: 'IEEE39.state.json', tmax: 4, dt_monitor: 0.01,
  events: [{ time: 1, type: 'fault_on', bus: 1, R: 0, X: 0.01 }, { time: 1.15, type: 'fault_off', bus: 1 }] };
/** A library as GridKit keeps its cases: a folder for each, its states beside it. */
const kept = {
  'TwoArea/TwoArea.case.json': { ...small, header: { ...small.header, case_name: 'TwoArea' } },
  'TwoArea/TwoArea.state.json': state(1),
  'IEEE/IEEE39/IEEE39.case.json': ieee39,
  'IEEE/IEEE39/IEEE39.state.json': state(1.02),
  'IEEE/IEEE39/IEEE39.peak.state.json': state(0.97),
  'IEEE/IEEE39/IEEE39.fault.solver.json': fault,
  'IEEE/IEEE39/README.md': 'Notes',
};

/** Opens the State menu within the Case menu. */
async function stateMenu(page: Page) {
  await page.getByRole('button', { name: /^Case menu, / }).click();
  await page.getByRole('menuitem', { name: /^State/ }).click();
  const menu = page.getByRole('menu', { name: 'State', exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

/** A library service holding `files` by path: a folder lists what is beneath it, as Caddy lists one. Answers what was read. */
async function library(page: Page, files: Record<string, unknown>) {
  const reads: string[] = [];
  await page.route('**/api/library/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice('/api/library/'.length));
    reads.push(path);
    if (path === '' || path.endsWith('/')) {
      const names = new Map<string, boolean>();
      for (const key of Object.keys(files)) if (key.startsWith(path)) {
        const rest = key.slice(path.length), at = rest.indexOf('/');
        names.set(at < 0 ? rest : rest.slice(0, at + 1), at >= 0);
      }
      if (path && !names.size) return route.fulfill({ status: 404, json: { code: 'missing', message: 'The library has no such folder.' } });
      return route.fulfill({ json: [...names].map(([name, folder]) => ({ name, is_dir: folder, size: folder ? 0 : JSON.stringify(files[path + name]).length })) });
    }
    if (!(path in files)) return route.fulfill({ status: 404, json: { code: 'missing', message: 'The library has no such file.' } });
    return route.fulfill({ json: files[path] });
  });
  return reads;
}
async function openLibrary(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Library', exact: true });
}

test('lists every case of the library by folder, finds one by what it starts from, and opens it from there', async ({ page }) => {
  const reads = await library(page, kept), run = await completedRun(page);
  const dialog = await openLibrary(page);
  const rows = dialog.locator('.library__entry');
  await expect(rows.locator('.library__title')).toHaveText(['TwoArea', 'IEEE39']);
  await expect(rows).toHaveText(['TwoArea', 'IEEE39']);
  await expect(dialog.getByRole('heading', { name: 'IEEE', exact: true })).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: '2 cases' })).toBeVisible();
  // Nothing but the listings is read until a case opens.
  expect(reads.filter(path => !path.endsWith('/') && path !== '' && path !== 'library.json')).toEqual([]);

  const search = dialog.getByRole('searchbox', { name: 'Find a case or state' });
  await search.fill('fault');
  await expect(rows).toHaveCount(0);
  await search.fill('peak');
  await expect(rows.locator('.library__title')).toHaveText(['IEEE39']);
  await rows.first().click();
  const detail = page.getByRole('dialog', { name: 'IEEE39', exact: true });
  await expect(detail.getByRole('button', { name: 'Back to library' })).toBeFocused();
  const states = detail.getByRole('region', { name: 'State', exact: true });
  await expect(states.getByRole('button')).toHaveText(['IEEE39', 'peak', 'Flat start']);
  await detail.press('Escape');
  await expect(search).toHaveValue('peak');
  await expect(rows.first()).toBeFocused();
  await rows.first().press('Enter');
  await expect(detail.getByRole('radio')).toHaveCount(0);
  await states.getByRole('button', { name: 'peak' }).click();
  await expect(detail).not.toBeVisible();

  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('10');
  // The case menu chooses the state from any view.
  const chosen = await stateMenu(page);
  await expect(page.getByRole('button', { name: 'Solver', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(chosen.getByRole('menuitemradio', { checked: true })).toHaveText('peak');
  await expect(chosen.getByRole('menuitemradio', { checked: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chosen).toBeHidden();
  await expect(page.getByRole('menuitem', { name: /^State/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect.poll(run.submitted).toBe(1);
  expect(run.taken[0]).toMatchObject({ tmax: 10, state_file: expect.stringMatching(/^IEEE39\.peak\.[0-9a-f]{16}\.state\.json$/) });
  expect(run.sent()).toBe(2);
  expect(reads).toContain('IEEE/IEEE39/IEEE39.peak.state.json');
  expect(reads).not.toContain('IEEE/IEEE39/IEEE39.state.json');
  expect(reads).not.toContain('IEEE/IEEE39/IEEE39.fault.solver.json');
});

test('downloaded case, state and solver files reopen together under their original names', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
  await library(page, { 'regional.case.json': ieee39, 'regional.state.json': state(0.97) });
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: 'regional', exact: true }).click();
  await page.getByRole('dialog', { name: 'regional', exact: true }).getByRole('button', { name: 'regional', exact: true }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const duration = page.getByLabel('Duration', { exact: true });
  await duration.fill('7');
  async function download(name: string) {
    const ready = page.waitForEvent('download');
    await page.getByRole('menuitem', { name, exact: true }).click();
    const result = await ready;
    return { name: result.suggestedFilename(), mimeType: 'application/json', buffer: await readFile((await result.path())!) };
  }
  await page.getByRole('button', { name: 'Case menu, IEEE39', exact: true }).click();
  const model = await download('Download case');
  await stateMenu(page);
  const from = await download('Download state');
  await page.getByRole('button', { name: 'Solver options' }).click();
  const solver = await download('Download solver settings');
  expect([model.name, from.name, solver.name]).toEqual(['regional.case.json', 'regional.state.json', 'regional.solver.json']);
  expect(JSON.parse(from.buffer.toString())).toEqual(state(0.97));
  const picker = page.getByLabel('Open case files', { exact: true });
  await picker.setInputFiles([model, from, solver, { ...solver, name: 'another.solver.json' }]);
  await expect(page.getByRole('alert')).toContainText('Choose one solver file');
  await expect(duration).toHaveValue('7');
  await picker.setInputFiles([model, from, solver]);
  const replace = page.getByRole('dialog', { name: 'Open “regional.case.json”?' });
  await expect(replace.getByRole('button', { name: 'Download solver settings' })).toBeEnabled();
  await replace.getByRole('button', { name: 'Open case', exact: true }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(duration).toHaveValue('7');
  await expect((await stateMenu(page)).getByRole('menuitemradio', { checked: true })).toHaveText('regional');
});

test('favorite cases open with a choice of starting state', async ({ page }) => {
  await library(page, { ...kept, 'library.json': { favorites: ['IEEE/IEEE39/IEEE39.case.json', 'TwoArea/TwoArea.case.json', 'gone.case.json'] } });
  const dialog = await openLibrary(page);
  const favorites = dialog.getByRole('list', { name: 'Favorites', exact: true });
  await expect(favorites.locator('.library__title')).toHaveText(['IEEE39', 'TwoArea']);
  await expect(dialog.locator('.library__entry')).toHaveCount(2);
  await favorites.getByRole('button', { name: 'IEEE39', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'IEEE39', exact: true });
  await detail.getByRole('button', { name: 'IEEE39', exact: true }).click();
  await expect(detail).not.toBeVisible();
  const states = await stateMenu(page);
  await expect(states.getByRole('menuitemradio')).toHaveText(['IEEE39', 'peak', 'Flat start']);
  await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('IEEE39');
  await expect(states.getByRole('menuitem')).toHaveText(['Download state']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('10');
});

test('invalid favorites leave browsing usable, and a later opening reads corrected ones', async ({ page }) => {
  const files: Record<string, unknown> = { ...kept, 'library.json': { favorites: ['../TwoArea/TwoArea.case.json'] } };
  await library(page, files);
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toContainText('Favorites could not be read from library.json.');
  await expect(dialog.locator('.library__title')).toHaveText(['TwoArea', 'IEEE39']);
  await dialog.getByRole('button', { name: 'Close library' }).click();
  files['library.json'] = { favorites: ['TwoArea/TwoArea.case.json'] };
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  await expect(dialog.getByRole('list', { name: 'Favorites', exact: true }).locator('.library__title')).toHaveText(['TwoArea']);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('a UI without a library offers none', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Open files…', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toHaveCount(0);
});

test('shows a library that cannot be reached in the words given, and lists it once it answers', async ({ page }) => {
  let reachable = false;
  await page.route('**/api/library/library.json', route => route.fulfill({ status: 404 }));
  await page.route('**/api/library/', route => reachable ? route.fulfill({ json: [] })
    : route.fulfill({ status: 502, json: { code: 'unavailable', message: 'Cannot reach the library service at https://library.example.' } }));
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toHaveText(/Cannot reach the library service at https:\/\/library\.example\./);
  reachable = true;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByText('No cases here.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close library' }).click();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toBeFocused();
});

test('a folder that cannot be read says so, and is read again when asked, keeping the search', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/library/library.json', route => route.fulfill({ status: 404 }));
  await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'Nested/', is_dir: true, size: 0 }] }));
  await page.route('**/api/library/Nested/', route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { message: 'Temporarily unavailable.' } })
    : route.fulfill({ json: [{ name: 'example.case.json', is_dir: false, size: 100 }] }));
  const dialog = await openLibrary(page);
  await expect(dialog.getByRole('alert')).toHaveText(/Temporarily unavailable\./);
  const search = dialog.getByRole('searchbox', { name: 'Find a case or state' });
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
  for (let index = 0; index < 2500; index++) files[`${folder}/Case${String(index).padStart(4, '0')}.case.json`] = small;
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
  const search = dialog.getByRole('searchbox', { name: 'Find a case or state' });
  await search.fill('Case2499');
  await expect(rows.locator('.library__title')).toHaveText(['Case2499']);
  await search.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: `Case menu, ${small.header.case_name}`, exact: true })).toBeVisible();
});

test('closing the library while a case downloads opens nothing later', async ({ page }) => {
  await page.route('**/api/library/library.json', route => route.fulfill({ status: 404 }));
  await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'example.case.json', size: 1426, is_dir: false }] }));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/example.case.json', async route => {
    await waiting;
    await route.fulfill({ json: small }).catch(() => {});
  });
  const dialog = await openLibrary(page);
  const download = page.waitForRequest('**/api/library/example.case.json');
  await dialog.getByRole('button', { name: /^example/ }).click();
  await download;
  await dialog.getByRole('button', { name: 'Close library' }).click();
  release();
  await expect(page.getByRole('region', { name: 'Welcome', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Case menu, / })).toHaveCount(0);
});

test('files picked together open as a library opens them, and states picked later are offered to the open case', async ({ page }) => {
  await page.goto('/');
  const json = (name: string, value: unknown) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  // A state alone opens nothing.
  await page.getByLabel('Open case files', { exact: true }).setInputFiles([json('IEEE39.state.json', state(1.02))]);
  await expect(page.getByRole('alert')).toContainText('Open one case at a time');
  await page.getByLabel('Open case files', { exact: true }).setInputFiles([json('IEEE39.peak.state.json', state(0.97)),
    json('IEEE39.case.json', ieee39), json('IEEE39.state.json', state(1.02))]);
  await expect(page.getByRole('button', { name: 'Case menu, IEEE39', exact: true })).toBeVisible();
  const states = await stateMenu(page), choices = states.getByRole('menuitemradio');
  await expect(choices).toHaveText(['IEEE39', 'peak', 'Flat start']);
  await expect(page.getByRole('menuitem', { name: /^State/ })).toContainText('IEEE39');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByLabel('Open case files', { exact: true }).setInputFiles([json('IEEE39.winter.state.json', { header: {}, buses: { 99: { Vr: 1, Vi: 0 } } })]);
  await expect(page.getByRole('status').filter({ hasText: '2 buses have no state.' })).toContainText('such as bus 99.');
  await expect(page.getByRole('button', { name: 'Case menu, IEEE39', exact: true })).toHaveAttribute('title', /2 buses have no state\./);
  await stateMenu(page);
  await expect(choices).toHaveText(['IEEE39', 'peak', 'winter', 'Flat start']);
  await expect(states.getByRole('menuitemradio', { checked: true })).toHaveText('winter');
  await choices.filter({ hasText: 'Flat start' }).click();
  await expect(states).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'no state' })).toHaveCount(0);
  await expect((await stateMenu(page)).getByRole('menuitem', { name: 'Download state', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // A solver file opens what it names among the files picked with it, in place of the case whose state was changed.
  await page.getByLabel('Open case files', { exact: true }).setInputFiles([json('IEEE39.fault.solver.json', { ...fault, state_file: 'IEEE39.peak.state.json' }),
    json('IEEE39.case.json', ieee39), json('IEEE39.peak.state.json', state(0.97))]);
  await page.getByRole('dialog', { name: 'Open “IEEE39.case.json”?' }).getByRole('button', { name: 'Open case' }).click();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('4');
  await expect((await stateMenu(page)).getByRole('menuitemradio', { checked: true })).toHaveText('peak');
});
