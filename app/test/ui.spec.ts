import config from '../public/config.json' with { type: 'json' };
import { readFile } from 'node:fs/promises';
import { test, expect, type Locator, type Page } from '@playwright/test';
import fixture from 'formats/test/small.case.json' with { type: 'json' };
import { engineFile } from './fixtures/completed-run.js';
import emptyFixture from './fixtures/empty.case.json' with { type: 'json' };
import { addCurvePoint, smoothCurve, closeDialog, closeDock, openCurve, caseCommand, dockOpener, inputMenu, json, mappingMenu, mappingPicker, mappingRow, openDock, openFiles, closeMappings, editMapping, reload, showSection, showTable } from './app.js';

async function openCase(page: Page, value: { readonly header: { readonly case_name: string }; readonly [key: string]: unknown } = fixture) {
  await openFiles(page, json('example.case.msgpack', value));
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await showCaseInfo(page);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(value.header.case_name);
  await navigate(page, 'Parameters');
}

async function showCaseInfo(page: Page) {
  if (!await page.getByRole('dialog', { name: 'Case information', exact: true }).isVisible()) {
    await caseCommand(page, 'Case information');
  }
}

async function selectClass(page: Page, key: string) {
  await page.getByRole('button', { name: /^Filter by class: / }).click();
  const name = key ? JSON.parse(key)[1] as string : 'All classes';
  await page.getByRole('dialog', { name: 'Filter by class', exact: true }).getByRole('button', { name: new RegExp(`^${name} [\\d,]+$`) }).click();
}

async function navigate(page: Page, section: string) {
  if (section === 'Info') { await showCaseInfo(page); return; }
  const close = page.getByRole('button', { name: 'Close case information', exact: true });
  if (await close.isVisible()) await close.click();
  if (['Buses', 'Devices', 'Signals'].includes(section)) {
    await showTable(page, 'Parameters');
    const key = section === 'Buses' ? JSON.stringify(['buses', 'Bus']) : section === 'Signals' ? JSON.stringify(['signals', 'Signal']) : '';
    await selectClass(page, key);
  } else await showTable(page, section as 'Parameters' | 'State');
}

async function downloadCase(page: Page) {
  await showCaseInfo(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download case', exact: true }).click();
  const file = await downloading;
  return file;
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await page.route('https://library.gridkit.us/index.json', route => route.fulfill({ json: { files: [] } }));
  // Without GridKit's manifest the app labels a case itself, the same whatever a release says.
  await page.route(engineFile('component-manifest.json'), route => route.fulfill({ status: 404 }));
});

test('empty cases can be inspected without authoring controls', async ({ page }) => {
  await page.goto('./');
  await openCase(page, emptyFixture);
  await expect(page.getByText('No network elements', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add model', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete selected element', exact: true })).toHaveCount(0);
  await expect(page.getByRole('grid', { name: 'All classes', exact: true })).toBeVisible();
});

