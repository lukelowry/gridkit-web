import { readFile } from 'node:fs/promises';
import { compile } from '../../../packages/formats/test/compile.js';
import { expect, type Locator, type Page } from '@playwright/test';

export function packed(value: unknown, kind = 'case', owner?: unknown) {
  const file = compile(kind, value, owner);
  const length = file.readUInt32BE(2);
  return { index: file.subarray(6, 6 + length), data: file.subarray(11 + length), file };
}

export const json = (name: string, value: unknown, owner?: unknown) => name.endsWith('.msgpack')
  ? { name, mimeType: 'application/msgpack', buffer: compile(name.split('.').at(-2)!, value, owner) }
  : { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) };

/** Picks `files` to open: a case, and the states and solver files beside it. */
export const openFiles = (page: Page, ...files: ReturnType<typeof json>[]) =>
  page.getByLabel('Open case files', { exact: true }).setInputFiles(files);

export async function downloadSolver(page: Page) {
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download solver file', exact: true }).click();
  return JSON.parse(await readFile(await (await ready).path(), 'utf8'));
}

/** Runs the Case menu's command `name`. */
export async function caseCommand(page: Page, name: string) {
  await page.getByRole('button', { name: /^Case menu, / }).click();
  await page.getByRole('menu', { name: 'Case menu', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}

export async function inputMenu(page: Page, name: 'State' | 'Partition') {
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
