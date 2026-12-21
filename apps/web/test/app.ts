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

type DockTab = 'Results' | 'Mappings' | 'Events' | 'Monitors';
/** Shows the dock's tab `name`, and answers its panel. */
export async function openDock(page: Page, name: DockTab) {
  const panel = page.getByRole('region', { name, exact: true });
  const tab = page.getByRole('tab', { name, exact: true });
  if (!await tab.isVisible()) await page.getByRole('button', { name: 'Dock', exact: true }).click();
  if (!await panel.isVisible()) await tab.click();
  await expect(panel).toBeVisible();
  return panel;
}

/** Opens the options of the dock's tab `tab`, and answers their menu. */
export async function dockOptions(page: Page, tab: DockTab) {
  await openDock(page, tab);
  const menu = page.getByRole('menu', { name: tab + ' options', exact: true });
  if (!await menu.isVisible()) await page.getByRole('button', { name: tab + ' options', exact: true }).click();
  await expect(menu).toBeVisible();
  return menu;
}

/** Runs the command `name` of the options of the dock's tab `tab`. */
export async function dockCommand(page: Page, tab: DockTab, name: string) {
  await (await dockOptions(page, tab)).getByRole('menuitem', { name, exact: true }).click();
}

/** The solver file as the dock's `tab` saves it. */
export async function downloadSolver(page: Page, tab: 'Events' | 'Monitors' = 'Events') {
  const ready = page.waitForEvent('download');
  await dockCommand(page, tab, 'Download solver file');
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

export async function mappingPicker(page: Page, mark: string) {
  const dock = await openDock(page, 'Mappings');
  const name = 'Add new mapping, ' + mark;
  const list = dock.getByRole('dialog', { name, exact: true });
  if (!await list.isVisible()) await dock.getByRole('button', { name, exact: true }).click();
  await expect(list).toBeVisible();
  return list;
}

export async function mappingMenu(page: Page, mark: string, property: string) {
  const list = await mappingPicker(page, mark);
  await list.getByRole('button', { name: new RegExp('^' + property) }).click();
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

export async function showTable(page: Page, name: 'Model' | 'State') {
  const model = page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Model', exact: true });
  if (await model.getAttribute('aria-current') !== 'page') await model.click();
  const state = page.getByRole('group', { name: 'Table controls' }).getByRole('button', { name: 'State', exact: true });
  if (await state.getAttribute('aria-pressed') !== String(name === 'State')) await state.click();
  await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
}

export async function editMapping(page: Page, mark: string, property: string) {
  const dock = await openDock(page, 'Mappings');
  const group = dock.getByRole('group', { name: mark, exact: true });
  const editor = group.getByRole('region', { name: mark + ' ' + property.toLowerCase(), exact: true });
  if (!await editor.isVisible()) await group.locator('summary').filter({ has: page.getByText(property, { exact: true }) }).click();
  await expect(editor).toBeVisible();
  return editor;
}

export async function configureMapping(editor: Locator) {
  await editor.getByRole('button', { name: 'Configure', exact: true }).click();
  const settings = editor.getByRole('dialog', { name: 'Configure' });
  await expect(settings).toBeVisible();
  return settings;
}

export async function closeMappings(page: Page) {
  await dockCommand(page, 'Mappings', 'Close dock');
  await expect(page.getByRole('region', { name: 'Mappings', exact: true })).toHaveCount(0);
}

export async function addCurvePoint(panel: Locator) {
  await panel.getByRole('button', { name: 'Mapping plot' }).press('Enter');
  await panel.getByRole('menuitem', { name: 'Add point' }).click();
}

export async function smoothCurve(panel: Locator) {
  await panel.getByRole('button', { name: 'Curve options' }).click();
  await panel.getByRole('menuitemradio', { name: 'Smooth' }).click();
}
