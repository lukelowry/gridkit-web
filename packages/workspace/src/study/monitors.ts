import { monitorClasses, outputIds, type CaseDocument, type WantedOutput } from 'formats';
import { derivedOutputs } from 'solver';
import type { StudyEditor } from './study.svelte.js';

/** Keep wildcard and per-element overrides compact. Materialize channels only at submission. */
export function planMonitors(document: CaseDocument, study: StudyEditor, mapped: () => readonly WantedOutput[]) {
  const selection = study.value.monitored_variables;
  const wanted = selection === undefined ? mapped() : [];
  const summary = monitorClasses(document, wanted, selection);
  const groups = summary.groups.flatMap(({ scope, variables }) => {
    if (!variables.length) return [];
    const angle = scope === 'Bus' && variables.find(variable => variable.name === outputIds.angle);
    function signal(variable: typeof variables[number], derived?: typeof derivedOutputs[number]) {
      const { checked, toggle } = variable;
      const action = checked === true ? 'Remove' : 'Add';
      return {
        name: derived?.label ?? variable.name, unit: derived?.unit ?? variable.units, checked,
        description: variable === angle ? action + ' Va and both frequencies' : variable.description,
        toggle: toggle && (() => study.update({ ...study.value, monitored_variables: toggle() }, false)),
      };
    }
    const groups = [{ scope, signals: variables.map(variable => signal(variable)) }];
    if (angle) groups.push({ scope: 'Derived', signals: derivedOutputs.map(output => signal(angle, output)) });
    return groups;
  });
  return { wanted, summary, groups };
}
