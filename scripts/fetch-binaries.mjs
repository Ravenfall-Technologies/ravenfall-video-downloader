import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const binariesDir = path.join(rootDir, 'resources', 'binaries');
const licensesDir = path.join(rootDir, 'resources', 'licenses');
const tempDir = path.join(rootDir, '.tmp-binaries');

const TARGETS = {
  ytDlp: {
    dir: path.join(binariesDir, 'yt-dlp'),
    exe: path.join(binariesDir, 'yt-dlp', 'yt-dlp.exe'),
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    sumsUrl: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
  },
  ffmpeg: {
    dir: path.join(binariesDir, 'ffmpeg'),
    ffmpegExe: path.join(binariesDir, 'ffmpeg', 'ffmpeg.exe'),
    ffprobeExe: path.join(binariesDir, 'ffmpeg', 'ffprobe.exe'),
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
  },
  deno: {
    dir: path.join(binariesDir, 'deno'),
    exe: path.join(binariesDir, 'deno', 'deno.exe'),
    url: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip',
  },
};

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

async function downloadFile(url, destPath) {
  console.log(`Downloading ${url} -> ${destPath}`);
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Ravenfall-Video-Downloader-Builder/1.0' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
}

async function fetchText(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Ravenfall-Video-Downloader-Builder/1.0' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
  }
  return await response.text();
}

function expandZip(zipPath, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  ensureDir(path.dirname(outDir));
  const escapedZip = zipPath.replace(/'/g, "''");
  const escapedOut = outDir.replace(/'/g, "''");
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escapedZip}', '${escapedOut}')`,
    ],
    { stdio: 'inherit' },
  );
}

function findFileRecursive(dir, filename) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
  }
  return null;
}

