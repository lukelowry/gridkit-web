import type { CaseDocument } from './document.js';
import { collections, identifierOf, portsOf, targetOf, type ElementRecord, type ElementRef } from './elements.js';
import type { JsonObject } from './json.js';
import { branch, busClasses } from './network.js';

interface ReadinessIssue { readonly field: string; readonly message: string }
/** What keeps a case from running: a problem of one element, or of the case where `ref` is null. */
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }

export function baseIssues(value: { freq_base?: number | undefined; va_base?: number | undefined }): ReadinessIssue[] {
  return (['freq_base', 'va_base'] as const).flatMap(field =>
    typeof value[field] === 'number' && Number.isFinite(value[field]) && value[field] > 0 ? [] :
      [{ field, message: `${field === 'freq_base' ? 'Frequency' : 'Power'} base must be greater than zero.` }]);
}
function elementIssues(document: CaseDocument, row: ElementRecord): ReadinessIssue[] {
  if (row.ref.collection === 'signals') return [];
  const kind = String(row.value.class), isBus = row.ref.collection === 'buses';
  if (isBus && !busClasses.has(kind))
    return [{ field: 'class', message: `Unknown model: ${kind}.` }];
  const issues: ReadinessIssue[] = [];
  const params = row.value.params as JsonObject, definitions = document.ports(targetOf(row)), ports = portsOf(row);
  if (branch.matches(row) && (params.R ?? 0) === 0 && (params.X ?? 0) === 0) {
    for (const key of ['R', 'X']) issues.push({ field: `params.${key}`, message: 'Resistance and reactance cannot both be zero.' });
  }
  for (const name of Object.keys(ports)) if (!isBus && !definitions[name] && document.models.get(kind))
    issues.push({ field: `ports.${name}`, message: `Unknown port: ${kind}.${name}.` });
  for (const [name, port] of Object.entries(definitions)) {
    const connection = ports[name];
    const required = isBus ? port.direction === 'in' : branch.matches(row) && branch.ports.some(port => port === name);
    if (connection === undefined && !required) continue;
    if (typeof connection !== 'object' || connection.collection !== port.target || !document.get(connection)) {
      issues.push({ field: `ports.${name}`, message: `Connect ${port.label}.` });
      continue;
    }
    const producers = port.target === 'signals' ? document.signalOutputCount(connection) : undefined;
    if (producers !== undefined && producers !== 1)
      issues.push({ field: `ports.${name}`, message: `${port.label} needs a signal with one output.` });
  }
  return issues;
}
export function caseIssues(document: CaseDocument): CaseIssue[] {
  return [
    ...baseIssues(document.info.params).map(issue => ({ ...issue, ref: null })),
    ...collections.flatMap(collection => document.rows(collection).flatMap(row => {
      const identifier = identifierOf(collection, row.value);
      const issues = elementIssues(document, row);
      if (typeof identifier === 'number' && identifier < 0) issues.push({ field: 'identifier', message: 'Identifiers must be nonnegative.' });
      else if (typeof identifier === 'string' && !identifier.trim()) issues.push({ field: 'identifier', message: 'Enter a device ID.' });
      if (document.identifierTaken(collection, identifier, row.ref))
        issues.push({ field: 'identifier', message: `Identifier ${identifier} is duplicated.` });
      return issues.map(issue => ({ ...issue, ref: row.ref }));
    })),
  ];
}
