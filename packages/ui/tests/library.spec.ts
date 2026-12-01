import { test, expect, type Page } from '@playwright/test';
import fixture from '../../library/test/small.case.json' with { type: 'json' };

/** Every service's first answer is in, so the welcome page shows what is there. */
const settled = (page: Page) => page.waitForFunction(() => performance.getEntriesByName('gridkit:services').length);

// A plain file library needs no metadata. Tests can publish it with a later route.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/library/library.json', route => route.fulfill({ status: 404 }));
});

test('long folders keep large lists bounded, searchable and keyboard-accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const folder = 'TransmissionStudy'.repeat(5);
  const files = Array.from({ length: 2500 }, (_, i) => ({
    name: `Case${String(i).padStart(4, '0')}.case.json`, size: 1, is_dir: false,
  }));
  await page.route('**/api/library/', r => r.fulfill({ json: [{ name: folder + '/', size: 0, is_dir: true }] }));
  await page.route('**/api/library/' + folder + '/', r => r.fulfill({ json: files }));
  await page.goto('/');
  await page.getByRole('button', { name: /Open from library/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Library' });
  await dialog.getByRole('button', { name: folder, exact: true }).click();
  const rows = dialog.locator('.library__entry');
  await expect(rows).toHaveCount(50);
  expect(await dialog.locator('.dialog-body').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  const pager = dialog.locator('footer').getByRole('navigation', { name: 'Case pages' });
  const controls = await pager.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
  expect(controls).toHaveLength(2);
  expect(controls[0]).toBe(controls[1]);
  await pager.getByRole('button', { name: 'Next page' }).press('Enter');
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveText('Case0050');
  const search = dialog.getByRole('searchbox');
  await search.fill('Case2499');
  await expect(rows).toHaveText(['Case2499']);
  await search.fill('');
  await expect(rows.first()).toHaveText('Case0000');
});

test('a folder listing retries in place while preserving its search and keyboard focus', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'Nested/', is_dir: true, size: 0 }] }));
  await page.route('**/api/library/Nested/', route => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable.' } });
    return route.fulfill({ json: [{ name: 'example.case.json', is_dir: false, size: 100 }] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Open from library/ }).click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  await library.getByRole('button', { name: 'Nested', exact: true }).click();
  await expect(library.getByRole('alert')).toBeVisible();
  const search = library.getByRole('searchbox', { name: 'Find a case', exact: true });
  await search.fill('example');
  await library.getByRole('button', { name: 'Try again', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(library.locator('.library__entry')).toHaveText(['example']);
  await expect(search).toHaveValue('example');
  await expect(library.getByRole('navigation', { name: 'Folder' })).toContainText('Nested');
  await expect(library.getByRole('group', { name: 'Find a case', exact: true })).toBeFocused();
  await expect(library.getByRole('alert')).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('one list marks favorites without delaying browsing or changing its order and bounds', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const reads: string[] = [];
  let release!: () => void;
  const metadata = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/**', async route => {
    const path = new URL(route.request().url()).pathname;
    reads.push(path);
    if (path === '/api/library/library.json') {
      await metadata;
      return route.fulfill({ json: { favorites: ['Nested/example.case.json', 'Other.case.json', 'missing.case.json', 'Other.case.json'] } });
    }
    if (path === '/api/library/') return route.fulfill({ json: [
      { name: 'Nested/', is_dir: true, size: 0 }, { name: 'Other.case.json', is_dir: false, size: 9999 },
      { name: 'Unavailable.case.json', is_dir: false, size: 100 },
      { name: 'library.json', is_dir: false, size: 100 },
    ] });
    if (path === '/api/library/Nested/') return route.fulfill({ json: [{ name: 'example.case.json', is_dir: false, size: 1426 }] });
    if (path === '/api/library/Nested/example.case.json') return route.fulfill({ json: fixture });
    return route.fulfill({ status: 404, json: { code: 'missing', message: 'The library has no such file.' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  const rows = library.locator('.library__entry');
  const search = library.getByRole('searchbox', { name: 'Find a case' });
  await expect(rows).toHaveText(['Nested', 'Other', 'Unavailable']);
  const bounds = await library.boundingBox();
  await expect(search).toBeEnabled();
  await expect(library.getByRole('group', { name: 'Library view' })).toHaveCount(0);
  await expect(library.getByRole('button', { name: 'Close library' })).toBeFocused();
  release();
  await expect(library.getByRole('button', { name: 'Other', exact: true })).toHaveAccessibleDescription('Favorite');
  await expect(rows).toHaveText(['Nested', 'Other', 'Unavailable']);
  await expect(rows.filter({ has: page.locator('svg') })).toHaveCount(3);
  await expect(library.getByRole('button', { name: 'missing', exact: true })).toHaveCount(0);
  expect(reads.every(path => path === '/api/library/' || path === '/api/library/library.json')).toBe(true);
  expect(await library.boundingBox()).toEqual(bounds);
  await library.getByRole('button', { name: 'Unavailable', exact: true }).click();
  await expect(library.getByRole('alert')).toHaveText('The library has no such file.');
  expect(await library.boundingBox()).toEqual(bounds);
  await library.getByRole('button', { name: 'Nested', exact: true }).click();
  await expect(library.getByRole('group', { name: 'Find a case', exact: true })).toBeFocused();
  await expect(rows).toHaveText(['example']);
  await expect(rows).toHaveAccessibleDescription('Favorite');
  await expect(library.getByRole('alert')).toHaveCount(0);
  await expect(library.getByRole('navigation', { name: 'Folder' })).toContainText('Nested');
  expect(await library.boundingBox()).toEqual(bounds);
  expect(await library.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await library.textContent()).not.toContain('·');
  await search.fill('no matching case');
  await expect(library.getByText('No matching cases.')).toBeVisible();
  expect(await library.boundingBox()).toEqual(bounds);
  await search.fill('example');
  await expect(rows).toHaveText(['example']);
  await search.press('Enter');
  await expect(library).not.toBeVisible();
  await page.getByRole('button', { name: 'GridKit menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Case information', exact: true }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(fixture.header.case_name);
  await page.getByRole('button', { name: 'Close case information', exact: true }).click();
});

test('invalid favorites leave browsing usable and a later library open reads corrected metadata', async ({ page }) => {
  let info: unknown = { favorites: ['../example.case.json'] };
  await page.route('**/api/library/library.json', route => route.fulfill({ json: info }));
  await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'example.case.json', is_dir: false, size: 100 }] }));
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Open from library…', exact: true });
  await open.click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  await expect(library.getByRole('alert')).toContainText('Favorites could not be read from library.json.');
  await expect(library.locator('.library__entry')).toHaveText(['example']);
  await expect(library.getByRole('group', { name: 'Library view' })).toHaveCount(0);
  await library.getByRole('button', { name: 'Close library' }).click();
  info = { favorites: ['example.case.json'] };
  await open.click();
  await expect(library.getByRole('button', { name: 'example', exact: true })).toHaveAccessibleDescription('Favorite');
  await expect(library.getByRole('alert')).toHaveCount(0);
});

