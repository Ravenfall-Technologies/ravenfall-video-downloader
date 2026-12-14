const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');

const tempRoot = path.join(os.tmpdir(), `ravenfall-upd-test-${Date.now()}`);
const tempUserData = path.join(tempRoot, 'userData');
const tempDownloads = path.join(tempRoot, 'downloads');
const tempServe = path.join(tempRoot, 'serve');
fs.mkdirSync(tempUserData, { recursive: true });
fs.mkdirSync(tempDownloads, { recursive: true });
fs.mkdirSync(tempServe, { recursive: true });

// Generate ephemeral Ed25519 keypair for local signed manifest testing
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
process.env.RAVENFALL_ALLOW_LOCAL_HTTP_UPDATES = '1';
process.env.RAVENFALL_TEST_MANIFEST_PUBKEY = pubPem;

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getVersion: () => '1.0.0',
        getPath: (name) => {
          if (name === 'userData') return tempUserData;
          if (name === 'videos' || name === 'downloads') return tempDownloads;
          if (name === 'temp') return os.tmpdir();
          return tempRoot;
        },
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
  if (!cond) throw new Error(`UPDATE TEST ASSERTION FAILED: ${msg}`);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeZip(sourceFiles, destZip) {
  const stage = path.join(tempRoot, `zip-stage-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(stage, { recursive: true });
  for (const src of sourceFiles) {
    fs.copyFileSync(src, path.join(stage, path.basename(src)));
  }
  for (let i = 0; i < 3; i++) {
    try {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Compress-Archive -Path '${stage}\\*' -DestinationPath '${destZip}' -Force`,
        ],
        { windowsHide: true },
      );
      break;
    } catch (err) {
      if (i === 2) throw err;
    }
  }
  fs.rmSync(stage, { recursive: true, force: true });
}

