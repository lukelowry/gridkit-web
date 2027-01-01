import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { small, completedRun } from './fixtures/completed-run.js';
import { caseCommand, json, openFiles, closeMappings, editMapping, mappingPicker, openCurve, monitorSignals, openDock, plotScale, plotSignal, showSection, showTable, runCase } from './app.js';

async function accessible(page: Page, surface: string) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect.soft(result.violations.map(issue => ({ rule: issue.id, impact: issue.impact, elements: issue.nodes.map(node => ({ target: node.target, reason: node.failureSummary })) })), surface).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test('accessible views and dialogs in ' + colorScheme, async ({ page }) => {
    test.setTimeout(120_000);
    page.on('dialog', dialog => dialog.accept());
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: colorScheme === 'light' ? 1440 : 390, height: 900 });
    await page.route('https://library.gridkit.us/index.json', route => route.fulfill({ json: {
      cases: { collections: { IEEE: ['Example'] } },
      files: [
        { path: 'cases/Example/Example.case.msgpack', size: 1024 }, { path: 'cases/Example/states/Example.state.msgpack', size: 512 },
      ],
    } }));
    await page.goto('/');
    await accessible(page, 'Welcome');
    await page.getByRole('button', { name: /Open from library/ }).click();
    await page.getByRole('button', { name: 'Collection, All cases' }).click();
    await accessible(page, 'Library collections');
    await page.getByRole('menuitemradio', { name: 'IEEE' }).click();
    await page.getByRole('button', { name: /^Example/ }).click();
    await expect(page.getByRole('region', { name: 'State', exact: true })).toBeVisible();
    await accessible(page, 'Library');
    await page.getByRole('button', { name: 'Close library', exact: true }).click();
    await openFiles(page, json('example.case.msgpack', small), json('example.partition.msgpack', {
      name: 'Grid', partitions: [{ name: 'North', internal: [1], external: [2] }, { name: 'South', external: [2] }],
    }));
    await accessible(page, 'Network');
    await showTable(page, 'State');
    await accessible(page, 'State');
    await showTable(page, 'Parameters');
    await accessible(page, 'Parameters');
    await page.getByRole('button', { name: /^Filter by class: / }).click();
    await accessible(page, 'Class picker');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Columns', exact: true }).click();
    await accessible(page, 'Columns');
    await page.keyboard.press('Escape');
    await page.getByRole('gridcell', { name: 'North', exact: true }).dblclick();
    await accessible(page, 'Element properties');
    await page.getByRole('button', { name: 'Close element', exact: true }).click();
    await page.getByRole('button', { name: /^Case menu, / }).click();
    await accessible(page, 'GridKit commands');
    await page.getByRole('menuitem', { name: /^State/ }).click();
    await accessible(page, 'State choices');
    await page.keyboard.press('Escape');
    await page.getByRole('menuitem', { name: /^Partition/ }).press('ArrowRight');
    const menu = page.getByRole('menu', { name: 'Partition', exact: true });
    await expect(menu.getByRole('menuitemradio', { name: 'None' })).toBeFocused();
    await accessible(page, 'Partition choices');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitemradio', { name: 'Default Partition' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Partition loaded' })).toBeVisible();
    await page.getByRole('button', { name: /^Case menu, / }).click();
    await page.getByRole('menuitem', { name: 'Case information', exact: true }).click();
    const info = page.getByRole('dialog', { name: 'Case information' });
    await showSection(info, 'Partition');
    await expect(info.getByRole('table', { name: 'Partition membership' })).toHaveAccessibleDescription('2 buses, 1 shared bus');
    await accessible(page, 'Case properties');
    await page.getByRole('button', { name: 'Close case information', exact: true }).click();
    await caseCommand(page, 'Settings');
    await accessible(page, 'Settings');
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
    await openDock(page, 'Mappings');
    await accessible(page, 'Mappings');
    const picker = await mappingPicker(page, 'Bus');
    await accessible(page, 'Bus mapping properties');
    const radius = picker.getByRole('button', { name: 'Radius', exact: true });
    await radius.click();
    await accessible(page, 'Mapping signals');
    await page.getByRole('menuitemradio', { name: 'number', exact: true }).click();
    const editor = await editMapping(page, 'Bus', 'Radius');
    await accessible(page, 'Mapping editor');
    const curve = await openCurve(editor);
    await accessible(page, 'Mapping curve');
    await curve.getByRole('button', { name: 'Mapping plot' }).press('Enter');
    const point = curve.getByRole('button', { name: /^Point 2,/ });
    await expect(point).toBeFocused();
    await accessible(page, 'Curve points');
    await point.press('Delete');
    await page.keyboard.press('Escape');
    await expect(curve).toHaveCount(0);
    await closeMappings(page);
    await openDock(page, 'Config');
    await page.getByRole('button', { name: 'Config options', exact: true }).click();
    await accessible(page, 'Config options');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add bus fault', exact: true }).click();
    await page.getByRole('combobox', { name: 'Event 1 bus', exact: true }).click();
    await accessible(page, 'Event target picker');
    await page.keyboard.press('Escape');
    await page.getByRole('region', { name: 'Config', exact: true }).locator('summary').first().click();
    await expect(page.getByRole('button', { name: /^Vm\b/, pressed: true })).toBeVisible();
    await accessible(page, 'Config');
    await page.getByLabel('X p.u., event 1 reactance', { exact: true }).fill('0');
    await accessible(page, 'Config validation');
  });

  test('accessible results and export in ' + colorScheme, async ({ page }) => {
    test.setTimeout(120_000);
    await completedRun(page);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: colorScheme === 'light' ? 1440 : 390, height: 900 });
    await page.goto('/');
    await openFiles(page, json('example.case.msgpack', small));
    const monitors = (await openDock(page, 'Config')).getByRole('group', { name: 'Signals', exact: true });
    await monitors.getByText('Bus', { exact: true }).click();
    await expect(monitors.getByRole('button', { name: /^Vm\b/ })).toBeVisible();
    await accessible(page, 'Config recording controls');
    await runCase(page);
    await expect(page.getByRole('button', { name: 'Stop simulation', exact: true })).toHaveCount(0);
    const results = page.getByRole('region', { name: 'Results', exact: true });
    await expect(results.locator('canvas')).toHaveAttribute('aria-busy', 'false');
    await accessible(page, 'Results');
    const summary = results.getByRole('button', { name: 'Summary', exact: true });
    await summary.click();
    await expect(results.getByRole('table', { name: 'Timing', exact: true })).toBeVisible();
    await accessible(page, 'Summary');
    await results.getByRole('button', { name: 'Plot', exact: true }).click();
    await monitorSignals(page, 'Branch', 'p1');
    await plotSignal(page, 'Y', 'p1', 'Branch');
    await accessible(page, 'A signal on the next run');
    await plotSignal(page, 'Y', 'Vm', 'Bus');
    await expect(results.locator('canvas')).toHaveAttribute('aria-busy', 'false');
    const value = await plotScale(page, 'Y');
    await value.getByRole('radio', { name: 'Fixed', exact: true }).check();
    await value.getByRole('spinbutton', { name: 'Minimum' }).fill('0');
    await value.getByRole('spinbutton', { name: 'Maximum' }).fill('2');
    await value.getByRole('spinbutton', { name: 'Minimum' }).focus();
    await accessible(page, 'Plot Y');
    await page.keyboard.press('Escape');
    await expect(results.getByRole('menuitem', { name: 'Scale', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    const color = await plotScale(page, 'Color');
    await color.getByRole('button', { name: /^Colormap:/ }).click();
    await color.getByRole('radio', { name: 'Plasma', exact: true }).click();
    await expect(color.getByRole('button', { name: 'Colormap: Plasma' })).toBeVisible();
    await accessible(page, 'Plot Color');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const table = await showTable(page, 'State');
    await expect(table.getByRole('columnheader', { name: 'Monitor Vm', exact: true })).toBeVisible();
    await accessible(page, 'State with results');
    await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
    await openDock(page, 'Mappings');
    await accessible(page, 'Mappings tab');
    await page.getByRole('tab', { name: 'Results' }).click();
    await accessible(page, 'Results tab');
    await caseCommand(page, 'Export');
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await expect(dialog.getByRole('tab', { name: 'Image' })).toBeVisible();
    await accessible(page, 'Image export');
    await dialog.getByRole('tab', { name: 'Video', exact: true }).click();
    await accessible(page, 'Video export');
  });
}

