import { targetOfTable } from 'case';
import { monitorClasses, outputIds, targetKey, type WantedOutput } from 'formats';
import { derivedOutputs, recordingBytes, recordingFits, type Derived } from 'solver';
import type { StudyEditor } from './editor.svelte.js';

/** A signal the next run can record. */
interface MonitorSignal {
  readonly name: string;
  readonly unit: string;
  readonly description: string;
  /** Whether it is recorded: of every element, of none, or of some. */
  readonly checked: boolean | 'mixed';
  /** Whether a mapping reads it, which has it recorded. */
  readonly mapped: boolean;
  /** Records it of every element, or of none; undefined while it is mapped, or the solver file's own monitors cannot be read. */
  readonly toggle: (() => void) | undefined;
}
interface MonitorGroup { readonly scope: string; readonly signals: readonly MonitorSignal[] }

/** What the next run records: what its solver file says or the defaults, and what is mapped. */
export class MonitorPlan {
  /** `mapped` is the outputs that mappings read. */
  constructor(private readonly study: StudyEditor, private readonly mapped: () => readonly WantedOutput[]) {}

  readonly #monitors = $derived.by(() => this.study.value.monitors);
  /** What it records for the mappings. */
  readonly wanted = $derived.by(() => this.mapped());
  readonly #classes = $derived.by(() => monitorClasses(this.study.opened.document, this.wanted, this.#monitors));
  /** The outputs it records of any element, by target, as a run lists what it did record. */
  readonly outputsByTarget: ReadonlyMap<string, ReadonlySet<string>> = $derived.by(() => new Map(this.#classes.groups.map(({ scope, variables }) => {
    const names = variables.filter(({ checked }) => checked).map(({ name }) => name), derives = scope === 'Bus' && names.includes(outputIds.angle);
    return [targetKey(targetOfTable(scope)), new Set([...names, ...derives ? derivedOutputs.map(({ output }) => output) : []])];
  })));

  readonly issue = $derived.by(() => {
    const { selection, columns } = this.#classes;
    return !selection ? 'Invalid monitors. Reopen the case with a corrected solver file.'
      : !columns ? 'Select at least one signal.'
      : !recordingFits(columns) ? 'Output limit exceeded. Select fewer signals.' : '';
  });
  readonly bytes = $derived.by(() => this.issue ? null : recordingBytes(this.study.value, this.#classes.columns));

  /** The signals it can record, by class. */
  readonly groups = $derived.by((): readonly MonitorGroup[] => this.#classes.groups.flatMap(({ scope, variables }) => {
    if (!variables.length) return [];
    // A run records both frequencies with every bus angle.
    const angle = scope === 'Bus' ? variables.find(({ name }) => name === outputIds.angle) : undefined;
    const signal = (variable: typeof variables[number], derived?: Derived): MonitorSignal => ({
      name: derived?.label ?? variable.name, unit: derived?.unit ?? variable.units, checked: variable.checked, mapped: variable.wanted,
      description: variable === angle && !variable.wanted ? `${variable.checked === true ? 'Remove' : 'Add'} Va and both frequencies` : variable.description,
      toggle: variable.toggle && (() => this.study.update({ ...this.study.value, monitors: variable.toggle!() })),
    });
    return [
      { scope, signals: variables.map(variable => signal(variable)) },
      ...angle ? [{ scope: 'Derived', signals: derivedOutputs.map(output => signal(angle, output)) }] : [],
    ];
  }));
}