function getExeVersion(exePath, args) {
  try {
    const out = execFileSync(exePath, args, { encoding: 'utf8', timeout: 30000 }).trim();
    return out.split(/\r?\n/)[0]?.trim() || 'unknown';
  } catch (err) {
    return `error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function main() {
  ensureDir(binariesDir);
  ensureDir(licensesDir);
  ensureDir(TARGETS.ytDlp.dir);
  ensureDir(TARGETS.ffmpeg.dir);
  ensureDir(TARGETS.deno.dir);
  ensureDir(tempDir);

  try {
    // 1. yt-dlp.exe
    if (!fs.existsSync(TARGETS.ytDlp.exe)) {
      await downloadFile(TARGETS.ytDlp.url, TARGETS.ytDlp.exe);
      try {
        const sumsText = await fetchText(TARGETS.ytDlp.sumsUrl);
        const line = sumsText.split(/\r?\n/).find((l) => l.trim().endsWith(' yt-dlp.exe'));
        if (line) {
          const expected = line.trim().split(/\s+/)[0].toLowerCase();
          const actual = sha256File(TARGETS.ytDlp.exe).toLowerCase();
          if (expected !== actual) {
            throw new Error(`yt-dlp.exe SHA-256 mismatch! expected=${expected} actual=${actual}`);
          }
          console.log(`Verified yt-dlp.exe SHA-256: ${actual}`);
        }
      } catch (err) {
        console.warn('Warning: Could not verify yt-dlp SHA2-256SUMS:', err instanceof Error ? err.message : err);
      }
    } else {
      console.log('yt-dlp.exe already present, skipping download.');
    }

    // 2. ffmpeg.exe & ffprobe.exe
    if (!fs.existsSync(TARGETS.ffmpeg.ffmpegExe) || !fs.existsSync(TARGETS.ffmpeg.ffprobeExe)) {
      const ffmpegZip = path.join(tempDir, 'ffmpeg.zip');
      const ffmpegExtract = path.join(tempDir, 'ffmpeg-extract');
      await downloadFile(TARGETS.ffmpeg.url, ffmpegZip);
      expandZip(ffmpegZip, ffmpegExtract);

      const foundFfmpeg = findFileRecursive(ffmpegExtract, 'ffmpeg.exe');
      const foundFfprobe = findFileRecursive(ffmpegExtract, 'ffprobe.exe');
      const foundLicense = findFileRecursive(ffmpegExtract, 'LICENSE.txt');

      if (!foundFfmpeg || !foundFfprobe) {
        const missing = [!foundFfmpeg && 'ffmpeg.exe', !foundFfprobe && 'ffprobe.exe'].filter(Boolean).join(', ');
        throw new Error(`Incomplete FFmpeg extraction: missing ${missing} in ${ffmpegExtract}`);
      }
      fs.copyFileSync(foundFfmpeg, TARGETS.ffmpeg.ffmpegExe);
      fs.copyFileSync(foundFfprobe, TARGETS.ffmpeg.ffprobeExe);
      if (foundLicense) {
        fs.copyFileSync(foundLicense, path.join(licensesDir, 'FFMPEG-LICENSE.txt'));
      }
      console.log('Installed ffmpeg.exe and ffprobe.exe.');
    } else {
      console.log('ffmpeg.exe and ffprobe.exe already present, skipping download.');
    }

    // 3. deno.exe
    if (!fs.existsSync(TARGETS.deno.exe)) {
      const denoZip = path.join(tempDir, 'deno.zip');
      const denoExtract = path.join(tempDir, 'deno-extract');
      await downloadFile(TARGETS.deno.url, denoZip);
      expandZip(denoZip, denoExtract);

      const foundDeno = findFileRecursive(denoExtract, 'deno.exe');
      if (!foundDeno) {
        throw new Error('Could not locate deno.exe in extracted archive.');
      }
      fs.copyFileSync(foundDeno, TARGETS.deno.exe);
      console.log('Installed deno.exe.');
    } else {
      console.log('deno.exe already present, skipping download.');
    }

    // Write license notices
    fs.writeFileSync(
      path.join(licensesDir, 'THIRD-PARTY-LICENSES.txt'),
      [
        'RAVENFALL VIDEO DOWNLOADER - THIRD-PARTY SOFTWARE NOTICES',
        '=========================================================',
        '',
        '1. yt-dlp',
        '   License: The Unlicense (Public Domain)',
        '   Source: https://github.com/yt-dlp/yt-dlp',
        '',
        '2. FFmpeg & FFprobe (win64-gpl build)',
        '   License: GNU General Public License v3.0 (GPLv3)',
        '   Source & Build Scripts: https://github.com/BtbN/FFmpeg-Builds',
        '   Upstream FFmpeg Source: https://ffmpeg.org/download.html',
        '   See FFMPEG-LICENSE.txt in this directory for the full GPL license text.',
        '',
        '3. Deno',
        '   License: MIT License',
        '   Source: https://github.com/denoland/deno',
        '',
      ].join('\r\n'),
      'utf8',
    );

    // Record manifest with versions and SHA-256 hashes
    const manifest = {
      generatedAt: new Date().toISOString(),
      platform: 'win32-x64',
      binaries: {
        ytDlp: {
          relativePath: 'yt-dlp/yt-dlp.exe',
          version: getExeVersion(TARGETS.ytDlp.exe, ['--version']),
          sha256: sha256File(TARGETS.ytDlp.exe),
          sizeBytes: fs.statSync(TARGETS.ytDlp.exe).size,
        },
        ffmpeg: {
          relativePath: 'ffmpeg/ffmpeg.exe',
          version: getExeVersion(TARGETS.ffmpeg.ffmpegExe, ['-version']),
          sha256: sha256File(TARGETS.ffmpeg.ffmpegExe),
          sizeBytes: fs.statSync(TARGETS.ffmpeg.ffmpegExe).size,
        },
        ffprobe: {
          relativePath: 'ffmpeg/ffprobe.exe',
          version: getExeVersion(TARGETS.ffmpeg.ffprobeExe, ['-version']),
          sha256: sha256File(TARGETS.ffmpeg.ffprobeExe),
          sizeBytes: fs.statSync(TARGETS.ffmpeg.ffprobeExe).size,
        },
        deno: {
          relativePath: 'deno/deno.exe',
          version: getExeVersion(TARGETS.deno.exe, ['--version']),
          sha256: sha256File(TARGETS.deno.exe),
          sizeBytes: fs.statSync(TARGETS.deno.exe).size,
        },
      },
    };

    fs.writeFileSync(path.join(binariesDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    console.log('Generated resources/binaries/manifest.json:');
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Failed to fetch binaries:', err);
  process.exit(1);
});
