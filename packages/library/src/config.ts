import { z } from 'zod';
import { visibleName } from './paths.ts';

export const libraryConfigFile = 'library.yml';

const folder = z.string().refine(path => !path.endsWith('.json') && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders)]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
const cases = z.strictObject({
  favorites: caseList.optional(),
  collections: z.record(collectionName, caseList).optional(),
});
const id = z.string().regex(/^[a-z][a-z0-9_-]*$/).refine(key => !['none', 'constructor', 'prototype'].includes(key));
const label = z.string().trim().min(1);
const style = { attribution: label.optional(), land: label.optional(), water: label.optional() };
const source = z.union([
  z.strictObject({ file: z.string().regex(visibleName).endsWith('.pmtiles'), ...style }),
  z.strictObject({ url: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value);
    return !url.username && !url.password;
  }), ...style }),
]);
const view = z.strictObject({ label, layers: z.record(id, z.array(label).min(1)).refine(layers => Object.keys(layers).length > 0) });
const geography = z.strictObject({
  default: id,
  sources: z.record(id, source),
  views: z.record(id, view),
}).superRefine(({ default: initial, views, sources }, ctx) => {
  if (!Object.hasOwn(views, initial)) ctx.addIssue({ code: 'custom', message: 'Unknown default map view ' + initial });
  for (const [key, view] of Object.entries(views)) {
    for (const name of Object.keys(view.layers)) {
      if (!Object.hasOwn(sources, name)) ctx.addIssue({ code: 'custom', message: 'Unknown source ' + name + ' in ' + key });
    }
  }
});

export const config = z.strictObject({ cases: cases.optional(), geography: geography.optional() });
export type GeographySource = z.infer<typeof source>;
export type GeographyConfig = z.infer<typeof geography>;
export type LibraryConfig = z.infer<typeof config>;

/** Both favorites and collections name case folders in display order. */
export async function parseLibraryConfig(text: string): Promise<LibraryConfig> {
  const { parseDocument } = await import('yaml');
  const doc = parseDocument(text);
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid YAML in ' + libraryConfigFile);
  return config.parse(doc.contents === null ? {} : doc.toJS({ maxAliasCount: 0 }));
}