test('a UI without a library offers none', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Open file…', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toHaveCount(0);
});

test('finds a case in a folder of the library and opens it as any file opens', async ({ page }) => {
  await page.route('**/api/library/', route => route.fulfill({ json: [
    { name: 'IEEE/', size: 0, is_dir: true },
    { name: 'Another.case.json', size: 2000, mod_time: '2026-11-01T00:00:00Z', is_dir: false },
    { name: 'README.txt', size: 100, is_dir: false },
  ] }));
  await page.route('**/api/library/IEEE/', route => route.fulfill({ json: [{ name: 'Small example.case.json', size: 1426, is_dir: false }] }));
  await page.route('**/api/library/IEEE/Small%20example.case.json', route => route.fulfill({ json: fixture }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  await expect(library.getByRole('listitem')).toHaveCount(2);
  await library.getByRole('button', { name: /^IEEE/ }).click();
  await expect(library.getByRole('navigation', { name: 'Folder' })).toContainText('IEEE');
  await expect(library.getByRole('listitem')).toHaveText([/Small example/]);
  await library.getByRole('searchbox', { name: 'Find a case' }).fill('small');
  await library.getByRole('searchbox', { name: 'Find a case' }).press('Enter');
  await expect(library).not.toBeVisible();
  await page.getByRole('button', { name: 'GridKit menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Case information', exact: true }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(fixture.header.case_name);
  await page.getByRole('button', { name: 'Close case information', exact: true }).click();
});

test("shows a library that cannot be reached in the words given, and lists it once it answers", async ({ page }) => {
  let reachable = false;
  await page.route('**/api/library/', route => reachable ? route.fulfill({ json: [] })
    : route.fulfill({ status: 502, json: { code: 'unavailable', message: 'Cannot reach the library service at https://library.example.' } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  await expect(library.getByRole('alert')).toHaveText(/Cannot reach the library service at https:\/\/library\.example\./);
  reachable = true;
  await library.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(library.getByText('No cases here.')).toBeVisible();
  await library.getByRole('button', { name: 'Close library' }).click();
  await expect(page.getByRole('button', { name: 'Open from library…', exact: true })).toBeFocused();
});

test('closing the library while a case downloads opens nothing later', async ({ page }) => {
  await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'example.case.json', size: 1426, is_dir: false }] }));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/example.case.json', async route => {
    await waiting;
    await route.fulfill({ json: fixture }).catch(() => {});
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Library', exact: true });
  const download = page.waitForRequest('**/api/library/example.case.json');
  await library.getByRole('button', { name: /^example/ }).click();
  await download;
  await library.getByRole('button', { name: 'Close library' }).click();
  release();
  await expect(page.getByRole('region', { name: 'Welcome', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'GridKit menu', exact: true })).toHaveCount(0);
});
