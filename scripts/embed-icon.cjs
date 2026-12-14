const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findRcedit() {
  const localPkg = path.resolve(__dirname, '../node_modules/rcedit/bin/rcedit-x64.exe');
  if (fs.existsSync(localPkg)) return localPkg;

  const cacheDir = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const candidate = path.join(cacheDir, entry.name, 'rcedit-x64.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconPath = path.resolve(__dirname, '../build/icon.ico');
  const rceditPath = findRcedit();

  if (!rceditPath) {
    throw new Error('Could not locate rcedit-x64.exe to embed official Ravenfall icon.');
  }
  if (!fs.existsSync(exePath)) {
    throw new Error(`Packaged executable not found at ${exePath}`);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`Official icon not found at ${iconPath}`);
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      execFileSync(
        rceditPath,
        [
          exePath,
          '--set-icon',
          iconPath,
          '--set-version-string',
          'ProductName',
          'Ravenfall Video Downloader',
          '--set-version-string',
          'CompanyName',
          'Ravenfall Technologies',
          '--set-version-string',
          'FileDescription',
          'Ravenfall Video Downloader',
        ],
        { stdio: 'inherit', windowsHide: true },
      );
      console.log(`Embedded official Ravenfall icon into ${exePath}`);
      break;
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
};
