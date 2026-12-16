import './styles.css';
import './zod.js';

const status = document.getElementById('startup-status')!;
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

if (canMount) {
  void import('./main.js').catch(() => {
    status.textContent = 'The workspace could not start. Reload this page to try again.';
  });
} else {
  status.textContent = 'Update your browser to open GridKit.';
}
