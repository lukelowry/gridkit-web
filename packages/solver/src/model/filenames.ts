/** Recognized inputs. */
export type Kind = 'case' | 'state' | 'partition' | 'solver';
/**
 * What a name says a file is: `Base[.qualifier].kind.json`, by convention. Its stem is all before
 * the kind: `IEEE39`, `IEEE39.peak`.
 */
export interface Named { readonly stem: string; readonly kind: Kind }

const filePattern = /^([A-Za-z0-9][^/\\\0]*)\.(case|state|partition|solver)\.json$/;
/** What `name` says the file is, or null where it is unrecognized. */
export function named(name: string): Named | null {
  const match = filePattern.exec(name);
  return match ? { stem: match[1]!, kind: match[2] as Kind } : null;
}

export const caseFormat = (filename: string) => /\.case\.json$/i.test(filename) ? 'gridkit' : 'andes';

export const caseStem = (filename: string) => filename.replace(/(?:\.(?:case|andes))?\.json$/i, '');
