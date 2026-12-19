import { Models, modelsSchema, type Model } from '../src/model/models.js';

// Small solver double for case and UI tests. Engine smoke tests use the complete manifest from each image.
const port = (name: string) => ({ name, description: name });
const field = (name: string, description = name, units = 'p.u.') => ({ name, description, units });
const model = (name: string, fields: Partial<Model> = {}): Model => ({
  class: name, description: name, parameters: [], buses: [], inputs: [], outputs: [], monitors: [], initial_values: [], ...fields,
});
export const testModels = new Models(modelsSchema.parse([
  model('Branch', { buses: ['bus1', 'bus2'].map(port), parameters: ['R', 'X'].map(name => ({ ...field(name), symbol: name })),
    monitors: [field('p1', 'Active power into bus 1'), field('p2'), field('q1'), field('q2')],
    initial_values: [field('tap'), field('phase'), field('in_service', 'Service status', 'binary')] }),
  model('Genrou', { buses: [port('bus')], inputs: [port('efd')], outputs: [port('speed')], monitors: [field('omega', 'Rotor speed')] }),
  model('Ieeet1', { buses: [port('bus')], inputs: [port('speed')], outputs: [port('efd')] }),
  model('FutureDevice', { inputs: [port('input')], monitors: [field('output')] }),
  ...['LoadZIP', 'Tgov1', 'SexsPti', 'GastPti', 'Regca', 'Reecb', 'Repca', 'Hygov', 'Ieeest', 'Esdc1a'].map(name => model(name)),
]));
export const testDigest = 'a'.repeat(64);
// The service double also accepts an event editable only in Solver JSON.
const gridkit = { native: true, caseEncoding: 'msgpack' as const, models: [...testModels], positiveBusNumbers: false, synchronousReference: false,
  states: true, partitions: true, events: ['fault_on', 'fault_off', 'in_service', 'out_of_service', 'future'] };
export const testInfo = { engine: { GridKit: 'test' }, formats: { gridkit } };
export const testSolver = { engine: testInfo.engine, revision: testDigest, formats: new Map([['gridkit', { ...gridkit, models: testModels }]]) };
