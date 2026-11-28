import { projectArchive } from '../../lib/project.ts';
import type { Workspace } from '../../lib/workspace.ts';

declare global {
  interface Window {
    showSaveFilePicker?(options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }): Promise<FileSystemFileHandle>;
  }
}

const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, index) => byte === right[index]);

export async function projectFileDestination(handle: FileSystemFileHandle) {
  let observed = new Uint8Array(await (await handle.getFile()).arrayBuffer());
  return { name: handle.name,
    verify: async () => sameBytes(new Uint8Array(await (await handle.getFile()).arrayBuffer()), observed),
    save: async (workspace: Workspace) => {
    const current = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    if (!sameBytes(current, observed)) throw new Error(handle.name + ' changed outside Foundry. Open it to review those changes, or save to another project file.');
    const bytes = projectArchive(workspace.name, workspace.files);
    const options = { keepExistingData: false, mode: 'exclusive' } as const;
    const stream = await handle.createWritable(options);
    try {
      await stream.write(bytes.buffer);
      const latest = new Uint8Array(await (await handle.getFile()).arrayBuffer());
      if (!sameBytes(latest, observed)) throw new Error(handle.name + ' changed while saving. Your draft is retained.');
      await stream.close();
    } catch (failure) {
      await stream.abort().catch(() => undefined);
      throw failure;
    }
    observed = bytes;
    const verified = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    if (!sameBytes(verified, bytes)) throw new Error(handle.name + ' could not be verified after saving. Your draft is retained.');
  } };
}
