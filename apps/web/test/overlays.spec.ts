import { test, expect, type Locator } from '@playwright/test';
import fixture from '../../../packages/formats/test/small.case.json' with { type: 'json' };
import { json, openDock, openFiles } from './app.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', fixture), json('example.state.msgpack', { header: {}, buses: {} }));
  await page.getByRole('button', { name: 'Model', exact: true }).click();
});

test('case commands and state choices follow the same row styles', async ({ page }) => {
  const measure = (row: Locator) => row.evaluate(button => {
    const style = getComputedStyle(button), bounds = button.getBoundingClientRect();
    const popup = button.closest('[popover]')!.getBoundingClientRect();
    return { font: style.font, padding: style.padding, gap: style.gap, radius: style.borderRadius,
      height: bounds.height, width: bounds.width, inset: bounds.left - popup.left, popupWidth: popup.width,
      iconWidth: button.querySelector('svg')!.getBoundingClientRect().width };
  });
  const positioned = page.locator('[popover][data-positioned] > *');
  const caseMenu = page.getByRole('menu', { name: 'Case menu', exact: true });
  const states = page.getByRole('menu', { name: 'State', exact: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: /^Case menu,/ }).click();
    await expect(caseMenu.and(positioned)).toBeVisible();
    const groups = caseMenu.getByRole('group');
    await expect(groups).toHaveCount(2);
    await expect(groups.first().getByRole('menuitem')).toHaveText(['State Default State', 'Partition None']);
    await expect(groups.last().getByRole('menuitem')).toHaveText(['Case information', 'Download case', 'Close case']);
    const command = await measure(caseMenu.getByRole('menuitem', { name: 'Download case', exact: true }));
    await caseMenu.getByRole('menuitem', { name: /^State/ }).click();
    await expect(states.and(positioned)).toBeVisible();
    expect(await measure(states.getByRole('menuitemradio', { checked: true }))).toEqual(command);
    expect(await measure(states.getByRole('menuitem', { name: 'Download state', exact: true }))).toEqual(command);
    await page.keyboard.press('Escape');
    await expect(caseMenu).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('header command menus share arrow navigation, typeahead, disabled actions and focus return', async ({ page }) => {
  const brand = page.getByRole('button', { name: /^Case menu, / });
  const menu = page.getByRole('menu', { name: 'Case menu', exact: true });
  await brand.focus();
  await brand.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name: 'Close case', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('d');
  await expect(menu.getByRole('menuitem', { name: 'Download case', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(brand).toBeFocused();
  await expect(brand).toHaveAttribute('aria-expanded', 'false');
  // A menu within it opens on what is chosen and returns to its row; Tab leaves both.
  const row = menu.getByRole('menuitem', { name: /^State/ }), states = page.getByRole('menu', { name: 'State', exact: true });
  await brand.press('ArrowDown');
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-haspopup', 'menu');
  await page.keyboard.press('ArrowRight');
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(states.getByRole('menuitemradio', { name: 'Default State', checked: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(states).toBeHidden();
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(states.getByRole('menuitemradio', { name: 'Default State' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(states).toBeHidden();
  await expect(menu).toBeHidden();
  await brand.click();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).not.toBeVisible();
  await expect(brand).not.toBeFocused();
  await openDock(page, 'Config');
  const options = page.getByRole('button', { name: 'Config options', exact: true });
  await options.press('ArrowDown');
  const configMenu = page.getByRole('menu', { name: 'Config options', exact: true });
  await expect(configMenu.getByRole('menuitem').first()).toBeFocused();
  await expect(configMenu.getByRole('menuitem', { name: /Download solver file|Reset solver settings/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await options.click();
  await page.getByRole('button', { name: 'Model', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('menu')).toHaveCount(0);
});
