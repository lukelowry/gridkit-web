import type { Sample } from 'latkit';

/** Only a single frame identifies the solver row to read for an independent trace color. */
export function sampleFrame(sample: Sample | undefined) {
  if (!sample || Number(sample.frames) !== 1) return;
  const frame = Number(sample.frame);
  return Number.isSafeInteger(frame) ? frame : undefined;
}

export function sampleTime(sample: Sample | undefined) {
  if (!sample) return '';
  const time = sample.at.toFixed(3) + ' s';
  return Number(sample.frames) === 1 ? time : time + ' (' + sample.frames + ' frames)';
}
