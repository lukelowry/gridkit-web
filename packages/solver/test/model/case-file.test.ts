import { expect, it } from 'vitest';
import { openDocument, indexFile, indexedDocument, type CaseReader } from '../../src/model/case-file.js';
import { caseReader, Models } from 'solver';
import fixture from '../small.case.json';
import type { Bus, Case } from '../../src/model/case.js';

it('opens an application-defined text format and decodes the same row lazily on the page', () => {
  const empty = (): Case => ({ header: { title: 'North' }, params: { hz: 50 }, buses: [], devices: [] });
  const bus = (name: string, index: number): Bus => ({ class: 'Node', name, number: index + 1, params: {} });
  const reader: Pick<CaseReader, 'network' | 'readCase' | 'readRow'> = {
    network: {
      createCase: empty,
      detailsOf: ({ header, params }) => ({
        name: String(header.title), description: '', notes: '', baseHz: Number(params.hz), baseVA: 1e6,
      }),
      busClasses: new Map([['Node', 'Junction']]), busState: [], busMonitors: [],
      declaredPorts: () => ({}),
      readPorts: row => ({ ...row.value, ports: {} }),
    },
    readCase(bytes) {
      const text = new TextDecoder().decode(bytes);
      const names = text.split('\n');
      return {
        value: { ...empty(), buses: names.map(bus) },
        offsets: {
          buses: Uint32Array.from([...text.matchAll(/^./gm)], match => match.index),
          devices: new Uint32Array(), signals: new Uint32Array(),
        },
      };
    },
    readRow(bytes, offsets, index) {
      return bus(new TextDecoder().decode(bytes.subarray(offsets[index], offsets[index + 1])).trim(), index);
    },
  };
  const source = 'River\nHill';
  const { document, index } = indexFile(reader, new TextEncoder().encode(source));
  const page = indexedDocument(reader, structuredClone(index));
  const ref = document.find('buses', 2)!;
  expect(page.get(ref)).toEqual(document.get(ref));
  expect(page.get(ref)).toMatchObject({ classLabel: 'Junction', value: { name: 'Hill' } });
  expect(page.details).toMatchObject({ name: 'North', baseHz: 50 });
});

it('indexes UTF-8 rows after a BOM and keeps the original numeric tokens', async () => {
  const input = JSON.stringify({ ...fixture,
    header: { ...fixture.header, case_name: 'Río 北' },
    buses: fixture.buses.map(bus => ({ ...bus, name: '𝛅' + bus.number })),
  }).replace('"R":0.01', '"R":1.00e-2');
  const bytes = new TextEncoder().encode('\uFEFF' + input);
  const { index, document, input: original } = await openDocument(caseReader, new File([bytes], 'case.case.json'), Models.empty);
  expect(new TextDecoder().decode(original)).toBe(input);
  expect(original).toBe(index.bytes);
  const page = indexedDocument(caseReader, structuredClone(index, { transfer: [index.bytes.buffer] }));
  for (const collection of ['buses', 'devices', 'signals'] as const)
    expect(page.rows(collection)).toEqual(document.rows(collection));
});
