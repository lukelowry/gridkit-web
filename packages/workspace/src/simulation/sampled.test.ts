import { testDocument } from '../../../formats/test/inputs.js';
import { caseReader } from 'formats';
import { parseCase } from '../../test/cases.js';
import { pinnedField, pinnedName, originOf, sampledName } from '../domain/signals.js';
import { networkPlan } from '../network/plan.js';
import { summaryOf } from '../case/worker.js';
import type { NetworkLayers } from '../network/options.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { testHost } from '../../test/host.js';
import { testModels } from '../../../formats/test/models.js';
import { loadTestLatkit } from '../../test/latkit.js';
import { beforeAll, expect, it } from 'vitest';
import { Data } from 'latkit';
import fixture from '../../../../library/cases/IEEE39/IEEE39.case.json';
import { affine, referenceField } from '../domain/measure.js';
import { changed, networkOption, wantedOutputs } from '../network/fields.js';
import { measuredOutput, referenceName, monitorFields } from './sampled.js';

beforeAll(loadTestLatkit);

const readings = (names: string[] = []) => new Map(names.map(output => [output, { output, data: runDataset }]));
const runDataset = 'test', referenceDataset = referenceName(runDataset);
it('offers every output a run can record before any run, and a safe fallback without results', () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify(fixture)), testModels), fields = monitorFields(document);
  const sampled = (target: Parameters<typeof fields>[0]) => fields(target).filter(field => sampledName(field.id) !== null);
  expect(sampled({ collection: 'buses' }).map(field => [field.id, field.label, field.unit])).toEqual([
    ['mon.Vr', 'Real voltage', 'p.u.'], ['mon.Vi', 'Imaginary voltage', 'p.u.'], ['mon.Vm', 'Voltage magnitude', 'p.u.'], ['mon.Va', 'Voltage angle', 'rad'],
    ['derived.busFrequency', 'Bus frequency', 'Hz'], ['derived.frequencyDeviation', 'Frequency deviation', 'Hz']]);
  expect(sampled({ collection: 'buses' })[2]!.presence).toEqual({ present: fixture.buses.length, total: fixture.buses.length });
  // A branch's power, which no case monitors, is there to map: a run records what its mappings read.
  const branches = fixture.devices.filter(row => row.class === 'Branch').length;
  expect(sampled({ collection: 'devices', class: 'Branch' }).find(field => field.id === 'mon.p1'))
    .toMatchObject({ label: 'Active power into bus 1', presence: { present: branches } });
  // The frequencies the app derives of a bus's angle are there to map on every bus, and nothing else.
  expect(sampled({ collection: 'buses' }).at(-1)!.presence).toEqual({ present: fixture.buses.length, total: fixture.buses.length });
  expect(sampled({ collection: 'devices', class: 'GENROU' }).map(field => field.id)).not.toContain('derived.busFrequency');
  expect(sampled({ collection: 'signals' })).toEqual([]);
  // Every view shares the immutable document's one lookup and its answers.
  expect(monitorFields(document)).toBe(fields);
  expect(fields({ collection: 'buses' })).toBe(fields({ collection: 'buses' }));
  expect(networkOption('$mon.Vm', { available: readings(), table: 'Bus', baseHz: 50 }, null)).toBeNull();
  const mapping = {scale:[0,10], domain:[0.9,1.1], value:'$mon.Vm'};
  const rendered = JSON.stringify(networkOption(mapping, { available: readings(['Vm']), table: 'Bus', baseHz: 50 }, null));
  expect(rendered).toContain(runDataset);
  expect(rendered).toContain('Bus');
  expect(rendered).not.toContain('step');
  expect(rendered).not.toContain('clamp');
  expect(rendered).toContain('Vm');
  expect(rendered).not.toContain('$mon.');
  expect(mapping.value).toBe('$mon.Vm');
});

