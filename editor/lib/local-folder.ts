import { errorMessage, isJsonObject, parseJson, requireValue } from '../../lib/json.ts';
import { compileResolver, isResolverFile } from '../../lib/resolver.ts';
import type { JsonObject } from '../../lib/json.ts';
import type { TokenFile } from '../../lib/token-types.ts';
import { openWorkspaceInWorker } from './workspace-review.ts';
import { openWorkspace, portableWorkspace, workspaceChanges } from '../../lib/workspace.ts';
import { projectFile, parseProject, readProject } from '../../lib/project.ts';
import type { Workspace } from '../../lib/workspace.ts';
import { mergeRepositorySources } from '../../lib/repository-merge.ts';
import type { RepositoryChoice } from '../../lib/repository-merge.ts';
import { projectSources } from '../../lib/project.ts';
import { reviewSourcePath } from '../../lib/workspace.ts';
import type { FolderRecovery } from './recovery.ts';

type WritableDirectory = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
};

declare global {
  interface Window {
    showDirectoryPicker?(options: { id: string; mode: 'read' }): Promise<WritableDirectory>;
  }
}

export const ignoredDirectories = new Set(['.git', 'node_modules', 'dist']);
export const isTokenFile = (name: string) => /^(?:tokens\.json|.+\.tokens(?:\.json)?)$/iu.test(name);
export const isResolverName = (name: string) => name.toLowerCase().endsWith('.resolver.json');
export const emptyFolder = 'No DTCG token files or Resolver documents were found in this folder.';
const fileName = (path: string) => path.split('/').at(-1) ?? '';
export const isFolderCandidate = (name: string) => isTokenFile(name) || name.toLowerCase().endsWith('.json');
const isNamedSource = (path: string) => isTokenFile(fileName(path)) || isResolverName(path);

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const writeOptions = { mode: 'exclusive', keepExistingData: false } as const;

async function listFiles(folder: FileSystemDirectoryHandle) {
  const files = new Map<string, FileSystemFileHandle>();
  async function visit(directory: FileSystemDirectoryHandle, prefix: string) {
    for await (const [name, entry] of directory) {
      const path = prefix + name;
      if (entry.kind === 'directory') {
        if (!ignoredDirectories.has(name)) await visit(entry, path + '/');
      } else files.set(path, entry);
    }
  }
  await visit(folder, '');
  return files;
}

function tokenGroup(node: JsonObject): boolean | undefined {
  let containsTokens = typeof node['$ref'] === 'string' || typeof node['$extends'] === 'string' ||
    isJsonObject(node['$extends']) && typeof node['$extends']['$ref'] === 'string';
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$') && key !== '$root') continue;
    if (!isJsonObject(child)) return undefined;
    if (Object.hasOwn(child, '$value')) {
      containsTokens = true;
      continue;
    }
    const childContainsTokens = tokenGroup(child);
    if (childContainsTokens === undefined) return undefined;
    if (childContainsTokens) containsTokens = true;
  }
  return containsTokens;
}

export function folderTokenSources(sources: readonly { path: string; text: string }[]) {
  const manifest = sources.find(file => file.path === projectFile);
  if (manifest) {
    const project = parseProject(manifest.text);
    const selected = sources.filter(file => file.path === projectFile || project.files.includes(file.path));
    readProject(selected);
    return selected;
  }
  const parsed = sources.flatMap(({ path, text }): TokenFile[] => {
    try {
      const tree = parseJson(text.replace(/^\uFEFF/u, ''));
      return isJsonObject(tree) ? [{ path, tree }] : [];
    } catch { return []; }
  });
  const detected = new Set<string>();
  for (const file of parsed) {
    if (isResolverFile(file)) {
      for (const path of compileResolver(file, parsed).sourceFiles) detected.add(path);
      detected.add(file.path);
    } else if (!Object.hasOwn(file.tree, '$value') && tokenGroup(file.tree)) {
      detected.add(file.path);
    }
  }
  return sources.filter(({ path }) => isNamedSource(path) || detected.has(path));
}

