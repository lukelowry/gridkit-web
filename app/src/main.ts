import 'ui/styles.css';
import './zod.js';
import { clearStorage } from 'solver';
import { mount, tick } from 'svelte';
import { page } from './page.js';
import { services } from './services.js';
import Launcher from './shell/Launcher.svelte';
import { Workspace } from './workspace.svelte.js';

const canMount =
  typeof globalThis.AbortSignal?.any === 'function' &&
  typeof globalThis.AbortSignal?.timeout === 'function' &&
  typeof globalThis.AbortSignal?.prototype.throwIfAborted === 'function' &&
  typeof HTMLElement.prototype.showPopover === 'function' &&
  typeof HTMLElement.prototype.hidePopover === 'function' &&
  'popoverTargetElement' in HTMLButtonElement.prototype &&
  CSS.supports('selector(:popover-open)') &&
  typeof Element.prototype.checkVisibility === 'function' &&
  typeof globalThis.HTMLDialogElement?.prototype.showModal === 'function';

const startup = document.getElementById('startup')!;
if (canMount) {
  const workspace = new Workspace(services(new URL(document.baseURI)), page);
  mount(Launcher, { target: document.getElementById('app')!, props: { workspace } });
  // Failed connections retry on their own; coming back to the page, or online, asks again whatever is not answering.
  const recover = () => workspace.recover();
  for (const event of ['online', 'focus']) window.addEventListener(event, recover);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recover(); });
  void clearStorage();
  // A case that opens again shows before the landing page would.
  void workspace.reopened.then(tick).then(() => startup.remove());
} else {
  document.getElementById('startup-status')!.textContent = 'Update your browser to open GridKit.';
  startup.dataset.failed = '';
}
