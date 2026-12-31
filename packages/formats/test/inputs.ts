import { CaseDocument, indexCase, indexPartition, indexState, type Case, type Models } from 'formats';
import { packed } from './files.js';
import fixture from './small.case.json';

export function emptyCase(): Case {
  return {
    header: { format_version: 0.2, format_revision: 0, case_name: 'Untitled', case_description: '', case_comments: '' },
    params: { freq_base: 60, va_base: 100_000_000 },
    buses: [],
    devices: [],
    signals: [],
  };
}

export const testDocument = (source: unknown, models?: Models) => new CaseDocument(indexCase(packed(source)), models);

export const testState = (values: unknown, owner: unknown = fixture) => indexState(packed(values), testDocument(owner));

export const testPartition = (values: unknown, owner: unknown = fixture) => indexPartition(packed(values), testDocument(owner));
