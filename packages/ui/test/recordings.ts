import { Data } from 'latkit';
import type { RecordingDirectory, RecordingFolder } from '../src/simulation/recording.js';

/** A recording's OPFS files in memory. Keep them inspectable after removal. */
class MemoryRecording implements RecordingDirectory {
  readonly files = new Map<string, Uint8Array>();
  removals = 0;

  private bytes(path: string) {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`Missing recording file: ${path}`);
    return bytes;
  }

  private write = async (path: string, bytes: Uint8Array) => { this.files.set(path, bytes.slice()); };
  readonly store = { read: async (path: string) => this.bytes(path), put: this.write, publish: this.write };
  async remove() { this.removals++; }

  base() {
    const { checkpoint } = JSON.parse(new TextDecoder().decode(this.bytes('live.json')));
    return Data.read(this.bytes(checkpoint.data));
  }

  /** Rebuild the archived samples in field and frame order using the writer's manifest. */
  async archived() {
    const manifest: { data: string; url: string; chunk: number; frames: { frames: [number, number] }[] } =
      JSON.parse(new TextDecoder().decode(this.bytes('frames.json')));
    const data = await Data.read(this.bytes(manifest.data));
    try {
      for (const [field, { frames: [first, end] }] of manifest.frames.entries()) {
        const template = manifest.url.replace('{field}', String(field)).replace('{level}', '0');
        for (let span = Math.floor(first / manifest.chunk); span < Math.ceil(end / manifest.chunk); span++)
          data.apply(this.bytes(template.replace('{index}', String(span))));
      }
      return data;
    } catch (error) { data.destroy(); throw error; }
  }
}

export class MemoryRecordings implements RecordingFolder {
  readonly directories: MemoryRecording[] = [];

  directory() {
    const recording = new MemoryRecording();
    this.directories.push(recording);
    return recording;
  }
  async close() {}

  async named(name: string) {
    for (const recording of this.directories) {
      if (recording.removals || !recording.files.has('live.json')) continue;
      const base = await recording.base();
      try { if (base.name === name) return recording; } finally { base.destroy(); }
    }
    throw new Error(`Recording has not opened: ${name}`);
  }
}
