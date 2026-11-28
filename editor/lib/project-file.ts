import { openProjectArchive, projectArchive, projectRoot, readProject } from '../../lib/project.ts';
import { destinationSources } from '../../lib/destination.ts';
import { mergeRepositorySources } from '../../lib/repository-merge.ts';
import type { RepositoryChoice } from '../../lib/repository-merge.ts';
import type { SourceRenameChoice } from '../../lib/source-renames.ts';
import { openWorkspace } from '../../lib/workspace.ts';
import type { Workspace } from '../../lib/workspace.ts';
import type { ArchiveRecovery } from './recovery.ts';
import { handleAccess } from './saved-destinations.ts';

declare global {
  interface Window {
    showSaveFilePicker?(options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }): Promise<FileSystemFileHandle>;
    showOpenFilePicker?(options: { multiple?: boolean; types: { description: string; accept: Record<string, string[]> }[] }): Promise<FileSystemFileHandle[]>;
  }
}

const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, index) => byte === right[index]);

export async function projectFileDestination(handle: FileSystemFileHandle, recovery?: ArchiveRecovery) {
  let observed: Uint8Array | undefined = recovery ? undefined : new Uint8Array(await (await handle.getFile()).arrayBuffer());
  let baseline = recovery?.baseline ?? [];
  const bytes = async () => new Uint8Array(await (await handle.getFile()).arrayBuffer());
  const checkpoint = (): ArchiveRecovery => ({ name: handle.name, baseline: baseline.map(file => ({ path: file.path, text: file.text })) });
  return { name: handle.name, handle, checkpoint,
    verify: async () => observed !== undefined && sameBytes(await bytes(), observed),
    refresh: async (workspace: Workspace, choices: readonly RepositoryChoice[] = [], renames: readonly SourceRenameChoice[] = []) => {
      const currentBytes = await bytes(), current = openProjectArchive(currentBytes);
      if (readProject(current)?.projectId !== readProject(workspace.files)?.projectId) throw new Error('This file now contains another project. Open it separately or save this draft elsewhere.');
      const merged = mergeRepositorySources(baseline, destinationSources(workspace.files), current, choices, renames);
      const name = readProject(merged)?.name ?? workspace.name;
      const root = projectRoot(workspace.files).replace(/\/$/u, '');
      const next = { ...openWorkspace(name, destinationSources(merged, root)), baseline: destinationSources(current, root) };
      observed = currentBytes; baseline = current;
      return next;
    },
    save: async (workspace: Workspace) => {
      if (await handleAccess(handle, true) !== 'granted') throw new Error('File access is needed. Reconnect and try again.');
      const current = await bytes();
      if (observed === undefined || !sameBytes(current, observed)) throw new Error(handle.name + ' changed while saving. Refresh and review the changes.');
      const output = projectArchive(workspace.name, workspace.files);
      const options = { keepExistingData: false, mode: 'exclusive' } as const;
      const stream = await handle.createWritable(options);
      try {
        await stream.write(output.buffer);
        if (!sameBytes(await bytes(), current)) throw new Error(handle.name + ' changed while saving. Your draft is retained.');
        await stream.close();
      } catch (failure) { await stream.abort().catch(() => undefined); throw failure; }
      if (!sameBytes(await bytes(), output)) throw new Error(handle.name + ' could not be verified after saving. Your draft is retained.');
      observed = output; baseline = openProjectArchive(output);
    },
  };
}
