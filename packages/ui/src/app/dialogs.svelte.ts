import type { ElementRef } from '@gridkit/library';
import type { ExportRequest } from '../rendering/export.js';

/** What a dialog over the workspace shows. */
export type Shown = { kind: 'preferences' } | { kind: 'case' } | { kind: 'issues' }
  | { kind: 'library' }
  | { kind: 'element'; ref: ElementRef }
  /** An export of what a view shows, saved as `name` and its format's extension. */
  | { kind: 'export'; request: ExportRequest; name: string };

/** The dialogs over the workspace. The last dialog is on top. */
export class Dialogs {
  shown = $state.raw<Shown[]>([]);
  showing = (kind: Shown['kind']) => this.shown.some(dialog => dialog.kind === kind);
  open(dialog: Shown) {
    if (!this.showing(dialog.kind)) this.shown = [...this.shown, dialog];
  }
  close = (...kinds: Shown['kind'][]) => {
    this.shown = this.shown.filter(dialog => !kinds.includes(dialog.kind));
  };
  clear() { this.shown = []; }
}
