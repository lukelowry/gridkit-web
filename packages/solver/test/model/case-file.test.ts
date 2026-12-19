import { encode } from '@msgpack/msgpack';
import { expect, it } from 'vitest';
import { indexFile, indexedDocument, type CaseReader } from '../../src/model/case-file.js';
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
    readCase(source) {
      const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
      const text = new TextDecoder().decode(bytes);
      const names = text.split('\n');
      return {
        bytes, value: { ...empty(), buses: names.map(bus) },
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

it('indexes UTF-8 rows from JSON and reuses the packed bytes without re-encoding', () => {
  const input = JSON.stringify({ ...fixture,
    header: { ...fixture.header, case_name: 'Río 北' },
    buses: fixture.buses.map(bus => ({ ...bus, name: '𝛅' + bus.number })),
  }).replace('"R":0.01', '"R":1.00e-2');
  const { index, document } = indexFile(caseReader, input, Models.empty);
  expect(indexFile(caseReader, index.bytes).index.bytes).toBe(index.bytes);
  const page = indexedDocument(caseReader, structuredClone(index, { transfer: [index.bytes.buffer] }));
  for (const collection of ['buses', 'devices', 'signals'] as const)
    expect(page.rows(collection)).toEqual(document.rows(collection));
});

it('locates rows across nested maps, wide arrays, strings and numeric widths', () => {
  const values = [null, true, false, -33, -32769, -2147483649, 255, 65535, 65536, 4294967296, 1.25,
    'ø'.repeat(20), '北'.repeat(120), 'x'.repeat(65536), Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i]))];
  const buses = Array.from({ length: 17 }, (_, number) => ({ number, params: { values: [values[number % values.length]] } }));
  const bytes = encode({ metadata: [values, Array(65536).fill(0)], devices: [], buses, signals: [] }, { forceFloat32: true });
  const { offsets } = caseReader.readCase(bytes);
  expect(offsets.buses).toHaveLength(buses.length + 1);
  buses.forEach((row, i) => expect(caseReader.readRow(bytes, offsets.buses, i)).toEqual(row));
});

it('refuses invalid MessagePack and case output paths before indexing', () => {
  const bytes = encode(fixture);
  for (const input of [bytes.subarray(0, -1), new Uint8Array([...bytes, 0]), new Uint8Array([0xdd, 255, 255, 255, 255]),
    new TextEncoder().encode(JSON.stringify(fixture))]) {
    expect(() => caseReader.readCase(input)).toThrow('MessagePack');
  }
  expect(() => caseReader.readCase(encode({ ...fixture, monitors: [] }))).toThrow('output files');
});
