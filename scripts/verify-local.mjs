import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { finished } from 'node:stream/promises';

// Run from the user's terminal: real HTTP/WebSocket tests need local listening
// sockets. No emulated network, skipped tests or changes to the normal save.
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/local-verification');
const major = Number(process.versions.node.split('.')[0]);
if (major < 22 || (major === 22 && Number(process.versions.node.split('.')[1]) < 12)) {
  console.error('請使用 Node.js 22.12 以上執行本機驗證。');
  process.exit(1);
}
await mkdir(output, { recursive: true });
const startedAt = new Date().toISOString();
const summary = { startedAt, node: process.version, results: [], preview: null };
const saveSummary = () => writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
await saveSummary();
let child;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (child) child.kill(signal); else process.exit(0); });

async function run(label, args, env = {}) {
  console.log(`\n${label}…`);
  const log = createWriteStream(path.join(output, `${label}.log`));
  const start = Date.now();
  child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['inherit', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { process.stdout.write(data); log.write(data); });
  child.stderr.on('data', data => { process.stderr.write(data); log.write(data); });
  const result = await new Promise(resolve => {
    child.once('error', error => { console.error(error); log.write(String(error)); resolve({ code: 1, signal: null }); });
    child.once('close', (code, signal) => resolve({ code: code ?? 1, signal }));
  });
  child = undefined;
  log.end(); await finished(log);
  summary.results.push({ step: label, ...result, durationMs: Date.now() - start });
  await saveSummary();
  return result.code;
}

const tests = (await readdir(path.join(root, 'tests'))).filter(name => name.endsWith('.test.ts')).sort().map(name => `tests/${name}`);
if (await run('tests', ['--import', 'tsx', '--test', '--test-reporter=tap', ...tests])) {
  console.error(`測試未全數通過；結果已保存到 ${output}，請交由我檢查。`);
  process.exit(1);
}
for (const [label, args] of [
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['client-build', ['node_modules/vite/bin/vite.js', 'build']],
]) if (await run(label, args)) process.exit(1);

summary.preview = { url: 'http://127.0.0.1:8790', saves: 'memory-only', status: 'starting' };
await saveSummary();
console.log('\n測試與建置通過。接著開啟隔離驗證海域，請保留此終端機視窗。\n網址：http://127.0.0.1:8790\nCtrl+C 可停止；不使用原本的遊戲存檔。');
const code = await run('preview', ['--import', 'tsx', 'server/index.ts'], { HOST: '127.0.0.1', PORT: '8790', FISH_PROFILE_DIRECTORY: '' });
summary.preview.status = 'stopped'; await saveSummary();
process.exitCode = code;