test('the network and the plot say each step the keyboard takes', async ({ page }) => {
  await completedRun(page);
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  await runCase(page);
  await expect(page.getByRole('button', { name: 'Stop simulation', exact: true })).toHaveCount(0);
  const results = page.getByRole('region', { name: 'Results', exact: true }), plot = results.locator('canvas');
  await expect(plot).toHaveAttribute('aria-busy', 'false');
  const network = page.getByLabel('Network view', { exact: true });
  await expect(network).toHaveAttribute('data-ready', 'true');
  /** Whether the status says what `where` reads from the page. */
  const saying = (where: () => Promise<string | undefined>) => expect.poll(async () => {
    const text = await where();
    return !!text && (await page.getByRole('status').allTextContents()).includes(text);
  }).toBe(true);
  const hovered = () => network.evaluate(canvas =>
    /Hovered: (\S+ \S+)/.exec(document.getElementById(canvas.getAttribute('aria-describedby')!)!.textContent!)?.[1]);
  // Tab steps into the view; held keys are said where they stop.
  await network.focus();
  await page.keyboard.press('Tab');
  await saying(hovered);
  const openHovered = async () => {
    const name = (await hovered())!;
    expect(name).toBeTruthy();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  };
  const first = await hovered();
  await page.keyboard.press('Space');
  await expect(network).toHaveAccessibleDescription(new RegExp('Selected: ' + first));
  // The line's buses lie above and below it.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(hovered).not.toBe(first);
  await saying(hovered);
  // Enter opens the row reached by the keys even with a different row selected.
  await openHovered();
  // A plot step names the trace, its value and its time, as the readout does.
  await plot.focus();
  await page.keyboard.press('Tab');
  const series = results.getByLabel('Hovered series', { exact: true });
  const reading = () => series.evaluate(output => [...output.children].map(part => part.textContent).filter(Boolean).join(', '));
  await saying(reading);
  await page.keyboard.press('ArrowRight');
  await saying(reading);
  await openHovered();
});
