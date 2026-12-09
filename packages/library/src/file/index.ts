import type { Library } from '../library.js';
import { picked as pickedFiles } from './library.js';

/** Files the user picked or dropped together, as a library of one folder. */
export const picked: (files: readonly File[]) => Library = pickedFiles;
