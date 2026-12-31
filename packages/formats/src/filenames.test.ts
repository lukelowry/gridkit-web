import { expect, it } from 'vitest';
import { named } from './filenames.js';

it('recognizes inputs as JSON or MessagePack, and solver files as JSON', () => {
  expect(named('IEEE39.case.msgpack')).toEqual({ stem: 'IEEE39', kind: 'case' });
  expect(named('ACTIVSg2000.summer.state.msgpack')).toEqual({ stem: 'ACTIVSg2000.summer', kind: 'state' });
  expect(named('WECC240.integrator.solver.json')).toEqual({ stem: 'WECC240.integrator', kind: 'solver' });
  expect(named('WECC240.partition.msgpack')).toEqual({ stem: 'WECC240', kind: 'partition' });
  expect(named('IEEE 39.case.msgpack')).toEqual({ stem: 'IEEE 39', kind: 'case' });
  for (const kind of ['case', 'state', 'partition']) expect(named(`IEEE39.peak.${kind}.json`)).toEqual({ stem: 'IEEE39.peak', kind });
});
it.each(['IEEE39.solver.msgpack', 'IEEE39.json', 'library.json', '.hidden.case.msgpack', '.case.msgpack', 'a/b.case.msgpack', 'a\\b.state.msgpack',
  'IEEE39.case.msgpack.bak', 'README.md'])('is no GridKit file: %s', name => expect(named(name)).toBeNull());
