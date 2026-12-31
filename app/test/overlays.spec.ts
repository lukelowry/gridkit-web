import { test, expect } from '@playwright/test';
import fixture from 'formats/test/small.case.json' with { type: 'json' };
import { json, openDock, openFiles } from './app.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', fixture), json('example.state.msgpack', { header: {}, buses: {} }));
  await openDock(page, 'Model');
});

test('the case button pops the side bar out over the workspace, which has the page from edge to edge', async ({ page }) => {
  const trigger = page.getByRole('button', { name: /^Case menu,/ });
  const bar = page.getByRole('menu', { name: 'Case menu', exact: true }), states = page.getByRole('menu', { name: 'State', exact: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const header = (await page.getByRole('banner').boundingBox())!, top = header.y + header.height;
    const workspace = { x: 0, y: top, width, height: 844 - top };
    await expect.poll(() => page.getByRole('main').boundingBox()).toEqual(workspace);
    await trigger.click();
    for (const [at, rows] of [['State Default State', 'Partition None'], ['Case information', 'Download case', 'Close case'], ['Export', 'Tutorials', 'Settings']].entries())
      await expect(bar.getByRole('group').nth(at).getByRole('menuitem')).toHaveText(rows);
    // It reaches from the header to the foot of the page, and moves nothing under it.
    const box = (await bar.locator('..').boundingBox())!;
    expect([box.x, box.y, box.y + box.height]).toEqual([0, top, 844]);
    expect(await page.getByRole('main').boundingBox()).toEqual(workspace);
    // Its icons stand under what the case button leads with.
    const [lead, icon] = await Promise.all([trigger.locator(':scope > *').first().boundingBox(), bar.getByRole('menuitem').first().locator('svg').first().boundingBox()]);
    expect(icon!.x).toBe(lead!.x);
    expect(await bar.evaluate(menu => menu.scrollWidth <= menu.clientWidth
      && [...menu.querySelectorAll('.c-action__detail')].every(detail => detail.scrollWidth <= detail.clientWidth))).toBe(true);
    await bar.getByRole('menuitem', { name: /^State/ }).click();
    await expect(states.getByRole('menuitemradio', { checked: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(states).toBeHidden();
    await expect(bar).toBeVisible();
    await trigger.click();
    await expect(bar).toBeHidden();
  }
});

test('header command menus share arrow navigation, typeahead, disabled actions and focus return', async ({ page }) => {
  const brand = page.getByRole('button', { name: /^Case menu, / });
  const menu = page.getByRole('menu', { name: 'Case menu', exact: true });
  const size = page.viewportSize()!, last = menu.getByRole('menuitem', { name: 'Settings', exact: true });
  // On a page too short for the whole menu, it opens scrolled to the item it opens on.
  await page.setViewportSize({ width: 844, height: 390 });
  await brand.focus();
  await brand.press('ArrowUp');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(size);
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
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Model', exact: true })).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
});
