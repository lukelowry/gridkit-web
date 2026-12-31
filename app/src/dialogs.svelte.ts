import type { CaseIssue, ElementRef } from 'formats';

/** What a dialog over the page shows. */
export type Shown = { readonly kind: 'preferences' | 'tutorials' | 'case' | 'export' }
  | { readonly kind: 'issues'; readonly issues: readonly CaseIssue[] } | { readonly kind: 'element'; readonly ref: ElementRef };

/** The dialogs over the page. The last opened is on top. */
export class Dialogs {
  shown = $state.raw<readonly Shown[]>([]);
  showing = (kind: Shown['kind']) => this.shown.some(dialog => dialog.kind === kind);
  open = (dialog: Shown) => { if (!this.showing(dialog.kind)) this.shown = [...this.shown, dialog]; };
  close = (kind: Shown['kind']) => { this.shown = this.shown.filter(dialog => dialog.kind !== kind); };
  clear() { this.shown = []; }
}