test('case details and keyboard commands preserve the downloaded case', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit goes back a page on Backspace.");
  await page.goto('./');
  await openCase(page);
  await showCaseInfo(page);
  const info = page.getByRole('dialog', { name: 'Case information', exact: true });
  await expect(info.getByRole('button', { name: 'Close case information', exact: true })).toBeFocused();
  await expect(info.getByLabel('Description')).toHaveValue(fixture.header.case_description);
  await expect(info.getByRole('heading', { name: 'Comments' })).toHaveCount(0);
  for (const input of await info.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
  await expect(info.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  await info.getByRole('button', { name: 'Close case information', exact: true }).click();
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await grid.getByRole('gridcell', { name: 'North', exact: true }).click();
  for (const key of ['Delete', 'Backspace', 'Control+z', 'Control+Shift+z']) await grid.press(key);
  await expect(grid.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible();
  const downloaded = await downloadCase(page);
  expect(await readFile((await downloaded.path())!)).toEqual(json('example.case.msgpack', fixture).buffer);
  expect(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(false);
});

test('table defaults to Bus with its controls above it and read-only element properties', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const panel = page.getByRole('region', { name: 'Model', exact: true });
  await expect(panel.getByRole('button', { name: 'Filter by class: Bus', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'State', exact: true })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Columns', exact: true })).toBeVisible();
  const search = panel.getByRole('searchbox', { name: 'Search elements' });
  await search.fill('North');
  await search.press('ArrowDown');
  await page.getByRole('grid', { name: 'Bus', exact: true }).press('Enter');
  const bus = page.getByRole('dialog', { name: 'Bus 1', exact: true });
  await expect(bus.getByLabel('Element name')).toHaveValue('North');
  for (const input of await bus.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
  await expect(bus.getByRole('button', { name: /Apply|Delete/ })).toHaveCount(0);
  await bus.getByRole('button', { name: 'Close element', exact: true }).click();
  await search.fill('');
  await selectClass(page, JSON.stringify(['devices', 'Branch']));
  await page.getByRole('gridcell', { name: 'line-1', exact: true }).dblclick();
  const branch = page.getByRole('dialog', { name: 'Branch line-1', exact: true });
  await expect(branch.getByLabel('From bus')).toHaveAttribute('readonly', '');
  await expect(branch.getByLabel('To bus')).toHaveAttribute('readonly', '');
  await expect(branch.getByRole('combobox')).toHaveCount(0);
  await branch.getByRole('button', { name: 'Close element', exact: true }).click();
  await selectClass(page, '');
  await search.fill('future-1');
  await page.getByRole('gridcell', { name: 'future-1', exact: true }).dblclick();
  const unknown = page.getByRole('dialog', { name: 'FutureDevice future-1' });
  for (const input of await unknown.locator('input, textarea').all()) await expect(input).toHaveAttribute('readonly', '');
});

test('columns reorder by grip and keyboard and toggle visibility independently', async ({ page }) => {
  await page.goto('./');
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

test('Tab reaches the rows, one head and its width, and the arrow keys the other heads', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const grid = page.getByRole('grid', { name: 'Bus', exact: true }), head = (name: string) => grid.getByRole('button', { name: 'Sort by ' + name, exact: true });
  await grid.focus();
  await page.keyboard.press('Tab');
  await expect(head('ID')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(head('Name')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(grid.getByRole('separator', { name: 'Resize Name column' })).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await grid.evaluate(grid => grid.contains(document.activeElement))).toBe(false);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(head('Name')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(head('ID')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(grid.locator('[data-column="id"]')).toHaveAttribute('aria-sort', 'ascending');
});

test('column widths preview, cancel and persist independently of sorting and selection', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  const header = grid.locator('[role="columnheader"][data-column="name"]');
  const handle = header.getByRole('separator');
  await header.getByRole('button').click();
  await grid.getByRole('gridcell', { name: 'North', exact: true }).click();
  const selected = grid.getByRole('row', { selected: true });
  const prefs = () => page.evaluate(() => localStorage.getItem('gridkit.preferences'));
  const before = await prefs();
  const width = Number(await handle.getAttribute('aria-valuenow'));
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y);
  await expect(header).toHaveCSS('width', `${width + 80}px`);
  await expect(selected.getByRole('gridcell').nth(1)).toHaveCSS('width', `${width + 80}px`);
  expect(await prefs()).toBe(before);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(header).toHaveCSS('width', `${width}px`);
  expect(await prefs()).toBe(before);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 64, y);
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 64));
  await handle.press('Shift+ArrowRight');
  await expect(header).toHaveCSS('width', `${width + 104}px`);
  await handle.click();
  const input = header.getByRole('spinbutton');
  await input.fill('283');
  await input.press('Enter');
  await expect(handle).toBeFocused();
  await expect(selected).toContainText('North');
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await navigate(page, 'State');
  await expect(selected).toContainText('North');
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await navigate(page, 'Parameters');
  await expect(header).toHaveCSS('width', '283px');
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  const columns = page.getByRole('dialog', { name: 'Columns', exact: true });
  await expect(columns.getByRole('spinbutton')).toHaveCount(0);
  await columns.getByRole('button', { name: 'Reset columns' }).click();
  await page.keyboard.press('Escape');
  await expect(header).toHaveCSS('width', `${width}px`);
});

test('columns show all they hold, and the search what is typed, on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('./');
  await openCase(page);
  const grid = page.getByRole('grid'), search = page.getByRole('searchbox', { name: 'Search elements' });
  const cut = () => grid.locator('.vt__cell > span, .vt__head-label').evaluateAll(all => all.filter(text => text.scrollWidth > text.clientWidth)
    .map(text => text.textContent));
  for (const key of ['', JSON.stringify(['buses', 'Bus']), JSON.stringify(['devices', 'Branch'])]) {
    await selectClass(page, key);
    await expect(grid.getByRole('gridcell').first()).toBeVisible();
    await expect.poll(cut).toEqual([]);
  }
  await search.fill('1');
  await expect(page.getByRole('region', { name: 'Model', exact: true }).getByText(/^\d+ match(es)?$/)).toBeVisible();
  expect((await search.boundingBox())!.width).toBeGreaterThan(50);
});

test('the event picker resizes its pinned ID locally', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  await openDock(page, 'Config');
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

const mapAsset = '**/assets/natural-earth-50m-*.pmtiles';
/** The case in the open Atlantic, where all the map draws under it is water. */
const offshore = { ...fixture, buses: fixture.buses.map(bus => ({ ...bus, extension: { ...bus.extension, longitude: bus.extension.longitude + 40 } })) };
/** Whether `network` draws a case offshore over water, as it does once its map is there. */
const overWater = (network: Locator) => network.evaluate((canvas: HTMLCanvasElement) => {
  const context = document.createElement('canvas').getContext('2d')!;
  context.fillStyle = getComputedStyle(canvas).getPropertyValue('--color-graph-water');
  context.fillRect(0, 0, 1, 1);
  const water = context.getImageData(0, 0, 1, 1).data, { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let covered = 0;
  for (let i = 0; i < data.length; i += 4) if ([0, 1, 2].every(channel => Math.abs(data[i + channel]! - water[channel]!) <= 2)) covered++;
  return covered > data.length / 8;
});

test('moving a dense network keeps the ocean visible without flashing an alert', async ({ page, isMobile }) => {
  // Place the network in the Atlantic so the water behind the buses is unambiguous.
  const buses = Array.from({ length: 10_000 }, (_, i) => ({
    ...fixture.buses[0]!, number: i + 1, name: 'Bus ' + (i + 1),
    extension: { longitude: -50 + (i % 100) / 10, latitude: 25 + Math.floor(i / 100) / 10 },
  }));
  await page.addInitScript(() => localStorage.setItem('gridkit.preferences', JSON.stringify({
    networkOceanColor: '#00ffff', networkGrid: false,
  })));
  await page.goto('./');
  await openCase(page, { ...fixture, buses, devices: [] });
  await closeDock(page);
  const network = page.getByLabel('Network view');
  await expect.poll(() => network.evaluate((canvas: HTMLCanvasElement) => {
    const [red, green, blue] = canvas.getContext('2d')!.getImageData(canvas.width / 2, 4, 1, 1).data;
    return red! < 10 && green! > 245 && blue! > 245;
  })).toBe(true);
  await expect(network).toHaveAttribute('data-ready', 'true');
  await network.hover();

  // Capture changes between Playwright polls, including one-frame gaps and transient alerts.
  const log = await network.evaluateHandle((canvas: HTMLCanvasElement) => {
    const state = { alerts: [] as string[], moved: false, lostOcean: false, reloaded: false };
    const observer = new MutationObserver(changes => {
      for (const change of changes) {
        if (change.target === canvas && change.oldValue === 'true') state.reloaded = true;
        for (const node of change.addedNodes) {
          if (node instanceof Element && node.matches('[role="alert"]')) state.alerts.push(node.textContent ?? '');
        }
      }
    });
    observer.observe(canvas, { attributeFilter: ['data-ready'], attributeOldValue: true });
    observer.observe(document.body, { childList: true, subtree: true });
    const context = canvas.getContext('2d')!;
    const pixels = () => context.getImageData(canvas.width / 2 - 48, canvas.height / 2 - 48, 96, 96).data;
    const before = pixels();
    let frame: number;
    function sample() {
      const data = pixels();
      state.moved ||= data.some((value, index) => value !== before[index]);
      state.lostOcean ||= !data.some((red, index) => index % 4 === 0 && red < 10 && data[index + 1]! > 245 && data[index + 2]! > 245);
      frame = requestAnimationFrame(sample);
    }
    sample();
    return { state, stop() { cancelAnimationFrame(frame); observer.disconnect(); return state; } };
  });
  if (isMobile) {
    const box = (await network.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
  } else await page.mouse.wheel(0, -520);
  await expect.poll(() => log.evaluate(log => log.state.moved)).toBe(true);
  expect(await log.evaluate(log => log.stop())).toEqual({ alerts: [], moved: true, lostOcean: false, reloaded: false });
});

test('a slow map does not delay the network or its export preview', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const requested = page.waitForRequest(mapAsset);
  await page.route(mapAsset, async route => { await held; await route.continue(); });
  await page.goto('./');
  const network = page.getByLabel('Network view');
  try {
    await openCase(page, offshore);
    await closeDock(page);
    expect((await requested).headers().range).toBeUndefined();
    await expect(network).toHaveAttribute('data-ready', 'true');
    expect(await busSpan(network)).toBeGreaterThan(0.4);
    expect(await overWater(network)).toBe(false);
    await caseCommand(page, 'Export');
    await expect(page.getByRole('img', { name: 'The picture as it will be saved' })).toBeVisible();
    await page.keyboard.press('Escape');
  } finally { release(); }
  await expect.poll(() => overWater(network)).toBe(true);
  await expect(network).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a missing map stays silent and the next case opened can recover', async ({ page }) => {
  const skipped = page.waitForEvent('console', message => message.type() === 'debug' && message.text().includes('Map background skipped'));
  await page.route(mapAsset, route => route.fulfill({ status: 404 }));
  await page.goto('./');
  const network = page.getByLabel('Network view');
  await openCase(page, offshore);
  await closeDock(page);
  await skipped;
  await expect(network).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: /^Case menu, / }).click();
  await expect(page.getByRole('menuitem', { name: 'Export', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await overWater(network)).toBe(false);
  await caseCommand(page, 'Close case');
  await page.unroute(mapAsset);
  await openCase(page, offshore);
  await closeDock(page);
  await expect.poll(() => overWater(network)).toBe(true);
});

test('a renderer can add an HTTPS map without changing the library', async ({ page }) => {
  const url = 'https://tiles.example.org/region.pmtiles';
  const geography = { region: { url, label: 'Region', lines: ['rivers'] } };
  await page.route('**/config.json', route => route.fulfill({ json: {
    ...config, library: null, renderer: { geography, preferences: { geography: 'region' } },
  } }));
  const body = await readFile(new URL('../../packages/network/src/natural-earth-50m.pmtiles', import.meta.url));
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => { await held; await route.fulfill({ body, headers: { 'Access-Control-Allow-Origin': '*' } }); });
  await page.goto('./');
  const network = page.getByLabel('Network view'), picture = () => network.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await openCase(page);
  await closeDock(page);
  await expect(network).toHaveAttribute('data-ready', 'true');
  let still = '';
  await expect.poll(async () => { const last = still; still = await picture(); return still === last; }).toBe(true);
  release();
  // The case lies on the Mississippi.
  await expect.poll(async () => await picture() !== still).toBe(true);
  await caseCommand(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await showSection(dialog, 'Network');
  await expect(dialog.getByRole('combobox', { name: 'Network Layers Geography' })).toHaveValue('region');
  await expect(dialog.getByRole('checkbox', { name: 'Network Layers Ocean' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('one map archive serves multiple cases without a library', async ({ page }) => {
  await page.route('**/config.json', route => route.fulfill({ json: { ...config, library: null } }));
  let requests = 0;
  await page.route(mapAsset, route => { requests++; return route.continue(); });
  await page.goto('./');
  // The page reads it once as it opens, before any case asks.
  await expect.poll(() => requests).toBe(1);
  await openCase(page, emptyFixture);
  await closeDock(page);
  await expect(page.getByLabel('Network view')).toHaveAttribute('aria-busy', 'false');
  for (const name of ['First', 'Second']) {
    await caseCommand(page, 'Close case');
    await openCase(page, { ...offshore, header: { ...fixture.header, case_name: name } });
    await closeDock(page);
    await expect.poll(() => overWater(page.getByLabel('Network view'))).toBe(true);
    await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
    expect(requests).toBe(1);
  }
});

test('renderer selection and table selection', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto('./');
  await openCase(page, offshore);
  await closeDock(page);
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  // A pixel-clamped unit radius must not inflate the first geographic fit to several degrees.
  expect(await busSpan(page.getByLabel('Network view'))).toBeGreaterThan(0.4);
  await expect(page.getByRole('button', { name: 'Network options' })).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const projection = dialog.getByRole('combobox', { name: 'Network Layers Projection' });
  const geography = dialog.getByRole('combobox', { name: 'Network Layers Geography' });
  const ocean = dialog.getByRole('checkbox', { name: 'Network Layers Ocean' });
  const edit = async () => {
    await caseCommand(page, 'Settings');
    await showSection(dialog, 'Network');
  };
  const close = async () => {
    await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  };
  await edit();
  await expect(projection).toBeInViewport();
  await expect(projection).toHaveValue('flat');
  await expect(geography).toHaveValue('states');
  await projection.selectOption('globe');
  await geography.selectOption('none');
  await expect(ocean).toBeDisabled();
  await close();
  const water = () => overWater(page.getByLabel('Network view'));
  await expect.poll(water).toBe(false);
  await edit();
  await expect(projection).toHaveValue('globe');
  await dialog.getByRole('button', { name: 'Reset Network Layers Projection', exact: true }).click();
  await expect(projection).toHaveValue('flat');
  await geography.selectOption('countries');
  await close();
  await expect.poll(water).toBe(true);
  await edit();
  await ocean.uncheck();
  await close();
  await expect.poll(water).toBe(false);
  // What is mapped has a row beside what it reads. Every other property a signal maps to on the mark can be added.
  await expect(await mappingRow(page, 'Bus', 'Color')).toHaveText(/Color\s*kv/);
  const buses = await mappingPicker(page, 'Bus');
  await expect(buses.locator('.c-action__label')).toHaveText(['Radius', 'Bearing', 'Elevation', 'Label', 'Visibility']);
  await expect(buses.getByRole('button', { name: 'Radius', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(buses).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add new mapping, Bus' })).toBeFocused();
  await closeMappings(page);
  await navigate(page, 'Parameters');
  await page.getByRole('searchbox', { name: 'Search elements' }).fill('North');
  await page.getByRole('gridcell', { name: 'North', exact: true }).dblclick();
  await expect(page.getByLabel('Element name')).toHaveValue('North');
  await page.getByRole('button', { name: 'Close element' }).click();
  await expect(page.getByRole('row', { selected: true })).toContainText('North');
  await closeDock(page);
  await caseCommand(page, 'Close case');
  await openCase(page, { ...fixture, buses: fixture.buses.map(bus => ({
    ...bus, extension: { ...bus.extension, latitude: 200 },
  })) });
  await closeDock(page);
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await edit();
  await expect(geography).toBeDisabled();
  await expect(ocean).toBeDisabled();
  await expect(projection.locator('option[value="globe"]')).toBeDisabled();
  await projection.selectOption('tilt');
  await close();
  expect(failures).toEqual([]);
});

test('exports a picture of the view as previewed, its choices kept for the next', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto('./');
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); });
  await openCase(page);
  await closeDock(page);
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  await caseCommand(page, 'Export');
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await expect(dialog.getByRole('tab', { name: 'Image' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Copy PNG', exact: true })).toBeDisabled();
  await expect(dialog.getByLabel('Width', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Quality', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Format', { exact: true }).selectOption('jpeg');
  await expect(dialog.getByLabel('Background', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Quality', { exact: true })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Download JPEG' })).toBeEnabled();
  await dialog.getByLabel('Format', { exact: true }).selectOption('png');
  // Without a run there is only a picture to make, and Video says why.
  await dialog.getByRole('tab', { name: 'Video' }).click();
  await expect(dialog.getByRole('tabpanel')).toContainText('Run a simulation to export a video.');
  await expect(dialog.getByRole('spinbutton', { name: 'Start', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await dialog.getByRole('tab', { name: 'Image' }).click();
  await expect(dialog.getByRole('img', { name: 'The picture as it will be saved' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Enlarge preview' }).click();
  const enlarged = page.getByRole('dialog', { name: 'Export preview', exact: true });
  await expect(enlarged.getByRole('img')).toBeVisible();
  await enlarged.getByRole('button', { name: 'Position network' }).press('ArrowRight');
  await enlarged.getByRole('button', { name: 'Zoom in' }).click();
  await expect(enlarged.getByRole('button', { name: 'Reset composition' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(dialog.getByRole('button', { name: 'Enlarge preview' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Reset composition' }).click();
  await expect(dialog.getByRole('button', { name: 'Reset composition' })).toBeDisabled();
  await dialog.getByLabel('Size', { exact: true }).selectOption({ label: '1920 × 1080' });
  await expect(dialog.locator('.summary')).toHaveText('1920 × 1080 px');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download PNG', exact: true }).click();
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
  await page.goto('./');
  await openCase(page);
  const chunk = /PreferencesDialog-.*\.js$/;
  await page.route(chunk, route => route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } }));
  const trigger = page.getByRole('button', { name: /^Case menu, / });
  await trigger.press('ArrowUp');
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByRole('alert')).toHaveText('Settings could not be loaded.');
  const details = dialog.locator('details');
  await expect(details.locator('p')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('p')).toBeVisible();
  const retry = dialog.getByRole('button', { name: 'Try again' });
  await retry.click();
  await expect(dialog.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await page.unroute(chunk);
  await retry.click();
  await expect(dialog.getByRole('combobox', { name: 'Theme', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(trigger).toBeFocused();
});

test('Settings opens once, and applies what storage has no room for', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/PreferencesDialog-.*\.js$/, async route => {
    await held;
    await route.continue();
  });
  const trigger = page.getByRole('button', { name: /^Case menu, / });
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  const modal = page.getByRole('dialog', { name: 'Settings', exact: true });
  try {
    await expect(modal.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  } finally { release(); }

  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await modal.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await modal.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be saved' })).toBeVisible();
});

test('preferences apply at once, reset, and persist', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('./');
  await openCase(page);
  await caseCommand(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const sections = ['Appearance', 'Network', 'Interaction', 'About'];
  await expect(dialog.locator('nav[aria-label="Settings section"] button')).toHaveText(sections);
  await expect(dialog.locator('select[aria-label="Settings section"] option')).toHaveText(sections);
  const search = dialog.getByRole('searchbox', { name: 'Search settings' });
  for (const query of ['export', 'row density']) {
    await search.fill(query);
    await expect(dialog.getByText('No settings found', { exact: true })).toBeVisible();
  }
  await search.clear();
  await expect(page.getByRole('spinbutton', { name: 'Label limit', exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(dialog.getByRole('button', { name: /^(Apply|Cancel)$/ })).toHaveCount(0);
  await reload(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await caseCommand(page, 'Settings');
  await page.getByRole('button', { name: 'Reset Theme', exact: true }).click();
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
  await page.goto('./');
  await openCase(page);
  await expect(page.getByRole('alert')).toContainText('WebGL2 unavailable.');
  await expect(page.getByRole('grid', { name: 'Bus' })).toBeVisible();
  // It covers nothing of the dock.
  const [alert, dock] = await Promise.all([page.getByRole('alert').boundingBox(), page.getByRole('region', { name: 'Model', exact: true }).boundingBox()]);
  expect(alert!.x + alert!.width <= dock!.x || alert!.y + alert!.height <= dock!.y).toBe(true);
  const downloaded = await downloadCase(page);
  expect(await downloaded.failure()).toBeNull();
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
    await page.goto('./');
    await openFiles(page, json('example.case.msgpack', fixture));
    await expect(page.getByRole('progressbar', { name: 'Loading network' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Model', exact: true })).toHaveCount(0);
    const header = page.getByRole('banner'), bounds = await header.boundingBox();
    await expect(page.getByRole('alert')).toContainText('Rendering is unavailable.');
    expect(await header.boundingBox()).toEqual(bounds);
    await page.getByRole('button', { name: 'Try rendering again', exact: true }).click();
    await expect(page.getByRole('progressbar', { name: 'Loading network' })).toBeVisible();
    await navigate(page, 'Parameters');
    await expect(page.getByRole('grid', { name: 'Bus', exact: true })).toBeVisible();
  } finally { release(); }
});

test('a phone-width layout keeps every control in view without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  const caseName = 'Regional transmission planning case '.repeat(6).trim();
  await openCase(page, { ...fixture, header: { ...fixture.header, case_name: caseName } });
  const caseMenu = page.getByRole('button', { name: `Case menu, ${caseName}`, exact: true });
  await expect(caseMenu).toBeInViewport();
  expect(await caseMenu.locator('span').evaluate(label => label.clientWidth > 0 && label.scrollWidth > label.clientWidth)).toBe(true);
  // The network has the page from edge to edge and to its foot.
  const view = (await page.getByRole('main').boundingBox())!;
  expect([view.x, view.width, view.y + view.height]).toEqual([0, 390, 844]);
  await expect(page.locator('.app-header').getByRole('button', { name: 'Download case', exact: true })).toHaveCount(0);
  await showCaseInfo(page);
  await expect(page.getByRole('button', { name: 'Download case', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Discard case', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Power base (VA)')).toBeInViewport();
  expect(await page.locator('.property-list:visible').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await navigate(page, 'Buses');
  await expect(page.getByRole('gridcell', { name: 'North', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Each tab lines up with the header and leaves its options accessible.
  const headerHeight = (await page.getByRole('banner').boundingBox())!.height;
  for (const tab of ['Config', 'Results', 'Mappings', 'Model'] as const) {
    await openDock(page, tab);
    const selected = page.getByRole('tab', { name: tab, exact: true });
    await expect(selected).toBeInViewport({ ratio: 1 });
    expect((await selected.boundingBox())!.height).toBe(headerHeight);
    await expect(page.getByRole('button', { name: tab + ' options', exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await closeDock(page);
  // What opens it again is clear of the case's name.
  await expect(dockOpener(page)).toBeInViewport({ ratio: 1 });
  const named = (await caseMenu.boundingBox())!;
  expect(named.x + named.width).toBeLessThanOrEqual((await dockOpener(page).boundingBox())!.x);
  await caseCommand(page, 'Settings');
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(caseMenu).toBeFocused();
  await page.setViewportSize({ width: 844, height: 390 });
  await caseCommand(page, 'Tutorials');
  await page.getByRole('dialog', { name: 'Tutorials', exact: true }).getByRole('button', { name: 'Close tutorials', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await navigate(page, 'Parameters');
  await page.getByRole('gridcell', { name: 'North', exact: true }).dblclick();
  await expect(page.getByRole('dialog', { name: 'Bus 1' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close element', exact: true })).toBeInViewport();
});

test('text twice its size keeps the labels of Config whole and its controls in the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await openCase(page);
  const config = await openDock(page, 'Config');
  await page.addStyleTag({ content: ':root { font-size: 200%; }' });
  const edge = (await config.boundingBox())!, run = (await config.getByRole('button', { name: 'Run simulation', exact: true }).boundingBox())!;
  expect(run.x + run.width).toBeLessThanOrEqual(edge.x + edge.width);
  // Two lines at most: none is broken within a word.
  expect(await config.locator('.property-label').evaluateAll(labels => labels.every(label => label.clientHeight <= 2.5 * parseFloat(getComputedStyle(label).lineHeight)))).toBe(true);
});

test('keeps the case controls and partition details usable on narrow and short screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  await openFiles(page, json('example.case.msgpack', fixture), json('example.partition.msgpack', {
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
  await page.goto('./');
  await openCase(page);
  const menu = page.getByRole('menu'), labels = menu.locator('[role="menuitem"] > span');
  // A row's menu selects the row; Escape closes it and gives focus back.
  const grid = page.getByRole('grid', { name: 'Bus', exact: true }), north = grid.getByRole('gridcell', { name: 'North', exact: true });
  await north.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName('Bus 1');
  await expect(labels).toHaveText(['Simulate fault', 'More…', 'Show state', 'Properties']);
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
  // With the dock closed the network frames its rows again, so a point along the branch, off its middle, is on it.
  await page.emulateMedia({ colorScheme: 'light' });
  const search = page.getByRole('searchbox', { name: 'Search elements' });
  await search.fill('North');
  await closeDock(page);
  const network = page.getByLabel('Network view');
  await expect(network).toHaveAttribute('data-ready', 'true');
  const box = (await network.boundingBox())!;
  await expect(async () => {
    await network.click({ button: 'right', position: { x: box.width / 2 + 63, y: box.height / 2 - 77 } });
    await expect(menu).toHaveAccessibleName('Branch line-1', { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await expect(labels).toHaveText(['Simulate line opening', 'More…', 'Show parameters', 'Show state', 'Properties']);
  await menu.getByRole('menuitem', { name: 'Show parameters' }).click();
  await expect(branchGrid).toBeFocused();
  await expect(branchGrid.getByRole('row', { selected: true })).toContainText('line-1');
  await expect(search).toHaveValue('');
  await closeDock(page);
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
  await page.goto('./');
  await openCase(page);
  await openDock(page, 'Config');
  await page.getByLabel('Duration', { exact: true }).fill('3');
  await caseCommand(page, 'Settings');
  await page.getByRole('button', { name: 'Interaction', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).fill('15');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await reload(page, { study: { tmax: 3 } });
  await openDock(page, 'Config');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('3');
  await caseCommand(page, 'Close case');
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open from library…' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(prompts).toEqual([]);
  expect(await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented;
  })).toBe(false);
});

test('a reload opens the case again with its state, solver file and mappings, until it is closed', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto('./');
  await openFiles(page, json('example.case.msgpack', fixture), json('example.state.msgpack', { header: {}, buses: { 1: { Vr: 1 } } }));
  await (await openDock(page, 'Config')).getByLabel('Duration', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Add bus fault', exact: true }).click();
  await (await mappingMenu(page, 'Bus', 'Radius')).getByRole('menuitemradio', { name: 'number', exact: true }).click();
  const radius = await editMapping(page, 'Bus', 'Radius'), curve = await openCurve(radius), point = curve.getByRole('button', { name: /^Point 2,/ });
  await point.press('ArrowDown');
  const edited = (await point.getAttribute('aria-label'))!;
  await closeDialog(curve);
  await reload(page, { study: { tmax: 3, events: [{ type: 'fault_on' }, { type: 'fault_off' }] },
    mappings: { buses: { radius: { field: 'number', curve: { anchors: [[0, 3], [1, expect.closeTo(11.91)]] } } } } });
  await expect(page.getByRole('region', { name: 'Welcome' })).toHaveCount(0);
  await expect((await openDock(page, 'Config')).getByLabel('Duration', { exact: true })).toHaveValue('3');
  await expect(page.getByRole('button', { name: /^Remove event / })).toHaveCount(2);
  await openCurve(await editMapping(page, 'Bus', 'Radius'));
  await expect(point).toHaveAccessibleName(edited);
  await closeDialog(curve);
  await expect((await inputMenu(page, 'State')).getByRole('menuitemradio', { name: 'Default State' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Welcome' })).toBeVisible();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  expect(failures).toEqual([]);
});

test('interaction preferences apply and reset', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await openCase(page);
  await caseCommand(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const category = (name: string) => dialog.getByRole('navigation').getByRole('button', { name, exact: true });
  await category('Interaction').click();
  await expect(page.getByLabel('Interaction scope')).toHaveCount(0);
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).fill('14');
  await page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' }).press('Tab');
  await reload(page);
  await caseCommand(page, 'Settings');
  await category('Interaction').click();
  await expect(page.getByLabel('Interaction scope')).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' })).toHaveValue('14');
  await page.getByRole('button', { name: 'Reset Interaction section' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Interaction Navigation Picking tolerance' })).toHaveValue('6');
  expect(errors).toEqual([]);
});

test('10k bus tables keep DOM bounded and properties read-only', async ({ page }) => {
  await page.goto('./');
  await openCase(page, { ...fixture, buses: Array.from({ length: 10_000 }, (_, i) => ({ ...fixture.buses[0]!, number: i + 1, name: 'Bus ' + (i + 1) })) });
  const grid = page.getByRole('grid', { name: 'Bus', exact: true });
  await grid.getByRole('gridcell', { name: 'Bus 1', exact: true }).click();
  // A scroll within a screen finds its rows there in the same frame, and moves no column.
  const heads = () => grid.getByRole('columnheader').evaluateAll(heads => heads.map(head => head.getBoundingClientRect().width));
  const widths = await heads();
  const uncovered = await grid.evaluate(async node => {
    let worst = 0;
    for (let at = 0; at < 20; at++) {
      node.scrollTop += node.clientHeight * 0.9;
      const box = node.getBoundingClientRect(), rows = [...node.querySelectorAll('[role="row"][data-key]')].map(row => row.getBoundingClientRect());
      worst = Math.max(worst, box.top + node.clientHeight - Math.max(...rows.map(row => row.bottom)));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    return worst;
  });
  expect(uncovered).toBeLessThanOrEqual(1);
  expect(await heads()).toEqual(widths);
  await grid.press('End');
  await expect(grid.getByRole('gridcell', { name: 'Bus 10000', exact: true })).toBeInViewport();
  // Three screens of rows are drawn, and the header.
  expect(await grid.getByRole('row').count()).toBeLessThan(100);
  await grid.press('Enter');
  await expect(page.getByLabel('Element name')).toHaveValue('Bus 10000');
  await expect(page.getByLabel('Element name')).toHaveAttribute('readonly', '');
});

test('an incomplete case shows what it holds and downloads unchanged', async ({ page }) => {
  const incomplete = { ...fixture, devices: [{ ...fixture.devices[0]!, ports: { bus1: 1 } }] };
  await page.goto('./');
  await openCase(page, incomplete);
  await navigate(page, 'Devices');
  await page.getByRole('grid').getByRole('gridcell', { name: 'line-1', exact: true }).dblclick();
  await expect(page.getByLabel('To bus')).toHaveValue('Not connected');
  await expect(page.getByLabel('To bus')).toHaveAttribute('readonly', '');
  await page.getByRole('button', { name: 'Close element', exact: true }).click();
  const downloaded = await downloadCase(page);
  const saved = await readFile((await downloaded.path())!);
  expect(saved.equals(json('example.case.msgpack', incomplete).buffer)).toBe(true);
});

test('a case opened while latkit still loads draws once it has', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*.wasm', async route => { await held; await route.continue(); });
  await page.goto('./');
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await openCase(page, emptyFixture);
  release();
  await expect(page.getByLabel('Network view')).toHaveAttribute('data-ready', 'true');
  expect(failures).toEqual([]);
});

test('state mappings survive changes of saved state', async ({ page }) => {
  const snapshot = (Vr: number) => ({ header: {}, buses: { 1: { Vr, Vi: 0 }, 2: { Vr, Vi: 0 } } });
  await page.goto('./');
  await openFiles(page, json('example.case.msgpack', fixture), json('example.state.msgpack', snapshot(1.02)), json('example.peak.state.msgpack', snapshot(0.94)));
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'State', exact: true }).getByRole('menuitemradio', { name: 'Vr', exact: true }).click();
  for (const choice of ['peak', 'Default State']) {
    await (await inputMenu(page, 'State')).getByRole('menuitemradio', { name: choice, exact: true }).click();
    await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await showTable(page, 'State');
    const cells = page.getByRole('gridcell', { name: choice === 'peak' ? '0.94000' : '1.02000', exact: true });
    await expect(cells).toHaveCount(2);
  }
  const color = await mappingMenu(page, 'Bus', 'Color');
  await expect(color.getByRole('group', { name: 'State', exact: true }).getByRole('menuitemradio', { name: 'Vr', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect((await editMapping(page, 'Bus', 'Color')).getByRole('combobox', { name: 'Extents' })).toHaveValue('shown');
});

test('the options open a closed dock on the chosen tab, and close it', async ({ page }) => {
  await page.goto('./');
  await openFiles(page, json('example.case.msgpack', fixture));
  const opener = dockOpener(page);
  await expect(page.getByRole('banner').getByRole('button', { name: /^(Mappings|Results|Model)$/ })).toHaveCount(0);
  const at = await opener.boundingBox();
  await opener.click();
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  await expect(tabs.getByRole('tab')).toHaveText(['Config', 'Results', 'Mappings', 'Model']);
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Config');
  await tabs.getByRole('tab', { name: 'Results' }).click();
  await expect(page.getByText('No results', { exact: true })).toBeVisible();
  // Docked right, the options of its tab are where the button that opened it was.
  await expect(opener).toHaveCount(0);
  expect(await page.getByRole('button', { name: 'Results options', exact: true }).boundingBox()).toEqual(at);
  await closeDock(page);
  await expect(opener).toBeVisible();
  await opener.click();
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Results');
  await expect(page.getByText('No results', { exact: true })).toBeVisible();
  await closeDock(page);
});

test('the dock opens and closes from its edge with the network beside it, or at once with less motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await openCase(page);
  await closeDock(page);
  /** How much of the dock shows in each frame until it rests, and how far the network's edge is from its own. */
  const watch = () => page.evaluate(() => new Promise<{ shown: number; gap: number }[]>(resolve => {
    const dock = document.querySelector<HTMLElement>('.app-dock')!, canvas = document.querySelector('canvas[aria-label="Network view"]')!, seen: { shown: number; gap: number }[] = [];
    const from = dock.hidden;
    requestAnimationFrame(function look() {
      if (dock.classList.contains('moving')) {
        const { left, width } = dock.getBoundingClientRect(), away = parseFloat(getComputedStyle(dock).getPropertyValue('--away')) / 100 * width;
        seen.push({ shown: width - away, gap: Math.abs(left + away - canvas.getBoundingClientRect().right) });
      }
      if (dock.hidden === from || dock.classList.contains('moving')) requestAnimationFrame(look); else resolve(seen);
    });
  }));
  for (const act of [() => dockOpener(page).click(), () => closeDock(page)]) {
    const [seen] = await Promise.all([watch(), act()]), sizes = seen.map(({ shown }) => shown);
    expect(new Set(sizes).size).toBeGreaterThan(3);
    expect(Math.max(...seen.map(({ gap }) => gap))).toBeLessThan(1);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const act of [() => dockOpener(page).click(), () => closeDock(page)]) expect((await Promise.all([watch(), act()]))[0]).toEqual([]);
});

test('mappings expand inline and each dock section offers its own properties', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  // A table column has no mappings: only a calculated one has a menu.
  const id = page.locator('[role="columnheader"][data-column="id"]');
  await page.getByRole('button', { name: 'Sort by ID', exact: true }).press('Shift+F10');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(id.getByRole('button', { name: /column options$/ })).toHaveCount(0);
  await closeDock(page);
  const opener = dockOpener(page);
  await expect(opener).not.toHaveAttribute('aria-haspopup');
  await expect(page.getByRole('button', { name: 'Scales', exact: true })).toHaveCount(0);
  const dock = await openDock(page, 'Mappings');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const buses = dock.getByRole('group', { name: 'Bus', exact: true });
  const branches = dock.getByRole('group', { name: 'Branch', exact: true });
  await expect(branches.getByText('None', { exact: true })).toHaveCount(0);
  const busAdd = buses.getByRole('button', { name: 'Add new mapping, Bus' });
  const branchAdd = branches.getByRole('button', { name: 'Add new mapping, Branch' });
  await expect(page.getByRole('tab', { name: 'Mappings' })).toBeFocused();
  await expect(dock.getByRole('heading')).toHaveText(['Bus', 'Branch']);
  await closeDock(page);
  await expect(dock).toHaveCount(0);
  await opener.click();
  await branchAdd.click();
  const branchPicker = branches.getByRole('dialog', { name: 'Add new mapping, Branch' });
  await expect(branchPicker.getByRole('button', { name: /^Width/ })).toBeVisible();
  await expect(branchPicker.getByRole('button', { name: /^Radius/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(branchAdd).toBeFocused();
  // A mark offers its reset once its mappings have left what the case opens with.
  const reset = buses.getByRole('button', { name: 'Reset Bus mappings', exact: true });
  const customized = (yes: boolean) => expect(reset).toHaveCount(yes ? 1 : 0);
  await customized(false);
  const list = await mappingPicker(page, 'Bus');
  await expect(list.getByRole('button', { name: /^Width/ })).toHaveCount(0);
  // Only what has no mapping yet is offered.
  await expect(list.getByRole('button', { name: 'Color', exact: true })).toHaveCount(0);
  const radius = list.getByRole('button', { name: 'Radius', exact: true });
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
  await expect(list).toBeHidden();
  const row = buses.locator('summary').filter({ has: page.getByText('Radius', { exact: true }) });
  await expect(row.locator('.c-action__detail')).toHaveText('number');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('gridkit.preferences') ?? '{}'));
  expect(await saved()).not.toHaveProperty('mappings');
  await mappingMenu(page, 'Bus', 'Radius');
  await expect(menu.getByRole('menuitemradio', { name: 'number', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  const panel = await editMapping(page, 'Bus', 'Radius');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: 'Dock' }).getByRole('tab')).toHaveText(['Config', 'Results', 'Mappings', 'Model']);
  await expect(panel.getByRole('group')).toHaveCount(4);
  for (const field of ['Signal', 'Range', 'Extents', 'Curve']) await expect(panel.getByRole('group', { name: field, exact: true })).toBeVisible();
  const extents = panel.getByRole('combobox', { name: 'Extents' });
  await expect(extents).toHaveValue('shown');
  const curve = await openCurve(panel);
  await expect(curve).toHaveAccessibleName('Bus radius curve');
  await expect(curve.locator('.ytick')).toHaveText(['3px', '7.5px', '12px']);
  await expect(curve.locator('.xtick')).toHaveText(['1', '1.5', '2']);
  await expect(curve.getByRole('button', { name: /^(Add|Remove) point/ })).toHaveCount(0);
  await expect(curve.getByRole('spinbutton', { name: 'Center' })).toBeVisible();
  await addCurvePoint(curve);
  const point = curve.getByRole('button', { name: /^Point 2,/ });
  await expect(point).toHaveAccessibleName('Point 2, 1.5 → 7.5px');
  await smoothCurve(curve);
  const box = (await point.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 42, box.y - 12, { steps: 6 });
  await page.mouse.up();
  await expect(point).not.toHaveAccessibleName('Point 2, 1.5 → 7.5px');
  const edited = await point.getAttribute('aria-label');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(curve).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Curve: Smooth', exact: true })).toBeFocused();
  await row.press('Enter');
  await expect(panel).toBeHidden();
  await expect(row).toBeFocused();
  await row.click();
  await openCurve(panel);
  await expect(point).toHaveAccessibleName(edited!);
  await closeDialog(curve);
  await extents.selectOption('fixed');
  const limits = panel.getByRole('group', { name: 'Extents', exact: true });
  await expect(limits.getByRole('spinbutton', { name: 'Minimum' })).toHaveValue('1');
  await expect(limits.getByRole('spinbutton', { name: 'Maximum' })).toHaveValue('2');
  await openCurve(panel);
  await expect(curve.getByRole('spinbutton', { name: 'Center' })).toHaveCount(0);
  await expect(point).not.toHaveAccessibleName(/%/);
  const first = curve.getByRole('button', { name: /^Point 1,/ });
  await expect(first).toHaveAccessibleName('Point 1, 1 → 3px');
  await first.press('ArrowLeft');
  await expect(first).toHaveAccessibleName('Point 1, 0.99 → 3px');
  await first.press('Delete');
  await expect(curve.getByRole('button', { name: /^Point / })).toHaveCount(3);
  await point.press('Delete');
  await expect(first).toBeFocused();
  await expect(curve.getByRole('button', { name: /^Point / })).toHaveCount(2);
  await closeDialog(curve);
  const colorEditor = await editMapping(page, 'Bus', 'Color');
  await expect(panel).toBeVisible();
  await expect(colorEditor).toBeVisible();
  await expect(branchAdd).toBeVisible();
  await closeMappings(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await caseCommand(page, 'Close case');
  await openCase(page);
  const fresh = await mappingMenu(page, 'Bus', 'Radius');
  await expect(fresh.getByRole('menuitemradio', { name: 'number', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await customized(false);
  const color = await mappingMenu(page, 'Bus', 'Color');
  await expect(color.getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(color.getByRole('menuitemradio', { name: 'None', exact: true })).toHaveCount(0);
  // Choosing the same signal keeps the mapping. Removing it is its own command, and the property can then be added again.
  await color.getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true }).click();
  await customized(false);
  await buses.getByRole('button', { name: 'Remove mapping, Bus color' }).click();
  await expect(buses.locator('summary')).toHaveCount(0);
  await expect(busAdd).toBeFocused();
  await customized(true);
  // Choosing what the default reads keeps nothing of its own.
  await (await mappingMenu(page, 'Bus', 'Color')).getByRole('group', { name: 'Parameters', exact: true }).getByRole('menuitemradio', { name: 'kv', exact: true }).click();
  await customized(false);
  // Every mapping restores at once.
  await (await mappingMenu(page, 'Bus', 'Label')).getByRole('menuitemradio', { name: 'name', exact: true }).click();
  const label = await editMapping(page, 'Bus', 'Label');
  const source = label.getByRole('button', { name: /^Signal: / });
  await expect(source).toHaveText('name');
  await (await mappingMenu(page, 'Bus', 'Label')).getByRole('menuitemradio', { name: 'number', exact: true }).click();
  await expect(source).toHaveText('number');
  await expect(label.getByRole('group')).toHaveCount(1);
  await expect(branches.getByRole('button', { name: /^Reset/ })).toHaveCount(0);
  await reset.click();
  await expect(busAdd).toBeFocused();
  expect(await saved()).not.toHaveProperty('mappings');
  await customized(false);
});

test('a curve previews the nearest point, inserts and drags in one gesture, and deletes only interior points', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const editor = await openCurve(await editMapping(page, 'Bus', 'Color'));
  const plot = editor.getByRole('button', { name: 'Mapping plot' });
  const box = (await plot.boundingBox())!;
  const points = editor.getByRole('button', { name: /^Point / });
  const ghost = editor.locator('.ghost');
  const move = (x: number, y: number) => page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await move(0.3, 0.15);
  await expect(ghost).toHaveCount(0);
  await page.mouse.down();
  await page.mouse.up();
  await expect(points).toHaveCount(2);
  await move(0.5, 0.5);
  await expect(ghost).toBeVisible();
  await expect(points).toHaveCount(2);
  const preview = await editor.locator('.readout').innerText();
  await page.mouse.down();
  await expect(ghost).toHaveCount(0);
  await expect(points).toHaveCount(3);
  await expect(points.nth(1)).toHaveAccessibleName('Point 2, ' + preview);
  await move(0.7, 0.28);
  await page.mouse.up();
  await expect(points.nth(1)).not.toHaveAccessibleName('Point 2, ' + preview);
  await expect(editor.getByRole('menu')).toHaveCount(0);
  await points.first().click({ button: 'right' });
  await expect(points).toHaveCount(3);
  await points.nth(1).click({ button: 'right' });
  await expect(points).toHaveCount(2);
  await expect(editor.getByRole('menu')).toHaveCount(0);
  await move(0.25, 0.75);
  await expect(ghost).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(ghost).toHaveCount(0);
});

test('branch width edits persist without signal modifiers', async ({ page, isMobile }) => {
  await page.goto('./');
  await openCase(page);
  const width = await mappingMenu(page, 'Branch', 'Width');
  await width.getByRole('menuitemradio', { name: 'X', exact: true }).click();
  const dock = await editMapping(page, 'Branch', 'Width');
  const signal = dock.getByRole('button', { name: /^Signal: / });
  await expect(signal).toHaveText('X');
  await (await mappingMenu(page, 'Branch', 'Width')).getByRole('menuitemradio', { name: 'R', exact: true }).click();
  const curve = await openCurve(dock);
  const plot = curve.getByRole('button', { name: 'Mapping plot' });
  if (isMobile) await plot.tap();
  else await plot.click();
  await expect(curve.getByRole('button', { name: /^Point / })).toHaveCount(3);
  const point = curve.getByRole('button', { name: /^Point 2,/ });
  await point.press('ArrowDown');
  const name = await point.getAttribute('aria-label');
  await expect(dock.getByRole('checkbox')).toHaveCount(0);
  await expect(dock.locator('.c-ramp')).toHaveCount(0);
  await closeDialog(curve);
  await closeMappings(page);
  await editMapping(page, 'Branch', 'Width');
  await expect(signal).toHaveText('R');
  await openCurve(dock);
  await expect(point).toHaveAccessibleName(name!);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('case mappings are independent in two tabs and reset on closing the same case', async ({ page, context }) => {
  await page.goto('./');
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
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Close case');
  await openCase(page);
  await mappingMenu(page, 'Bus', 'Radius');
  await expect(choice(page)).toHaveAttribute('aria-checked', 'false');
});

test('applies branch symbols and drawing coordinates', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  await caseCommand(page, 'Settings');
  await showSection(page.getByRole('dialog', { name: 'Settings', exact: true }), 'Network');
  const geography = page.getByRole('combobox', { name: 'Network Layers Geography' });
  await expect(geography).toBeEnabled();
  await page.getByLabel('Coordinates', { exact: true }).selectOption('plane');
  await expect(geography).toBeDisabled();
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
  const size = page.getByLabel('Marker 1 Size', { exact: true });
  await expect(size).toHaveValue('1');
  // What cannot be drawn says why where it was typed, and is not kept.
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('gridkit.preferences')!));
  const position = page.getByLabel('Marker 1 Position');
  await position.fill('0.4');
  await position.press('Tab');
  await position.fill('1.1');
  await position.press('Tab');
  await expect(position).toHaveAttribute('aria-invalid', 'true');
  await expect(position).toHaveAccessibleDescription('Use a fraction from 0 to 1.');
  await size.fill('-1');
  await size.press('Tab');
  await expect(size).toHaveAttribute('aria-invalid', 'true');
  await expect(size).toHaveAccessibleDescription(/0/);
  // A row's name leads to its field.
  await page.getByText('Position', { exact: true }).click();
  await expect(position).toBeFocused();
  // A color shows what draws while it is empty, takes any CSS color, and keeps its opacity as another is picked.
  const land = page.getByRole('textbox', { name: 'Network Colors Land', exact: true }), swatch = page.getByLabel('Network Colors Land picker');
  const given = await swatch.inputValue();
  expect(given).not.toBe('#808080');
  await land.fill('rgb(255 0 0 / 50%)');
  await land.press('Tab');
  await expect(land).toHaveValue('#ff000080');
  await swatch.fill('#00ff00');
  await expect(land).toHaveValue('#00ff0080');
  // What is half typed is no fault, and one corrected is none any longer.
  await land.fill('nowhere');
  await expect(land).not.toHaveAttribute('aria-invalid');
  await land.press('Tab');
  await expect(land).toHaveAccessibleDescription('Enter a CSS color.');
  expect((await kept()).networkLandColor).toBe('#00ff0080');
  await land.fill('');
  await expect(land).not.toHaveAttribute('aria-invalid');
  await land.press('Tab');
  await expect(swatch).toHaveValue(given);
  const path = page.getByLabel('Bus symbol SVG paths, one per line'), drawn = await path.inputValue();
  await path.fill('M nowhere');
  await path.press('Tab');
  await expect(path).toHaveAttribute('aria-invalid', 'true');
  await expect.poll(async () => JSON.stringify((await kept()).styles.buses)).not.toContain('nowhere');
  await path.fill(drawn);
  await path.press('Tab');
  await expect(path).not.toHaveAttribute('aria-invalid', 'true');
  const saved = await kept();
  expect(saved).toMatchObject({ coordinates: 'plane', planeY: 'down' });
  expect(saved.styles.branches).toMatchObject({ meet: 'nearest', blend: [0.3, 1], markers: [{ marker: 'rectangle', at: 0.4, size: { units: 1 } }] });
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await closeDock(page);
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
});

test('inline numeric mapping bounds rescale all points and reject an invalid range', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const menu = await mappingMenu(page, 'Bus', 'Radius');
  await menu.getByRole('menuitemradio', { name: 'number', exact: true }).click();
  const editor = await editMapping(page, 'Bus', 'Radius');
  const curve = await openCurve(editor);
  await addCurvePoint(curve);
  await smoothCurve(curve);
  await closeDialog(curve);
  const min = editor.getByRole('spinbutton', { name: 'Minimum' });
  const max = editor.getByRole('spinbutton', { name: 'Maximum' });
  await expect(min).toBeVisible();
  await expect(max).toBeVisible();
  const low = (await min.boundingBox())!, high = (await max.boundingBox())!;
  expect(low.y).toBeCloseTo(high.y, 0);
  expect(low.x + low.width).toBeLessThan(high.x);
  await expect(min).toHaveValue('3');
  await expect(max).toHaveValue('12');
  await min.fill('-1');
  await max.focus();
  await expect(editor.getByRole('status')).toContainText('at least 0');
  await openCurve(editor);
  await expect(curve.locator('.ytick')).toHaveText(['3px', '7.5px', '12px']);
  await closeDialog(curve);
  await min.fill('4');
  await max.fill('4');
  await min.focus();
  await expect(editor.getByRole('status')).toContainText('exceed minimum');
  await max.fill('16');
  await max.press('Enter');
  await expect(editor.getByRole('status')).toHaveCount(0);
  await openCurve(editor);
  await expect(curve.locator('.ytick')).toHaveText(['4px', '10px', '16px']);
  await expect(curve.getByRole('button', { name: /^Point 2,/ })).toHaveAccessibleName('Point 2, 1.5 → 10px');
  await closeDialog(curve);
  await closeMappings(page);
  await editMapping(page, 'Bus', 'Radius');
  await expect(min).toHaveValue('4');
  await expect(max).toHaveValue('16');
  await expect(editor.getByRole('button', { name: 'Curve: Smooth', exact: true })).toBeVisible();
});

test('a mapping\'s fields share their edges at every width, and its curve fits the page', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const editor = await editMapping(page, 'Bus', 'Color');
  const fields = [editor.getByRole('button', { name: /^Signal: / }), editor.getByRole('button', { name: /^Colormap:/ }),
    editor.getByRole('combobox', { name: 'Extents' }), editor.getByRole('button', { name: /^Curve: / })];
  const palette = editor.getByRole('button', { name: /^Colormap:/ });
  const box = async (control: Locator) => (await control.boundingBox())!;
  for (const width of [1440, 980, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await expect.poll(async () => {
      const boxes = await Promise.all(fields.map(box)), [first] = boxes;
      return Math.max(...boxes.map(({ x, width }) => Math.abs(x - first!.x) + Math.abs(width - first!.width)));
    }).toBeLessThan(1);
    const curve = await openCurve(editor);
    await expect(curve.getByRole('button', { name: 'Mapping plot' })).toBeInViewport({ ratio: 1 });
    await expect(curve.getByRole('spinbutton', { name: 'Center' })).toBeInViewport({ ratio: 1 });
    await closeDialog(curve);
  }
  await palette.click();
  const choices = editor.getByRole('dialog', { name: 'Colormap' });
  await choices.getByRole('radio', { name: 'Viridis', exact: true }).click();
  await expect(choices).toBeHidden();
  await expect(palette).toHaveText('Viridis');
  await expect(palette).toBeFocused();
  await palette.click();
  await expect(choices.getByRole('radio', { name: 'Viridis', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
});

test('a setting that is on or off changes anywhere along its row, except at its reset', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  await caseCommand(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true }), name = 'Interaction Navigation Keyboard navigation';
  await showSection(dialog, 'Interaction');
  const row = dialog.getByRole('group', { name, exact: true }), box = row.getByRole('checkbox');
  await expect(box).toBeChecked();
  const { width, height } = (await row.boundingBox())!;
  await row.click({ position: { x: width - 4, y: height / 2 } });
  await expect(box).not.toBeChecked();
  await expect(box).toBeFocused();
  await row.getByRole('button', { name: 'Reset ' + name, exact: true }).click();
  await expect(box).toBeChecked();
});

test('palettes are listed in rows like the field that opens them, with their ramps in line', async ({ page }) => {
  await page.goto('./');
  await openCase(page);
  const editor = await editMapping(page, 'Bus', 'Color');
  const palette = editor.getByRole('button', { name: /^Colormap:/ }), choices = editor.getByRole('dialog', { name: 'Colormap' });
  const row = (element: HTMLElement) => ({ height: element.offsetHeight, font: getComputedStyle(element).fontSize });
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 840 });
    const field = await palette.evaluate(row);
    await palette.click();
    await expect(choices.getByRole('radio', { name: 'Viridis', exact: true })).toBeVisible();
    for (const choice of await choices.locator('label').all()) expect(await choice.evaluate(row)).toEqual(field);
    const ramps = await choices.locator('.c-ramp').evaluateAll(ramps => ramps.map(ramp => {
      const { left, right } = ramp.getBoundingClientRect();
      return left + ' to ' + right;
    }));
    expect(new Set(ramps).size).toBe(1);
    await page.keyboard.press('Escape');
  }
});
