import type { Channel } from '@gridkit/library/gridkit';

/** These outputs are computed from consecutive bus voltage angles in the submitted case's synchronous frame. */
export const angleOutput = 'Va';
export const frequencySignals = [
  { output: 'busFrequency', label: 'Bus frequency', unit: 'Hz', absolute: true },
  { output: 'frequencyDeviation', label: 'Frequency deviation', unit: 'Hz', absolute: false },
] as const;
export type FrequencySignal = typeof frequencySignals[number];
const byOutput = new Map<string, FrequencySignal>(frequencySignals.map(signal => [signal.output, signal]));
export const frequencySignal = (output: string) => byOutput.get(output);

/** Solver columns begin with a model name. A calculated column always names its actual input verbatim after the colon. */
export function frequencyChannels(recorded: readonly Channel[]): Channel[] {
  const channels = [...recorded];
  for (const channel of recorded) if (channel.element.collection === 'buses' && channel.output === angleOutput) {
    for (const signal of frequencySignals) channels.push({ ...channel, output: signal.output, unit: signal.unit,
      column: '@' + signal.output + ':' + channel.column });
  }
  return channels;
}

export interface FrequencyContext { readonly baseHz: number; readonly events: readonly number[] }
