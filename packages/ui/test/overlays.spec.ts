import { test, expect, type Locator } from '@playwright/test';
import fixture from '../../library/test/small.case.json' with { type: 'json' };

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Open case files', { exact: true }).setInputFiles({
    name: 'example.case.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  });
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
  const caseMenu = page.getByRole('menu', { name: 'Case menu' });
  const statePicker = page.getByRole('dialog', { name: 'Starts from' });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: /^Case menu,/ }).click();
    await expect(caseMenu).toHaveAttribute('data-positioned', '');
    const command = await measure(caseMenu.getByRole('menuitem', { name: 'Open files…', exact: true }));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Starts from,/ }).click();
    await expect(statePicker).toHaveAttribute('data-positioned', '');
    expect(await measure(statePicker.getByRole('button', { pressed: true }))).toEqual(command);
    expect(await measure(statePicker.getByRole('button', { name: 'Open state files…' }))).toEqual(command);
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
  await brand.click();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).not.toBeVisible();
  await expect(brand).not.toBeFocused();
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  const options = page.getByRole('button', { name: 'Solver options', exact: true });
  await options.press('ArrowDown');
  const review = page.getByRole('menuitem', { name: 'Check settings', exact: true });
  await expect(review).toBeFocused();
  await expect(review).toBeDisabled();
  await review.press('Enter');
  await expect(page.getByRole('menu', { name: 'Solver options', exact: true })).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Reset solver settings', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await options.click();
  await page.getByRole('button', { name: 'Model', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('menu')).toHaveCount(0);
});
