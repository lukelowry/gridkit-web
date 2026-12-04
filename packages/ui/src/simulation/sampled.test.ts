import { networkPlan } from '../mappings/plan.js';
import type { NetworkLayers } from '../mappings/resolve.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { testModels } from '../../../library/test/models.js';
import { loadTestLatkit } from '../../test/latkit.js';
import { beforeAll, expect, it } from 'vitest';
import { Data } from 'latkit';
import fixture from '../../../../library/IEEE39/IEEE39.case.json';
import { CaseDocument, parseCase } from '@gridkit/library';
import { affine, fieldOf, referenceField } from '../domain/measure.js';
import { changed, outputDataset, referenceDataset, sampledExpression, sampledName, simulationFields, networkOption } from './sampled.js';

beforeAll(loadTestLatkit);

const voltages = outputDataset({ table: 'Bus', output: 'Vm' });

it('offers every output a run can record before any run, and a safe fallback without results', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)), testModels), fields = simulationFields(document);
  const sampled = (target: Parameters<typeof fields>[0]) => fields(target).filter(field => field.id.startsWith('sim.'));
  expect(sampled({ collection: 'buses' }).map(field => [field.id, field.label, field.unit])).toEqual([
    ['sim.Vr', 'Real voltage', 'p.u.'], ['sim.Vi', 'Imaginary voltage', 'p.u.'], ['sim.Vm', 'Voltage magnitude', 'p.u.'], ['sim.Va', 'Voltage angle', 'rad'],
    ['sim.busFrequency', 'Bus frequency', 'Hz'], ['sim.frequencyDeviation', 'Frequency deviation', 'Hz']]);
  expect(sampled({ collection: 'buses' })[2]!.presence).toEqual({ present: fixture.buses.length, total: fixture.buses.length });
  // A branch's power, which no case monitors, is there to map: a run records what its mappings read.
  const branches = fixture.devices.filter(row => row.class === 'Branch').length;
  expect(sampled({ collection: 'devices', class: 'Branch' }).find(field => field.id === 'sim.p1'))
    .toMatchObject({ label: 'Active power into bus 1', presence: { present: branches } });
  // So are what the app derives of a branch's power and its from bus's voltage, and of nothing else's.
  expect(sampled({ collection: 'devices', class: 'Branch' }).slice(-2).map(field => [field.id, field.label, field.unit, field.presence.present]))
    .toEqual([['sim.loss', 'Losses', 'p.u.', branches], ['sim.dissipatingEnergy', 'Dissipating energy flow', 'p.u./s', branches]]);
  expect(sampled({ collection: 'devices', class: 'GENROU' }).map(field => field.id)).not.toContain('sim.loss');
  expect(sampled({ collection: 'signals' })).toEqual([]);
  // Every view shares the immutable document's one lookup and its answers.
  expect(simulationFields(document)).toBe(fields);
  expect(fields({ collection: 'buses' })).toBe(fields({ collection: 'buses' }));
  expect(networkOption('$sim.Vm', new Set(), 'Bus', null)).toBeNull();
  const mapping = {scale:[0,10], domain:[0.9,1.1], value:'$sim.Vm'};
  const rendered = JSON.stringify(networkOption(mapping, new Set(['Vm']), 'Bus', null));
  expect(rendered).toContain('simulation');
  expect(rendered).toContain('Bus');
  expect(rendered).not.toContain('step');
  expect(rendered).not.toContain('clamp');
  expect(rendered).toContain('Vm');
  expect(rendered).not.toContain('$sim.');
  expect(mapping.value).toBe('$sim.Vm');
});

it('asks a run to record each output the mappings read, once, of the elements they read it of', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)), testModels);
  const preferences = createPreferences('{}');
  const wanted = (layers: NetworkLayers) => networkPlan({ document, geographic: false, preferences, simulation: true, layers }).wanted;
  const flow = { scale: [-60, 60], value: '$sim.p1', domain: [-2, 2] };
  const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: { flow, width: { scale: [1, 4], value: '$sim.p1~change' } } };
  const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { color: { colormap: 'rdbu', value: '$sim.Vr' }, radius: '$params.kv' } };
  expect(wanted({ site: { marks: [branches, buses] }, mappings: { branches: branches.options } })).toEqual([
    { collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'buses', output: 'Vr' }]);
  // The effective run default reads bus voltage.
  expect(wanted({})).toEqual([{ collection: 'buses', output: 'Vm' }]);
  expect(wanted({ mappings: { buses: { radius: '$sim.busFrequency', elevation: '$sim.frequencyDeviation' } } }))
    .toEqual([{ collection: 'buses', output: 'Va' }, { collection: 'buses', output: 'Vm' }]);
  // A derived output records its inputs: the branch's own, and every bus's at its ports.
  expect(wanted({ mappings: { branches: { flow: '$sim.dissipatingEnergy', width: '$sim.p2~rate' } } })).toEqual([
    { collection: 'devices', class: 'Branch', output: 'p2' }, { collection: 'devices', class: 'Branch', output: 'p1' },
    { collection: 'devices', class: 'Branch', output: 'q1' },
    { collection: 'buses', output: 'Va' }, { collection: 'buses', output: 'Vm' }]);
});

