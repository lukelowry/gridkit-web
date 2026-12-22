import { studyFormat, type SolverFile, type monitorClasses } from 'formats';
import { recordingFits } from 'solver';

/** The raw file holds time followed by one FP64 value per signal. Events can add samples. */
export function estimateRecording(study: SolverFile, monitors: Pick<ReturnType<typeof monitorClasses>, 'columns' | 'headerBytes' | 'valid'>) {
  const { columns, headerBytes, valid } = monitors;
  const duration = studyFormat.duration(study), interval = studyFormat.interval(study);
  const issue = !valid ? 'Invalid monitors. Reopen the case with a corrected solver file.'
    : !columns ? 'Select at least one signal.'
    : !recordingFits(columns, headerBytes) ? 'Output limit exceeded. Select fewer signals.' : '';
  const bytes = !issue && duration && interval
    ? (1 + Math.ceil(duration / interval)) * (columns + 1) * Float64Array.BYTES_PER_ELEMENT : null;
  return { bytes: Number.isFinite(bytes) ? bytes : null, issue };
}
