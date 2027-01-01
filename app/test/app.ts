import { packed as pack } from 'formats/test/files.ts';
import { expect, type Locator, type Page } from '@playwright/test';

/** The MessagePack of `value`, as a buffer Playwright takes. */
export const packed = (value: unknown) => Buffer.from(pack(value));

export const json = (name: string, value: unknown) => name.endsWith('.msgpack')
  ? { name, mimeType: 'application/msgpack', buffer: packed(value) }
  : { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) };

/** Picks `files` to open: a case, and the states and solver files beside it. */
export const openFiles = (page: Page, ...files: ReturnType<typeof json>[]) =>
  page.getByLabel('Open case files', { exact: true }).setInputFiles(files);

/** Loads the page again once it has kept its case, as `kept` says of it, and waits for the case to be open again. */
export async function reload(page: Page, kept: Record<string, unknown> = {}) {
  await expect.poll(() => page.evaluate(() => history.state)).toMatchObject(kept);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Case menu, / })).toBeVisible();
}

type DockTab = 'Config' | 'Results' | 'Mappings' | 'Model';
/** The options that open the dock while it is closed. */
export const dockOpener = (page: Page) => page.getByRole('button', { name: 'Open dock', exact: true });
/** Shows the dock's tab `name`, and answers its panel. */
export async function openDock(page: Page, name: DockTab) {
  const panel = page.getByRole('region', { name, exact: true });
  const tab = page.getByRole('tab', { name, exact: true });
  if (!await tab.isVisible()) await dockOpener(page).click();
  if (!await panel.isVisible()) await tab.click();
  await expect(panel).toBeVisible();
  return panel;
}

/** Runs the case from the dock's Config, which gives way to Results. */
export async function runCase(page: Page) {
  await (await openDock(page, 'Config')).getByRole('button', { name: 'Run simulation', exact: true }).click();
}

/** Closes the dock, which leaves the network the whole workspace. */
export async function closeDock(page: Page) {
  const tabs = page.getByRole('tablist', { name: 'Dock' });
  if (await tabs.isVisible()) await dockCommand(page, await tabs.getByRole('tab', { selected: true }).innerText() as DockTab, 'Close dock');
  await expect(tabs).toBeHidden();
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

/** A mapping's row in the dock. */
export async function mappingRow(page: Page, mark: string, property: string) {
  return (await openDock(page, 'Mappings')).getByRole('group', { name: mark, exact: true })
    .locator('summary').filter({ has: page.locator('.c-action__label').getByText(property, { exact: true }) });
}

/** Opens the signals of a property: from its mapping, or from Add new mapping while it has none. */
export async function mappingMenu(page: Page, mark: string, property: string) {
  if (await (await mappingRow(page, mark, property)).count()) await (await editMapping(page, mark, property)).getByRole('button', { name: /^Signal: / }).click();
  else await (await mappingPicker(page, mark)).getByRole('button', { name: property, exact: true }).click();
  const menu = page.getByRole('menu', { name: `${mark} ${property.toLowerCase()}`, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}
/** Shows the dock's table of what the case or its state gives each element, and answers its panel. */
export async function showTable(page: Page, name: 'Parameters' | 'State') {
  const panel = await openDock(page, 'Model');
  const table = panel.getByRole('group', { name: 'Table', exact: true }).getByRole('button', { name, exact: true });
  await table.click();
  await expect(table).toHaveAttribute('aria-pressed', 'true');
  return panel;
}

export async function editMapping(page: Page, mark: string, property: string) {
  const dock = await openDock(page, 'Mappings');
  const group = dock.getByRole('group', { name: mark, exact: true });
  const editor = group.getByRole('region', { name: mark + ' ' + property.toLowerCase(), exact: true });
  if (!await editor.isVisible()) await (await mappingRow(page, mark, property)).click();
  await expect(editor).toBeVisible();
  return editor;
}

/** Has the next run record `signals` of a class, from the dock's Config. */
export async function monitorSignals(page: Page, scope: string, ...signals: string[]) {
  const group = (await openDock(page, 'Config')).locator('details').filter({ has: page.locator('summary').getByText(scope, { exact: true }) });
  if (!await group.evaluate((details: HTMLDetailsElement) => details.open)) await group.locator('summary').click();
  for (const signal of signals) {
    const button = group.getByRole('button', { name: new RegExp('^' + signal + '\\b') });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
}

/** Opens what the plot can draw along an axis or by color. */
export async function plotMenu(page: Page, property: 'Y' | 'X' | 'Color') {
  const dock = await openDock(page, 'Results');
  await dock.getByRole('button', { name: new RegExp(`^Plot ${property}: `) }).click();
  const menu = dock.getByRole('menu', { name: 'Plot ' + property, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

/** Has the plot draw `signal` of a class, or what it offers without one. */
export async function plotSignal(page: Page, property: 'Y' | 'X' | 'Color', signal: string, scope?: string) {
  const menu = await plotMenu(page, property);
  if (scope) await menu.getByRole('menuitem', { name: scope, exact: true }).click();
  await menu.getByRole('menuitemradio', { name: new RegExp('^' + signal + '\\b') }).click();
}

/** Opens how the plot scales an axis or its colors. */
export async function plotScale(page: Page, property: 'Y' | 'X' | 'Color') {
  const menu = await plotMenu(page, property);
  await menu.getByRole('menuitem', { name: 'Scale', exact: true }).press('ArrowRight');
  const scale = page.getByRole('dialog', { name: 'Scale', exact: true });
  await expect(scale).toBeVisible();
  return scale;
}

export async function openCurve(editor: Locator) {
  await editor.getByRole('button', { name: /^Curve: / }).click();
  const curve = editor.getByRole('dialog', { name: / curve$/ });
  await expect(curve).toBeVisible();
  return curve;
}

export async function closeDialog(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

export async function closeMappings(page: Page) {
  await dockCommand(page, 'Mappings', 'Close dock');
  await expect(page.getByRole('region', { name: 'Mappings', exact: true })).toHaveCount(0);
}

export async function addCurvePoint(curve: Locator) {
  await curve.getByRole('button', { name: 'Mapping plot' }).press('Enter');
  await expect(curve.getByRole('button', { name: /^Point 2,/ })).toBeFocused();
}

export const smoothCurve = (curve: Locator) => curve.getByRole('combobox', { name: 'Interpolation' }).selectOption('Smooth');
