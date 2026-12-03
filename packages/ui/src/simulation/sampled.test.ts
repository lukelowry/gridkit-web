import { loadTestLatkit } from '../../test/latkit.js';
import { beforeAll, expect, it } from 'vitest';
import { Data } from 'latkit';
import fixture from '../../../../library/IEEE39/IEEE39.case.json';
import { CaseDocument, parseCase } from '@gridkit/library';
import { affine, fieldOf, referenceField } from '../domain/measure.js';
import { mappedOutputs, outputDataset, referenceDataset, sampledExpression, sampledName, simulationFields, networkOption } from './sampled.js';

beforeAll(loadTestLatkit);

const voltages = outputDataset({ table: 'Bus', output: 'Vm' });

it('offers every output a run can record before any run, and a safe fallback without results', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture))), fields = simulationFields(document);
  const sampled = (target: Parameters<typeof fields>[0]) => fields(target).filter(field => field.id.startsWith('simulation.'));
  expect(sampled({ collection: 'buses' }).map(field => [field.id, field.label, field.unit])).toEqual([
    ['simulation.Vr', 'Real voltage', 'p.u.'], ['simulation.Vi', 'Imaginary voltage', 'p.u.'], ['simulation.Vm', 'Voltage magnitude', 'p.u.'], ['simulation.Va', 'Voltage angle', 'rad'],
    ['simulation.busFrequency', 'Bus frequency', 'Hz'], ['simulation.frequencyDeviation', 'Frequency deviation', 'Hz']]);
  expect(sampled({ collection: 'buses' })[2]!.presence).toEqual({ present: fixture.buses.length, total: fixture.buses.length });
  // A branch's power, which no case monitors, is there to map: a run records what its mappings read.
  const branches = fixture.devices.filter(row => row.class === 'Branch').length;
  expect(sampled({ collection: 'devices', class: 'Branch' }).find(field => field.id === 'simulation.p1'))
    .toMatchObject({ label: 'Real power into from bus', presence: { present: branches } });
  expect(sampled({ collection: 'signals' })).toEqual([]);
  // Every view shares the immutable document's one lookup and its answers.
  expect(simulationFields(document)).toBe(fields);
  expect(fields({ collection: 'buses' })).toBe(fields({ collection: 'buses' }));
  expect(networkOption('$simulation.Vm', new Set(), 'Bus', null)).toBeNull();
  const mapping = {scale:[0,10], domain:[0.9,1.1], value:'$simulation.Vm'};
  const rendered = JSON.stringify(networkOption(mapping, new Set(['Vm']), 'Bus', null));
  expect(rendered).toContain('simulation');
  expect(rendered).toContain('Bus');
  expect(rendered).not.toContain('step');
  expect(rendered).not.toContain('clamp');
  expect(rendered).toContain('Vm');
  expect(rendered).not.toContain('$simulation.');
  expect(mapping.value).toBe('$simulation.Vm');
});

it('asks a run to record each output the mappings read, once, of the elements they read it of', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)));
  const flow = { scale: [-60, 60], value: '$simulation.p1', domain: [-2, 2] };
  const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: { flow, width: { scale: [1, 4], value: '$simulation.p1~change' } } };
  const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { color: { colormap: 'rdbu', value: '$simulation.Vr' }, radius: '$params.kv' } };
  expect(mappedOutputs(document, { site: { marks: [branches, buses] }, mappings: { branches: branches.options } })).toEqual([
    { collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'buses', output: 'Vr' }]);
  // Without mappings of what a run records, a run records only what it always does.
  expect(mappedOutputs(document, {})).toEqual([]);
  expect(mappedOutputs(document, { mappings: { buses: { radius: '$simulation.busFrequency', elevation: '$simulation.frequencyDeviation' } } }))
    .toEqual([{ collection: 'buses', output: 'Va' }]);
});