export function decodeFolderCandidate(path: string, bytes: ArrayBuffer) {
  try {
    return decoder.decode(bytes);
  } catch (failure) {
    if (isNamedSource(path)) throw new Error('Could not read ' + path + ' as UTF-8. ' + errorMessage(failure), { cause: failure });
    return undefined;
  }
}

async function readFolderSources(handles: ReadonlyMap<string, FileSystemFileHandle>, extra: readonly string[] = [], scan = false, incomplete = false) {
  const manifest = handles.get(projectFile);
  let declared: string[] | undefined;
  if (manifest) {
    try { declared = parseProject(await readFile(manifest, projectFile)).files; }
    catch (failure) { if (!incomplete) throw failure; }
  }
  const sources = await Promise.all([...handles].filter(([path]) => extra.includes(path) || scan && isFolderCandidate(path) || (declared ? path === projectFile || declared.includes(path) : isFolderCandidate(path)))
    .toSorted(([a], [b]) => a.localeCompare(b)).map(async ([path, handle]) => {
    const text = decodeFolderCandidate(path, await (await handle.getFile()).arrayBuffer());
    return text === undefined ? [] : [{ path, text }];
  }));
  return sources.flat();
}

async function readFile(handle: FileSystemFileHandle, path: string) {
  try {
    return decoder.decode(await (await handle.getFile()).arrayBuffer());
  } catch (failure) {
    throw new Error('Could not read ' + path + ' as UTF-8. ' + errorMessage(failure), { cause: failure });
  }
}

