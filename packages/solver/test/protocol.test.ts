import { expect, it } from 'vitest';
import { fileNamePattern, manifestHeader, manifestPattern, match, operation } from 'solver/protocol';
import contract from './contract.json' with { type: 'json' };

const id = 'a0b264c0-f46b-4a95-848b-9819460d723a';

it('builds and matches the public operations with their exact request targets', () => {
  const requests = [
    operation('manifest'), operation('upload', { name: 'a.case.json' }), operation('prepare'),
    operation('start', { id }), operation('page', { id, from: 9 }), operation('log', { id }), operation('cancel', { id }),
  ];
  expect(requests.map(({ method, target }) => [method, target])).toEqual(contract.paths);
  for (const request of requests) expect(match(request.method, request.target)).toEqual(request);
  for (const [method, target] of contract.denied) expect(match(method!, target!), target).toBeUndefined();
  expect(manifestHeader).toBe('Solver-Manifest');
  expect(manifestPattern.test('a'.repeat(64))).toBe(true);
  expect(manifestPattern.test('a'.repeat(63))).toBe(false);
});

it('rejects invalid values before building a request', () => {
  expect(operation('page', { id, from: 0 }).target).toBe('runs/' + id + '?from=0');
  expect(() => operation('page', { id })).toThrow();
  expect(() => operation('page', { id, from: -1 })).toThrow();
  expect(() => operation('log', { id, from: 0 })).toThrow();
  expect(() => operation('cancel', { id: 'invalid' })).toThrow();
  for (const name of contract.files) {
    expect(fileNamePattern.test(name)).toBe(true);
    expect(operation('upload', { name }).target).toBe('files/' + name);
  }
  for (const name of contract.badFiles) {
    expect(fileNamePattern.test(name)).toBe(false);
    expect(() => operation('upload', { name })).toThrow();
  }
});
