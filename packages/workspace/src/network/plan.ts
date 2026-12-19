import type { CaseDocument, Partition } from 'formats';
import type { CaseSummary, InspectedState } from '../case/protocol.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import { representation, type MarkDefinition } from './marks.js';
import { tableOf } from '../domain/data.js';
import { networkFields, mappingReads, wantedOutputs } from './fields.js';
import { networkTheme, resolveNetwork, type Palette } from './defaults.js';
import type { NetworkLayers } from './options.js';

interface PlanOptions {
  document: CaseDocument; summary: Pick<CaseSummary, 'geographic' | 'drawing' | 'monitored'>; state?: InspectedState | null; partition?: Partition | null;
  signals?: Parameters<typeof networkFields>[3];
  preferences: PreferencesState; palette?: Palette; simulation?: boolean; layers: NetworkLayers;
}

/** Resolve the case's marks, fields and native recording request together, independently of the playhead. */
export function networkPlan({ document, summary, state = null, partition = null, signals, preferences, palette, simulation = false, layers }: PlanOptions) {
  const settings = preferences.value, motion = preferences.motion, highContrast = preferences.contrast === 'high';
  const theme = networkTheme(settings, palette, preferences.theme);
  if (highContrast) {
    theme.vertex = { ...theme.vertex, radius: 7 };
    theme.edge = { ...theme.edge, width: 2.5 };
  }
  const fields = networkFields(document, state, partition, signals);
  const resolve = (lookup: typeof fields) => resolveNetwork({ source: { geographic: summary.geographic, drawing: summary.drawing, simulation, fields: lookup },
    preferences: settings, theme, layers });
  const resolved = resolve(fields);
  let base: Map<string, MarkDefinition> | undefined;
  const present = new Set(['Bus', 'Signal', ...document.targets.map(tableOf)]);
  const diagnostics = [...resolved.diagnostics];
  const marks = resolved.marks.flatMap(mark => {
    const table = tableOf(mark.target), structure = representation(mark.target)?.[mark.kind];
    if (!table || !structure) {
      diagnostics.push({ path: 'network.marks.' + mark.id, code: 'unsupported', message: 'This class has no representation in this view.' });
      return [];
    }
    if (!present.has(table)) return [];
    return [{ ...mark, table, structure, ...mappingReads(mark),
      mappedGlowOpacity: Object.hasOwn(layers.mappings?.[mark.id] ?? {}, 'glow.opacity') }];
  });
  const sampled = marks.flatMap(mark => mark.sampled);
  const fit = { background: String(resolved.theme.background), contrast: Math.max(highContrast ? 7 : 1, resolved.theme.contrast ?? settings.networkContrast) };
  return { ...resolved, fit, marks, diagnostics, document, summary, state, partition, settings, motion, palette, simulation, fields, sampled,
    usesState: marks.some(mark => mark.stateProperties.size > 0), wanted: (endpoint?: string) => wantedOutputs(sampled, endpoint),
    withoutState(id: string) {
      base ??= new Map(resolve(networkFields(document, null, partition, signals)).marks.map(mark => [mark.id, mark]));
      return base.get(id);
    } };
}
export type NetworkPlan = ReturnType<typeof networkPlan>;
