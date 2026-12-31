import { recordingName } from 'case';
import { outputIds, type CaseDocument } from 'formats';
import { Data } from 'latkit';
import { quantitiesOf, type Quantity } from './quantities.js';
import { bandOf, type HeldBand } from './recording.svelte.js';

/** What a run would record of a case's buses, without one: a second of their voltages, each its own and all as a band. */
export function sampleRecording(document: CaseDocument): { readonly quantity: Quantity; readonly band: HeldBand; readonly source: Data } {
  const { voltage } = outputIds, times = [0, 1];
  const quantity = quantitiesOf(document, [{ class: 'Bus', variables: [voltage], ids: document.identifiers('buses').map(String) }])[0]!, { table } = quantity;
  const band = bandOf({ quantity, by: 'all', basis: 'value' }, null), { least, greatest, mean } = band.fields;
  const source = new Data(recordingName).axis('Time', 's').replace(table.name, table.ids, { series: table.series })
    .append(table.name, times, { [voltage]: new Float32Array(times.length * table.ids.length).fill(1) })
    .replace(band.table, band.groups.map(({ id }) => id), { series: [0] })
    .append(band.table, times, { [least]: [0, 0], [greatest]: [2, 2], [mean]: [1, 1] });
  return { quantity, band, source };
}
