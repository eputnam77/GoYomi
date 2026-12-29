// Stop hook: when Claude finishes, runs the whole suite if the code differs from
// the last time this ran, however it was changed (shell commands skip the edit
// hook). A failure sends Claude back once; after that it only tells the user.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root, failures } from './tests.mjs';

const input = JSON.parse(readFileSync(0, 'utf8'));

const hash = createHash('sha256');
hash.update(String(existsSync(path.join(root, 'node_modules')))); // more tests run once it's there
const files = ['src', 'test', 'tools'].flatMap(dir => readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)));
for (const f of [...files.sort(), path.join(root, 'index.html'), path.join(root, 'style.css')]) hash.update(f).update(readFileSync(f));
const state = hash.digest('hex');

// Kept outside the repo; one per checkout.
const record = path.join(tmpdir(), `goyomi-tested-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`);
if (existsSync(record) && readFileSync(record, 'utf8') === state) process.exit(0);
const problem = failures(undefined, 60000);
writeFileSync(record, state);
if (problem && input.stop_hook_active) {
  console.log(JSON.stringify({ systemMessage: 'StoneFirst Go: npm test still fails.' }));
} else if (problem) {
  console.error(`The full test suite fails. Fix it if your changes caused it; otherwise tell the user.\n${problem}`);
  process.exitCode = 2;
}
