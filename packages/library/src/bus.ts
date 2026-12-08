import { freeze } from './case.js';

/** Buses are native case rows, separate from GridKit's device manifest. */
export const busClasses: ReadonlyMap<string, string> = new Map([
  ['Bus', 'Bus'], ['BusInfinite', 'Infinite bus'],
  ['SignalVoltageIn', 'Voltage input bus'], ['SignalVoltageOut', 'Voltage output bus'],
]);

export const busState = freeze([
  { name: 'Vr', units: 'p.u.', description: 'Voltage, real' },
  { name: 'Vi', units: 'p.u.', description: 'Voltage, imaginary' },
] as const);

export const busMonitors = freeze([
  { name: 'Vr', units: 'p.u.', description: 'Real voltage' },
  { name: 'Vi', units: 'p.u.', description: 'Imaginary voltage' },
  { name: 'Vm', units: 'p.u.', description: 'Voltage magnitude' },
  { name: 'Va', units: 'rad', description: 'Voltage angle' },
] as const);
