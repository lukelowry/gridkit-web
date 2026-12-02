/** Filter a picker's labels by a single case-insensitive phrase, keeping their original order. */
export function filterChoices<T>(choices: readonly T[], query: string, label: (choice: T) => string): readonly T[] {
  const term = query.trim().toLocaleLowerCase();
  return term ? choices.filter(choice => label(choice).toLocaleLowerCase().includes(term)) : choices;
}
