import { diffFile, openWorkspace, workspaceChanges } from '../../lib/workspace.ts';
import { openWorkspaceInWorker } from './workspace-review.ts';
import type { Workspace } from '../../lib/workspace.ts';
import { decodeFolderCandidate, emptyFolder, folderTokenSources, ignoredDirectories, isFolderCandidate } from './local-folder.ts';
import reference from '../../examples/reference.tokens.json?raw';
import system from '../../examples/system.tokens.json?raw';
import component from '../../examples/component.tokens.json?raw';
import { openProjectArchive, parseProject as readProjectManifest, projectArchive, projectSources, readProject } from '../../lib/project.ts';

export function openExample(): Workspace {
  return openWorkspace('Example', projectSources('Example', [
    { path: 'reference.tokens.json', text: reference },
    { path: 'system.tokens.json', text: system },
    { path: 'component.tokens.json', text: component },
  ]));
}

export async function openFiles(files: readonly File[], folder: boolean): Promise<Workspace> {
  const first = files[0];
  if (!first) throw new Error('Choose at least one token file.');
  if (!folder && files.some(file => /\.foundry$/iu.test(file.name))) {
    if (files.length !== 1) throw new Error('Open one .foundry project at a time.');
    const sources = openProjectArchive(new Uint8Array(await first.arrayBuffer()));
    return openWorkspace(readProject(sources)?.name ?? first.name, sources);
  }
  const name = folder ? first.webkitRelativePath.split('/')[0] : first.name;
  const available = folder ? files.filter((file) =>
    !file.webkitRelativePath.split('/').slice(1, -1).some((part) => ignoredDirectories.has(part))) : files;
  const manifest = folder ? available.find(file => file.webkitRelativePath.split('/').slice(1).join('/') === 'foundry.project.json') : undefined;
  const declared = manifest ? readProjectManifest(await manifest.text()).files : undefined;
  const selected = folder ? available.filter(file => declared ? file === manifest || declared.includes(file.webkitRelativePath.split('/').slice(1).join('/')) : isFolderCandidate(file.name)) : available;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const sources = (await Promise.all(selected.map(async file => {
    const path = folder ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name;
    const bytes = await file.arrayBuffer();
    const text = folder ? decodeFolderCandidate(path, bytes) : decoder.decode(bytes);
    return text === undefined ? [] : [{ path, text }];
  }))).flat();
  const input = folder ? folderTokenSources(sources) : sources;
  if (!input.length) throw new Error(emptyFolder);
  const project = readProject(input);
  const projectName = project?.name ?? name ?? 'Token files';
  const portable = projectSources(projectName, input);
  return input.reduce((sum, file) => sum + file.text.length, 0) >= 64_000 ?
    openWorkspaceInWorker(projectName, portable) : openWorkspace(projectName, portable);
}

export function downloadProject(workspace: Workspace): void {
  const name = workspace.name.replace(/[^\p{L}\p{N}._ -]/gu, '-').replace(/\.foundry$/iu, '') || 'project';
  download(name + '.foundry', projectArchive(workspace.name, workspace.files).buffer, 'application/zip');
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadPatch(workspace: Workspace): void {
  download('token-changes.patch', workspaceChanges(workspace).map(diffFile).join(''), 'text/plain');
}
