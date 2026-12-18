import config from '../public/config.json' with { type: 'json' };
import { readFile } from 'node:fs/promises';
import { test, expect, type Locator, type Page } from '@playwright/test';
import fixture from '../../../packages/solver/test/small.case.json' with { type: 'json' };
import emptyFixture from './fixtures/empty.case.json' with { type: 'json' };
import { caseCommand, geographyFixture, inputMenu, json, mappingMenu, openFiles, ranged, scalePanel, showSection } from './app.js';

async function openCase(page: Page, value: { readonly header: { readonly case_name: string }; readonly [key: string]: unknown } = fixture) {
  await openFiles(page, json('example.case.json', value));
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await showCaseInfo(page);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(value.header.case_name);
  await navigate(page, 'Model');
}

async function showCaseInfo(page: Page) {
  if (!await page.getByRole('dialog', { name: 'Case information', exact: true }).isVisible()) {
    await caseCommand(page, 'Case information');
  }
}

async function selectClass(page: Page, key: string) {
  await page.getByRole('button', { name: 'Filter by class', exact: true }).click();
  const name = key ? JSON.parse(key)[1] as string : 'All classes';
  await page.getByRole('dialog', { name: 'Filter by class', exact: true }).getByRole('button', { name, exact: true }).click();
}

async function navigate(page: Page, section: string) {
  if (section === 'Info') { await showCaseInfo(page); return; }
  const close = page.getByRole('button', { name: 'Close case information', exact: true });
  if (await close.isVisible()) await close.click();
  if (['Buses', 'Devices', 'Signals'].includes(section)) {
    await page.getByRole('button', { name: 'Model', exact: true }).click();
    const key = section === 'Buses' ? JSON.stringify(['buses', 'Bus']) : section === 'Signals' ? JSON.stringify(['signals', 'Signal']) : '';
    await selectClass(page, key);
  } else {
    await page.getByRole('button', { name: section, exact: true }).click();
  }
}

async function downloadCase(page: Page, unfinished = false) {
  await showCaseInfo(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download case', exact: true }).click();
  if (unfinished) await page.getByRole('button', { name: 'Download unfinished case', exact: true }).click();
  const file = await downloading;
  return file;
}

async function openEmptyCase(page: Page) {
  await openCase(page, emptyFixture);
  await showCaseInfo(page);
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  // A test cannot answer the browser's save picker, so saves take the download path.
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
  // A library holding only its geography.
  await page.route('**/api/library/index.json', route => route.fulfill({ json: {
    files: [{ path: 'geography/borders.pmtiles', size: 2500 }, { path: 'geography/map.pmtiles', size: 1009336 }],
    geography: {
      default: 'states',
      sources: { base: { file: 'map.pmtiles', land: 'land', water: 'lakes', attribution: 'Example map' }, borders: { file: 'borders.pmtiles' } },
      views: {
        states: { label: 'States and provinces', layers: { base: ['coastline', 'state_province_boundaries'] } },
        districts: { label: 'Districts', layers: { base: ['coastline'], borders: ['country_boundaries'] } },
      },
    },
  } }));
  await page.route('**/api/library/geography/map.pmtiles', ranged(await geographyFixture()));
  await page.goto('./');
});

test('empty cases can be inspected without authoring controls', async ({ page }) => {
  await openCase(page, emptyFixture);
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Add model', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete selected element', exact: true })).toHaveCount(0);
  await expect(page.getByRole('grid', { name: 'All classes', exact: true })).toBeVisible();
});