it('names a sampled field by its own name, and reads a deviation from the reference beside its output', () => {
  expect(sampledName('sim.Vm~change')).toBe('Vm~change');
  expect(sampledName('params.kv')).toBeNull();
  // A deviation reads the output's recording and its value at the reference, never a field of its own.
  const change = JSON.stringify(networkOption('$sim.Vm~change', new Set(['Vm']), 'Bus', 0));
  expect(change).toContain(`"${referenceField('Vm')}"`);
  expect(change).toContain(JSON.stringify([referenceDataset, 'Bus']));
  expect(change).toContain(JSON.stringify([voltages, 'Bus']));
  expect(change).not.toContain('"Vm~change"');
  expect(JSON.stringify(networkOption({ field: 'sim.Vm~change', step: true }, new Set(['Vm']), 'Bus', 0))).toContain('step');
});

it('reads every measure of an output as the plot reads it, from its recording and its value at the reference', () => {
  const data = new Data(voltages).axis('Time', 's'), ids = ['a', 'b', 'c'], references = [1, 2, 0], values = [1.5, 1.25, 0.5];
  try {
    data.replace('Bus', ids, {});
    data.append('Bus', [0, 1], { Vm: Float32Array.of(...references, ...values) }, { ids });
    data.set('Bus', ids, { [referenceField('Vm')]: references });
    for (const basis of ['value', 'change', 'percent'] as const) {
      // A view joins the reference's rows to the recording's; a query reads one dataset, so it holds both here.
      const read = data.query({ of: 'Bus', at: 1, select: { v: JSON.parse(JSON.stringify(sampledExpression(fieldOf({ output: 'Vm', basis }), 'Bus'))
        .replaceAll(JSON.stringify(referenceDataset), JSON.stringify(voltages))) } });
      // The plot's affine, where a zero reference has no percent.
      expect([...read.fields.v as Float64Array]).toEqual(values.map((value, i) => { const { offset, scale } = affine(basis, references[i]!); return (value - offset) * scale; }));
    }
  } finally { data.destroy(); }
});

it('reads a rate from a recording of its own, and treats it and an output that rests at zero as a deviation', () => {
  const rate = JSON.stringify(networkOption('$sim.p2~rate', new Set(['p2~rate']), 'Branch', 0));
  expect(rate).toContain(JSON.stringify([outputDataset({ table: 'Branch', output: 'p2~rate' }), 'Branch']));
  expect(rate).not.toContain(referenceDataset);
  // Its output's recording is not its own.
  expect(networkOption('$sim.p2~rate', new Set(['p2']), 'Branch', 0)).toBe(0);
  expect(networkOption({ colormap: 'rdbu', value: '$sim.p2~rate' }, new Set(['p2~rate']), 'Branch', null))
    .toMatchObject({ fallback: [{ domain: [-1, 1] }, null] });
  expect(networkOption({ colormap: 'rdbu', value: '$sim.dissipatingEnergy' }, new Set(['dissipatingEnergy']), 'Branch', null))
    .toMatchObject({ fallback: [{ domain: [-0.1, 0.1] }, null] });
  const options = { color: { colormap: 'rdbu', value: '$sim.dissipatingEnergy' }, width: { scale: [1, 6], value: { abs: ['$sim.p2~rate'] }, domain: [0, 4] } };
  const lit = JSON.stringify(changed(options, new Set(['dissipatingEnergy', 'p2~rate']), 'Branch', 0.1));
  expect(lit).toContain(',0.010000000000000002]}');
  expect(lit).toContain(',0.4]}');
});

