import {
  checkEvents, durationOf, equal, eventsError, inputOf, issueLabel, monitorsOf, placeFiles, settingsIssues, withInputs,
  type CaseDocument, type Models, type Monitors, type SolverFile, type StudyEvent, type StudyFiles,
} from 'formats';
import type { LibraryFile } from 'library';
import type { Files } from 'solver';
import type { StudyEditor } from './editor.svelte.js';
import type { StudyInputs } from './inputs.svelte.js';
import type { MonitorPlan } from './plan.svelte.js';

/** Why the study cannot run, or why it could not with `next` as its solver file. */
export function runBlocker(study: StudyEditor, inputs: StudyInputs, plan: MonitorPlan, next: SolverFile = study.value): string {
  const { opened } = study, [issue] = next === study.value ? study.issues : [...settingsIssues(next), ...checkEvents(next, opened.document).issues];
  return inputs.blocker || eventsError(next) || (issue ? issueLabel(issue) : '')
    || (opened.refreshing ? 'Loading solver models…' : '') || plan.issue;
}

/** A study as one run is given it. Edits since are of the next. */
export interface PreparedStudy {
  readonly document: CaseDocument;
  /** What the run's files are named for. */
  readonly name: string;
  readonly events: readonly StudyEvent[];
  readonly duration: number | undefined;
  /** The devices its state takes out of service. */
  readonly offline: readonly string[];
  /** The state it starts from; null starts it flat. */
  readonly state: LibraryFile | null;
  /** The solver file and the files it names, for a solver of `models`. */
  readonly prepare: (models: Models) => Promise<{ readonly solver: SolverFile; readonly files: Files }>;
  /** What the next run would have otherwise: its state alone, or its settings; null while it would be the same. */
  readonly changed: 'state' | 'settings' | null;
  /** Its solver file, to keep beside the case and inputs it names. */
  solverFile(): { readonly file: string; readonly blob: Blob };
}

const settingsOf = (file: SolverFile) => withInputs(file, { case: null, state: null, partition: null });

export function prepare(study: StudyEditor, inputs: StudyInputs, plan: MonitorPlan): PreparedStudy {
  const { value: file, opened: { document } } = study, { source } = inputs, { wanted } = plan, given = inputs.given();
  const state = inputs.state.file, partition = inputs.partition.file, settings = settingsOf(file);
  /** What it records, once its solver has said what it can. */
  let recorded = $state.raw<{ readonly monitors: Monitors; readonly models: Models }>();
  return {
    document, name: source.stem, events: study.events, duration: durationOf(file), offline: inputs.state.value?.offline ?? [], state,
    async prepare(models) {
      const monitors = monitorsOf(document, wanted, file.monitors, models);
      const placed = await placeFiles(inputOf(file, 'case') === undefined ? withInputs(file, { case: source.reference }) : file, given);
      const files = await Promise.all(placed.files.map(async item => [item.name, await item.open()] as const));
      recorded = { monitors, models };
      return { solver: { ...placed.settings, monitors }, files: Object.fromEntries(files) };
    },
    get changed() {
      const edited = !equal(settingsOf(study.value), settings) || inputs.partition.file !== partition
        // A mapping made since may read what it does not record. One taken away leaves its results as they are.
        || recorded !== undefined && !equal(monitorsOf(document, [...wanted, ...plan.wanted], file.monitors, recorded.models), recorded.monitors);
      return edited ? 'settings' : inputs.state.file === state ? null : 'state';
    },
    solverFile() {
      const names: StudyFiles = {};
      for (const [kind, input] of Object.entries({ case: source, state, partition }) as [keyof StudyFiles, LibraryFile | null][]) {
        const reference = inputOf(file, kind);
        // A name that already finds a file kept beside it stays as it is spelled.
        if (input && reference !== undefined && reference !== input.name && reference !== './' + input.name) names[kind] = input.name;
      }
      const saved = { ...withInputs(file, names), ...recorded && { monitors: recorded.monitors } };
      return { file: `${source.stem}.solver.json`, blob: new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' }) };
    },
  };
}
