import { listingSchema } from '@gridkit/library/http/listing';
import { caseFolders } from '@gridkit/library/layout';

/** Each public case has a default file in each input folder. */
export function requiredFiles(name: string) {
  const inputs = Object.entries(caseFolders).map(([folder, kind]) => `${name}/${folder}/${name}.${kind}.json`);
  return [`${name}/${name}.case.json`, ...inputs] as const;
}

/** Every file the library lists, relative to its configured base. */
export async function served(base: URL, folder = ''): Promise<string[]> {
  const answer = await fetch(new URL(folder.split('/').map(encodeURIComponent).join('/'), base));
  if (!answer.ok) throw new Error(`The library answered ${answer.status} for ${folder || 'its root'}.`);
  const items = listingSchema.parse(await answer.json());
  return (await Promise.all(items.map(item => item.is_dir ? served(base, folder + item.name) : [folder + item.name]))).flat();
}