it('maps every property independently and keeps device identity separate', () => {
  for (const property of ['color', 'radius', 'elevation', 'visible']) {
    const option = networkOption({ scale: [0, 10], value: '$sim.omega', domain: [0.9, 1.1] }, new Set(['omega']), 'Genrou', 0);
    const text = JSON.stringify({ [property]: option });
    expect(text).toContain('Genrou'); expect(text).toContain('omega');
    expect(text).not.toContain('Vm'); expect(text).not.toContain('$sim.');
  }
  expect(networkOption('#ffffff', new Set(['Vm']), 'Bus', '#888888')).toBe('#ffffff');
});

it('activates each property only after its selected field is committed', () => {
  const target = 'Bus';
  const color = { colormap: 'viridis', value: '$sim.Vm', domain: [0, 1.3] };
  const radius = { scale: [2, 8], value: '$sim.Va', domain: [-Math.PI, Math.PI] };
  const ready = new Set(['Vm']);
  expect(networkOption(color, ready, target, '#888888')).not.toBe('#888888');
  expect(networkOption(radius, ready, target, 4)).toBe(4);
  ready.add('Va');
  expect(JSON.stringify(networkOption(radius, ready, target, 4))).toContain('Va');
  // Voltage uses the same physical color range as the editor.
  expect(networkOption({ colormap: 'viridis', value: '$sim.Vm' }, ready, target, '#888888'))
    .toMatchObject({ fallback: [{ colormap: 'viridis', domain: [0.8, 1.2] }, '#888888'] });
});

it('centers a deviation on no change, whatever the run recorded', () => {
  const target = 'Bus';
  expect(networkOption({ colormap: 'rdbu', value: '$sim.Vm~change' }, new Set(['Vm']), target, '#888888'))
    .toMatchObject({ fallback: [{ colormap: 'rdbu', domain: [-0.1, 0.1] }, '#888888'] });
  expect(networkOption({ colormap: 'rdbu', value: '$sim.Vm~percent', domain: [-2, 2] }, new Set(['Vm']), target, '#888888'))
    .toMatchObject({ fallback: [{ domain: [-2, 2] }, '#888888'] });
  // A deviation waits for its output's samples, and needs nothing else installed.
  expect(networkOption({ colormap: 'rdbu', value: '$sim.Vm~change' }, new Set(['Va']), target, '#888888')).toBe('#888888');
});

it('maps compound marker and label leaves while preserving literal match keys and category names', () => {
  const target = 'Bus';
  const style = [{ at: 0.5, marker: 'rectangle', size: { units: '$sim.Vm' },
    visible: { match: '$class', cases: [['$sim.Va', true]], otherwise: false } }];
  const cold = networkOption(style, new Set(), target, 0, 'markers');
  expect(cold).toEqual([{ ...style[0], size: { units: 0 } }]);
  const hot = networkOption(style, new Set(['Vm']), target, 0, 'markers');
  expect(hot).toMatchObject([{ at: 0.5, size: { units: { fallback: [{ field: 'Vm', from: [voltages, 'Bus'] }, 0] } } }]);
  expect(networkOption({ text: '$name', offset: [2, '$sim.Vm'] }, new Set(), target, '', 'label'))
    .toEqual({ text: '$name', offset: [2, 0] });
  const map = { kind: 'categorical', colors: ['#ff0000'], values: ['$sim.Va'] };
  const colored = networkOption({ colormap: map, value: '$sim.Vm' }, new Set(['Vm']), target, null);
  expect(colored).toMatchObject({ fallback: [{ colormap: map, value: { from: [voltages, 'Bus'] } }, null] });
});

it('shares physical height, recording-wide and explicit domains without inferring ranges from compound expressions', () => {
  const available = new Set(['Vm', 'busFrequency']);
  const scale = (value: unknown, domain?: [number, number]) => networkOption({ scale: [0, 1], value, ...domain && { domain } }, available, 'Bus', 0, 'elevation');
  expect(scale('$sim.Vm')).toMatchObject({ fallback: [{ domain: [0, 1.3] }, 0] });
  expect(scale({ field: 'sim.busFrequency', step: true })).toMatchObject({ fallback: [{ domain: 'all', value: { step: true } }, 0] });
  expect(scale('$sim.busFrequency')).toMatchObject({ fallback: [{ domain: 'all' }, 0] });
  expect(scale('$sim.Vm', [0.95, 1.05])).toMatchObject({ fallback: [{ domain: [0.95, 1.05] }, 0] });
  expect(JSON.stringify(scale({ add: ['$sim.Vm', '$sim.busFrequency'] }))).not.toContain('"domain"');
});
