import './styles.css';
import './zod.js';
import { tick } from 'svelte';
import { mountUi } from './mount.js';
import { services } from './services.js';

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
  mountUi(document.getElementById('app')!, services(new URL(document.baseURI)));
  void tick().then(() => startup.remove());
} else {
  document.getElementById('startup-status')!.textContent = 'Update your browser to open GridKit.';
  startup.dataset.failed = '';
}