export async function openLocalFolder(folder: WritableDirectory, options: {
  destination?: boolean; paths?: readonly string[]; recovery?: FolderRecovery;
  journal?: (state: FolderRecovery) => Promise<void>;
} = {}) {
  const handles = await listFiles(folder);
  const raw = await readFolderSources(handles, options.paths, options.destination, !!options.recovery?.write);
  if (options.recovery && !options.recovery.write && options.recovery.baseline.some(file => file.path === projectFile) && !handles.has(projectFile)) {
    throw new Error('This folder has no saved project manifest. Choose the original folder or use Save project to folder to save a copy.');
  }
  const selected = options.destination ? raw.filter(file => file.path === projectFile || options.paths?.includes(file.path) || folderTokenSources([file]).length) : folderTokenSources(raw);
  if (!selected.length && !options.destination) throw new Error(emptyFolder);
  const opened = selected.reduce((sum, file) => sum + file.text.length, 0) >= 64_000 ?
    !options.destination ? await openWorkspaceInWorker(folder.name, selected) : openWorkspace(folder.name, selected, false) : openWorkspace(folder.name, selected, !options.destination);
  const workspace = options.destination ? opened : portableWorkspace({ ...opened, name: readProject(selected)?.name ?? folder.name });
  const excluded = [...(options.recovery?.excluded ?? [...handles.keys()].filter(path => options.destination ? !options.paths?.includes(path) : !selected.some(file => file.path === path)))];
  let pending = options.recovery?.write;
  const checkpoint = async (baseline: Workspace['baseline'], write = pending) => {
    await options.journal?.({ name: folder.name, baseline: [...baseline], excluded,
      ...(write ? { write } : {}) });
  };

  const reserved = new Map((pending?.created ?? []).flatMap(path => {
    const text = pending?.after.find(file => file.path === path)?.text;
    return text === undefined ? [] : [[path, text] as const];
  }));
  let interruptedWrite = !!pending;
  async function parentHandle(path: string, create: boolean) {
    const parts = path.split('/');
    const name = requireValue(parts.pop(), 'file name');
    let directory: FileSystemDirectoryHandle = folder;
    directory = await parts.reduce(async (parent, part) =>
      (await parent).getDirectoryHandle(part, { create }), Promise.resolve(directory));
    return { directory, name };
  }

  async function save(next: Workspace) {
    if (await folder.requestPermission({ mode: 'readwrite' }) !== 'granted') {
      throw new Error('Write access was declined. Allow access and try again, or download the project.');
    }
    const current = await listFiles(folder);
    const changes = new Map(workspaceChanges(next).map(change => [change.path, change]));
    const paths = new Set([...next.baseline.map(({ path }) => path), ...changes.keys()]);
    const additions = new Map([...current].filter(([path]) => !paths.has(path) && !excluded.includes(path)));
    if (!current.has(projectFile) && ([...additions.keys()].some(isNamedSource) || folderTokenSources(await readFolderSources(additions)).length)) {
      throw new Error('The set of token files changed on disk. Refresh the folder and review the changes before saving.');
    }
    const checked = await Promise.all([...paths].map(async path => {
      const handle = current.get(path);
      const change = changes.get(path);
      const baseline = next.baseline.find(source => source.path === path);
      const before = baseline?.text ?? null;
      const after = change ? change.after : before;
      const observed = handle ? await readFile(handle, path) : null;
      if (before === null && observed !== null && reserved.get(path) !== after) throw changedOnDisk(path);
      if (observed !== before && observed !== after && !(observed === '' && reserved.get(path) === after)) throw changedOnDisk(path);
      return { path, handle, observed, after };
    }));
    const intent = { before: [...next.baseline], after: next.files.map(({ path, text }) => ({ path, text })), created: [...reserved.keys()] };
    pending = intent;
    await checkpoint(next.baseline);
    const streams = new Map<string, FileSystemWritableFileStream>();
    let committing = false;
    // Serialize writes and deletes so retries can identify what reached disk.
    async function inOrder(action: (file: typeof checked[number]) => Promise<void>) {
      await checked.reduce(async (previous, file) => {
        await previous;
        await action(file);
      }, Promise.resolve());
    }
    try {
      await inOrder(async file => {
        const { path, observed, after } = file;
        if (after === null || observed === after) return;
        if (!file.handle) {
          const { directory, name } = await parentHandle(path, true);
          try {
            await directory.getFileHandle(name);
            throw changedOnDisk(path);
          } catch (failure) {
            if (!(failure instanceof DOMException) || failure.name !== 'NotFoundError') throw failure;
          }
          file.handle = await directory.getFileHandle(name, { create: true });
          reserved.set(path, after);
          committing = true;
          if (await readFile(file.handle, path) !== '') throw changedOnDisk(path);
          file.observed = '';
          intent.created = [...reserved.keys()];
          await checkpoint(next.baseline);
        }
        const stream = await file.handle.createWritable(writeOptions);
        streams.set(path, stream);
        await stream.write(after);
      });
      await Promise.all(checked.map(async ({ path, handle, observed }) => {
        if (handle && await readFile(handle, path) !== observed) throw changedOnDisk(path);
      }));
      await inOrder(async ({ path, handle, observed }) => {
        const stream = streams.get(path);
        if (!stream || !handle) return;
        if (await readFile(handle, path) !== observed) throw changedOnDisk(path);
        committing = true;
        await stream.close();
        streams.delete(path);
      });
      await inOrder(async ({ path, handle, observed, after }) => {
        if (after !== null || !handle) return;
        if (await readFile(handle, path) !== observed) throw changedOnDisk(path);
        const { directory, name } = await parentHandle(path, false);
        committing = true;
        await directory.removeEntry(name);
      });
      const verified = folderTokenSources(await readFolderSources(await listFiles(folder)));
      if (verified.length !== next.files.length || next.files.some(file => verified.find(source => source.path === file.path)?.text !== file.text)) {
        throw new Error('The folder changed while saving. Refresh it before saving again.');
      }
      reserved.clear();
      interruptedWrite = false;
      pending = undefined;
      await checkpoint(next.files);
    } catch (failure) {
      await Promise.allSettled([...streams.values()].map(stream => stream.abort()));
      if (!committing) throw failure;
      interruptedWrite = true;
      throw new Error('Saving stopped partway through. Retry this review to finish saving files that still match. ' +
        errorMessage(failure), { cause: failure });
    }
  }

  async function refresh(next: Workspace, choices: readonly RepositoryChoice[] = []) {
    // A partially written manifest may list files not written yet. Resume the
    // reviewed write through save's per-file preflight instead of interpreting
    // our own partial output as a new external project snapshot.
    if (interruptedWrite && !options.recovery && pending && next.files.length === pending.after.length &&
      next.files.every(file => pending?.after.some(source => source.path === file.path && source.text === file.text))) return next;
    const current = await listFiles(folder);
    const available = await readFolderSources(current, [...next.baseline, ...next.files].map(file => file.path), true, !!pending);
    const manifest = available.find(file => file.path === projectFile);
    const declared = manifest && !(manifest.text === '' && reserved.has(projectFile)) ? parseProject(manifest.text).files : [];
    const previousManifest = next.baseline.find(file => file.path === projectFile);
    const previous = previousManifest && previousManifest.text !== '' ? parseProject(previousManifest.text).files : [];
    for (const path of declared) if (!previous.includes(path)) {
      const index = excluded.indexOf(path);
      if (index >= 0) excluded.splice(index, 1);
    }
    if (manifest) for (const path of previous) {
      if (!declared.includes(path) && current.has(path) && !excluded.includes(path)) excluded.push(path);
    }
    const candidates = new Set(folderTokenSources(available.filter(file => file.path !== projectFile)).map(file => file.path));
    const observed = available.filter(file => file.path === projectFile || declared.includes(file.path) && !excluded.includes(file.path) ||
      !excluded.includes(file.path) && !previous.includes(file.path) && candidates.has(file.path) ||
      next.files.some(source => source.path === file.path) && !next.baseline.some(source => source.path === file.path) ||
      !manifest && next.baseline.some(source => source.path === file.path));
    let base = [...next.baseline];
    let draft = next;
    if (interruptedWrite && pending) {
      for (const file of observed) {
        if (pending.after.some(after => after.path === file.path && after.text === file.text) || file.text === '' && reserved.has(file.path)) {
          base = [...base.filter(source => source.path !== file.path), file];
        }
      }
      for (const file of pending.before) if (!current.has(file.path) && !pending.after.some(after => after.path === file.path)) base = base.filter(source => source.path !== file.path);
    } else {
      const missing = base.filter(file => file.path !== projectFile && !current.has(file.path));
      const added = observed.filter(file => file.path !== projectFile && !base.some(source => source.path === file.path));
      for (const from of missing) {
        const matches = added.filter(file => file.text === from.text);
        if (matches.length !== 1 || missing.filter(file => file.text === from.text).length !== 1) continue;
        const to = requireValue(matches[0], 'renamed source');
        if (draft.files.some(file => file.path === from.path)) draft = reviewSourcePath(draft, from.path, to.path).next;
        base = base.map(file => file.path === from.path ? { path: to.path, text: file.text } : file);
      }
    }
    let merged = mergeRepositorySources(base, draft.files, observed, choices);
    const ownedManifest = next.files.find(file => file.path === projectFile);
    if (ownedManifest && !merged.some(file => file.path === projectFile)) merged = projectSources(next.name, [...merged, ownedManifest]);
    const name = readProject(merged)?.name ?? next.name;
    const sources = merged.some(file => file.path === projectFile) ? projectSources(name, merged) : merged;
    return { ...openWorkspace(name, sources), baseline: observed };
  }

  return { workspace, observed: selected, excluded, save, refresh };
}

function changedOnDisk(path: string): Error {
  return new Error(path + ' changed on disk. Refresh the folder and review the changes before saving.');
}
