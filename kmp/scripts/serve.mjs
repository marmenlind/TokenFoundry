import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const outputs = [
  resolve(root, 'app/build/dist/wasmJs/productionExecutable'),
  resolve(root, 'app/build/kotlin-webpack/wasmJs/developmentExecutable'),
  resolve(root, 'app/build/processedResources/wasmJs/main'),
  resolve(root, 'app/src/wasmJsMain/resources'),
];
const port = Number(process.env.FOUNDRY_KMP_PORT || 8081);
const mime = { '.js': 'application/javascript', '.mjs': 'application/javascript', '.html': 'text/html; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname.startsWith('/git/') || url.pathname.startsWith('/figma/')) {
    const backend = process.env.FOUNDRY_BACKEND || 'http://localhost:5173';
    try {
      const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await new Promise((resolveBody, reject) => {
        const buffers = []; request.on('data', chunk => buffers.push(chunk)); request.on('end', () => resolveBody(Buffer.concat(buffers))); request.on('error', reject);
      });
      const headers = { ...request.headers, host: new URL(backend).host };
      if (headers.origin) headers.origin = backend;
      const upstream = await fetch(backend + request.url, { method: request.method, headers, body, redirect: 'manual' });
      response.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([key]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(key))));
      response.end(Buffer.from(await upstream.arrayBuffer()));
    } catch { response.writeHead(502, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ message: 'Start the existing Worker with npm run dev:worker, or configure a backend.' })); }
    return;
  }
  const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname).slice(1);
  for (const directory of outputs) {
    const path = resolve(directory, relative);
    if (!path.startsWith(directory + sep)) continue;
    try { const data = await readFile(path); response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); response.end(data); return; } catch { /* Try the resource directory. */ }
  }
  if (!extname(url.pathname) && !url.pathname.startsWith('/composeResources/')) {
    for (const directory of outputs) {
      try { const data = await readFile(resolve(directory, 'index.html')); response.writeHead(200, { 'Content-Type': mime['.html'], 'Cache-Control': 'no-store' }); response.end(data); return; } catch { /* Try the next directory. */ }
    }
  }
  response.writeHead(404); response.end('Not found');
}).listen(port, '127.0.0.1', () => process.stdout.write(`TokenFoundry KMP: http://127.0.0.1:${port}\n`));
