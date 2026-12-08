import type { CaseDocument, ElementRecord } from './document.js';
import { busClasses } from './bus.js';
import { targetOf } from './fields.js';
import { collections, type ElementRef, type JsonObject } from './case.js';
import { portsOf } from './connections.js';

export interface ReadinessIssue { readonly field: string; readonly message: string }
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }
export function baseIssues(value: { freq_base?: number | undefined; va_base?: number | undefined }): ReadinessIssue[] {
  return (['freq_base', 'va_base'] as const).flatMap(field =>
    typeof value[field] === 'number' && Number.isFinite(value[field]) && value[field] > 0 ? [] :
      [{ field, message: `${field === 'freq_base' ? 'Frequency' : 'Power'} base must be greater than zero.` }]);
}
export function elementIssues(document: CaseDocument, row: ElementRecord): ReadinessIssue[] {
  if (row.ref.collection === 'signals') return [];
  const kind = String(row.value.class), isBus = row.ref.collection === 'buses';
  if (isBus ? !busClasses.has(kind) : document.models && !document.models.get(kind))
    return [{ field: 'class', message: `Unknown model: ${kind}.` }];
  const issues: ReadinessIssue[] = [];
  const params = row.value.params as JsonObject, definitions = document.ports(targetOf(row)), ports = portsOf(row);
  if (!isBus && kind === 'Branch' && (params.R ?? 0) === 0 && (params.X ?? 0) === 0) {
    for (const key of ['R', 'X']) issues.push({ field: `params.${key}`, message: 'Resistance and reactance cannot both be zero.' });
  }
  for (const name of Object.keys(ports)) if (!isBus && document.models && !definitions[name])
    issues.push({ field: `ports.${name}`, message: `Unknown port: ${kind}.${name}.` });
  for (const [name, port] of Object.entries(definitions)) {
    const connection = ports[name];
    const required = isBus ? port.direction === 'in' : kind === 'Branch' && (name === 'bus1' || name === 'bus2');
    if (connection === undefined && !required) continue;
    if (typeof connection !== 'object' || connection.collection !== port.target || !document.get(connection)) {
      issues.push({ field: `ports.${name}`, message: `Connect ${port.label}.` });
      continue;
    }
    if (port.target === 'signals' && document.models && document.signalOutputCount(connection) !== 1)
      issues.push({ field: `ports.${name}`, message: `${port.label} needs a signal with one output.` });
  }
  return issues;
}
export function caseReadiness(document: CaseDocument): CaseIssue[] {
  return [
    ...baseIssues(document.info.params).map(issue => ({ ...issue, ref: null })),
    ...collections.flatMap(collection => document.rows(collection).flatMap(row => {
      const identifier = collection === 'buses' ? row.value.number : collection === 'signals' ? row.value.signal_id : row.value.id;
      const issues = elementIssues(document, row);
      if (typeof identifier === 'number' && identifier < 0) issues.push({ field: 'identifier', message: 'Identifiers must be nonnegative.' });
      else if (typeof identifier === 'string' && !identifier.trim()) issues.push({ field: 'identifier', message: 'Enter a device ID.' });
      if ((typeof identifier === 'number' || typeof identifier === 'string') && document.identifierTaken(collection, identifier, row.ref))
        issues.push({ field: 'identifier', message: `Identifier ${identifier} is duplicated.` });
      return issues.map(issue => ({ ...issue, ref: row.ref }));
    })),
  ];
}
