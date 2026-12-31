import { test, expect } from '@playwright/test';
import fixture from 'formats/test/small.case.json' with { type: 'json' };
import { caseCommand, json, packed, openFiles, runCase } from './app.js';
import { completedRun, engineFile, small } from './fixtures/completed-run.js';

for (const capability of ['hidePopover', 'any'] as const) {
  test(`startup explains missing ${capability} support`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(name => {
      Object.defineProperty(name === 'any' ? AbortSignal : HTMLElement.prototype, name, { value: undefined });
    }, capability);
    await page.goto('/');
    await expect(page.locator('#startup-status')).toContainText('Update your browser');
    await expect(page.getByRole('button', { name: 'Open files…' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test.describe('startup before JavaScript', () => {
  test.use({ javaScriptEnabled: false, colorScheme: 'dark' });
  test('uses the system canvas color', async ({ page }) => {
    await page.goto('/');
    const colors = await page.locator('#startup').evaluate(element => {
      const probe = document.createElement('span');
      probe.style.color = 'Canvas';
      element.append(probe);
      return [getComputedStyle(element).backgroundColor, getComputedStyle(probe).color];
    });
    expect(colors[0]).toBe(colors[1]);
  });
});

test('the welcome page leads with the library, links to the project and restores focus after closing a case', async ({ page, isMobile }) => {
  await page.route('https://library.gridkit.us/index.json', route => route.fulfill({ json: { files: [{ path: 'cases/example/example.case.msgpack', size: packed(fixture).length }] } }));
  await page.route('https://library.gridkit.us/cases/example/example.case.msgpack', route => route.fulfill({ body: packed(fixture), contentType: 'application/msgpack' }));
  await page.goto('/');
  const actions = page.getByRole('group', { name: 'Get started' });
  const library = actions.getByRole('button', { name: 'Open from library…', exact: true });
  await expect(library).toBeEnabled();
  await expect(actions.getByRole('button')).toHaveText(['Open from library…', 'Tutorials']);
  await expect(library).toHaveClass(/primary/);
  const tutorials = actions.getByRole('button', { name: 'Tutorials' });
  await expect(tutorials).toBeEnabled();
  const docs = actions.getByRole('link', { name: 'Docs', exact: true });
  await expect(docs).toHaveAttribute('href', 'https://gridkit.readthedocs.io/en/latest/');
  const left = await tutorials.boundingBox(), right = await docs.boundingBox();
  expect(left).toMatchObject({ width: right!.width, height: right!.height, y: right!.y });
  expect(left!.x).toBeLessThan(right!.x);
  if (!isMobile) {
    await library.press('Tab');
    await expect(tutorials).toBeFocused();
  }
  await tutorials.click();
  const chooser = page.getByRole('dialog', { name: 'Tutorials', exact: true });
  await expect(chooser.getByRole('listitem')).toHaveCount(5);
  await expect(chooser.getByRole('button', { name: /^Simulate a fault/ })).toBeFocused();
  await chooser.getByRole('button', { name: 'Close tutorials', exact: true }).click();
  await expect(tutorials).toBeFocused();
  const links = page.getByRole('navigation', { name: 'GridKit links' });
  await expect(links.getByRole('link', { name: 'Home' })).toHaveAttribute('href', 'https://gridkit.us/');
  await expect(links.getByRole('link')).toHaveText(['Home', 'GridKit', 'GridKit Web']);
  await expect(links.getByRole('link', { name: 'GridKit on GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/ORNL/GridKit');
  await expect(links.getByRole('link', { name: 'GridKit Web on GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/lukelowry/gridkit-web');
  await expect(page.getByRole('button', { name: 'New case', exact: true })).toHaveCount(0);
  await library.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Library', exact: true });
  const upload = dialog.locator('header').getByRole('button', { name: 'Open files…' });
  await expect(upload).toBeEnabled();
  await expect(upload).toHaveAttribute('title', 'Open files…');
  await expect(upload).toHaveText('');
  await expect(dialog.locator('footer')).toHaveCount(0);
  await dialog.getByRole('button', { name: /^example/ }).click();
  await caseCommand(page, 'Case information');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(fixture.header.case_name);
  await page.getByRole('button', { name: 'Close case information', exact: true }).click();
  await caseCommand(page, 'Close case');
  await expect(library).toBeFocused();
});

test('the page compiles what a network and a run draw with before the first case opens', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright builds WebKit for Windows without OffscreenCanvas.');
  await page.addInitScript(() => {
    const { linkProgram } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.linkProgram = function (program) { performance.mark('link'); linkProgram.call(this, program); };
  });
  const linked = () => page.evaluate(() => performance.getEntriesByName('link').length);
  await completedRun(page);
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('gridkit:warm').length);
  const warmed = await linked();
  expect(warmed).toBeGreaterThan(20);
  await openFiles(page, json('example.case.msgpack', fixture));
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  await runCase(page);
  await expect(page.getByLabel(/^Voltage magnitude plot/)).toHaveAttribute('aria-busy', 'false');
  expect(await linked() - warmed).toBeLessThan(5);
});

test('nothing the page does breaks its own security policy', async ({ page }) => {
  const broken: string[] = [];
  await page.exposeFunction('broke', (what: string) => broken.push(what));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', ({ violatedDirective, blockedURI }) =>
    (window as unknown as { broke(what: string): void }).broke(`${violatedDirective} ${blockedURI}`)));
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', fixture));
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
  expect(broken).toEqual([]);
});

test('a case that opens ends the warm-up', async ({ page }) => {
  await page.route('**/sample.case-*.json', () => {});
  const asked = page.waitForRequest('**/sample.case-*.json');
  await page.goto('/');
  await asked;
  const ended = page.waitForEvent('requestfailed', request => request.url().includes('/sample.case-'));
  await openFiles(page, json('example.case.msgpack', fixture));
  await ended;
  await expect(page.getByLabel('Network view', { exact: true })).toHaveAttribute('data-ready', 'true');
});

test('an invalid file leaves the landing page usable without storage or site settings', async ({ page }) => {
  await page.route('**/config.json', route => route.fulfill({ status: 503 }));
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new Error('Storage unavailable'); } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open from library…', exact: true }).click();
  const first = page.waitForEvent('filechooser');
  await page.getByRole('dialog', { name: 'Library' }).getByRole('button', { name: 'Open files…' }).press('Enter');
  await (await first).setFiles({ name: 'invalid.case.msgpack', mimeType: 'application/msgpack', buffer: Buffer.from('{') });
  const invalid = page.getByRole('alert').filter({ hasText: 'invalid.case.msgpack: Expected an object at byte 0.' });
  await expect(invalid).toBeVisible();
  await openFiles(page, json('example.case.msgpack', fixture));
  await expect(page.getByRole('button', { name: `Case menu, ${fixture.header.case_name}`, exact: true })).toBeEnabled();
  await expect(page.getByLabel('Open case files', { exact: true })).toHaveCount(0);
  await expect(invalid).toHaveCount(0);
});

test('a case whose views fail to load can be closed back to the landing page', async ({ page }) => {
  await page.route('**/config.json', route => route.fulfill({ json: { library: null } }));
  await page.route('**/assets/App-*.js', route => route.abort());
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', fixture));
  const dialog = page.getByRole('dialog', { name: 'Case', exact: true });
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close case' }).click();
  await expect(page.getByRole('button', { name: 'Open files…' })).toBeFocused();
});

test('welcome loads shared styles and what a case opens into, and defers optional panels', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.route('**/config.json', route => route.fulfill({ json: { library: null } }));
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('gridkit:services').length > 0);
  await expect(page.getByRole('region', { name: 'Welcome', exact: true })).toBeVisible();
  const prepared = [/\/App-[\w-]+\.js$/, /\/NetworkView-[\w-]+\.js$/, /\/session\.svelte-[\w-]+\.js$/, /\/latkit_bg-[\w-]+\.wasm$/, /\/latkit_jobs_bg-[\w-]+\.wasm$/];
  await expect.poll(() => prepared.filter(pattern => !requests.some(path => pattern.test(path))).map(String)).toEqual([]);
  expect(requests.filter(path => /\.bin$|PreferencesDialog-|ExportDialog-|ResultsDock-/.test(path))).toEqual([]);
  // GridKit itself is downloaded for the first run.
  expect(requests.filter(path => /\/(DynamicSimulation|component-manifest)-/.test(path))).toEqual([expect.stringMatching(/\/component-manifest-[\w-]+\.json$/)]);
  const stylesAtStartup = requests.filter(path => path.endsWith('.css'));
  expect(stylesAtStartup).toHaveLength(1);
  await page.route(url => url.pathname.endsWith('.css'), route => route.abort('failed'));
  await openFiles(page, json('example.case.msgpack', fixture));
  await caseCommand(page, 'Settings');
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toBeVisible();
  expect(requests.filter(path => path.endsWith('.css'))).toEqual(stylesAtStartup);
  expect(requests.some(path => /\/PreferencesDialog-[\w-]+\.js$/.test(path))).toBe(true);
});

test('a run whose GridKit was replaced since the page opened offers the page that has the new one', async ({ page }) => {
  await completedRun(page);
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  // Redeploy: the engine alone has another address.
  await page.route(engineFile('DynamicSimulation.wasm'), route => route.fulfill({ status: 404 }));
  await runCase(page);
  await expect(page.getByRole('alert')).toContainText('GridKit could not load DynamicSimulation.wasm (404).');
  await expect(page.getByRole('alert').getByRole('button', { name: 'Reload page', exact: true })).toBeVisible();
});

test('a page whose files were replaced since it opened says so, and offers the page that has them', async ({ page }) => {
  await completedRun(page);
  await page.goto('/');
  await openFiles(page, json('example.case.msgpack', small));
  // Redeploy: the index names a new entry script and old chunks 404.
  await page.route(url => url.pathname === '/', route => route.request().isNavigationRequest() ? route.continue()
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="./assets/index-next.js"></script>' }));
  await page.route('**/assets/ResultsDock-*', route => route.fulfill({ status: 404 }));
  await runCase(page);
  await expect(page.getByRole('alert').filter({ hasText: 'GridKit Web updated.' })).toHaveCount(1);
  // The case is kept for a reload once it stops changing.
  await expect.poll(() => page.evaluate(() => history.state as unknown)).toBeTruthy();
  const reloaded = page.waitForRequest(request => request.isNavigationRequest());
  await page.getByRole('button', { name: 'Reload page', exact: true }).click();
  await reloaded;
  await expect(page.getByRole('button', { name: /^Case menu, / })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
