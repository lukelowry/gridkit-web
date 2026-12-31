import { expect, test, type Locator, type Page } from '@playwright/test';
import { caseCommand, json, openDock, openFiles } from './app.js';
import { completedRun, small } from './fixtures/completed-run.js';

const note = (page: Page) => page.getByRole('group', { name: 'Tutorial', exact: true });
/** The light is open around `control`, up to the edges of the page, and the note leaves it clear. */
async function lit(page: Page, control: Locator) {
  await expect(page.locator('.light')).toHaveClass(/\bopen\b/);
  await expect.poll(async () => {
    const [light, own, beside] = await Promise.all([page.locator('.light').boundingBox(), control.boundingBox(), note(page).boundingBox()]);
    if (!light || !own || !beside) return 'missing';
    const around = light.x <= own.x + 2 && light.y <= own.y + 2 && light.x + light.width >= own.x + own.width - 2 && light.y + light.height >= own.y + own.height - 2;
    const clear = beside.x >= own.x + own.width || beside.x + beside.width <= own.x || beside.y >= own.y + own.height || beside.y + beside.height <= own.y;
    return around ? clear ? 'lit' : 'covered' : 'elsewhere';
  }).toBe('lit');
}

test('the light slides to a control near the last', async ({ page }) => {
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  await caseCommand(page, 'Tutorials');
  await page.getByRole('dialog', { name: 'Tutorials', exact: true }).getByRole('button', { name: /^Simulate a fault/ }).click();
  await lit(page, page.getByRole('button', { name: 'Dock', exact: true }));
  // Whether its style is sliding it by the first frame it has moved in.
  const slid = page.locator('.light').evaluate(light => new Promise(resolve => {
    const from = light.getBoundingClientRect().left;
    let sliding = false;
    light.addEventListener('transitionrun', event => { sliding ||= (event as TransitionEvent).propertyName === 'left'; });
    requestAnimationFrame(function look() { if (light.getBoundingClientRect().left === from) requestAnimationFrame(look); else resolve(sliding); });
  }));
  await page.getByRole('button', { name: 'Dock', exact: true }).click();
  expect(await slid).toBe(true);
  await lit(page, page.getByRole('region', { name: 'Config', exact: true }).getByRole('button', { name: /^Add bus fault/ }));
});

test('the light shows over a menu, and comes back after a dialog', async ({ page }) => {
  const broken: string[] = [];
  page.on('pageerror', error => broken.push(error.message));
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  await caseCommand(page, 'Tutorials');
  await page.getByRole('dialog', { name: 'Tutorials', exact: true }).getByRole('button', { name: /^Inspect a line/ }).click();
  const model = await openDock(page, 'Model');
  await expect(note(page)).toContainText('Step 2 of 4');
  await model.getByRole('button', { name: /^Filter by class: / }).click();
  const branch = page.getByRole('dialog', { name: 'Filter by class', exact: true }).getByRole('button', { name: /^Branch/ });
  await lit(page, branch);
  const { x, y, width, height } = (await branch.boundingBox())!;
  expect(await page.locator('.light').evaluate((light: HTMLElement, [x, y]) => {
    light.style.pointerEvents = 'auto';
    const top = document.elementFromPoint(x!, y!) === light;
    light.style.pointerEvents = '';
    return top;
  }, [x + width / 2, y + height / 2])).toBe(true);
  await page.keyboard.press('Escape');
  await caseCommand(page, 'Settings');
  await expect(note(page)).toBeHidden();
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await lit(page, model.getByRole('button', { name: /^Filter by class: / }));
  expect(broken).toEqual([]);
});

for (const [name, width] of [['wide', 1280], ['phone', 390]] as const) test(`a tutorial lights each control in turn on a ${name} screen, and goes on to the next`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await completedRun(page);
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  await caseCommand(page, 'Tutorials');
  await page.getByRole('dialog', { name: 'Tutorials', exact: true }).getByRole('button', { name: /^Simulate a fault/ }).click();
  await expect(note(page)).toContainText('Step 1 of 4');
  const config = await openDock(page, 'Config'), add = config.getByRole('button', { name: /^Add bus fault/ });
  await lit(page, add);
  await add.click();
  await expect(note(page)).toContainText('Step 2 of 4');
  const run = config.getByRole('button', { name: 'Run simulation', exact: true });
  await lit(page, run);
  await run.click();
  // The run plots bus voltages, so the step that asks for them passes at once.
  await expect(note(page)).toContainText('Step 4 of 4');
  await lit(page, page.getByLabel(/^Voltage magnitude plot/));
  await expect(note(page).getByRole('button', { name: 'Done', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const next = note(page).getByRole('button', { name: 'Start Map the results', exact: true });
  await expect(next).toBeFocused();
  await expect(page.locator('.light')).not.toHaveClass(/\bon\b/);
  await next.press('Enter');
  await expect(note(page)).toContainText('Step 3 of 7');
  await lit(page, page.getByRole('tab', { name: 'Mappings', exact: true }));
  await expect(page.getByRole('tab', { name: 'Mappings', exact: true })).toBeFocused();
  await note(page).getByRole('button', { name: 'End tutorial', exact: true }).press('Escape');
  await expect(note(page)).toBeHidden();
  await expect(page.locator('.light')).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Mappings', exact: true })).toBeFocused();
});
