import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type Route } from '@playwright/test';

/** `value` as the JSON file `name`, as a file picker gives it. */
export const json = (name: string, value: unknown) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });

/** Picks `files` to open: a case, and the states and solver files beside it. */
export const openFiles = (page: Page, ...files: ReturnType<typeof json>[]) =>
  page.getByLabel('Open case files', { exact: true }).setInputFiles(files);

/** A small PMTiles map file about the small case, with every layer of the library's geography. */
export const geographyFixture = () => readFile(new URL('fixtures/geography.pmtiles', import.meta.url));

/** Answers a read of `bytes`, as tiles are read: the range it names, from any origin. */
export function ranged(bytes: Buffer, etag = '"fixture"') {
  return (route: Route) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, ETag', ETag: etag, 'Content-Type': 'application/vnd.pmtiles' };
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '') ?? [];
    if (from === undefined) return route.fulfill({ headers, body: bytes });
    const end = Math.min(to ? Number(to) + 1 : bytes.length, bytes.length);
    return route.fulfill({ status: 206, body: bytes.subarray(Number(from), end), headers: { ...headers, 'Content-Range': `bytes ${from}-${end - 1}/${bytes.length}` } });
  };
}

/** Runs the Case menu's command `name`. */
export async function caseCommand(page: Page, name: string) {
  await page.getByRole('button', { name: /^Case menu, / }).click();
  await page.getByRole('menu', { name: 'Case menu', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}

export async function inputMenu(page: Page, name: 'State' | 'Partition' | 'Solvers') {
  await page.getByRole('button', { name: /^Case menu, / }).click();
  await page.getByRole('menuitem', { name: new RegExp('^' + name) }).click();
  const menu = page.getByRole('menu', { name, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

export async function showSection(dialog: Locator, label: string) {
  await expect(dialog).toBeVisible();
  const selector = dialog.getByRole('combobox', { name: / section$/ });
  if (await selector.isVisible()) await selector.selectOption({ label });
  else await dialog.getByRole('button', { name: label, exact: true }).click();
}

/** The network's Mappings row for `property` of `mark`, opened on the signals it can read. */
export async function mappingMenu(page: Page, mark: string, property: string) {
  const mappings = page.getByRole('button', { name: 'Mappings', exact: true }), list = page.getByRole('dialog', { name: 'Mappings', exact: true });
  if (!await list.isVisible()) {
    if (!await mappings.isVisible()) await page.getByRole('button', { name: 'Network', exact: true }).click();
    await mappings.click();
  }
  await list.getByRole('group', { name: mark + ' Mappings', exact: true }).getByRole('button', { name: new RegExp('^' + property) }).click();
  const menu = page.getByRole('menu', { name: `${mark} ${property.toLowerCase()}`, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}
export async function traceAxisMenu(page: Page, axis: 'X' | 'Y' = 'Y') {
  const panel = page.getByRole('dialog', { name: 'Trace mappings', exact: true });
  if (!await panel.isVisible()) await page.getByRole('button', { name: 'Trace mappings', exact: true }).click();
  const value = panel.getByRole('button', { name: new RegExp('^' + axis + '\\b') });
  await expect(value).toBeEnabled();
  await value.press('ArrowRight');
  const menu = page.getByRole('menu', { name: 'Trace ' + axis, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

/** The panel Scales opens of `mark`'s `property`, from the network header. */
export async function scalePanel(page: Page, mark: string, property: string) {
  const scales = page.getByRole('button', { name: 'Scales', exact: true }), list = page.getByRole('dialog', { name: 'Scales', exact: true });
  if (!await list.isVisible()) {
    if (!await scales.isVisible()) await page.getByRole('button', { name: 'Network', exact: true }).click();
    await scales.click();
  }
  await list.getByRole('group', { name: mark + ' Scales', exact: true }).getByRole('button', { name: new RegExp('^' + property) }).click();
  const panel = page.getByRole('dialog', { name: `${mark} ${property.toLowerCase()}`, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}