test('case details and keyboard commands preserve the downloaded case', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit goes back a page on Backspace.");
  await openCase(page);
  await showCaseInfo(page);
  const info = page.getByRole('dialog', { name: 'Case information', exact: true });
  for (const input of await info.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
  await expect(info.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await grid.getByRole('gridcell', { name: 'North', exact: true }).click();
  for (const key of ['Delete', 'Backspace', 'Control+z', 'Control+Shift+z']) await grid.press(key);
  await expect(grid.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible();
  const downloaded = await downloadCase(page);
  expect(await readFile((await downloaded.path())!, 'utf8')).toBe(JSON.stringify(fixture));
  expect(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(false);
});

test('table defaults to Bus with header controls and read-only element properties', async ({ page }) => {
  await openCase(page);
  const header = page.locator('.app-header');
  await expect(header.getByRole('button', { name: 'Filter by class', exact: true })).toHaveAccessibleDescription('Bus');
  await expect(header.getByRole('button', { name: 'Columns', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Model', exact: true }).getByRole('button', { name: 'Columns', exact: true })).toHaveCount(0);
  const search = page.getByRole('searchbox', { name: 'Search elements' });
  await search.fill('North');
  await search.press('ArrowDown');
  await page.getByRole('grid', { name: 'Bus', exact: true }).press('Enter');
  const bus = page.getByRole('dialog', { name: 'Bus 1', exact: true });
  await expect(bus.getByLabel('Element name')).toHaveValue('North');
  for (const input of await bus.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
  await expect(bus.getByRole('button', { name: /Apply|Delete/ })).toHaveCount(0);
  await bus.getByRole('button', { name: 'Close', exact: true }).click();
  await search.fill('');
  await selectClass(page, JSON.stringify(['devices', 'Branch']));
  await page.getByRole('gridcell', { name: 'line-1', exact: true }).dblclick();
  const branch = page.getByRole('dialog', { name: 'Branch line-1', exact: true });
  await expect(branch.getByLabel('From bus')).toHaveAttribute('readonly', '');
  await expect(branch.getByLabel('To bus')).toHaveAttribute('readonly', '');
  await expect(branch.getByRole('combobox')).toHaveCount(0);
  await branch.getByRole('button', { name: 'Close', exact: true }).click();
  await selectClass(page, '');
  await search.fill('future-1');
  await page.getByRole('gridcell', { name: 'future-1', exact: true }).dblclick();
  const unknown = page.getByRole('dialog', { name: 'FutureDevice future-1' });
  for (const input of await unknown.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
});

test('columns reorder by grip and keyboard and toggle visibility independently', async ({ page }) => {
  await openCase(page);
  const trigger = page.getByRole('button', { name: 'Columns', exact: true });
  await trigger.click();
  const panel = page.getByRole('dialog', { name: 'Columns' });
  const order = panel.getByRole('button', { name: /^Reorder / });
  const first = panel.getByRole('button', { name: 'Reorder Name', exact: true });
  // Wait for the popover to settle before measuring the drop target.
  await first.locator('[data-grip]').hover();
  const second = (await order.nth(1).boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, second.y + second.height - 3);
  await page.mouse.up();
  await expect(order.last()).toHaveAccessibleName('Reorder Name');
  const heads = page.getByRole('grid').getByRole('columnheader');
  await expect(heads.last()).toHaveAttribute('data-column', 'name');
  await panel.getByRole('button', { name: 'Show Name', exact: true }).click();
  await expect(heads).toHaveCount(2);
  await first.press('ArrowUp');
  await expect(order.first()).toHaveAccessibleName('Reorder Name');
  await panel.getByRole('button', { name: 'Show Name', exact: true }).click();
  await expect(heads.nth(1)).toHaveAttribute('data-column', 'name');
  await panel.getByRole('button', { name: 'Move column down' }).click();
  await expect(heads.last()).toHaveAttribute('data-column', 'name');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('column widths preview, cancel and persist independently of sorting and selection', async ({ page }) => {
  await openCase(page);
  await selectClass(page, '');
  const grid = page.getByRole('grid', { name: 'All classes' });
  const header = grid.locator('[role="columnheader"][data-column="class"]');
  const handle = header.getByRole('separator');
  await header.getByRole('button').click();
  await grid.getByRole('gridcell', { name: 'North', exact: true }).click();
  const selected = grid.getByRole('row', { selected: true });
  const prefs = () => page.evaluate(() => localStorage.getItem('gridkit.preferences'));
  const before = await prefs();
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y);
  await expect(header).toHaveCSS('width', '236px');
  await expect(selected.getByRole('gridcell').nth(1)).toHaveCSS('width', '236px');
  expect(await prefs()).toBe(before);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(header).toHaveCSS('width', '156px');
  expect(await prefs()).toBe(before);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 64, y);
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuenow', '220');
  await handle.press('Shift+ArrowRight');
  await expect(header).toHaveCSS('width', '260px');
  await handle.click();
  const input = header.getByRole('spinbutton');
  await input.fill('283');
  await input.press('Enter');
  await expect(handle).toBeFocused();
  await expect(selected).toContainText('North');
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await navigate(page, 'State');
  await expect(handle).toHaveAttribute('aria-valuenow', '156');
  await navigate(page, 'Model');
  await expect(header).toHaveCSS('width', '283px');
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  const columns = page.getByRole('dialog', { name: 'Columns', exact: true });
  await expect(columns.getByRole('spinbutton')).toHaveCount(0);
  await columns.getByRole('button', { name: 'Reset columns' }).click();
  await page.keyboard.press('Escape');
  await expect(header).toHaveCSS('width', '156px');
});

test('the event picker resizes its pinned ID locally', async ({ page }) => {
  await openCase(page);
  await navigate(page, 'Solver');
  await page.getByRole('button', { name: 'Add bus fault' }).click();
  const trigger = page.getByRole('combobox', { name: 'Event 1 bus' });
  await trigger.click();
  const picker = page.getByRole('grid', { name: 'Buses', exact: true });
  const handle = picker.getByRole('separator', { name: 'Resize ID column' });
  await handle.press('End');
  const max = Number(await handle.getAttribute('aria-valuemax'));
  expect(max).toBeLessThanOrEqual((await picker.boundingBox())!.width / 2);
  await expect(handle).toHaveAttribute('aria-valuenow', String(max));
  await handle.click();
  await picker.getByRole('spinbutton').fill('72');
  await picker.getByRole('spinbutton').press('Escape');
  await expect(handle).toHaveAttribute('aria-valuenow', String(max));
  await page.keyboard.press('Escape');
  await trigger.click();
  await expect(handle).toHaveAttribute('aria-valuenow', '96');
});

// The vertical span of the fixture's colored buses in the rendered frame.
function busSpan(network: Locator) {
  return network.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas, rgba = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    let first = height, last = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4, r = rgba[offset]!, g = rgba[offset + 1]!, b = rgba[offset + 2]!;
      // Measure the case against the pale map without assuming a particular voltage color.
      const brightest = Math.max(r, g, b);
      if (rgba[offset + 3] === 255 && brightest < 165 && brightest - Math.min(r, g, b) > 20) {
        first = Math.min(first, y);
        last = Math.max(last, y);
      }
    }
    return (last - first) / height;
  });
}

test('a map shows its case while geography loads and reports a missing map file', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/geography/map.pmtiles', async route => {
    await held;
    await route.fulfill({ status: 404, json: { code: 'missing', message: 'The library has no such file.' } });
  });
  const network = page.getByLabel('Network view'), exportButton = page.getByRole('button', { name: 'Export', exact: true });
  try {
    await openCase(page);
    await navigate(page, 'Network');
    await expect(network).toHaveCSS('opacity', '1');
    expect(await busSpan(network)).toBeGreaterThan(0.4);
    await expect(network).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('button', { name: 'Network options' })).toBeEnabled();
    await expect(network).toHaveAttribute('data-ready', 'false');
    await expect(exportButton).toBeDisabled();
  } finally { release(); }
  await expect(network).toHaveAttribute('data-ready', 'true');
  await expect(exportButton).toBeEnabled();
  const issue = page.getByRole('status').filter({ hasText: 'Map background incomplete.' });
  await expect(issue).toBeVisible({ timeout: 8_000 });
  await expect(issue).toHaveAttribute('title', /The library has no such file/);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await navigate(page, 'Model');
  await expect(issue).toBeHidden();
});

test('a transient tile failure recovers without interrupting the network', async ({ page }) => {
  const url = '**/api/library/geography/map.pmtiles';
  const bytes = await geographyFixture();
  let failed = '', recovered = false;
  await page.route(url, route => {
    const range = route.request().headers().range!;
    if (!failed) {
      failed = range;
      return route.fulfill({ status: 503, json: { code: 'unavailable', message: 'Tile interrupted.' } });
    }
    if (range === failed) recovered = true;
    return ranged(bytes)(route);
  });
  await openCase(page);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('[role="alert"], .map-issue')) document.body.dataset.interrupted = 'true';
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await navigate(page, 'Network');
  await expect.poll(() => recovered, { timeout: 8_000 }).toBe(true);
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).not.toHaveAttribute('data-interrupted', 'true');
});

