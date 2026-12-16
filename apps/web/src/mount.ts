import { mount, unmount } from 'svelte';
import { Workspace, type Services } from '@gridkit/workspace';
import Launcher from './app/Launcher.svelte';
import { page } from './page.js';
import './styles.css';

/** The UI, in `target`, whatever runs its studies and wherever it runs. Returns what removes it. */
export function mountUi(target: Element, services: Services): () => void {
  const workspace = new Workspace(services, page);
  const app = mount(Launcher, { target, props: { workspace } });
  // Failed connections retry on their own; coming back to the UI, or online, asks again whatever is not answering.
  const listening = new AbortController(), { signal } = listening, recover = () => workspace.recover();
  for (const event of ['online', 'focus']) window.addEventListener(event, recover, { signal });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recover(); }, { signal });
  return () => {
    if (signal.aborted) return;
    listening.abort();
    void unmount(app);
    workspace.dispose();
  };
}
