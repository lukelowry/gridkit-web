/** What a message offers when only a new page recovers: files replaced since this one opened, or a runtime that stopped. */
export const reload = { label: 'Reload application', run: () => window.location.reload() };

/** Whether the site was redeployed since load: its index no longer names this page's entry script. False if unreadable. */
export async function replaced(): Promise<boolean> {
  const entry = document.querySelector('script[type="module"][src]')?.getAttribute('src')?.split('/').pop();
  if (!entry) return false;
  try {
    const page = await fetch(document.baseURI, { cache: 'no-store' });
    return page.ok && !(await page.text()).includes(entry);
  } catch {
    return false;
  }
}