test('loads configured geography on a visible map, retries and reopens a replaced map file', async ({ page }) => {
  const path = '**/api/library/geography/borders.pmtiles', bytes = await geographyFixture();
  await page.evaluate(() => localStorage.setItem('gridkit.renderer', JSON.stringify({ geography: 'districts' })));
  await page.reload();
  let online = false, replaced = false;
  const requests: (string | undefined)[] = [];
  await page.route(path, route => {
    const match = route.request().headers()['if-match'];
    requests.push(match);
    if (!online) return route.fulfill({ status: 503, json: { code: 'unavailable', message: 'Map offline.' } });
    if (match === '"before"') { replaced = true; return route.fulfill({ status: 412 }); }
    return ranged(bytes, replaced ? '"after"' : '"before"')(route);
  });
  await openCase(page, emptyFixture);
  await navigate(page, 'Network');
  await expect(page.getByLabel('Network view')).toHaveAttribute('aria-busy', 'false');
  expect(requests).toEqual([]);
  await openCase(page);
  await navigate(page, 'Network');
  const retry = page.getByRole('button', { name: 'Try map again' });
  await expect(retry).toBeVisible({ timeout: 8_000 });
  online = true;
  await retry.click();
  await expect.poll(() => requests.includes('"after"')).toBe(true);
  await expect(retry).toBeHidden();
});

