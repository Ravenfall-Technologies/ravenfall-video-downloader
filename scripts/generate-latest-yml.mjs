import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const exeName = 'Ravenfall-Video-Downloader-Setup.exe';
const exePath = path.join(rootDir, 'release', exeName);

if (!fs.existsSync(exePath)) {
  throw new Error(`Installer not found at ${exePath}`);
}

const stat = fs.statSync(exePath);
const hash = crypto.createHash('sha512');
const stream = fs.createReadStream(exePath);

stream.on('data', (chunk) => hash.update(chunk));
stream.on('end', () => {
  const sha512 = hash.digest('base64');
  const yml = [
    `version: ${pkg.version}`,
    'files:',
    `  - url: ${exeName}`,
    `    sha512: ${sha512}`,
    `    size: ${stat.size}`,
    `path: ${exeName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    '',
  ].join('\n');

  const outPath = path.join(rootDir, 'release', 'latest.yml');
  fs.writeFileSync(outPath, yml, 'utf8');
  console.log(`Generated ${outPath} for v${pkg.version} (${stat.size} bytes)`);
});
stream.on('error', (err) => {
  console.error(err);
  process.exit(1);
});
