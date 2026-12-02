import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('the packaged Pages site runs IEEE39 and plays back its voltage plot', async ({ page }) => {
  const files = ['case', 'state'].map(kind => fileURLToPath(new URL(`../../library/IEEE39/IEEE39.${kind}.json`, import.meta.url)));
  await page.goto('./');
  await page.getByLabel('Open case files', { exact: true }).setInputFiles(files);
  await page.getByRole('button', { name: 'Solver', exact: true }).click();
  await page.getByRole('button', { name: 'Run simulation' }).click();

  const results = page.getByRole('region', { name: 'Simulation', exact: true });
  await expect(results.getByLabel('Current simulation time')).toContainText('10.00 / 10.00');
  await expect(results.getByLabel('Voltage magnitude plot (p.u.), time in seconds')).toHaveAttribute('aria-busy', 'false');
  await results.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(results.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  const playhead = results.getByRole('slider', { name: 'Simulation time' });
  await expect.poll(async () => {
    const time = Number(await playhead.inputValue());
    return time > 0 && time < 10;
  }, { message: 'Playback advances inside the recorded interval' }).toBe(true);
});
