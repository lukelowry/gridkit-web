import { onDestroy, tick, untrack } from 'svelte';

/** A problem over the workspace, which never moves what is under it; it stays until resolved or dismissed. */
export interface Toast {
  readonly id: number;
  readonly key: string | undefined;
  readonly text: string;
  /** A file the message offers, such as a run's log, and the name it saves as. */
  readonly link?: { readonly label: string; readonly href: string; readonly file: string } | undefined;
  /** What to do about it, such as running again; choosing it dismisses the message. */
  readonly action?: { readonly label: string; readonly run: () => void } | undefined;
  readonly secondary?: Toast['action'];
}

let last = 0;
export const toasts: Toast[] = $state([]);

/** Shows the problem `text`, replacing an earlier toast with the same `key`. */
export function notify(text: string, { link, action, secondary, key }: { link?: Toast['link']; action?: Toast['action']; secondary?: Toast['action']; key?: string } = {}) {
  if (key) dismiss(...toasts.filter(toast => toast.key === key).map(toast => toast.id));
  toasts.push({ id: ++last, key, text, link, action, secondary });
}

export function dismiss(...ids: number[]) {
  for (const id of ids) {
    const index = toasts.findIndex(toast => toast.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }
}

/** What was last said of something done, and the host that says it. */
export const announcement = $state({ text: '', host: '' });
/**
 * Says what was done, as `text`, to a screen reader and nothing else: in the host on top once the change that prompted it is
 * drawn, so a dialog it closed or a case it opened has settled.
 */
export async function announce(text: string) {
  await tick();
  // Emptied first, so the same words said again are said again.
  announcement.text = ''; announcement.host = notificationHosts.at(-1) ?? '';
  await tick();
  announcement.text = text;
}

/** Only the topmost dialog (or the workspace) presents the shared queue. */
export const notificationHosts: string[] = $state([]);
export function registerNotifications(id: string) {
  notificationHosts.push(id);
  return () => { const at = notificationHosts.indexOf(id); if (at >= 0) notificationHosts.splice(at, 1); };
}
export function clearNotice(key: string) { dismiss(...toasts.filter(toast => toast.key === key).map(toast => toast.id)); }
/** Reactive validation/recovery uses the same queue as operation feedback, without inserting layout rows. */
export function watchNotice(read: () => string | null | undefined, options: () => Parameters<typeof notify>[1] = () => ({})) {
  const key = 'notice-' + ++last;
  $effect(() => {
    const text = read();
    untrack(() => { if (text) notify(text, { ...options(), key }); else clearNotice(key); });
  });
  onDestroy(() => clearNotice(key));
}