it('names a sampled field by its own name, and reads a deviation from the reference beside its output', () => {
  expect(sampledName('simulation.Vm~change')).toBe('Vm~change');
  expect(sampledName('params.kv')).toBeNull();
  // A deviation reads the output's recording and its value at the reference, never a field of its own.
  const change = JSON.stringify(networkOption('$simulation.Vm~change', new Set(['Vm']), 'Bus', 0));
  expect(change).toContain(`"${referenceField('Vm')}"`);
  expect(change).toContain(JSON.stringify([referenceDataset, 'Bus']));
  expect(change).toContain(JSON.stringify([voltages, 'Bus']));
  expect(change).not.toContain('"Vm~change"');
  expect(JSON.stringify(networkOption({ field: 'simulation.Vm~change', step: true }, new Set(['Vm']), 'Bus', 0))).toContain('step');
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

it('maps every property independently and keeps device identity separate', () => {
  for (const property of ['color', 'radius', 'elevation', 'visible']) {
    const option = networkOption({ scale: [0, 10], value: '$simulation.omega', domain: [0.9, 1.1] }, new Set(['omega']), 'Genrou', 0);
    const text = JSON.stringify({ [property]: option });
    expect(text).toContain('Genrou'); expect(text).toContain('omega');
    expect(text).not.toContain('Vm'); expect(text).not.toContain('$simulation.');
  }
  expect(networkOption('#ffffff', new Set(['Vm']), 'Bus', '#888888')).toBe('#ffffff');
});

it('activates each property only after its selected field is committed', () => {
  const target = 'Bus';
  const color = { colormap: 'viridis', value: '$simulation.Vm', domain: [0, 1.3] };
  const radius = { scale: [2, 8], value: '$simulation.Va', domain: [-Math.PI, Math.PI] };
  const ready = new Set(['Vm']);
  expect(networkOption(color, ready, target, '#888888')).not.toBe('#888888');
  expect(networkOption(radius, ready, target, 4)).toBe(4);
  ready.add('Va');
  expect(JSON.stringify(networkOption(radius, ready, target, 4))).toContain('Va');
  // Without a domain, a sampled colormap spans every recorded value, so colors hold still during playback.
  expect(networkOption({ colormap: 'viridis', value: '$simulation.Vm' }, ready, target, '#888888'))
    .toMatchObject({ fallback: [{ colormap: 'viridis', domain: 'all' }, '#888888'] });
});

it('centers a deviation on no change, whatever the run recorded', () => {
  const target = 'Bus';
  expect(networkOption({ colormap: 'rdbu', value: '$simulation.Vm~change' }, new Set(['Vm']), target, '#888888'))
    .toMatchObject({ fallback: [{ colormap: 'rdbu', domain: [-0.1, 0.1] }, '#888888'] });
  expect(networkOption({ colormap: 'rdbu', value: '$simulation.Vm~percent', domain: [-2, 2] }, new Set(['Vm']), target, '#888888'))
    .toMatchObject({ fallback: [{ domain: [-2, 2] }, '#888888'] });
  // A deviation waits for its output's samples, and needs nothing else installed.
  expect(networkOption({ colormap: 'rdbu', value: '$simulation.Vm~change' }, new Set(['Va']), target, '#888888')).toBe('#888888');
});

it('maps compound marker and label leaves while preserving literal match keys and category names', () => {
  const target = 'Bus';
  const style = [{ at: 0.5, marker: 'rectangle', size: { units: '$simulation.Vm' },
    visible: { match: '$class', cases: [['$simulation.Va', true]], otherwise: false } }];
  const cold = networkOption(style, new Set(), target, 0, 'markers');
  expect(cold).toEqual([{ ...style[0], size: { units: 0 } }]);
  const hot = networkOption(style, new Set(['Vm']), target, 0, 'markers');
  expect(hot).toMatchObject([{ at: 0.5, size: { units: { fallback: [{ field: 'Vm', from: [voltages, 'Bus'] }, 0] } } }]);
  expect(networkOption({ text: '$name', offset: [2, '$simulation.Vm'] }, new Set(), target, '', 'label'))
    .toEqual({ text: '$name', offset: [2, 0] });
  const map = { kind: 'categorical', colors: ['#ff0000'], values: ['$simulation.Va'] };
  const colored = networkOption({ colormap: map, value: '$simulation.Vm' }, new Set(['Vm']), target, null);
  expect(colored).toMatchObject({ fallback: [{ colormap: map, value: { from: [voltages, 'Bus'] } }, null] });
});
