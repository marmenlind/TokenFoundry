import { unzipSync, zipSync, strToU8 } from 'fflate';
import { isJsonObject, parseJson } from './json.ts';

export const projectFile = 'foundry.project.json';
export const isProjectFile = (path: string) => path === projectFile || path.endsWith('/' + projectFile);
export const projectRoot = (sources: readonly ProjectSource[]) => sources.find(file => isProjectFile(file.path))?.path.slice(0, -projectFile.length) ?? '';
export interface ProjectSource { readonly path: string; readonly text: string }
export interface ProjectManifest {
  format: 'token-foundry/project';
  schemaVersion: 1;
  projectId: string;
  name: string;
  files: string[];
  entrypoints?: string[];
}
const maximumBytes = 8 * 1024 * 1024;
const maximumFiles = 200;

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
  if (!isJsonObject(value) || value['format'] !== 'token-foundry/project' || value['schemaVersion'] !== 1) {
    throw new Error('Unsupported project format. Open a TokenFoundry project with schema version 1.');
  }
  const { projectId, name, files, entrypoints } = value;
  if (typeof projectId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(projectId) ||
    typeof name !== 'string' || !name.trim() || !Array.isArray(files) || !files.length || files.length >= maximumFiles ||
    !files.every((path): path is string => typeof path === 'string' && validProjectPath(path) && !isProjectFile(path)) ||
    !uniqueSourcePaths(files) ||
    entrypoints !== undefined && (!Array.isArray(entrypoints) || !entrypoints.every((path): path is string => typeof path === 'string' && files.includes(path)) || new Set(entrypoints).size !== entrypoints.length)) {
    throw new Error('Invalid project manifest. Check its ID, name and relative source paths.');
  }
  return { format: 'token-foundry/project', schemaVersion: 1, projectId, name, files,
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
export function projectSources(name: string, sources: readonly ProjectSource[], root = ''): ProjectSource[] {
  const previous = sources.find(file => isProjectFile(file.path));
  const prefix = previous ? previous.path.slice(0, -projectFile.length) : root ? root.replace(/\/$/u, '') + '/' : '';
  const project = previous ? parseProject(previous.text) : {
    format: 'token-foundry/project' as const, schemaVersion: 1 as const, projectId: crypto.randomUUID(), name, files: [],
  };
  const files = sources.filter(file => !isProjectFile(file.path));
  if (!files.length) throw new Error('A project needs at least one source file.');
  if (files.some(file => !file.path.startsWith(prefix) || !validProjectPath(file.path.slice(prefix.length))) || !uniqueSourcePaths(files.map(file => file.path))) {
    throw new Error('Project sources need unique relative paths inside the project directory.');
  }
  const next: ProjectManifest = { ...project, name, files: files.map(file => file.path.slice(prefix.length)).toSorted(),
    ...(project.entrypoints ? { entrypoints: project.entrypoints.filter(path => files.some(file => file.path === prefix + path)) } : {}) };
  const text = previous && JSON.stringify(project) === JSON.stringify(next) ? previous.text : JSON.stringify(next, null, 2) + '\n';
  parseProject(text);
  return [...files, { path: prefix + projectFile, text }];
}

export function projectArchive(name: string, sources: readonly ProjectSource[]): Uint8Array<ArrayBuffer> {
  const files = projectSources(name, sources);
  readProject(files);
  if (files.reduce((size, file) => size + strToU8(file.text).byteLength, 0) > maximumBytes) throw new Error('Project sources exceed 8 MB.');
  const prefix = projectRoot(files);
  const archive = Uint8Array.from(zipSync(Object.fromEntries(files.map(file => [file.path.slice(prefix.length), strToU8(file.text)]))));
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
  return sources;
}
