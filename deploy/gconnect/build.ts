import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const output = fileURLToPath(new URL('dist/', import.meta.url));
const checksums: string[] = [];
for (const os of ['windows', 'linux', 'darwin']) {
  for (const arch of ['amd64', 'arm64']) {
    const target = os + '-' + arch;
    const name = target + '/gconnect' + (os === 'windows' ? '.exe' : '');
    const path = join(output, name);
    mkdirSync(join(output, target), { recursive: true });
    execFileSync('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', path, './apps/gconnect'], {
      cwd: new URL('../../', import.meta.url), stdio: 'inherit',
      env: { ...process.env, CGO_ENABLED: '0', GOOS: os, GOARCH: arch },
    });
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    checksums.push(digest + '  ' + name);
    console.log(name);
  }
}
writeFileSync(join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
