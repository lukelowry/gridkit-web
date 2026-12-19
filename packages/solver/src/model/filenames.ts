export type Kind = 'case' | 'state' | 'partition' | 'solver';
export interface Named { readonly stem: string; readonly kind: Kind }

/** Only compiled inputs and GridKit solver settings may be opened. */
const filePattern = /^([A-Za-z0-9][^/\\\0]*)\.(case|state|partition|solver)\.(json|msgpack)$/;
export function named(name: string): Named | null {
  const match = filePattern.exec(name);
  if (!match || (match[2] === 'solver') !== (match[3] === 'json')) return null;
  return { stem: match[1]!, kind: match[2] as Kind };
}

export const caseStem = (filename: string) => named(filename)?.stem ?? filename;
