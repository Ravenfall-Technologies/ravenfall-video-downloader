const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');

const tempRoot = path.join(os.tmpdir(), `ravenfall-e2e-${Date.now()}`);
const tempUserData = path.join(tempRoot, 'userData');
const tempDownloads = path.join(tempRoot, 'downloads');
fs.mkdirSync(tempUserData, { recursive: true });
fs.mkdirSync(tempDownloads, { recursive: true });

// Provide minimal electron mock for ELECTRON_RUN_AS_NODE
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
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function probeWithRetry(ffprobePath, filePath) {
  for (let i = 0; i < 3; i++) {
    try {
      return JSON.parse(
        execFileSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', filePath], {
          encoding: 'utf8',
        }),
      );
    } catch (err) {
      if (i === 2) throw err;
    }
  }
}

async function main() {
  const { logger } = require('../dist-electron/main/services/logger.js');
  const { databaseService } = require('../dist-electron/main/services/database.js');
  const { settingsService } = require('../dist-electron/main/services/settingsService.js');
  const { dependencyManager } = require('../dist-electron/main/services/dependencyManager.js');
  const { analyseUrl, startDownloadProcess } = require('../dist-electron/main/services/downloadEngine.js');

  logger.init(tempUserData, true);
  await databaseService.init(tempUserData);
  settingsService.init();

  // 1. Dependency detection
  const deps = await dependencyManager.checkAll(true);
  console.log('1. Dependencies:', deps.dependencies.map((d) => `${d.id}: ${d.status} (${d.version})`).join(' | '));
  assert(deps.allReady, 'All 4 bundled dependencies must be ready');

  // 2. Settings persistence
  settingsService.update({ maxConcurrentDownloads: 4, downloadDir: tempDownloads });
  assert(settingsService.get().maxConcurrentDownloads === 4, 'Settings update must persist');
  console.log('2. Settings persistence: OK');

  // 3. URL Analysis
  const testUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
  console.log(`3. Analysing URL: ${testUrl}`);
  const info = await analyseUrl(testUrl);
  console.log(`   Title: "${info.title}" | Site: ${info.extractorKey} | Resolutions: ${info.availableResolutions.join(', ')}`);
  assert(info.title.length > 0 && info.formats.length > 0, 'Analysis must return title and formats');

  // 4. Best-quality Video Download + FFmpeg Merge + FFprobe
  console.log('4. Downloading best-quality video (MP4)...');
  const videoJob = {
    id: 'e2e-video',
    request: {
      url: testUrl,
      title: info.title,
      thumbnail: info.thumbnail,
      extractorKey: info.extractorKey,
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

  let sawProgress = false;
  const videoPath = await new Promise((resolve, reject) => {
    startDownloadProcess(videoJob, {
      onUpdate: (patch) => {
        if (typeof patch.progressPercent === 'number' && patch.progressPercent > 0) sawProgress = true;
      },
      onComplete: (finalPath) => (finalPath ? resolve(finalPath) : reject(new Error('Missing video path'))),
      onFail: (msg, detail) => reject(new Error(`${msg} (${detail})`)),
      onCancelled: () => reject(new Error('Unexpected cancel')),
    });
  });

  assert(sawProgress, 'Progress updates must fire');
  assert(fs.existsSync(videoPath), `Video file must exist: ${videoPath}`);
  const ffprobePath = dependencyManager.getPaths().ffprobePath;
  const videoProbe = probeWithRetry(ffprobePath, videoPath);
  const videoStreams = (videoProbe.streams || []).map((s) => `${s.codec_type}:${s.codec_name}`);
  console.log(`   Video verified: ${path.basename(videoPath)} (${fs.statSync(videoPath).size} bytes) | Streams: ${videoStreams.join(', ')}`);
  assert(videoStreams.some((s) => s.startsWith('video:')) && videoStreams.some((s) => s.startsWith('audio:')), 'Merged MP4 must have video + audio');

  // 5. Audio Extraction (MP3) + FFprobe
  console.log('5. Extracting audio (MP3)...');
  const audioJob = {
    ...videoJob,
    id: 'e2e-audio',
    request: { ...videoJob.request, downloadType: 'audio', audioFormat: 'mp3', audioQuality: '192' },
  };
  const audioPath = await new Promise((resolve, reject) => {
    startDownloadProcess(audioJob, {
      onUpdate: () => {},
      onComplete: (finalPath) => (finalPath ? resolve(finalPath) : reject(new Error('Missing audio path'))),
      onFail: (msg, detail) => reject(new Error(`${msg} (${detail})`)),
      onCancelled: () => reject(new Error('Unexpected cancel')),
    });
  });
  assert(fs.existsSync(audioPath) && audioPath.toLowerCase().endsWith('.mp3'), 'MP3 must exist');
  const audioProbe = probeWithRetry(ffprobePath, audioPath);
  const audioStreams = (audioProbe.streams || []).map((s) => `${s.codec_type}:${s.codec_name}`);
  console.log(`   Audio verified: ${path.basename(audioPath)} (${fs.statSync(audioPath).size} bytes) | Streams: ${audioStreams.join(', ')}`);
  assert(audioStreams.some((s) => s.startsWith('audio:')), 'Extracted MP3 must have audio stream');

  // 6. Cancellation test
  console.log('6. Testing download cancellation...');
  await new Promise((resolve, reject) => {
    const cancelJob = {
      ...videoJob,
      id: 'e2e-cancel',
      request: { ...videoJob.request, outputDir: path.join(tempDownloads, 'cancel') },
    };
    const handle = startDownloadProcess(cancelJob, {
      onUpdate: () => {},
      onComplete: () => reject(new Error('Cancelled job should not complete')),
      onFail: () => reject(new Error('Cancelled job should not fail')),
      onCancelled: () => resolve(),
    });
    setTimeout(() => handle.cancel(), 400);
  });
  console.log('   Cancellation: OK');

  // 7. SQLite History persistence
  databaseService.addHistoryItem({
    id: 'e2e-hist',
    title: info.title,
    url: testUrl,
    thumbnail: info.thumbnail,
    extractorKey: info.extractorKey,
    downloadDate: new Date().toISOString(),
    fileLocation: videoPath,
    fileSize: fs.statSync(videoPath).size,
    downloadType: 'video',
    selectedQuality: 'Best MP4',
    status: 'completed',
    errorMessage: null,
  });
  const hist = databaseService.listHistory();
  assert(hist.some((h) => h.id === 'e2e-hist'), 'History item must persist');
  databaseService.close();
  console.log('7. SQLite History persistence: OK');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log('ALL E2E CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err);
  try {
    const logPath = path.join(tempUserData, 'logs', 'ravenfall.log');
    if (fs.existsSync(logPath)) {
      console.error('--- RAVENFALL LOG ---');
      console.error(fs.readFileSync(logPath, 'utf8'));
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {}
  process.exit(1);
});
