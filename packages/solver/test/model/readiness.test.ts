import { network } from '../../src/model/network.js';
import { expect, it } from 'vitest';
import fixture from '../small.case.json';
import { parseCase } from '../../src/model/case.js';
import { CaseDocument } from 'solver';
import { testModels } from '../models.js';
import { baseIssues, caseIssues } from '../../src/model/readiness.js';

it('accepts the supported fields in a valid fixture without changing it', () => {
  const value = parseCase(JSON.stringify(fixture));
  expect(baseIssues(value.params)).toEqual([]);
  expect(value).toEqual(fixture);
});

it('reports case bases and imported identifiers while preserving the imported case', () => {
  const original = {
    ...fixture,
    header: { ...fixture.header, case_name: '  ' },
    params: { ...fixture.params, freq_base: 0, va_base: -1 },
    buses: [
      { ...fixture.buses[0], number: 1 },
      { ...fixture.buses[0], number: 1 },
      { ...fixture.buses[0], number: -1 },
    ],
    signals: [
      { signal_id: 0, name: 'first' },
      { signal_id: 0, name: 'duplicate' },
      { signal_id: -1, name: 'unfinished' },
    ],
  };
  const value = parseCase(JSON.stringify(original));
  const document = new CaseDocument(network, value);
  const issues = caseIssues(document);
  expect(issues.filter(issue => issue.ref === null).map(issue => issue.field)).toEqual(['freq_base', 'va_base']);
  expect(issues.filter(issue => issue.field === 'identifier')).toHaveLength(6);
  expect(issues.some(issue => issue.field === 'case_name')).toBe(false);
  const corrected = new CaseDocument(network, { ...value, params: { ...value.params, freq_base: 60, va_base: 100_000_000 } });
  expect(caseIssues(corrected).filter(issue => issue.ref === null)).toEqual([]);
  expect(caseIssues(document).filter(issue => issue.ref === null)).toHaveLength(2);
  expect(value).toEqual(original);
});

it('checks connected signal producers without assuming every declared input is required', () => {
  const base = parseCase(JSON.stringify(fixture));
  const device = (kind: string, id: string, ports: Record<string, number>) => ({ class: kind, id, ports, params: {} });
  const rows = [device('Genrou', 'machine', { speed: 0 }), device('Ieeet1', 'regulator', { speed: 0 })];
  const check = (devices: typeof rows) => caseIssues(new CaseDocument(network, { ...base, devices }, testModels));
  expect(check(rows)).toEqual([]);
  expect(check([rows[1]!, device('Unknown', 'source', { signal: 0 })])).toEqual([]);
  expect(check([rows[1]!, device('Unknown', 'elsewhere', { signal: 1 })])).toMatchObject([{ field: 'ports.speed' }]);
  expect(check([rows[1]!]).map(issue => issue.field)).toEqual(['ports.speed']);
  const ambiguous = check([...rows, device('Genrou', 'other', { speed: 0 })]);
  expect(ambiguous).toHaveLength(3);
  expect(ambiguous.every(issue => issue.message.includes('one output'))).toBe(true);
  expect(check([device('Genrou', 'unknown-port', { undeclared: 0 })]).map(issue => issue.field)).toEqual(['ports.undeclared']);
});

it('requires a signal bus’s inputs and accepts unconnected outputs', () => {
  const value = parseCase(JSON.stringify(fixture));
  const check = (ports_in: Record<string, number>) => caseIssues(new CaseDocument(network, {
    ...value, buses: [{ ...value.buses[0]!, class: 'SignalVoltageIn', ports_in }],
    devices: [{ class: 'Genrou', id: 'source', params: {}, ports: { speed: 0 } }],
  }, testModels));
  expect(check({ vr: 0, vi: 0 })).toEqual([]);
  expect(check({ vr: 0 }).map(issue => issue.field)).toEqual(['ports.vi']);
});
