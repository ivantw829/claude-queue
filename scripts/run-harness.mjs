#!/usr/bin/env node
// 用無頭 Chrome 跑 test/harness/index.html 的所有情境，分成幾組平行執行。
//   node scripts/run-harness.mjs            # 6 組
//   node scripts/run-harness.mjs --groups=2
// 找不到 Chrome 時用 CHROME=/path/to/chrome 指定。有任何情境失敗、缺漏或逾時就以 1 結束。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.find((a) => a.startsWith('--groups='));
const groups = arg ? Number(arg.split('=')[1]) : 6;
if (!Number.isInteger(groups) || groups < 1 || groups > 8) {
  console.error('--groups must be 1 to 8');
  process.exit(1);
}
const TIMEOUT_MS = Math.max(3, Math.ceil(12 / groups)) * 60 * 1000;
const chrome = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].find((p) => p && fs.existsSync(p));
if (!chrome) {
  console.error('Chrome not found. Set CHROME=/path/to/chrome');
  process.exit(1);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const reports = new Map();
let finish;
const finished = new Promise((r) => (finish = r));

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && pathname === '/__results') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      res.end('ok');
      const r = JSON.parse(body);
      reports.set(r.group, r);
      if (reports.size === groups) finish('done');
    });
    return;
  }
  const file = path.join(root, decodeURIComponent(pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': `${TYPES[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const started = Date.now();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-harness-'));
// 每組一個 Chrome 和自己的設定檔，IndexedDB 與焦點互不影響
const children = Array.from({ length: groups }, (_, g) => {
  const child = spawn(
    chrome,
    [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      `--user-data-dir=${path.join(tmp, String(g))}`, '--remote-debugging-port=0',
      `http://127.0.0.1:${server.address().port}/test/harness/index.html?groups=${groups}&group=${g}&report=1`
    ],
    { stdio: 'ignore' }
  );
  child.on('error', (e) => finish(`Chrome failed to start: ${e.message}`));
  child.on('exit', () => !reports.has(g) && finish(`Chrome for group ${g} exited early`));
  return child;
});
const timer = setTimeout(() => finish('timed out'), TIMEOUT_MS);
const outcome = await finished;
clearTimeout(timer);

await Promise.all(
  children.map((c) => new Promise((r) => (c.exitCode !== null || c.signalCode ? r() : (c.once('exit', r), c.kill()))))
);
server.close();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

let failed = 0;
let ran = 0;
for (const { results } of [...reports.values()].sort((a, b) => a.group - b.group)) {
  for (const [name, r] of Object.entries(results)) {
    ran++;
    if (!r.pass) failed++;
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${name}${r.pass ? '' : '  ' + JSON.stringify(r)}`);
  }
}
const total = reports.size ? [...reports.values()][0].total : 0;
console.log(`\n${ran - failed}/${total} passed in ${Math.round((Date.now() - started) / 1000)}s (${groups} groups)`);
if (outcome !== 'done') console.error(`Incomplete: ${outcome}`);
process.exit(outcome === 'done' && failed === 0 && total > 0 && ran === total ? 0 : 1);
