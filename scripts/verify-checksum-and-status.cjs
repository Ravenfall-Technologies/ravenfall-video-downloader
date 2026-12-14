const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const tempRoot = path.join(os.tmpdir(), `ravenfall-chk-test-${Date.now()}`);
fs.mkdirSync(tempRoot, { recursive: true });

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getVersion: () => '1.0.0',
        getPath: () => tempRoot,
        setLoginItemSettings: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
      Notification: { isSupported: () => false },
      shell: { showItemInFolder: () => {} },
    };
  }
  return originalLoad.apply(this, arguments);
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function assertThrows(fn, msg) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`EXPECTED THROW: ${msg}`);
}

async function main() {
  const { parseSha256Checksum } = require('../dist-electron/main/services/checksumParser.js');
  const { logger } = require('../dist-electron/main/services/logger.js');
  const { databaseService } = require('../dist-electron/main/services/database.js');
  const { settingsService } = require('../dist-electron/main/services/settingsService.js');
  const { dependencyManager } = require('../dist-electron/main/services/dependencyManager.js');
  const { dependencyUpdateManager } = require('../dist-electron/main/services/dependencyUpdateManager.js');
  const { appUpdaterService } = require('../dist-electron/main/services/appUpdater.js');

  // 1. Actual Deno v2.9.9 PowerShell Get-FileHash Format-List response
  const actualDenoRaw =
    '\r\nAlgorithm : SHA256\r\nHash      : EFDEB5D780FABA02B4AF2DDDAAAE6B360C188F97F0E43774DF56E0240B7AEADE\r\nPath      : C:\\a\\deno\\deno\\target\\release\\deno-x86_64-pc-windows-msvc.zip\r\n\r\n';
  const parsedDeno = parseSha256Checksum(actualDenoRaw, 'deno-x86_64-pc-windows-msvc.zip');
  assert(
    parsedDeno === 'efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade',
    'Must parse actual Deno PowerShell Format-List checksum and normalize to lowercase',
  );

  // 2. Multi-entry PowerShell, GNU, and BSD checksums
  const multiPs = [
    'Algorithm : SHA256\r\nHash      : ' + 'a'.repeat(64) + '\r\nPath      : /home/runner/deno-aarch64-unknown-linux-gnu.zip',
    'Algorithm : SHA256\r\nHash      : ' + 'b'.repeat(64) + '\r\nPath      : C:\\a\\deno\\deno-x86_64-pc-windows-msvc.zip',
  ].join('\r\n\r\n');
  assert(parseSha256Checksum(multiPs, 'deno-x86_64-pc-windows-msvc.zip') === 'b'.repeat(64), 'Multi-entry PowerShell match');

  const gnuMulti = `${'c'.repeat(64)}  yt-dlp_linux\n${'d'.repeat(64)} *yt-dlp.exe\n`;
  assert(parseSha256Checksum(gnuMulti, 'yt-dlp.exe') === 'd'.repeat(64), 'GNU binary checksum match');

  const bsdMulti = `SHA256 (other.zip) = ${'1'.repeat(64)}\nSHA256 (deno-x86_64-pc-windows-msvc.zip) = ${'2'.repeat(64)}\n`;
  assert(parseSha256Checksum(bsdMulti, 'deno-x86_64-pc-windows-msvc.zip') === '2'.repeat(64), 'BSD checksum match');

  const bareHex = `  ${'E'.repeat(64)}  \r\n`;
  assert(parseSha256Checksum(bareHex, 'ffmpeg-release-essentials.zip') === 'e'.repeat(64), 'Bare hex match');

  // 3. Rejections: empty, wrong algorithm, missing filename, ambiguous, malformed
  assertThrows(() => parseSha256Checksum('   ', 'deno.zip'), 'Empty checksum');
  assertThrows(
    () => parseSha256Checksum(`Algorithm : MD5\nHash : ${'a'.repeat(32)}\nPath : deno.zip`, 'deno.zip'),
    'Non-SHA256 algorithm',
  );
  assertThrows(
    () => parseSha256Checksum(actualDenoRaw, 'deno-aarch64-apple-darwin.zip'),
    'Wrong architecture filename must be rejected',
  );
  assertThrows(
    () => parseSha256Checksum(`${'a'.repeat(64)}\n${'b'.repeat(64)}`, 'deno.zip'),
    'Ambiguous bare hashes must be rejected',
  );
  assertThrows(
    () => parseSha256Checksum('not-a-valid-checksum', 'deno.zip'),
    'Malformed line must be rejected',
  );
  console.log('1. Checksum parser unit tests (PowerShell, GNU, BSD, bare, rejections): OK');

  // 4. App Updater Status Logic
  logger.init(tempRoot, true);
  await databaseService.init(tempRoot);
  settingsService.init();
  await dependencyManager.checkAll(true);

  appUpdaterService.init(() => {}, () => {});
  assert(appUpdaterService.getState().status === 'not_configured', 'Initial status without feed must be not_configured');
  const checkedNoFeed = await appUpdaterService.checkForUpdates();
  assert(checkedNoFeed.status === 'not_configured', 'Status after check without feed must remain not_configured');

  settingsService.update({ appUpdateFeedUrl: 'https://updates.example.com/win' });
  assert(appUpdaterService.getState().status === 'not_checked', 'With valid HTTPS feed URL, status before check must be not_checked');
  settingsService.update({ appUpdateFeedUrl: '' });
  assert(appUpdaterService.getState().status === 'not_configured', 'Clearing feed URL must revert status to not_configured');
  console.log('2. Application update status logic (not_configured vs not_checked): OK');

  // 5. Live official dependency update checks (yt-dlp, FFmpeg gyan.dev, Deno GitHub)
  dependencyUpdateManager.init(() => {}, () => {});
  const depInfos = await dependencyUpdateManager.checkForUpdates(true);
  for (const info of depInfos) {
    console.log(
      `   [${info.id}] current=${info.currentVersion} | available=${info.availableVersion} | status=${info.status} | err=${info.errorMessage}`,
    );
    assert(info.status !== 'failed' && !info.errorMessage, `${info.id} live update check must succeed without error`);
    assert(Boolean(info.availableVersion), `${info.id} must discover availableVersion`);
  }
  console.log('3. Live official update checks (yt-dlp, FFmpeg, Deno): OK');

  databaseService.close();
  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log('ALL CHECKSUM & STATUS REGRESSION TESTS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
