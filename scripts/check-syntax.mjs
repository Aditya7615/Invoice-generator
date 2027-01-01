import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const dirs = ['api', 'lib', 'public', 'scripts', 'tests'];

function collect(dir) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const p = path.join(full, entry.name);
    if (entry.isDirectory()) out.push(...collect(path.relative(root, p)));
    else if (/\.(js|mjs)$/.test(entry.name)) out.push(p);
  }
  return out;
}

const files = dirs.flatMap(collect);
let failed = 0;

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const res = spawnSync(process.execPath, ['--input-type=module', '--check'], {
    input: source,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    failed += 1;
    console.error(`Syntax error in ${path.relative(root, file)}:\n${res.stderr}`);
  }
}

if (failed) {
  console.error(`${failed} file(s) failed syntax check.`);
  process.exit(1);
}
console.log(`Syntax check passed for ${files.length} JavaScript modules.`);
