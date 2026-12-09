/* Browser capabilities stay outside the shared UI and domain engine. */
globalThis.FoundryPlatform = (() => {
  const liveHandles = new Map();
  let gridClipboard = false;
  let pasteHandler;
  let keyTipHandler;
  let accessKeyHandler;
  let listKeyHandler;
  let locationHandler;
  let altTap = false;
  // Compose's shared roles are native checkbox/radio roles. Pure selection lists
  // use the M3 web listbox/option contract without replacing their controls.
  const selectionLists = '[aria-label^="Select one: "], [aria-label^="Select one or more: "]';
  const observedSelectionRoots = new WeakSet();
  let updatingListSemantics = false;
  function updateListSemantics(root, nested = false) {
    if (!nested) {
      if (updatingListSemantics) return;
      updatingListSemantics = true;
    }
    try {
      if (!observedSelectionRoots.has(root)) {
        observedSelectionRoots.add(root);
        listSemanticsObserver.observe(root, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['role', 'aria-label', 'aria-checked', 'aria-selected'] });
      }
      for (const list of root.querySelectorAll('[data-foundry-selection-list]')) {
        if (list.matches(selectionLists)) continue;
        list.removeAttribute('data-foundry-selection-list');
        list.setAttribute('role', 'list');
        list.removeAttribute('aria-multiselectable');
        for (const item of list.querySelectorAll('[role="option"][data-foundry-original-role]')) {
          const role = item.getAttribute('data-foundry-original-role');
          item.setAttribute('role', role);
          if (role === 'checkbox') { item.setAttribute('aria-checked', item.getAttribute('aria-selected')); item.removeAttribute('aria-selected'); }
          item.removeAttribute('data-foundry-original-role');
        }
      }
      for (const list of root.querySelectorAll(selectionLists)) {
        if (!['list', 'listbox'].includes(list.getAttribute('role'))) continue;
        const multiple = list.getAttribute('aria-label').startsWith('Select one or more: ');
        list.setAttribute('data-foundry-selection-list', 'true');
        if (list.getAttribute('role') !== 'listbox') list.setAttribute('role', 'listbox');
        if (list.getAttribute('aria-multiselectable') !== String(multiple)) list.setAttribute('aria-multiselectable', String(multiple));
        for (const item of list.querySelectorAll('[role="radio"], [role="checkbox"], [role="option"]')) {
          if (item.closest(selectionLists) !== list) continue;
          const selected = item.getAttribute('aria-checked') ?? item.getAttribute('aria-selected') ?? 'false';
          if (item.getAttribute('role') !== 'option') item.setAttribute('data-foundry-original-role', item.getAttribute('role'));
          if (item.getAttribute('role') !== 'option') item.setAttribute('role', 'option');
          if (item.getAttribute('aria-selected') !== selected) item.setAttribute('aria-selected', selected);
          item.removeAttribute('aria-checked');
        }
      }
      // Compose renders its accessibility nodes inside open shadow roots.
      for (const host of root.querySelectorAll('*')) if (host.shadowRoot) updateListSemantics(host.shadowRoot, true);
    } finally {
      if (!nested) updatingListSemantics = false;
    }
  }
  const listSemanticsObserver = new MutationObserver(() => updateListSemantics(document));
  updateListSemantics(document);
  // Keep Alt activation stable while Compose transfers keyboard ownership
  // between the main window, menus and dialogs.
  addEventListener('keydown', event => {
    if (!keyTipHandler) return;
    if (event.key !== 'Alt') {
      altTap = false;
      if (!event.isComposing && ((!event.altKey && accessKeyHandler?.(event.key, event.ctrlKey || event.metaKey, event.shiftKey)) || listKeyHandler?.(event.key, true, event.ctrlKey || event.metaKey || event.altKey, event.shiftKey, event.repeat))) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
      return;
    }
    altTap = !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && !event.getModifierState('AltGraph');
    if (altTap) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  addEventListener('keyup', event => {
    if (event.key !== 'Alt') {
      if (!event.isComposing && listKeyHandler?.(event.key, false, event.ctrlKey || event.metaKey || event.altKey, event.shiftKey, false)) { event.preventDefault(); event.stopImmediatePropagation(); }
      return;
    }
    if (!keyTipHandler) return;
    if (altTap) { event.preventDefault(); event.stopImmediatePropagation(); altTap = false; keyTipHandler(); }
  }, true);
  addEventListener('blur', () => { altTap = false; listKeyHandler?.('', false, false, false, false); });
  addEventListener('pointerdown', () => { altTap = false; listKeyHandler?.('', false, false, false, false); }, true);
  addEventListener('popstate', () => { locationHandler?.(location.pathname); });
  addEventListener('paste', event => {
    if (!gridClipboard || !pasteHandler) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target?.isContentEditable
    ) return;
    const text = event.clipboardData?.getData('text/plain');
    if (text) { event.preventDefault(); pasteHandler(text); }
  });
  const text = async file => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  const database = () => new Promise((resolve, reject) => {
    const request = indexedDB.open('token-foundry-kmp', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('recovery'); request.result.createObjectStore('handles'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function get(store, key) {
    const db = await database();
    try { return await new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }); } finally { db.close(); }
  }
  async function put(store, key, value) {
    const db = await database();
    try { await new Promise((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).put(value, key);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    }); } finally { db.close(); }
  }
  async function handle(id) {
    const value = liveHandles.get(id) ?? await get('handles', id);
    if (!value) throw new Error('Choose the local folder again to reconnect it. Your draft is retained.');
    liveHandles.set(id, value);
    return value;
  }
  function safeParts(path) {
    const parts = path.split('/');
    if (!path || /[\\:\r\n]/.test(path) || parts.some(part => !part || part === '.' || part === '..')) throw new Error('Invalid source path: ' + path);
    return parts;
  }
  async function fileHandle(root, path, create = false) {
    const parts = safeParts(path); const name = parts.pop();
    for (const part of parts) root = await root.getDirectoryHandle(part, { create });
    return root.getFileHandle(name, { create });
  }
  async function readDirectory(root) {
    const files = []; let size = 0;
    async function walk(directory, prefix = '') {
      for await (const [name, entry] of directory.entries()) {
        if (entry.kind === 'directory') {
          if (!['.git', 'node_modules', 'dist', 'build', '.gradle', '.idea'].includes(name)) await walk(entry, prefix + name + '/');
        } else if (/\.(json|tokens)$/i.test(name)) {
          const file = await entry.getFile(); size += file.size;
          if (files.length >= 200 || size > 8 * 1024 * 1024) throw new Error('The folder exceeds 200 JSON files or 8 MiB. Choose a smaller project folder.');
          files.push({ path: prefix + name, text: await text(file) });
        }
      }
    }
    await walk(root); return files.sort((a, b) => a.path.localeCompare(b.path));
  }
  async function remember(root) {
    const id = crypto.randomUUID(); liveHandles.set(id, root);
    await put('handles', id, root); return id;
  }
  async function openFiles(folder) {
    if (folder && globalThis.showDirectoryPicker) {
      const root = await showDirectoryPicker();
      return { name: root.name, files: await readDirectory(root), destination: await remember(root) };
    }
    return new Promise((resolve, reject) => {
      const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
      input.accept = '.json,.tokens,.zip,.patch'; input.hidden = true;
      if (folder) input.webkitdirectory = true;
      document.body.append(input);
      input.oncancel = () => { input.remove(); document.querySelector('canvas')?.focus({ preventScroll: true }); resolve(null); };
      input.onchange = async () => {
        try {
          const picked = [...input.files];
          if (!picked.length) return resolve(null);
          if (picked.length === 1 && picked[0].name.endsWith('.zip')) {
            if (picked[0].size > 32 * 1024 * 1024) throw new Error('This archive is too large.');
            return resolve({ name: picked[0].name.replace(/\.zip$/, ''), files: [], archive: [...new Uint8Array(await picked[0].arrayBuffer())] });
          }
          if (picked.length > 200 || picked.reduce((sum, file) => sum + file.size, 0) > 8 * 1024 * 1024) throw new Error('This project exceeds 200 files or 8 MiB.');
          const prefix = folder ? picked[0].webkitRelativePath.split('/')[0] + '/' : '';
          const files = await Promise.all(picked.filter(file => !folder || !/(^|\/)(\.git|node_modules|dist|build)\//.test(file.webkitRelativePath)).map(async file => ({ path: (file.webkitRelativePath || file.name).slice(prefix.length), text: await text(file) })));
          resolve({ name: prefix.slice(0, -1) || picked[0].name.replace(/\.[^.]+$/, ''), files });
        } catch (error) { reject(error); }
        finally { input.remove(); document.querySelector('canvas')?.focus({ preventScroll: true }); }
      };
      input.click();
    });
  }
  async function saveFiles(a) {
    const root = await handle(a.destination);
    if (root.requestPermission && await root.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Folder write permission is required. Your draft is retained.');
    const expected = new Map(a.expected.map(file => [file.path, file.text]));
    const paths = [...new Set([...expected.keys(), ...a.changes.map(file => file.path)])];
    const latest = [];
    for (const path of paths) {
      try { latest.push({ path, text: await text(await (await fileHandle(root, path)).getFile()) }); }
      catch (error) { if (error.name !== 'NotFoundError') throw error; }
    }
    const observed = new Map(latest.map(file => [file.path, file.text]));
    if (paths.some(path => expected.get(path) !== observed.get(path))) {
      const error = new Error('Files changed on disk. Review the latest files before saving.'); error.latest = latest; throw error;
    }
    for (const change of a.changes) {
      if (change.after === null) {
        const parts = safeParts(change.path); const name = parts.pop(); let directory = root;
        for (const part of parts) directory = await directory.getDirectoryHandle(part);
        await directory.removeEntry(name);
      } else {
        const writable = await (await fileHandle(root, change.path, true)).createWritable();
        try { await writable.write(change.after); await writable.close(); }
        catch (error) { await writable.abort().catch(() => {}); throw error; }
      }
    }
    return null;
  }
  async function saveRecovery(a) {
    const db = await database();
    try { return await new Promise((resolve, reject) => {
      const transaction = db.transaction('recovery', 'readwrite');
      const store = transaction.objectStore('recovery'); const read = store.get('app');
      let next; let conflict = false;
      read.onsuccess = () => {
        const current = read.result ?? { revision: 0, payload: '' };
        if (current.revision !== a.expectedRevision) { conflict = true; transaction.abort(); return; }
        next = { revision: current.revision + 1, payload: a.payload }; store.put(next, 'app');
      };
      transaction.oncomplete = () => resolve(next);
      transaction.onabort = () => reject(new Error(conflict ? 'RECOVERY_CONFLICT' : 'Local recovery could not be saved. Download your draft.'));
      transaction.onerror = () => reject(transaction.error);
    }); } finally { db.close(); }
  }
  async function call(request) {
    const { operation, args: a = {} } = JSON.parse(request);
    try {
      let value = null;
      switch (operation) {
        case 'launchInput': {
          const url = new URL(location.href); const fragment = new URLSearchParams(url.hash.slice(1));
          const workspace = url.searchParams.get('workspace');
          value = { workspace, ...(fragment.has('pair') ? { pairing: url.hash } : {}) };
          if (fragment.has('proposal')) {
            if (url.hash.length > 8010) throw new Error('This proposal link exceeds 8,000 encoded characters. Import a proposal file instead.');
            value.proposal = fragment.get('proposal');
          }
          const nextParams = new URLSearchParams(url.searchParams);
          nextParams.delete('workspace');
          const nextSearch = nextParams.toString() ? '?' + nextParams.toString() : '';
          if (url.hash || nextSearch !== url.search) history.replaceState(null, '', url.pathname + nextSearch);
          break;
        }
        case 'open': value = await openFiles(a.folder); break;
        case 'readDestination': value = await readDirectory(await handle(a.destination)); break;
        case 'chooseDestination': value = globalThis.showDirectoryPicker ? await remember(await showDirectoryPicker({ mode: 'readwrite' })) : null; break;
        case 'saveFiles': value = await saveFiles(a); break;
        case 'download': {
          const blob = new Blob([Uint8Array.from(a.bytes)], { type: a.mediaType });
          const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = a.name; link.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000); break;
        }
        case 'readClipboard': value = await navigator.clipboard.readText(); break;
        case 'writeClipboard': await navigator.clipboard.writeText(a.text); break;
        case 'loadRecovery': value = await get('recovery', 'app') ?? { revision: 0, payload: '' }; break;
        case 'saveRecovery': value = await saveRecovery(a); break;
        case 'request': {
          const response = await fetch((a.base || location.origin).replace(/\/$/, '') + a.path, {
            method: a.method, credentials: 'same-origin', redirect: 'manual', signal: AbortSignal.timeout(30000),
            headers: { Accept: 'application/json', ...(a.body != null ? { 'Content-Type': 'application/json' } : {}), ...(a.bearer ? { Authorization: 'Bearer ' + a.bearer } : {}) },
            ...(a.body != null ? { body: a.body } : {}),
          });
          value = { status: response.type === 'opaqueredirect' ? 401 : response.status, body: await response.text() }; break;
        }
        case 'signIn': {
          value = await new Promise((resolve, reject) => {
            const popup = open((a.base || location.origin).replace(/\/$/, '') + '/git/sign-in', 'foundry-sign-in', 'popup,width=700,height=800');
            if (!popup) return reject(new Error('Allow the GitHub sign-in popup, then try again.'));
            const channel = new BroadcastChannel('token-foundry-github');
            const finish = () => { clearInterval(poll); clearTimeout(timeout); channel.close(); cancelAuth = () => {}; resolve(null); };
            cancelAuth = () => { popup.close(); finish(); };
            channel.onmessage = finish;
            const poll = setInterval(() => { if (popup.closed) finish(); }, 500);
            const timeout = setTimeout(() => { finish(); }, 120000);
          }); break;
        }
        default: throw new Error('Unknown browser operation: ' + operation);
      }
      return JSON.stringify({ ok: true, value });
    } catch (error) {
      if (error.name === 'AbortError' && operation === 'open') return JSON.stringify({ ok: true, value: null });
      return JSON.stringify({ ok: false, message: error.message, latest: error.latest });
    }
  }
  let cancelAuth = () => {};
  return {
    cancelSignIn: () => cancelAuth(),
    call,
    state: null,
    currentLocation: () => location.pathname,
    navigateLocation: (path, replace) => {
      const target = path + (location.search || '');
      if (target === location.pathname + location.search) return;
      if (replace) history.replaceState(null, '', target);
      else history.pushState(null, '', target);
    },
    bindLocationChanges: handler => { locationHandler = handler; },
    bindKeyTips: (handler, key) => { keyTipHandler = handler; accessKeyHandler = key; },
    bindListKeys: handler => { listKeyHandler = handler; },
    bindPaste: handler => { pasteHandler = handler; },
    gridClipboard: active => { gridClipboard = active; },
  };
})();