async function main() {
  const { logger } = require('../dist-electron/main/services/logger.js');
  const { databaseService } = require('../dist-electron/main/services/database.js');
  const { settingsService } = require('../dist-electron/main/services/settingsService.js');
  const { dependencyManager } = require('../dist-electron/main/services/dependencyManager.js');
  const { dependencyUpdateManager } = require('../dist-electron/main/services/dependencyUpdateManager.js');
  const { canonicalizeManifestBody, verifySignedManifest } = require('../dist-electron/main/services/manifestVerifier.js');
  const { startDownloadProcess } = require('../dist-electron/main/services/downloadEngine.js');

  logger.init(tempUserData, true);
  await databaseService.init(tempUserData);
  settingsService.init();
  await dependencyManager.checkAll(true);

  const bundled = dependencyManager.getBundledPaths();
  const ytDlpServe = path.join(tempServe, 'yt-dlp.exe');
  fs.copyFileSync(bundled.ytDlpPath, ytDlpServe);

  const ffmpegZipServe = path.join(tempServe, 'ffmpeg-suite.zip');
  makeZip(
    [bundled.ffmpegPath, bundled.ffprobePath, path.resolve('resources/licenses/FFMPEG-LICENSE.txt')],
    ffmpegZipServe,
  );

  const denoZipServe = path.join(tempServe, 'deno.zip');
  makeZip([bundled.denoPath], denoZipServe);

  let currentManifest = null;

  const server = http.createServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(currentManifest));
      return;
    }
    const fileMap = {
      '/yt-dlp.exe': ytDlpServe,
      '/ffmpeg-suite.zip': ffmpegZipServe,
      '/deno.zip': denoZipServe,
    };
    const filePath = fileMap[req.url];
    if (filePath && fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      res.writeHead(200, { 'Content-Length': stat.size });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    function buildSignedManifest(overrideSha) {
      const body = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        publisher: 'Ravenfall Technologies (Test)',
        components: [
          {
            id: 'yt-dlp',
            version: '2099.01.01',
            downloadUrl: `${baseUrl}/yt-dlp.exe`,
            sha256: overrideSha || sha256File(ytDlpServe),
            archiveType: 'exe',
            releaseNotes: 'Test yt-dlp update',
          },
          {
            id: 'ffmpeg-suite',
            version: '99.1.0',
            downloadUrl: `${baseUrl}/ffmpeg-suite.zip`,
            sha256: sha256File(ffmpegZipServe),
            archiveType: 'zip',
            releaseNotes: 'Test FFmpeg + FFprobe update',
          },
          {
            id: 'deno',
            version: '9.9.9',
            downloadUrl: `${baseUrl}/deno.zip`,
            sha256: sha256File(denoZipServe),
            archiveType: 'zip',
            releaseNotes: 'Test Deno update',
          },
        ],
      };
      const canonical = canonicalizeManifestBody(body);
      const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64');
      return { ...body, signature };
    }

    // 1. Test tampered manifest rejection
    const validManifest = buildSignedManifest();
    assert(verifySignedManifest(validManifest) === true, 'Valid signed manifest must verify');
    const tamperedManifest = { ...validManifest, publisher: 'EvilCorp' };
    assert(verifySignedManifest(tamperedManifest) === false, 'Tampered manifest must be rejected');
    console.log('1. Ed25519 signed manifest & tamper rejection: OK');

    // 2. Test SHA-256 mismatch rejection
    currentManifest = buildSignedManifest('0'.repeat(64));
    settingsService.update({ dependencyManifestUrl: `${baseUrl}/manifest.json` });
    dependencyUpdateManager.init(() => {}, () => {});
    await dependencyUpdateManager.checkForUpdates(true);
    const badOk = await dependencyUpdateManager.updateComponent('yt-dlp');
    assert(badOk === false, 'Mismatched SHA-256 update must fail');
    assert(
      dependencyManager.getPaths().ytDlpPath === bundled.ytDlpPath,
      'Bundled yt-dlp must remain active after failed SHA-256 check',
    );
    console.log('2. SHA-256 mismatch rejection & safe fallback: OK');

    // 3. Test full update of all 3 components (yt-dlp, FFmpeg+FFprobe, Deno)
    currentManifest = buildSignedManifest();
    const discovered = await dependencyUpdateManager.checkForUpdates(true);
    assert(discovered.every((d) => d.status === 'update_available'), 'All 3 components should show update_available');
    const allOk = await dependencyUpdateManager.updateAll();
    assert(allOk === true, 'updateAll() must succeed for all 3 components');

    const activePaths = dependencyManager.getPaths();
    assert(activePaths.ytDlpPath.includes(tempUserData), 'Active yt-dlp must resolve to userData/dependencies');
    assert(activePaths.ffmpegDir.includes(tempUserData), 'Active FFmpeg dir must resolve to userData/dependencies');
    assert(activePaths.denoPath.includes(tempUserData), 'Active Deno must resolve to userData/dependencies');
    console.log('3. Atomic activation of yt-dlp, FFmpeg+FFprobe, & Deno in userData: OK');

    // 4. Perform a real video download using the updated binaries
    if (process.env.RAVENFALL_SKIP_YOUTUBE !== '1') {
      const dlJob = {
        id: 'upd-e2e-dl',
      request: {
        url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        title: 'Me at the zoo',
        thumbnail: null,
        extractorKey: 'Youtube',
        downloadType: 'video',
        videoQuality: 'best',
        audioQuality: '320',
        videoContainer: 'mp4',
        audioFormat: 'mp3',
        outputDir: tempDownloads,
      },
      status: 'downloading',
      progressPercent: 0,
      downloadedBytes: null,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds: null,
      stageLabel: 'Starting',
      filename: null,
      outputPath: null,
      errorMessage: null,
      errorDetail: null,
      warningCount: 0,
      retryCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: null,
    };

    const dlPath = await new Promise((resolve, reject) => {
      startDownloadProcess(dlJob, {
        onUpdate: () => {},
        onComplete: (p) => (p ? resolve(p) : reject(new Error('Missing output path'))),
        onFail: (m, d) => reject(new Error(`${m}: ${d}`)),
        onCancelled: () => reject(new Error('Unexpected cancel')),
      });
    });
      assert(fs.existsSync(dlPath), 'Downloaded video using updated binaries must exist');
      console.log(`4. Real YouTube download + FFmpeg merge using updated binaries: OK (${path.basename(dlPath)})`);
    } else {
      console.log('4. Skipped live YouTube download in CI (RAVENFALL_SKIP_YOUTUBE=1)');
    }

    // 5. Test Rollback
    const rolledBack = await dependencyUpdateManager.rollback('yt-dlp', false);
    assert(rolledBack === true, 'Rollback must succeed');
    assert(
      dependencyManager.getPaths().ytDlpPath === bundled.ytDlpPath,
      'Rollback must restore bundled yt-dlp path',
    );
    const history = databaseService.listUpdateHistory();
    assert(history.some((h) => h.rollbackStatus === 'succeeded'), 'Update history must record rollback');
    assert(history.some((h) => h.verificationStatus === 'sha256_mismatch'), 'Update history must record sha256_mismatch');
    console.log(`5. Rollback & SQLite update_history (${history.length} entries): OK`);

    console.log('ALL UPDATE MANAGER TESTS PASSED.');
  } finally {
    server.close();
    databaseService.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
