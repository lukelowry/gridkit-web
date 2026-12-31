import type { Basis } from 'solver';
import type { IconName } from 'ui';

/** The mark of a measure that reads other than an output's value. */
export const basisIcons: Readonly<Record<Exclude<Basis, 'value'>, IconName>> = { change: 'delta', percent: 'percent' };
