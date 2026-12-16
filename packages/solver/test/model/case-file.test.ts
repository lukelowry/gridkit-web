import { expect, it } from 'vitest';
import { indexFile, indexedDocument, type CaseReader } from '../../src/model/case-file.js';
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
    readCase(text) {
      const names = text.split('\n');
      return {
        value: { ...empty(), buses: names.map(bus) },
        offsets: {
          buses: Uint32Array.from([...text.matchAll(/^./gm)], match => match.index),
          devices: new Uint32Array(), signals: new Uint32Array(),
        },
      };
    },
    readRow(text, offsets, index) {
      return bus(text.slice(offsets[index], offsets[index + 1]).trim(), index);
    },
  };
  const source = 'River\nHill';
  const { document, index } = indexFile(reader, source, null);
  const page = indexedDocument(reader, source, structuredClone(index), null).document;
  const ref = document.find('buses', 2)!;
  expect(page.get(ref)).toEqual(document.get(ref));
  expect(page.get(ref)).toMatchObject({ classLabel: 'Junction', value: { name: 'Hill' } });
  expect(page.details).toMatchObject({ name: 'North', baseHz: 50 });
});
