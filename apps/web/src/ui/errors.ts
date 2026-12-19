import type { LatkitError } from 'latkit';
import { errorMessage } from 'workspace';

/** Why `cause` failed, as a sentence: latkit's reason alone, where its message begins with the kind of failure and where it lies. */
export function reasonOf(cause: unknown, fallback?: string) {
  const reason = (cause as Partial<LatkitError> | null)?.reason;
  return reason ? reason.charAt(0).toUpperCase() + reason.slice(1) + (/[.!?]$/.test(reason) ? '' : '.') : errorMessage(cause, fallback);
}

/** What a message offers when only a new page recovers: files replaced since this one opened, or a runtime that stopped. */
export const reload = { label: 'Reload page', run: () => window.location.reload() };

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
