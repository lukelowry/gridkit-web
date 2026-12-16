import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import fixture from '../../library/test/small.case.json' with { type: 'json' };
import { completedRun } from './fixtures/completed-run.js';
import { json, openFiles, scalePanel, showSection } from './app.js';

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
    await page.route('**/api/library/**', route => route.fulfill({ json: route.request().url().endsWith('/states/')
      ? [{ name: 'Example.state.json', is_dir: false, size: 512 }]
      : [{ name: 'Example.case.json', is_dir: false, size: 1024 }, { name: 'states/', is_dir: true, size: 0 }] }));
    await page.route('**/api/library/', route => route.fulfill({ json: [{ name: 'Example/', is_dir: true, size: 0 }] }));
    await page.route('**/api/library/library.yml', route => route.fulfill({ contentType: 'application/yaml', body: 'collections: {IEEE: [Example]}' }));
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
    await openFiles(page, json('example.case.json', fixture), json('example.partition.json', {
      name: 'Grid', partitions: [{ name: 'North', internal: [1], external: [2] }, { name: 'South', external: [2] }],
    }));
    await accessible(page, 'Network');
    await page.getByRole('button', { name: 'State', exact: true }).click();
    await accessible(page, 'State');
    await page.getByRole('button', { name: 'Model', exact: true }).click();
    await accessible(page, 'Model');
    await page.getByRole('button', { name: 'Filter by class', exact: true }).click();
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
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await accessible(page, 'Settings');
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
    await page.getByRole('button', { name: 'Network', exact: true }).click();
    await page.getByRole('button', { name: 'Mappings', exact: true }).click();
    await accessible(page, 'Mappings');
    const radius = page.getByRole('dialog', { name: 'Mappings', exact: true }).getByRole('button', { name: /^Radius/ });
    await radius.click();
    await accessible(page, 'Mapping signals');
    await page.getByRole('menuitemradio', { name: 'number', exact: true }).click();
    await scalePanel(page, 'Bus', 'Radius');
    await accessible(page, 'Scales');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Solver', exact: true }).click();
    await page.getByRole('button', { name: 'Downloads', exact: true }).click();
    await accessible(page, 'Solver commands');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add bus fault', exact: true }).click();
    await page.getByRole('combobox', { name: 'Event 1 bus', exact: true }).click();
    await accessible(page, 'Event target picker');
    await page.keyboard.press('Escape');
    await accessible(page, 'Solver events');
    await page.getByLabel('X p.u., event 1 reactance', { exact: true }).fill('0');
    await accessible(page, 'Solver validation');
  });

  test('accessible results and export in ' + colorScheme, async ({ page }) => {
    test.setTimeout(120_000);
    await completedRun(page);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: colorScheme === 'light' ? 1440 : 390, height: 900 });
    await page.goto('/');
    await openFiles(page, json('example.case.json', fixture));
    await page.getByRole('button', { name: 'Solver', exact: true }).click();
    await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run simulation', exact: true })).toBeEnabled();
    const results = page.getByRole('region', { name: 'Simulation', exact: true });
    await expect(results.locator('canvas')).toHaveAttribute('aria-busy', 'false');
    await accessible(page, 'Results');
    await results.getByRole('button', { name: 'Trace scales', exact: true }).click();
    await accessible(page, 'Trace scales');
    const scales = results.getByRole('dialog', { name: 'Trace scales', exact: true });
    await scales.getByRole('button', { name: 'Y Whole simulation', exact: true }).press('ArrowRight');
    const value = scales.getByRole('dialog', { name: 'Trace Y scale', exact: true });
    await value.getByRole('radio', { name: 'Fixed', exact: true }).check();
    await value.getByRole('spinbutton', { name: 'Minimum' }).fill('0');
    await value.getByRole('spinbutton', { name: 'Maximum' }).fill('2');
    await value.getByRole('spinbutton', { name: 'Minimum' }).focus();
    await page.keyboard.press('Escape');
    await expect(scales.getByRole('button', { name: 'Y 0 to 2', exact: true })).toBeFocused();
    await scales.getByRole('button', { name: 'Color', exact: true }).press('ArrowRight');
    const color = scales.getByRole('dialog', { name: 'Trace color scale', exact: true });
    await color.getByRole('radio', { name: 'Plasma', exact: true }).check();
    await expect(color.getByRole('radio', { name: 'Plasma', exact: true })).toBeChecked();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'State', exact: true }).click();
    await expect(page.getByRole('region', { name: 'State', exact: true }).getByRole('columnheader', { name: 'Monitor Vm', exact: true })).toBeVisible();
    await accessible(page, 'State with results');
    await page.getByRole('button', { name: 'Network', exact: true }).click();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await accessible(page, 'Image export');
    await page.getByRole('tab', { name: 'Video', exact: true }).click();
    await accessible(page, 'Video export');
  });
}
