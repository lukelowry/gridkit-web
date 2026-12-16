import type { CaseIssue, ElementRef } from 'solver';
import type { TableInput, View } from 'latkit';
import type { RunSession } from './simulation/run.svelte.js';

/** Where the results dock sits over the network: how far it reaches in from the right and from the bottom. */
export interface Dock { readonly right: number; readonly bottom: number }

/** The canvases shown when Export opens. Page controls are omitted from the file. */
export interface ExportRequest {
  readonly view: View;
  readonly canvas: readonly [width: number, height: number];
  readonly tables?: readonly TableInput[] | undefined;
  readonly at?: number;
  readonly run?: Pick<RunSession, 'playhead' | 'range'> | undefined;
  readonly plot?: { readonly views: readonly View[]; readonly dock: Dock; readonly pinned: boolean; readonly time: 'x' | 'y' | null } | undefined;
}

/** What a dialog over the workspace shows. */
export type Shown = { kind: 'preferences' } | { kind: 'case' } | { kind: 'issues'; issues: readonly CaseIssue[] }
  | { kind: 'library' }
  | { kind: 'solver' }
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
