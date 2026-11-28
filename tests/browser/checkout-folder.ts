import type { Page } from '@playwright/test';
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';

/** The test bridge must be reselected after reload; its OPFS backing handle is not the checkout. */
export async function forgetCheckoutHandle(page: Page) {
  await page.evaluate(() => new Promise<void>((accept, reject) => {
    const request = indexedDB.deleteDatabase('foundry-destinations');
    request.addEventListener('success', () => accept());
    request.addEventListener('error', () => reject(request.error));
  }));
}

interface Operation { kind: 'list' | 'read' | 'write' | 'file' | 'directory' | 'remove'; path: string; create?: boolean; bytes?: number[] }
interface Result { entries?: { name: string; kind: 'file' | 'directory' }[]; bytes?: number[]; error?: string }
declare global { interface Window { checkoutIO: (operation: Operation) => Promise<Result> } }

/** Native browser streams with a test-only disk bridge to an isolated Git checkout. */
export async function checkoutFolder(page: Page, checkout: string) {
  const root = resolve(checkout);
  await page.exposeFunction('checkoutIO', async (operation: Operation): Promise<Result> => {
    const path = resolve(root, operation.path);
    if (path !== root && !path.startsWith(root + sep)) throw new Error('Checkout operation escaped its root.');
    try {
      if (operation.kind === 'list') return { entries: (await readdir(path, { withFileTypes: true })).map(entry => ({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' })) };
      if (operation.kind === 'read') return { bytes: [...await readFile(path)] };
      if (operation.kind === 'write') await writeFile(path, Uint8Array.from(operation.bytes ?? []));
      if (operation.kind === 'remove') await rm(path, { recursive: false });
      if (operation.kind === 'directory') {
        if (operation.create) await mkdir(path, { recursive: true });
        if (!(await stat(path)).isDirectory()) return { error: 'TypeMismatchError' };
      }
      if (operation.kind === 'file') {
        if (operation.create) { const handle = await open(path, 'a'); await handle.close(); }
        if (!(await stat(path)).isFile()) return { error: 'TypeMismatchError' };
      }
      return {};
    } catch (failure) {
      if (failure instanceof Error && 'code' in failure && failure.code === 'ENOENT') return { error: 'NotFoundError' };
      throw failure;
    }
  });
  await page.addInitScript(rootName => {
    const call = window.checkoutIO;
    async function io(operation: Operation) {
      const result = await call(operation);
      if (result.error) throw new DOMException(result.error, result.error);
      return result;
    }
    async function directory(path: string, name: string): Promise<FileSystemDirectoryHandle> {
      const scratch = await (await navigator.storage.getDirectory()).getDirectoryHandle('git-streams', { create: true });
      const native = await scratch.getDirectoryHandle(name, { create: true });
      const entries = async function* (): AsyncGenerator<[string, FileSystemDirectoryHandle | FileSystemFileHandle]> {
        const handles = await Promise.all(((await io({ kind: 'list', path })).entries ?? []).map(async entry => {
          const handle = entry.kind === 'directory' ? await directory(path + entry.name + '/', entry.name) : await file(path + entry.name, entry.name);
          return { name: entry.name, handle };
        }));
        for (const entry of handles) yield [entry.name, entry.handle];
      };
      return Object.assign(native, {
        requestPermission: () => Promise.resolve('granted' as const),
        entries, [Symbol.asyncIterator]: entries,
        getFileHandle: async (child: string, options?: FileSystemGetFileOptions) => {
          await io({ kind: 'file', path: path + child, create: options?.create ?? false }); return file(path + child, child);
        },
        getDirectoryHandle: async (child: string, options?: FileSystemGetDirectoryOptions) => {
          await io({ kind: 'directory', path: path + child, create: options?.create ?? false }); return directory(path + child + '/', child);
        },
        removeEntry: async (child: string) => { await io({ kind: 'remove', path: path + child }); },
      });
    }
    async function file(path: string, name: string): Promise<FileSystemFileHandle> {
      const scratch = await (await navigator.storage.getDirectory()).getDirectoryHandle('git-files', { create: true });
      const native = await scratch.getFileHandle(encodeURIComponent(path), { create: true });
      const getFile = async () => new File([Uint8Array.from((await io({ kind: 'read', path })).bytes ?? [])], name);
      const createWritable = native.createWritable.bind(native);
      const nativeFile = native.getFile.bind(native);
      return Object.assign(native, { getFile, createWritable: async (options?: FileSystemCreateWritableOptions) => {
        const stream = await createWritable(options), close = stream.close.bind(stream);
        return Object.assign(stream, { close: async () => {
          await close(); await io({ kind: 'write', path, bytes: [...new Uint8Array(await (await nativeFile()).arrayBuffer())] });
        } });
      } });
    }
    window.showDirectoryPicker = async () => Object.assign(await directory('', rootName), { requestPermission: () => Promise.resolve('granted' as const) });
  }, basename(root));
}
