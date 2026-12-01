declare global {
  interface FileSystemHandle {
    queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
    requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  }
}

export async function handleAccess(handle: FileSystemHandle, request = false) {
  const state = await handle.queryPermission?.({ mode: 'readwrite' }) ?? (request && handle.requestPermission ? await handle.requestPermission({ mode: 'readwrite' }) : 'granted');
  return state === 'granted' ? state : request && handle.requestPermission ? handle.requestPermission({ mode: 'readwrite' }) : state;
}

interface Destinations { folder?: FileSystemDirectoryHandle }
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('foundry-destinations', 1);
    request.addEventListener('upgradeneeded', () => { request.result.createObjectStore('locations'); });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error ?? new Error('Saved destinations are unavailable.')));
  });
}
export async function savedDestinations(id: string): Promise<Destinations> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const read = db.transaction('locations').objectStore('locations').get(id);
      read.addEventListener('success', () => {
        const value: unknown = read.result;
        if (!value || typeof value !== 'object') { resolve({}); return; }
        resolve('folder' in value && typeof FileSystemDirectoryHandle !== 'undefined' && value.folder instanceof FileSystemDirectoryHandle ? { folder: value.folder } : {});
      });
      read.addEventListener('error', () => reject(read.error ?? new Error('Saved destinations are unavailable.')));
    });
  } finally { db.close(); }
}
export async function rememberDestination(id: string, kind: keyof Destinations, handle: FileSystemDirectoryHandle) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('locations', 'readwrite'), store = transaction.objectStore('locations'), read = store.get(id);
      read.addEventListener('success', () => {
        const previous: unknown = read.result;
        try { store.put({ ...(previous && typeof previous === 'object' ? previous : {}), [kind]: handle }, id); }
        catch (failure) { transaction.abort(); reject(failure); }
      });
      transaction.addEventListener('complete', () => resolve());
      transaction.addEventListener('error', () => reject(transaction.error ?? new Error('The destination could not be remembered.')));
      transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('The destination could not be remembered.')));
    });
  } finally { db.close(); }
}

export async function disconnectFolder(id: string) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('locations', 'readwrite');
      transaction.objectStore('locations').delete(id);
      transaction.addEventListener('complete', () => resolve());
      transaction.addEventListener('error', () => reject(transaction.error ?? new Error('The folder connection could not be removed.')));
      transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('The folder connection could not be removed.')));
    });
  } finally { db.close(); }
}
