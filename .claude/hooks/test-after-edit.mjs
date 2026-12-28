// PostToolUse hook: after Claude edits a file, runs the tests that cover it.
// Exit code 2 hands the failures back to Claude.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root, testsFor, failures } from './tests.mjs';

const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
if (!input || !input.file_path) process.exit(0);
const file = path.relative(root, path.resolve(root, input.file_path)).split(path.sep).join('/');
const tests = testsFor(file);
const problem = tests.length ? failures(tests) : null;
if (problem) {
  console.error(`Tests failed after editing ${file} (${tests.join(', ')}):\n${problem}`);
  process.exitCode = 2;
}
