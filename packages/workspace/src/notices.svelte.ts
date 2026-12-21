import { tick, untrack } from 'svelte';

/** A problem over the workspace, which never moves what is under it; it stays until resolved or dismissed. */
export interface Notice {
  readonly id: number;
  readonly key: string | undefined;
  readonly text: string;
  /** A file the message offers, such as a run's log, and the name it saves as. */
  readonly link?: { readonly label: string; readonly href: string; readonly file: string } | undefined;
  /** What to do about it, such as running again; choosing it dismisses the message. */
  readonly action?: { readonly label: string; readonly run: () => void } | undefined;
  readonly secondary?: Notice['action'];
}
/** What a notice offers, and the key that replaces an earlier one. */
interface NoticeOptions {
  readonly link?: Notice['link'];
  readonly action?: Notice['action'];
  readonly secondary?: Notice['action'];
  readonly key?: string;
}

/** The workspace's problems, and what it says of what was done, to a screen reader. */
export class Notices {
  readonly list: Notice[] = $state([]);
  /** What was last said of something done, and the host that says it. */
  readonly announcement = $state({ text: '', host: '' });
  /** The hosts that present the notices: only the topmost, a dialog's or the workspace's, shows them. */
  readonly hosts: string[] = $state([]);
  #last = 0;
  /** Set while a step was taken in the last moment: a key held down repeats faster than words can be said. */
  #resting: ReturnType<typeof setTimeout> | undefined;

  /** Shows the problem `text`, replacing an earlier notice with the same `key`. */
  notify(text: string, { link, action, secondary, key }: NoticeOptions = {}) {
    if (key) this.clear(key);
    this.list.push({ id: ++this.#last, key, text, link, action, secondary });
  }
  dismiss(...ids: number[]) {
    for (const id of ids) {
      const index = this.list.findIndex(notice => notice.id === id);
      if (index >= 0) this.list.splice(index, 1);
    }
  }
  /** Dismisses the notice `key` names. */
  clear(key: string) { this.dismiss(...this.list.filter(notice => notice.key === key).map(notice => notice.id)); }
  /**
   * Says what was done, as `text`, to a screen reader and nothing else: in the host on top once the change that prompted it is
   * drawn, so a dialog it closed or a case it opened has settled.
   */
  async announce(text: string) {
    await tick();
    // Emptied first, so the same words said again are said again.
    this.announcement.text = ''; this.announcement.host = this.hosts.at(-1) ?? '';
    await tick();
    this.announcement.text = text;
  }
  /**
   * Says where the keyboard stepped to in a view, as `text`: at once, or, while steps follow within a quarter second as a held
   * key's do, only where they come to rest. `''` says nothing, and takes back a step still waiting to be said.
   */
  step(text: string) {
    const repeating = this.#resting !== undefined;
    clearTimeout(this.#resting);
    this.#resting = undefined;
    if (!text) return;
    if (!repeating) void this.announce(text);
    this.#resting = setTimeout(() => { this.#resting = undefined; if (repeating) void this.announce(text); }, 250);
  }
  /** Makes host `id` the one on top until the returned function removes it. */
  register(id: string) {
    this.hosts.push(id);
    return () => { const at = this.hosts.indexOf(id); if (at >= 0) this.hosts.splice(at, 1); };
  }
  /**
   * Shows what `read` answers as a notice for as long as it answers it, replacing it as it changes, until the component or effect
   * root that calls this is gone.
   */
  watch(read: () => string | null | undefined, options: () => NoticeOptions = () => ({})) {
    const key = 'notice-' + ++this.#last;
    $effect(() => {
      const text = read();
      untrack(() => { if (text) this.notify(text, { ...options(), key }); else this.clear(key); });
    });
    $effect(() => () => this.clear(key));
  }
}