it('asks a run to record each output the mappings read, once, of the elements they read it of', () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify(fixture)), testModels);
  const preferences = createPreferences(testHost(), '{}');
  const wanted = (layers: NetworkLayers) => networkPlan({ document, summary: summaryOf(document, caseReader.monitoredOutputs(document)), preferences, simulation: true, layers }).wanted();
  const flow = { scale: [-60, 60], value: '$mon.p1', domain: [-2, 2] };
  const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: { flow, width: { scale: [1, 4], value: '$mon.p1~change' } } };
  const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { color: { colormap: 'rdbu', value: '$mon.Vr' }, radius: '$params.kv' } };
  expect(wanted({ site: { marks: [branches, buses] }, mappings: { branches: branches.options } })).toEqual([
    { collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'buses', output: 'Vr' }]);
  // The effective run default reads bus voltage.
  expect(wanted({})).toEqual([{ collection: 'buses', output: 'Vm' }]);
  expect(wanted({ mappings: { buses: { radius: '$derived.busFrequency', elevation: '$derived.frequencyDeviation' } } }))
    .toEqual([{ collection: 'buses', output: 'Va' }, { collection: 'buses', output: 'Vm' }]);
});

it('names a sampled field by its own name, and reads a deviation from the reference beside its output', () => {
  expect(sampledName('mon.Vm~change')).toBe('Vm~change');
  expect(sampledName('params.kv')).toBeNull();
  // A deviation reads the output's recording and its value at the reference, never a field of its own.
  const change = JSON.stringify(networkOption('$mon.Vm~change', { available: readings(['Vm']), table: 'Bus', baseHz: 50 }, 0));
  expect(change).toContain(`"${referenceField('Vm')}"`);
  expect(change).toContain(JSON.stringify([referenceDataset, 'Bus']));
  expect(change).toContain(JSON.stringify([runDataset, 'Bus']));
  expect(change).not.toContain('"Vm~change"');
  expect(JSON.stringify(networkOption({ field: 'mon.Vm~change', step: true }, { available: readings(['Vm']), table: 'Bus', baseHz: 50 }, 0))).toContain('step');
});

it('reads every measure of an output, joined to the case as the network does or of its own rows as the plot does, from its recording and its value at the reference', () => {
  const data = new Data(runDataset).axis('Time', 's'), ids = ['a', 'b', 'c'], references = [1, 2, 0], values = [1.5, 1.25, 0.5];
  try {
    data.replace('Bus', ids, {});
    data.append('Bus', [0, 1], { Vm: Float32Array.of(...references, ...values) }, { ids });
    data.set('Bus', ids, { [referenceField('Vm')]: references });
    for (const surface of ['network', 'plot'] as const) for (const basis of ['value', 'change', 'percent'] as const) {
      // A view joins the reference's rows to the recording's; a query reads one dataset, so it holds both here.
      const read = data.query({ of: 'Bus', at: 1, select: { v: JSON.parse(JSON.stringify(measuredOutput({ output: 'Vm', basis }, { table: 'Bus', baseHz: 50, data: runDataset }, surface))
        .replaceAll(JSON.stringify(referenceDataset), JSON.stringify(runDataset))) } });
      // The plot's affine, where a zero reference has no percent.
      expect([...read.fields.v as Float64Array]).toEqual(values.map((value, i) => { const { offset, scale } = affine(basis, references[i]!); return (value - offset) * scale; }));
    }
  } finally { data.destroy(); }
});

it('preserves sub-microhertz changes and uses absolute frequency for percent on both surfaces', () => {
  const data = new Data(runDataset).axis('Time', 's'), ids = ['a'], deviation = 2 ** -22;
  try {
    data.replace('Bus', ids, { [referenceField('frequencyDeviation')]: [0.25] });
    data.append('Bus', [0, 1], { frequencyDeviation: Float32Array.of(0.25, 0.25 + deviation) }, { ids });
    for (const surface of ['network', 'plot'] as const) for (const basis of ['value', 'change', 'percent'] as const) {
      const expr = measuredOutput({ output: 'busFrequency', basis }, { table: 'Bus', baseHz: 50, data: runDataset }, surface);
      const v = JSON.parse(JSON.stringify(expr).replaceAll(JSON.stringify(referenceDataset), JSON.stringify(runDataset)));
      const result = data.query({ of: 'Bus', at: 1, select: { v } });
      const expected = basis === 'value' ? 50.25 + deviation : basis === 'change' ? deviation : 100 * deviation / 50.25;
      expect((result.fields.v as Float64Array)[0]).toBeCloseTo(expected, basis === 'value' ? 6 : 12);
    }
  } finally { data.destroy(); }
});

