import { expect, it } from 'vitest';
import { field, when } from 'latkit';
import { createPreferences } from '../preferences/state.svelte.js';
import { optionReads } from './expressions.js';
import { mergeTheme, recognize } from './views.js';

const fieldsIn = (value: unknown, option = '') => [...optionReads(option, value).fields];

it('reads native local fields without treating joined fields, colors, or literal text as dependencies', () => {
  const value = when(field('name').is('$literal')).then(field('params.kv'))
    .otherwise(field('value').from(['weather', 'Station'])).toJSON();
  expect(fieldsIn(value)).toEqual(['name', 'params.kv']);
  expect(fieldsIn({ field: '$internal' })).toEqual(['$internal']);
  expect(fieldsIn('rebeccapurple')).toEqual([]);
  expect(fieldsIn(field('params.kv').of('ports.bus1').toJSON())).toEqual(['ports.bus1']);
  expect(recognize(field('params.kv').scale(3, 12).toJSON())).toMatchObject({ kind: 'scale', field: 'params.kv', range: [3, 12] });
  expect(recognize('rebeccapurple')).toMatchObject({ kind: 'constant' });
});

it('stores the same native mapping values in browser settings', () => {
  const mappings = { network: { space: { earth: { projection: 'mercator' } },
    theme: { vertex: { radius: 7 }, text: { size: 14 } },
    marks: [{ id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {
      radius: { units: 0.01, atMost: 7 },
      color: when(field('params.kv').gt(200)).then('#c23b36').otherwise('#356a91').toJSON(),
    } }],
  }, unsupported: {} };
  const preferences = createPreferences(JSON.stringify({ mappings }));
  expect(preferences.ownMappings).toEqual({ network: mappings.network });
  expect(JSON.parse(preferences.serialize()).mappings).toEqual({ network: mappings.network });
  expect(JSON.parse(createPreferences(preferences.serialize()).serialize()).mappings).toEqual({ network: mappings.network });
});

it('inherits nested theme groups and replaces explicit length values atomically', () => {
  expect(mergeTheme({ vertex: { color: '#123456', radius: 5 }, text: { color: '#112233', size: 12 },
    flow: { spacing: { units: 10 }, length: { units: 4 } } },
    { vertex: { radius: 7 }, text: { size: 14 }, flow: { spacing: 20, length: { units: 2 } } }))
    .toEqual({ vertex: { color: '#123456', radius: 7 }, text: { color: '#112233', size: 14 },
      flow: { spacing: 20, length: { units: 2 } } });
});

it('collects only expression operands in match, palettes, symbols and color expressions', () => {
  expect(fieldsIn({ symbol: { paths: ['$literal'], index: { match: '$class', cases: [['$literal', '$index']], otherwise: 0 } } }, 'marker')).toEqual(['class', 'index']);
  expect(fieldsIn({ colormap: { kind: 'categorical', values: ['$ignored'] }, value: '$kv' }, 'color')).toEqual(['kv']);
  expect(fieldsIn({ brightness: [{ colormap: 'viridis', value: '$power' }, '$gain'] }, 'color')).toEqual(['power', 'gain']);
  expect(fieldsIn({ opacity: '$simulation.Vm', color: '$literal', radius: 4 }, 'glow')).toEqual(['simulation.Vm']);
  expect(fieldsIn({ text: '$name', unit: '$USD', offset: [0, '$dx'] }, 'label')).toEqual(['name', 'dx']);
});
