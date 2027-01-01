import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const publicDir = path.join(root, 'public');
const distDir = path.join(root, 'dist');

fs.rmSync(distDir, { recursive: true, force: true });
fs.cpSync(publicDir, distDir, { recursive: true });

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('Build failed: dist/index.html missing');
}

const files = fs.readdirSync(distDir).sort();
console.log(`Built static frontend -> dist/ (${files.join(', ')})`);