it('reads a frequency deviation as recorded, and as a deviation from none across its band', () => {
  const deviation = JSON.stringify(networkOption('$derived.frequencyDeviation', { available: readings(['frequencyDeviation']), table: 'Bus', baseHz: 50 }, 0));
  expect(deviation).toContain(JSON.stringify({ field: 'frequencyDeviation', from: [runDataset, 'Bus'] }));
  expect(deviation).not.toContain(referenceDataset);
  // Until the run derives it, its mapping draws the fallback.
  expect(networkOption('$derived.frequencyDeviation', { available: readings(['Va']), table: 'Bus', baseHz: 50 }, 0)).toBe(0);
  const options = { color: { colormap: 'rdbu', value: '$derived.frequencyDeviation' }, radius: { scale: [1, 6], value: { abs: ['$derived.frequencyDeviation'] }, domain: [0, 4] } };
  const lit = JSON.stringify(changed(options, { available: readings(['frequencyDeviation']), table: 'Bus', baseHz: 50 }, 0.1));
  expect(lit).toContain(',0.020000000000000004]}');
  expect(lit).toContain(',0.4]}');
});

it('maps every property independently and keeps device identity separate', () => {
  for (const property of ['color', 'radius', 'elevation', 'visible']) {
    const option = networkOption({ scale: [0, 10], value: '$mon.omega', domain: [0.9, 1.1] }, { available: readings(['omega']), table: 'Genrou', baseHz: 50 }, 0);
    const text = JSON.stringify({ [property]: option });
    expect(text).toContain('Genrou'); expect(text).toContain('omega');
    expect(text).not.toContain('Vm'); expect(text).not.toContain('$mon.');
  }
  expect(networkOption('#ffffff', { available: readings(['Vm']), table: 'Bus', baseHz: 50 }, '#888888')).toBe('#ffffff');
});

it('activates each property only after its selected field is committed', () => {
  const target = 'Bus';
  const color = { colormap: 'viridis', value: '$mon.Vm', domain: [0, 1.3] };
  const radius = { scale: [2, 8], value: '$mon.Va', domain: [-Math.PI, Math.PI] };
  const ready = readings(['Vm']);
  expect(networkOption(color, { available: ready, table: target, baseHz: 50 }, '#888888')).not.toBe('#888888');
  expect(networkOption(radius, { available: ready, table: target, baseHz: 50 }, 4)).toBe(4);
  ready.set('Va', { output: 'Va', data: runDataset });
  expect(JSON.stringify(networkOption(radius, { available: ready, table: target, baseHz: 50 }, 4))).toContain('Va');
});

it('reads a deviation once its output is recorded', () => {
  const target = 'Bus';
  expect(networkOption({ colormap: 'rdbu', value: '$mon.Vm~percent', domain: [-2, 2] }, { available: readings(['Vm']), table: target, baseHz: 50 }, '#888888'))
    .toMatchObject({ fallback: [{ domain: [-2, 2] }, '#888888'] });
  // A deviation waits for its output's samples, and needs nothing else installed.
  expect(networkOption({ colormap: 'rdbu', value: '$mon.Vm~change' }, { available: readings(['Va']), table: target, baseHz: 50 }, '#888888')).toBe('#888888');
});