test('renderer selection and view switching', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await openCase(page);
  await navigate(page, 'Network');
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  // A pixel-clamped unit radius must not inflate the first geographic fit to several degrees.
  expect(await busSpan(page.getByLabel('Network view'))).toBeGreaterThan(0.4);
  const options = page.getByRole('button', { name: 'Network options' });
  const menu = page.getByRole('menu', { name: 'Network options' });
  const projection = menu.getByRole('menuitem', { name: /^Projection/ });
  const projections = page.getByRole('menu', { name: 'Projection', exact: true });
  await options.press('ArrowDown');
  await expect(projection).toHaveAccessibleName('Projection Flat');
  await projection.press('ArrowRight');
  await expect(projections.getByRole('menuitemradio', { checked: true })).toBeFocused();
  await projections.getByRole('menuitemradio', { name: 'Globe', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(options).toBeFocused();
  await options.click();
  await expect(projection).toHaveAccessibleName('Projection Globe');
  await projection.click();
  await projections.getByRole('menuitemradio', { name: 'Flat', exact: true }).click();

  const url = '**/api/library/geography/borders.pmtiles';
  await page.route(url, ranged(await geographyFixture()));
  await options.click();
  const geography = menu.getByRole('menuitem', { name: /^Geography/ });
  await geography.press('ArrowRight');
  const layers = page.getByRole('dialog', { name: 'Geography', exact: true });
  await expect(layers.getByRole('radio', { name: 'States and provinces' })).toBeFocused();
  await layers.getByRole('radio', { name: 'None' }).check();
  await expect(layers.getByRole('checkbox', { name: 'Ocean' })).toHaveCount(0);
  const loaded = page.waitForRequest(url);
  await layers.getByRole('radio', { name: 'Districts' }).check();
  expect((await loaded).headers().range).toMatch(/^bytes=/);
  await layers.getByRole('checkbox', { name: 'Ocean' }).uncheck();
  await page.keyboard.press('Escape');
  await expect(geography).toBeFocused();
  await expect(geography).toContainText('Districts');
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  // Every property a signal maps to on each mark drawn, what is mapped beside what it reads.
  await page.getByRole('button', { name: 'Mappings', exact: true }).click();
  const mappings = page.getByRole('dialog', { name: 'Mappings', exact: true });
  const buses = mappings.getByRole('group', { name: 'Bus Mappings', exact: true });
  await expect(buses.locator('.c-action__label')).toHaveText(['Color', 'Radius', 'Bearing', 'Elevation', 'Label', 'Visibility']);
  await expect(buses.getByRole('button', { name: 'Color kv', exact: true })).toBeVisible();
  await expect(buses.getByRole('button', { name: 'Color kv', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(mappings).toBeHidden();
  await navigate(page, 'Model');
  await page.getByRole('searchbox', { name: 'Search elements' }).fill('North');
  await page.getByRole('gridcell', { name: 'North', exact: true }).dblclick();
  await expect(page.getByLabel('Element name')).toHaveValue('North');
  await page.getByRole('button', { name: 'Close element' }).click();
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toHaveAttribute('aria-current', 'page');
  await navigate(page, 'Model');
  await expect(page.getByRole('row', { selected: true })).toContainText('North');
  await navigate(page, 'Network');
  await openCase(page, { ...fixture, buses: fixture.buses.map(bus => ({
    ...bus, extension: { ...bus.extension, latitude: 200 },
  })) });
  await navigate(page, 'Network');
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await options.click();
  await expect(geography).toBeDisabled();
  await projection.click();
  const globe = projections.getByRole('menuitemradio', { name: 'Globe', exact: true });
  await expect(globe).toHaveAttribute('aria-disabled', 'true');
  await expect(globe).toHaveAttribute('title', 'Globe needs geographic bus coordinates');
  // Playwright treats an aria-disabled button as disabled; a person can still press it, and nothing happens. A forced click
  // skips waiting for the popover to settle where it opens; hovering first waits.
  await globe.hover();
  await globe.click({ force: true });
  await expect(globe).toHaveAttribute('aria-checked', 'false');
  await expect(projections).toBeVisible();
  expect(failures).toEqual([]);
});

test('exports a picture of the view as previewed, its choices kept for the next', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); });
  await openCase(page);
  await navigate(page, 'Network');
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await expect(dialog.getByRole('tab', { name: 'Image' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Copy', exact: true })).toBeDisabled();
  // Without a run there is only a picture to make, and Video says why.
  await dialog.getByRole('tab', { name: 'Video' }).click();
  await expect(dialog.getByRole('region', { name: 'Notifications' })).toContainText('Run a simulation to export a video.');
  await expect(dialog.getByRole('spinbutton', { name: 'Start', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Download', exact: true })).toBeDisabled();
  await dialog.getByRole('tab', { name: 'Image' }).click();
  await expect(dialog.getByRole('img', { name: 'The picture as it will be saved' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Enlarge preview' }).click();
  await expect(page.getByRole('dialog', { name: 'Export preview', exact: true }).getByRole('img')).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(dialog.getByRole('button', { name: 'Enlarge preview' })).toBeFocused();
  await dialog.getByLabel('Size', { exact: true }).selectOption({ label: '1920 × 1080' });
  await expect(dialog.locator('.summary')).toHaveText('1920 × 1080 px');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download', exact: true }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(`${fixture.header.case_name} network.png`);
  const png = await readFile((await file.path())!);
  expect([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', 1920, 1080]);
  await expect(dialog).toBeHidden();
  // The right-click menu opens it too, with the size chosen kept.
  const network = page.getByLabel('Network view'), box = (await network.boundingBox())!;
  await network.click({ button: 'right', position: { x: box.width - 4, y: box.height - 4 } });
  await page.getByRole('menuitem', { name: 'Export…', exact: true }).click();
  await expect(dialog.getByLabel('Size', { exact: true })).toHaveValue('slide');
  expect(failures).toEqual([]);
});

test('Settings retries a failed panel download without closing the case', async ({ page }) => {
  await openCase(page);
  const chunk = /PreferencesDialog-.*\.js$/;
  await page.route(chunk, route => route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } }));
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.focus();
  await settings.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByRole('alert')).toHaveText('Settings could not be loaded.');
  const details = dialog.locator('details');
  await expect(details.locator('p')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('p')).toBeVisible();
  const retry = dialog.getByRole('button', { name: 'Try again' });
  const reload = dialog.getByRole('button', { name: 'Reload formats' });
  await retry.click();
  await expect(reload).toBeVisible();
  await expect(dialog.getByText('Reloading closes the current case.')).toBeVisible();
  await page.unroute(chunk);
  await retry.click();
  await expect(dialog.getByRole('combobox', { name: 'Theme', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeFocused();
});

test('Settings opens once and commits the draft when storage is full', async ({ page }) => {
  await openCase(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/PreferencesDialog-.*\.js$/, async route => {
    await held;
    await route.continue();
  });
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.focus();
  await settings.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  const modal = page.getByRole('dialog', { name: 'Settings', exact: true });
  try {
    await expect(modal.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  } finally { release(); }

  await modal.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await modal.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(settings).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('alert').filter({ hasText: 'could not be saved' })).toBeVisible();
});

test('preferences draft, apply, reset, and persist', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openCase(page);
  const open = page.getByRole('button', { name: 'Settings', exact: true });
  await open.click();
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await open.click();
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('system');
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await open.click();
  await expect(page.getByRole('spinbutton', { name: 'Label limit', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openCase(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reset Theme', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(failures).toEqual([]);
});

test('rendering failure leaves table and files usable', async ({ page }) => {
  // No WebGL2, as with hardware acceleration off or a blocked GPU.
  await page.addInitScript(() => {
    type Canvas = { prototype: { getContext(id: string, ...options: unknown[]): unknown } };
    const canvases: Canvas[] = typeof OffscreenCanvas === 'function' ? [HTMLCanvasElement, OffscreenCanvas] : [HTMLCanvasElement];
    for (const { prototype } of canvases) {
      const getContext = prototype.getContext;
      prototype.getContext = function (id, ...options) { return id === 'webgl2' ? null : getContext.call(this, id, ...options); };
    }
  });
  await page.reload();
  await openCase(page);
  await navigate(page, 'Network');
  await expect(page.getByRole('alert')).toContainText('Rendering is unavailable. This browser has no WebGL2.');
  await navigate(page, 'Model');
  await expect(page.getByRole('grid', { name: 'Bus' })).toBeVisible();
  const downloaded = await downloadCase(page);
  expect(await downloaded.failure()).toBeNull();
});

test('fits plane vertices when every mapped elevation is missing', async ({ page }) => {
  const errors: string[] = [];
  const buses = { id: 'buses', target: { collection: 'buses', class: 'Bus' }, kind: 'vertices',
    options: { elevation: '$placement.network.y' } };
  await page.route('**/config.json', route => route.fulfill({ json: { ...config, renderer: { network: { space: 'plane', marks: [buses] } } } }));
  await page.reload();
  // The reload cancels pending requests on the preceding page.
  page.on('pageerror', error => errors.push(error.message));
  await openCase(page);
  await navigate(page, 'Network');
  const network = page.getByLabel('Network view', { exact: true });
  await expect(network).toHaveAttribute('data-ready', 'true');
  const box = (await network.boundingBox())!;
  await network.click({ button: 'right', position: { x: box.width - 4, y: box.height - 4 } });
  await page.getByRole('menuitem', { name: 'Fit view', exact: true }).click();
  await expect(network).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a stalled graphics download reports a failure and can be retried', async ({ page }) => {
  // Shorten the runtime's normal 30-second wait without changing production behavior.
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = milliseconds => timeout(Math.min(milliseconds, 1500));
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*.wasm', async route => { await held; await route.continue().catch(() => {}); });
  try {
    await page.reload();
    await openFiles(page, json('example.case.json', fixture));
    await expect(page.getByRole('progressbar', { name: 'Loading network' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Model', exact: true })).toHaveCount(0);
    const header = page.getByRole('banner'), bounds = await header.boundingBox();
    await expect(page.getByRole('alert')).toContainText('Rendering is unavailable.');
    expect(await header.boundingBox()).toEqual(bounds);
    await page.getByRole('button', { name: 'Try rendering again', exact: true }).click();
    await expect(page.getByRole('progressbar', { name: 'Loading network' })).toBeVisible();
    await navigate(page, 'Model');
    await expect(page.getByRole('grid', { name: 'Bus', exact: true })).toBeVisible();
  } finally { release(); }
});

test('a phone-width layout keeps every control in view without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  const caseName = 'Regional transmission planning case '.repeat(6).trim();
  await openCase(page, { ...fixture, header: { ...fixture.header, case_name: caseName } });
  const caseMenu = page.getByRole('button', { name: `Case menu, ${caseName}`, exact: true });
  await expect(caseMenu).toBeInViewport();
  expect(await caseMenu.locator('span').evaluate(label => label.clientWidth > 0 && label.scrollWidth > label.clientWidth)).toBe(true);
  await expect(page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Export', exact: true })).toBeInViewport();
  await expect(page.locator('.app-header').getByRole('button', { name: 'Download case', exact: true })).toHaveCount(0);
  expect(await page.locator('.app-header').evaluate(header => header.lastElementChild?.classList.contains('header-table'))).toBe(true);
  await showCaseInfo(page);
  await expect(page.getByRole('button', { name: 'Download case', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Discard case', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Power base (VA)')).toBeInViewport();
  expect(await page.locator('.property-list:visible').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await navigate(page, 'Buses');
  await expect(page.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('gridcell', { name: 'North', exact: true }).dblclick();
  await expect(page.getByRole('dialog', { name: 'Bus 1' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
});

test('keeps the case controls and partition details usable on narrow and short screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openFiles(page, json('example.case.json', fixture), json('example.partition.json', {
    name: 'Grid', partitions: [{ name: 'Region'.repeat(12), internal: [1], external: [2] }, { name: 'South', external: [2] }],
  }));
  await (await inputMenu(page, 'Partition')).getByRole('menuitemradio', { name: 'Default Partition' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Partition loaded' })).toBeVisible();
  const header = page.locator('.app-header');
  expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight < 80)).toBe(true);
  await showCaseInfo(page);
  const info = page.getByRole('dialog', { name: 'Case information' });
  const picker = info.getByRole('combobox', { name: 'Case section' });
  await picker.selectOption('partition');
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 660, height: 360 }]) {
    await page.setViewportSize(size);
    await expect(picker).toHaveValue('partition');
    await expect(info.getByRole('columnheader', { name: 'External buses' })).toBeInViewport();
    expect(await info.locator('.property-list').evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight > 160)).toBe(true);
  }
});

test('context menus select what they open over and run its commands', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'An iPad has no right-click.');
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await openCase(page);
  const menu = page.getByRole('menu'), labels = menu.locator('[role="menuitem"] > span');
  // A row's menu selects the row; Escape closes it and gives focus back.
  const grid = page.getByRole('grid', { name: 'Bus', exact: true }), north = grid.getByRole('gridcell', { name: 'North', exact: true });
  await north.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName('Bus 1');
  await expect(labels).toHaveText(['Simulate fault', 'More…', 'Show in Network', 'Show in State', 'Properties']);
  await expect(menu.getByRole('menuitem', { name: 'Simulate fault', exact: true })).toBeFocused();
  await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name: 'Properties', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  // The table exposes branch properties and returns focus to its grid.
  await selectClass(page, JSON.stringify(['devices', 'Branch']));
  const branchGrid = page.getByRole('grid', { name: 'Branch', exact: true });
  const line = branchGrid.getByRole('gridcell', { name: 'line-1', exact: true });
  await line.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName('Branch line-1');
  await menu.getByRole('menuitem', { name: 'Properties', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Branch line-1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close element', exact: true }).click();
  await expect(branchGrid).toBeFocused();
  // The case opened on the network, which was left before it settled; shown at last, it frames its rows, so a point
  // along the branch, off its middle, is on it. The network edits nothing, so its menus offer no Delete.
  await page.emulateMedia({ colorScheme: 'light' });
  const search = page.getByRole('searchbox', { name: 'Search elements' });
  await search.fill('North');
  await navigate(page, 'Network');
  const network = page.getByLabel('Network view');
  await expect(network).toHaveAttribute('data-ready', 'true');
  const box = (await network.boundingBox())!;
  await expect(async () => {
    await network.click({ button: 'right', position: { x: box.width / 2 + 63, y: box.height / 2 - 77 } });
    await expect(menu).toHaveAccessibleName('Branch line-1', { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await expect(labels).toHaveText(['Simulate line opening', 'More…', 'Show in Model', 'Show in State', 'Properties']);
  await menu.getByRole('menuitem', { name: 'Show in Model' }).click();
  await expect(branchGrid).toBeFocused();
  await expect(branchGrid.getByRole('row', { selected: true })).toContainText('line-1');
  await expect(search).toHaveValue('');
  await navigate(page, 'Network');
  // Empty space offers the view's own commands, kept on screen by a corner.
  await network.click({ button: 'right', position: { x: box.width - 4, y: box.height - 4 } });
  await expect(menu).toHaveAccessibleName('Network');
  await expect(labels).toHaveText(['Fit view', 'Export…']);
  const placed = (await menu.boundingBox())!;
  expect(placed.x + placed.width).toBeLessThanOrEqual(1280 - 8);
  expect(placed.y + placed.height).toBeLessThanOrEqual(844 - 8);
  await menu.getByRole('menuitem', { name: 'Fit view', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(network).toBeFocused();
  expect(failures).toEqual([]);
});

test('edited settings never prompt on reload or case close', async ({ page }) => {
  const prompts: string[] = [];
  page.removeAllListeners('dialog');
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  await openCase(page);
  await navigate(page, 'Solver');
  await page.getByLabel('Duration', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Interaction', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).fill('15');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await openCase(page);
  await navigate(page, 'Solver');
  await page.getByLabel('Duration', { exact: true }).fill('3');
  await caseCommand(page, 'Close case');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open from library…' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(prompts).toEqual([]);
  expect(await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented;
  })).toBe(false);
});

test('interaction preferences apply and reset', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openCase(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const category = (name: string) => dialog.getByRole('navigation').getByRole('button', { name, exact: true });
  await category('Interaction').click();
  await expect(page.getByLabel('Interaction scope')).toHaveCount(0);
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).fill('14');
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).press('Tab');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.reload();
  await openCase(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await category('Interaction').click();
  await expect(page.getByLabel('Interaction scope')).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' })).toHaveValue('14');
  await page.getByRole('button', { name: 'Reset Interaction section' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' })).toHaveValue('6');
  expect(errors).toEqual([]);
});

test('10k bus tables keep DOM bounded and properties read-only', async ({ page }) => {
  await openCase(page, { ...fixture, buses: Array.from({ length: 10_000 }, (_, i) => ({ ...fixture.buses[0]!, number: i + 1, name: 'Bus ' + (i + 1) })) });
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await grid.getByRole('gridcell', { name: 'Bus 1', exact: true }).click();
  await grid.press('End');
  await expect(grid.getByRole('gridcell', { name: 'Bus 10000', exact: true })).toBeInViewport();
  expect(await grid.getByRole('row').count()).toBeLessThan(70);
  await grid.press('Enter');
  await expect(page.getByLabel('Element name')).toHaveValue('Bus 10000');
  await expect(page.getByLabel('Element name')).toHaveAttribute('readonly', '');
});

test('case issues open read-only properties and preserve unfinished downloads', async ({ page }) => {
  const incomplete = { ...fixture, devices: [{ ...fixture.devices[0]!, ports: { bus1: 1 } }] };
  await openCase(page, incomplete);
  await showCaseInfo(page);
  await page.getByRole('button', { name: 'Download case', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Needs attention', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View Branch line-1', exact: true }).click();
  await expect(page.getByLabel('To bus')).toHaveValue('Not connected');
  await expect(page.getByLabel('To bus')).toHaveAttribute('readonly', '');
  await page.getByRole('button', { name: 'Close element', exact: true }).click();
  const downloaded = await downloadCase(page, true);
  const saved = JSON.parse(await readFile((await downloaded.path())!, 'utf8'));
  expect(saved).toEqual(incomplete);
});

test('a case opened while latkit still loads draws once it has', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*.wasm', async route => { await held; await route.continue(); });
  await page.reload();
  // Errors on the reloaded page only: WebKit reports the first page's requests that the reload cancels as access control failures.
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await openEmptyCase(page);
  await navigate(page, 'Network');
  release();
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  expect(failures).toEqual([]);
});


test('state mappings survive changes of saved state', async ({ page }) => {
  const snapshot = (Vr: number) => ({ header: {}, buses: { 1: { Vr, Vi: 0 }, 2: { Vr, Vi: 0 } } });
  await openFiles(page, json('example.case.json', fixture), json('example.state.json', snapshot(1.02)), json('example.peak.state.json', snapshot(0.94)));
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'State', exact: true }).getByRole('menuitemradio', { name: 'Vr', exact: true }).click();
  await page.keyboard.press('Escape');
  for (const choice of ['peak', 'Default State']) {
    await (await inputMenu(page, 'State')).getByRole('menuitemradio', { name: choice, exact: true }).click();
    await page.getByRole('button', { name: 'Network', exact: true }).click();
    await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'State', exact: true }).click();
    const cells = page.getByRole('gridcell', { name: choice === 'peak' ? '0.94' : '1.02', exact: true });
    await expect(cells).toHaveCount(2);
  }
  const color = await mappingMenu(page, 'Bus', 'Color');
  await expect(color.getByRole('group', { name: 'State', exact: true }).getByRole('menuitemradio', { name: 'Vr', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect((await scalePanel(page, 'Bus', 'Color')).getByRole('radio', { name: 'Whole case', exact: true })).toBeChecked();
});

test('mappings apply, scale and restore only from the network header', async ({ page }) => {
  await openCase(page);
  // A table column has no mappings: only a calculated one has a menu.
  const id = page.locator('[role="columnheader"][data-column="id"]');
  await page.getByRole('button', { name: 'Sort by ID', exact: true }).press('Shift+F10');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(id.getByRole('button', { name: /column options$/ })).toHaveCount(0);
  await navigate(page, 'Network');
  const mappings = page.getByRole('button', { name: 'Mappings', exact: true });
  await mappings.click();
  const list = page.getByRole('dialog', { name: 'Mappings', exact: true });
  await expect(list.getByRole('heading')).toHaveText(['Bus Mappings', 'Branch Mappings']);
  await expect(list.locator('summary')).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^Color change position/ })).toBeVisible();
  const radius = list.getByRole('group', { name: 'Bus Mappings', exact: true }).getByRole('button', { name: /^Radius/ });
  const restore = list.getByRole('button', { name: 'Reset case mappings', exact: true });
  await expect(radius.locator('.c-action__detail')).toHaveCount(0);
  await expect(restore).toBeDisabled();
  await radius.focus();
  await page.keyboard.press('ArrowRight');
  const menu = page.getByRole('menu', { name: 'Bus radius', exact: true });
  await expect(menu.getByRole('menuitemradio').first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(menu).toBeHidden();
  await expect(radius).toBeFocused();
  await expect(list).toBeVisible();
  await radius.click();
  // A size reads numbers only.
  await expect(menu.getByRole('menuitemradio', { name: 'name', exact: true })).toHaveCount(0);
  await menu.getByRole('menuitemradio', { name: 'number', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(radius.locator('.c-action__detail')).toHaveText('number');
  const savedRenderer = () => page.evaluate(() => JSON.parse(localStorage.getItem('gridkit.renderer') ?? '{}'));
  expect(await savedRenderer()).not.toHaveProperty('mappings');
  await radius.click();
  await expect(menu.getByRole('menuitemradio', { name: 'number', exact: true })).toHaveAttribute('aria-checked', 'true');
  // Scales sets how it reads, at once.
  const output = (panel: Locator) => panel.getByRole('group', { name: 'Radius', exact: true }).getByRole('spinbutton', { name: 'Maximum', exact: true });
  await output(await scalePanel(page, 'Bus', 'Radius')).fill('16');
  await page.keyboard.press('Escape');
  const scales = page.getByRole('dialog', { name: 'Scales', exact: true });
  await expect(scales.getByRole('button', { name: /^Radius/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(scales).toBeHidden();
  await expect(output(await scalePanel(page, 'Bus', 'Radius'))).toHaveValue('16');
  await page.reload();
  await openCase(page);
  const fresh = await mappingMenu(page, 'Bus', 'Radius');
  await expect(fresh.getByRole('menuitemradio', { name: 'number', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('ArrowLeft');
  await expect(restore).toBeDisabled();
  const color = await mappingMenu(page, 'Bus', 'Color');
  await expect(color.getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(color.getByRole('menuitemradio', { name: 'None', exact: true })).toHaveCount(0);
  await color.getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true }).click();
  await expect(restore).toBeEnabled();
  await expect(list.getByRole('group', { name: 'Bus Mappings', exact: true }).getByRole('button', { name: /^Color/ }).locator('.c-action__detail')).toHaveCount(0);
  // Choosing what the default reads keeps nothing of its own.
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true }).click();
  await expect(restore).toBeDisabled();
  // Every mapping restores at once.
  await (await mappingMenu(page, 'Bus', 'Label')).getByRole('menuitemradio', { name: 'name', exact: true }).click();
  await expect(list.getByRole('group', { name: 'Bus Mappings', exact: true }).getByRole('button', { name: /^Label/ }).locator('.c-action__detail')).toHaveText('name');
  await expect(restore).toBeEnabled();
  await restore.click();
  expect(await savedRenderer()).not.toHaveProperty('mappings');
  await expect(restore).toBeDisabled();
});

test('case mappings are independent in two tabs and reset on closing the same case', async ({ page, context }) => {
  await openCase(page);
  await (await mappingMenu(page, 'Bus', 'Radius')).getByRole('menuitemradio', { name: 'number', exact: true }).click();
  const other = await context.newPage();
  await other.goto('./');
  await openCase(other);
  const choice = (tab: Page) => tab.getByRole('menuitemradio', { name: 'number', exact: true });
  await mappingMenu(other, 'Bus', 'Radius');
  await expect(choice(other)).toHaveAttribute('aria-checked', 'false');
  await other.close();
  await mappingMenu(page, 'Bus', 'Radius');
  await expect(choice(page)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  await openCase(page);
  await mappingMenu(page, 'Bus', 'Radius');
  await expect(choice(page)).toHaveAttribute('aria-checked', 'false');
});

test('applies branch symbols and drawing coordinates', async ({ page }) => {
  await openCase(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await showSection(page.getByRole('dialog', { name: 'Settings', exact: true }), 'Network');
  await page.getByLabel('Coordinates', { exact: true }).selectOption('plane');
  await page.getByLabel('Drawing Y axis').selectOption('down');
  const resetBranches = page.getByRole('button', { name: 'Reset branches', exact: true });
  await expect(resetBranches).toBeHidden();
  await page.getByLabel('Bus shape').selectOption('symbol');
  await expect(page.getByLabel('Bus symbol preview')).toBeVisible();
  await page.getByLabel('Bus symbol outline').check();
  await page.getByLabel('Bus symbol stroke width units').selectOption('units');
  await page.getByLabel('Edge attachment').selectOption('nearest');
  await expect(resetBranches).toBeVisible();
  await page.getByLabel('Endpoint color transition').selectOption('gradual');
  await page.getByLabel('Blend Start').fill('0.3');
  await page.getByLabel('Blend Start').press('Tab');
  await page.getByRole('button', { name: 'Add marker', exact: true }).click();
  await page.getByRole('button', { name: 'Add marker', exact: true }).click();
  await page.getByRole('button', { name: 'Remove marker 2', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add marker', exact: true })).toBeFocused();
  await expect(page.getByLabel('Marker 2 shape')).toHaveCount(0);
  await page.getByLabel('Marker 1 Size units').selectOption('units');
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await page.getByLabel('Marker 1 Position').fill('1.1');
  await expect(apply).toBeDisabled();
  await page.getByLabel('Marker 1 Position').fill('0.4');
  await expect(apply).toBeEnabled();
  await page.getByLabel('Marker 1 Position').press('Tab');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gridkit.renderer')!));
  expect(saved.network.space.plane.y).toBe('down');
  expect(saved.styles.branches).toMatchObject({ meet: 'nearest', blend: [0, 1], 'blend.0': 0.3,
    'markers.0': { marker: 'rectangle', at: 0.5 }, 'markers.0.at': 0.4, 'markers.0.size': { units: 1 } });
  await navigate(page, 'Network');
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
});

test('edits an ordinal palette by color index and preserves its implicit values', async ({ page }) => {
  const buses = { id: 'buses', target: { collection: 'buses', class: 'Bus' }, kind: 'vertices', options: {
    color: { value: '$params.kv', colormap: { kind: 'categorical', colors: ['#ff0000', '#0000ff'] } },
  } };
  await page.route('**/config.json', route => route.fulfill({ json: { ...config, renderer: { network: { marks: [buses] } } } }));
  await page.reload();
  await openCase(page);
  await scalePanel(page, 'Bus', 'Color');
  await expect(page.getByLabel('Category 2 value')).toHaveValue('1');
  await expect(page.getByLabel('Category 2 value')).not.toBeEditable();
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByLabel('Category 1 color')).toHaveValue('#ff0000');
  await page.getByLabel('Category 3 label').fill('Spare');
  await page.getByLabel('Category 3 label').press('Tab');
  await page.getByRole('button', { name: 'Remove category 1' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await scalePanel(page, 'Bus', 'Color');
  await expect(page.getByLabel('Category 1 color')).toHaveValue('#0000ff');
  await expect(page.getByLabel('Category 2 color')).toHaveValue('#0072b2');
  await expect(page.getByLabel('Category 2 label')).toHaveValue('Spare');
  await expect(page.getByLabel('Category 2 value')).toHaveValue('1');
});

