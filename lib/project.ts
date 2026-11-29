import { unzipSync, zipSync, strToU8 } from 'fflate';
import { isJsonObject, parseJson } from './json.ts';
import { sha256 } from '@noble/hashes/sha2.js';

export const projectFile = 'foundry.project.json';
export const isProjectFile = (path: string) => path === projectFile || path.endsWith('/' + projectFile);
export const projectRoot = (sources: readonly ProjectSource[]) => sources.find(file => isProjectFile(file.path))?.path.slice(0, -projectFile.length) ?? '';
export interface ProjectSource { readonly path: string; readonly text: string }
export interface ProjectManifest {
  format: 'token-foundry/project';
  schemaVersion: 1 | 2;
  projectId: string;
  name: string;
  files: string[];
  sourceIds: Record<string, string>;
  entrypoints?: string[];
}
export const maximumProjectBytes = 8 * 1024 * 1024;
export const maximumProjectFiles = 200;
// A reviewed request may carry both checkpoints with JSON string escaping.
export const maximumProjectPayloadBytes = maximumProjectBytes * 4 + 64 * 1024;
const maximumBytes = maximumProjectBytes;
const maximumFiles = maximumProjectFiles;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function legacySourceId(project: string, path: string) {
  const bytes = sha256(new TextEncoder().encode(project + '\n' + path));
  const hex = [...bytes].slice(0, 16).map(byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-8' + hex.slice(13, 16) + '-a' + hex.slice(17, 20) + '-' + hex.slice(20);
}

export function validProjectPath(path: string): boolean {
  return !!path && !/[\\:?#]/u.test(path) && !path.split('').some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git');
}

function uniqueSourcePaths(paths: readonly string[]): boolean {
  const folded = paths.map(path => path.toLowerCase());
  return new Set(folded).size === paths.length && folded.every(path => !folded.some(other => other.startsWith(path + '/')));
}

export function parseProject(text: string): ProjectManifest {
  const value = parseJson(text.replace(/^\uFEFF/u, ''));
  if (!isJsonObject(value) || value['format'] !== 'token-foundry/project' || value['schemaVersion'] !== 1 && value['schemaVersion'] !== 2) {
    throw new Error('Unsupported project format. Open a TokenFoundry project with schema version 1 or 2.');
  }
  const { projectId, name, files, entrypoints } = value;
  if (typeof projectId !== 'string' || !uuid.test(projectId) ||
    typeof name !== 'string' || !name.trim() || !Array.isArray(files) || files.length >= maximumFiles ||
    !files.every((path): path is string => typeof path === 'string' && validProjectPath(path) && !isProjectFile(path)) ||
    !uniqueSourcePaths(files) ||
    entrypoints !== undefined && (!Array.isArray(entrypoints) || !entrypoints.every((path): path is string => typeof path === 'string' && files.includes(path)) || new Set(entrypoints).size !== entrypoints.length)) {
    throw new Error('Invalid project manifest. Check its ID, name and relative source paths.');
  }
  const rawIds = value['sourceIds'];
  if (rawIds !== undefined && (!isJsonObject(rawIds) || Object.entries(rawIds).some(([path, id]) => !validProjectPath(path) || typeof id !== 'string' || !uuid.test(id)))) throw new Error('Invalid project source IDs.');
  const sourceIds: Record<string, string> = Object.fromEntries(isJsonObject(rawIds) ? Object.entries(rawIds).flatMap(([path, id]) => typeof id === 'string' ? [[path, id]] : []) : []);
  for (const path of files) sourceIds[path] ??= legacySourceId(projectId, path);
  if (new Set(files.map(path => sourceIds[path])).size !== files.length) throw new Error('Each project source needs a unique ID.');
  return { format: 'token-foundry/project', schemaVersion: value['schemaVersion'] === 1 ? 1 : 2, projectId, name, files, sourceIds,
    ...(entrypoints === undefined ? {} : { entrypoints }) };
}

export function readProject(sources: readonly ProjectSource[]): ProjectManifest | undefined {
  const manifests = sources.filter(file => isProjectFile(file.path));
  if (manifests.length > 1) throw new Error('Open one project directory at a time.');
  const source = manifests[0];
  if (!source) return undefined;
  if (!validProjectPath(source.path)) throw new Error('The project manifest must be inside the project directory.');
  const prefix = source.path.slice(0, -projectFile.length);
  const project = parseProject(source.text);
  const paths = new Set(sources.map(file => file.path));
  if (paths.size !== sources.length) throw new Error('The project contains duplicate file paths.');
  for (const path of project.files) {
    if (!paths.has(prefix + path)) throw new Error('Project source missing: ' + path + '. Restore it or update ' + projectFile + '.');
  }
  for (const path of paths) {
    if (path !== source.path && (!path.startsWith(prefix) || !project.files.includes(path.slice(prefix.length)))) throw new Error('Source not listed in ' + projectFile + ': ' + path + '.');
  }
  return project;
}

export function projectMembers(sources: readonly ProjectSource[]): ProjectSource[] {
  const manifest = sources.find(file => isProjectFile(file.path));
  if (!manifest) return [...sources];
  const prefix = manifest.path.slice(0, -projectFile.length);
  const declaration = parseProject(manifest.text);
  const selected = sources.filter(file => file === manifest || declaration.files.includes(file.path.slice(prefix.length)) && file.path.startsWith(prefix));
  readProject(selected);
  return selected;
}

// Metadata travels as a normal project file through recovery, workers and sync.
// Re-listing sources never changes identity or adds connection capabilities.
export function projectSources(name: string, sources: readonly ProjectSource[], root = '', move?: { from: string; to: string }): ProjectSource[] {
  const previous = sources.find(file => isProjectFile(file.path));
  const prefix = previous ? previous.path.slice(0, -projectFile.length) : root ? root.replace(/\/$/u, '') + '/' : '';
  const project = previous ? parseProject(previous.text) : {
    format: 'token-foundry/project' as const, schemaVersion: 2 as const, projectId: crypto.randomUUID(), name, files: [], sourceIds: {},
  };
  const files = sources.filter(file => !isProjectFile(file.path));
  if (files.some(file => !file.path.startsWith(prefix) || !validProjectPath(file.path.slice(prefix.length))) || !uniqueSourcePaths(files.map(file => file.path))) {
    throw new Error('Project sources need unique relative paths inside the project directory.');
  }
  const ids: Record<string, string> = { ...project.sourceIds };
  if (move) {
    const from = move.from.slice(prefix.length), to = move.to.slice(prefix.length);
    const id = ids[from]; if (id) { delete ids[from]; ids[to] = id; }
  }
  const paths = files.map(file => file.path.slice(prefix.length)).toSorted();
  const next: ProjectManifest = { ...project, schemaVersion: 2, name, files: paths,
    sourceIds: Object.fromEntries(paths.map(path => [path, ids[path] ?? crypto.randomUUID()])),
    ...(project.entrypoints ? { entrypoints: project.entrypoints.map(path => move && prefix + path === move.from ? move.to.slice(prefix.length) : path).filter(path => paths.includes(path)) } : {}) };
  const text = previous && JSON.stringify(project) === JSON.stringify(next) ? previous.text : JSON.stringify(next, null, 2) + '\n';
  parseProject(text);
  return [...files, { path: prefix + projectFile, text }];
}

export const projectDirectory = (name: string) => name.replace(/[^\p{L}\p{N}._ -]/gu, '-').replace(/^[. ]+|[. ]+$/gu, '') || 'Project';

export function projectArchive(name: string, sources: readonly ProjectSource[]): Uint8Array<ArrayBuffer> {
  const files = projectSources(name, sources);
  readProject(files);
  if (files.reduce((size, file) => size + strToU8(file.text).byteLength, 0) > maximumBytes) throw new Error('Project sources exceed 8 MB.');
  const prefix = projectRoot(files);
  const directory = projectDirectory(name) + '/';
  const archive = Uint8Array.from(zipSync(Object.fromEntries(files.map(file => [directory + file.path.slice(prefix.length), strToU8(file.text)]))));
  if (archive.byteLength > maximumBytes) throw new Error('Project archive exceeds 8 MB.');
  return archive;
}

export function openProjectArchive(bytes: Uint8Array): ProjectSource[] {
  if (bytes.byteLength > maximumBytes) throw new Error('Project archive exceeds 8 MB.');
  let size = 0;
  const paths = new Set<string>();
  const files = unzipSync(bytes, { filter: entry => {
    if (entry.name.endsWith('/')) {
      if (!validProjectPath(entry.name.slice(0, -1))) throw new Error('Invalid project directory: ' + entry.name);
      return false;
    }
    if (!validProjectPath(entry.name) || paths.has(entry.name)) throw new Error('Invalid or duplicate project path: ' + entry.name);
    paths.add(entry.name); size += entry.originalSize;
    if (size > maximumBytes || paths.size > maximumFiles) throw new Error('Project exceeds 8 MB or 200 files.');
    return true;
  } });
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const sources = Object.entries(files).map(([path, content]) => ({ path, text: decoder.decode(content) }));
  if (!readProject(sources)) throw new Error('No ' + projectFile + ' found in this archive.');
  const prefix = projectRoot(sources);
  return sources.map(file => ({ path: file.path.slice(prefix.length), text: file.text }));
}
