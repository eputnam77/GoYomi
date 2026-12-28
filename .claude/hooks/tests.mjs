// Shared by the hooks in this folder: which tests cover a file, and running them.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rel = f => path.relative(root, f).split(path.sep).join('/');
const allTests = () => readdirSync(path.join(root, 'test')).filter(f => f.endsWith('.test.js')).map(f => `test/${f}`);

// Everything a file imports, directly or not: project files, and whether any needs node_modules.
function imports(file, seen = { files: new Set(), packages: false }) {
  if (seen.files.has(rel(file)) || !existsSync(file)) return seen;
  seen.files.add(rel(file));
  for (const [, from] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"\n]+)['"]/g)) {
    if (from.startsWith('.')) imports(path.resolve(path.dirname(file), from), seen);
    else if (!from.startsWith('node:')) seen.packages = true;
  }
  return seen;
}

// The test files that cover an edited file (a path from the repo root).
export function testsFor(file) {
  // These tests read or run files instead of importing them.
  const reads = {
    'test/build.test.js': /^(src\/.*\.js|tools\/build(-guard)?\.js|index\.html|style\.css)$/,
    'test/page.test.js': /^(src\/[^/]+\.js|index\.html)$/,
    'test/katago.test.js': /^test\/fixtures\//,
  };
  return allTests().filter(t => (reads[t] && reads[t].test(file)) || imports(path.join(root, t)).files.has(file));
}

// Runs test files (default: all). Returns null if they pass, else what went wrong.
export function failures(tests = allTests(), limitMs = 20000) {
  // Tests that import npm packages can't run until `npm ci` has.
  if (!existsSync(path.join(root, 'node_modules'))) tests = tests.filter(t => !imports(path.join(root, t)).packages);
  if (!tests.length) return null;
  // The limit is here because node's --test-timeout can't end a test stuck in a loop.
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...tests],
    { cwd: root, encoding: 'utf8', timeout: limitMs, killSignal: 'SIGKILL', maxBuffer: 1 << 26 });
  if (run.status === 0) return null;
  // Without passing tests, blank lines, Node's own stack frames and byte dumps.
  const lines = ((run.stdout || '') + (run.stderr || '')).split('\n')
    .filter(l => l.trim() && !/^\s*✔|^\s+at .*(node:|<anonymous>)|^\s*[\d\s,]+$|Buffer\(/.test(l));
  // The summary of failures first; what was logged before it can hold the cause (a failed build's does).
  const at = lines.findIndex(l => l.includes('failing tests:'));
  const output = at < 0 ? lines.join('\n').slice(0, 4000)
    : `${lines.slice(at).join('\n').slice(0, 2500)}\nLogged before that:\n${lines.slice(0, at).join('\n').slice(0, 1500)}`;
  if (run.error && run.error.code === 'ETIMEDOUT') {
    return `The tests were stopped after ${limitMs / 1000} seconds: they hung (an endless loop?) or the machine is very slow.\nRun one file at a time to find which: ${tests.join(', ')}\n${output}`;
  }
  return run.error ? `The tests couldn't run: ${run.error.message}` : output;
}
