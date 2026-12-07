import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../../', import.meta.url);
const assets = new URL('../app/build/dist/wasmJs/productionExecutable/', import.meta.url);
await access(new URL('index.html', assets)).catch(() => { throw new Error('Build the web app first: cd kmp && ./gradlew :app:wasmJsBrowserDistribution'); });
const port = process.env.FOUNDRY_KMP_PORT || '8081';
const child = spawn(process.execPath, [fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', root)), 'dev',
  '--config', fileURLToPath(new URL('wrangler.public.jsonc', root)), '--assets', fileURLToPath(assets),
  '--ip', 'localhost', '--port', port, '--var', 'EDITOR_ORIGIN:http://localhost:' + port,
  '--persist-to', fileURLToPath(new URL('../.wrangler', import.meta.url)), '--show-interactive-dev-session=false'],
{ cwd: fileURLToPath(root), stdio: 'inherit' });
child.once('error', error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
child.once('exit', code => { process.exitCode = code ?? 1; });
