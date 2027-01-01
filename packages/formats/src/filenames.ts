/** The solver-file key that names each input. */
export const inputs = { case: 'system_model_file', state: 'state_file', partition: 'partition_file' } as const;
export type InputKind = keyof typeof inputs;
/** The solver-file keys that say what a run writes beside its `monitors`, where, how, and what it is compared with. A solver places its own. */
export const outputs: ReadonlySet<string> = new Set(['output_file', 'output_format', 'output_delim', 'output_layout', 'reference_file', 'source', 'sampling', 'outputs']);
type Kind = InputKind | 'solver';
interface Named { readonly stem: string; readonly kind: Kind }

/** The files GridKit reads: inputs as JSON or MessagePack, and solver files as JSON. */
const filePattern = /^([A-Za-z0-9][^/\\\0]*)\.(?:(case|state|partition)\.(?:json|msgpack)|(solver)\.json)$/;
export function named(name: string): Named | null {
  const match = filePattern.exec(name);
  return match && { stem: match[1]!, kind: (match[2] ?? match[3]) as Kind };
}

export const caseStem = (filename: string) => named(filename)?.stem ?? filename;