it('maps compound marker and label leaves while preserving literal match keys and category names', () => {
  const target = 'Bus';
  const style = [{ at: 0.5, marker: 'rectangle', size: { units: '$mon.Vm' },
    visible: { match: '$class', cases: [['$mon.Va', true]], otherwise: false } }];
  const cold = networkOption(style, { available: readings(), table: target, baseHz: 50 }, 0, 'markers');
  expect(cold).toEqual([{ ...style[0], size: { units: 0 } }]);
  const hot = networkOption(style, { available: readings(['Vm']), table: target, baseHz: 50 }, 0, 'markers');
  expect(hot).toMatchObject([{ at: 0.5, size: { units: { fallback: [{ field: 'Vm', from: [runDataset, 'Bus'] }, 0] } } }]);
  expect(networkOption({ text: '$name', offset: [2, '$mon.Vm'] }, { available: readings(), table: target, baseHz: 50 }, '', 'label'))
    .toEqual({ text: '$name', offset: [2, 0] });
  // A label's text reads none, never a color, until its samples arrive.
  expect(networkOption({ text: '$mon.Vm' }, { available: readings(), table: target, baseHz: 50 }, 0, 'label')).toEqual({ text: null });
  expect(networkOption({ text: '$mon.Vm' }, { available: readings(['Vm']), table: target, baseHz: 50 }, 0, 'label')).toMatchObject({ text: { fallback: [{ field: 'Vm' }, null] } });
  expect(networkOption({ text: '$state.Vr' }, { available: readings(), table: target, baseHz: 50 }, 0, 'label')).toMatchObject({ text: { fallback: [{ field: 'state.Vr', from: ['state', target] }, null] } });
  const map = { kind: 'categorical', colors: ['#ff0000'], values: ['$mon.Va'] };
  const colored = networkOption({ colormap: map, value: '$mon.Vm' }, { available: readings(['Vm']), table: target, baseHz: 50 }, null);
  expect(colored).toMatchObject({ fallback: [{ colormap: map, value: { from: [runDataset, 'Bus'] } }, null] });
});

it('spans what a mapping says, and the values shown where it says nothing', () => {
  const available = readings(['Vm', 'frequencyDeviation']);
  const scale = (value: unknown, domain?: unknown) => networkOption({ scale: [0, 1], value, ...domain !== undefined && { domain } }, { available, table: 'Bus', baseHz: 50 }, 0, 'elevation');
  expect(scale({ field: 'derived.busFrequency', step: true }, 'all')).toMatchObject({ fallback: [{ domain: 'all', value: { add: [{ field: 'frequencyDeviation', step: true }, 50] } }, 0] });
  expect(scale('$mon.Vm', [0.95, 1.05])).toMatchObject({ fallback: [{ domain: [0.95, 1.05] }, 0] });
  expect(JSON.stringify(scale('$mon.Vm'))).not.toContain('"domain"');
});

it('keeps endpoint identity separate from time basis and requests only native frequency inputs', () => {
  const solver = 'https://lab.example/~primary/', reference = 'local://solver';
  const origin = { kind: 'error', solver, reference, anchor: null, measure: 'relative',
    collection: 'buses', output: 'busFrequency', unit: 'Hz' } as const;
  const field = pinnedName(pinnedField(origin))!;
  expect(field).not.toContain('~');
  expect(originOf(field)).toEqual(origin);
  const request = [{ collection: 'buses', field: field + '~change' }] as const;
  for (const endpoint of [solver, reference]) expect(wantedOutputs(request, endpoint)).toEqual([{ collection: 'buses', output: 'Va' }]);
  expect(wantedOutputs(request, 'unrelated')).toEqual([]);
  const installed = new Map([[field, { data: 'pair', output: 'relative:busFrequency' }]]);
  const option = networkOption('$' + pinnedField(origin), { table: 'Bus', baseHz: 50, available: installed }, 0);
  expect(JSON.stringify(option)).toContain('relative:busFrequency');
  expect(JSON.stringify(option)).toContain('pair');
  expect(JSON.stringify(option)).not.toContain('50');
});
