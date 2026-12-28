import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let required = false;
let range;
const paths = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--require') required = true;
  else if (args[i] === '--range') range = args[++i] ?? '';
  else if (args[i].startsWith('-')) {
    console.error('invalid private scan arguments');
    process.exit(1);
  } else paths.push(args[i]);
}
if (
  range !== undefined &&
  (paths.length || !/^[A-Za-z0-9_./-]+\.\.[A-Za-z0-9_./-]+$/.test(range) || range.startsWith('-'))
) {
  console.error('invalid private scan arguments');
  process.exit(1);
}
const denylistPath = process.env.PRIVATE_DENYLIST || '.planning/private-denylist.txt';
let text;
try {
  text = readFileSync(denylistPath, 'utf8');
} catch (error) {
  if (error.code === 'ENOENT') {
    console.error(
      required
        ? 'private denylist required: failing closed'
        : 'private denylist not present (local-only gate skipped)',
    );
    process.exit(required ? 1 : 0);
  }
  console.error('private denylist unreadable: failing closed');
  process.exit(1);
}
const hashes = text
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));
if (!hashes.length || hashes.some((hash) => !/^[a-f0-9]{64}$/.test(hash))) {
  console.error('private denylist unreadable: failing closed');
  process.exit(1);
}
const denylist = new Set(hashes);
let found = false;
function scan(line, location) {
  for (const token of line.split(/[^A-Za-z0-9_-]+/)) {
    if (token && denylist.has(createHash('sha256').update(token).digest('hex'))) {
      console.error(`${location} rule=private-id`);
      found = true;
      break;
    }
  }
}
try {
  if (range !== undefined) {
    const patch = execFileSync(
      'git',
      [
        '-c',
        'core.quotePath=true',
        'log',
        '--format=commit:%H',
        '--no-ext-diff',
        '--no-color',
        '--no-renames',
        '--diff-merges=first-parent',
        '-p',
        range,
        '--',
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    let commit;
    let inHunk = false;
    for (const line of patch.split('\n')) {
      if (/^commit:[a-f0-9]{40,64}$/.test(line)) {
        commit = line;
        inHunk = false;
      } else if (line.startsWith('diff --git ')) inHunk = false;
      else if (line.startsWith('@@ ')) inHunk = true;
      else if (inHunk && line.startsWith('+')) scan(line.slice(1), commit);
    }
  } else {
    const files = paths.length
      ? paths
      : execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const [index, line] of content.split(/\r?\n/).entries())
        scan(line, `${file}:${index + 1}`);
    }
  }
} catch {
  console.error('private scan unavailable: failing closed');
  process.exit(1);
}
if (found) process.exitCode = 1;
