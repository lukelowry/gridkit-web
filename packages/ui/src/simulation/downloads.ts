import { studyDownload, type StateFile, type Study } from '@gridkit/library/gridkit';
import type { Artifact } from '@gridkit/solver';
import { download, save } from '../ui/files.js';

export function saveStudy(study: Study, caseFile: string, state: StateFile | null) {
  const { file, text } = studyDownload(study, { case: caseFile, state: state?.reference });
  return save(file, text);
}

export function saveArtifact(artifact: Artifact) {
  return 'href' in artifact ? download(artifact.href, artifact.file) : save(artifact.file, artifact.write);
}
