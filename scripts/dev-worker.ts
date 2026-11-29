import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';

function occupied(host: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port: 5173 });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', (failure: NodeJS.ErrnoException) => {
      socket.destroy();
      if (['ECONNREFUSED', 'EAFNOSUPPORT', 'EADDRNOTAVAIL', 'ENETUNREACH'].includes(failure.code ?? '')) resolve(false);
      else reject(failure);
    });
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error('Could not check whether port 5173 is already in use.')); });
  });
}

if ((await Promise.all(['127.0.0.1', '::1'].map(occupied))).some(Boolean)) {
  throw new Error('Port 5173 is already in use. Stop the existing server before starting Foundry at http://localhost:5173.');
}
await import('./build-web.ts');
const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', 'wrangler.public.jsonc',
  '--ip', 'localhost', '--port', '5173', '--var', 'EDITOR_ORIGIN:http://localhost:5173'], { stdio: 'inherit' });
await new Promise<void>((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => { process.exitCode = code ?? 1; resolve(); });
});
