import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import { dependencyManager } from './services/dependencyManager';
import { settingsService } from './services/settingsService';
import { databaseService } from './services/database';
import { analyseUrl, startDownloadProcess } from './services/downloadEngine';
import type { DownloadJob } from '../shared/types';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`E2E ASSERTION FAILED: ${message}`);
  }
}

export async function runE2ESelfTest(): Promise<void> {
  const testDir = path.join(app.getPath('temp'), `ravenfall-e2e-${Date.now()}`);
  fs.mkdirSync(testDir, { recursive: true });
  console.log(`[E2E] Running in temp dir: ${testDir}`);

  try {
    // 1. Dependency detection
    const deps = await dependencyManager.checkAll(true);
    console.log('[E2E] Dependency check:', JSON.stringify(deps.dependencies.map((d) => ({ id: d.id, status: d.status, version: d.version }))));
    assert(deps.allReady, 'All 4 bundled dependencies must be ready');

    // 2. Settings persistence
    const originalSettings = settingsService.get();
    settingsService.update({ maxConcurrentDownloads: 3 });
    assert(settingsService.get().maxConcurrentDownloads === 3, 'Settings update must persist');
    settingsService.update({ maxConcurrentDownloads: originalSettings.maxConcurrentDownloads });

    // 3. URL Analysis (also exercises Deno JS runtime if needed by extractor)
    const testUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
    console.log(`[E2E] Analysing URL: ${testUrl}`);
    const info = await analyseUrl(testUrl);
    console.log(`[E2E] Analysed: "${info.title}" (${info.extractorKey}), resolutions: ${info.availableResolutions.join(',')}`);
    assert(info.title.length > 0, 'Media title must be non-empty');
    assert(info.formats.length > 0, 'Formats must be populated');

    // 4. Best-quality video download + FFmpeg merge + FFprobe verification
    console.log('[E2E] Testing best-quality video download (MP4)...');
    const videoJob: DownloadJob = {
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
        outputDir: testDir,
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
    const videoPath = await new Promise<string>((resolve, reject) => {
      startDownloadProcess(videoJob, {
        onUpdate: (patch) => {
          if (typeof patch.progressPercent === 'number' && patch.progressPercent > 0) {
            sawProgress = true;
          }
        },
        onComplete: (finalPath) => {
          if (!finalPath) reject(new Error('No final path returned for video'));
          else resolve(finalPath);
        },
        onFail: (msg, detail) => reject(new Error(`${msg}: ${detail}`)),
        onCancelled: () => reject(new Error('Unexpected cancellation')),
      });
    });

    assert(sawProgress, 'Real-time progress updates must be emitted');
    assert(fs.existsSync(videoPath), `Downloaded video must exist at ${videoPath}`);
    const ffprobePath = dependencyManager.getPaths().ffprobePath;
    const probeOut = execFileSync(
      ffprobePath,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', videoPath],
      { encoding: 'utf8', windowsHide: true },
    );
    const probeJson = JSON.parse(probeOut) as { streams?: Array<{ codec_type?: string }> };
    const streamTypes = (probeJson.streams ?? []).map((s) => s.codec_type);
    console.log(`[E2E] FFprobe streams for video: ${streamTypes.join(', ')}`);
    assert(streamTypes.includes('video') && streamTypes.includes('audio'), 'Merged MP4 must contain both video and audio streams');

    // 5. Audio extraction (MP3) + FFprobe verification
    console.log('[E2E] Testing audio extraction (MP3)...');
    const audioJob: DownloadJob = {
      ...videoJob,
      id: 'e2e-audio',
      request: {
        ...videoJob.request,
        downloadType: 'audio',
        audioFormat: 'mp3',
        audioQuality: '192',
      },
    };
    const audioPath = await new Promise<string>((resolve, reject) => {
      startDownloadProcess(audioJob, {
        onUpdate: () => {},
        onComplete: (finalPath) => {
          if (!finalPath) reject(new Error('No final path returned for audio'));
          else resolve(finalPath);
        },
        onFail: (msg, detail) => reject(new Error(`${msg}: ${detail}`)),
        onCancelled: () => reject(new Error('Unexpected cancellation')),
      });
    });
    assert(fs.existsSync(audioPath), `Extracted audio must exist at ${audioPath}`);
    assert(audioPath.toLowerCase().endsWith('.mp3'), 'Audio file must have .mp3 extension');
    const audioProbeOut = execFileSync(
      ffprobePath,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', audioPath],
      { encoding: 'utf8', windowsHide: true },
    );
    const audioProbeJson = JSON.parse(audioProbeOut) as { streams?: Array<{ codec_type?: string }> };
    assert(
      (audioProbeJson.streams ?? []).some((s) => s.codec_type === 'audio'),
      'Extracted MP3 must contain an audio stream',
    );
    console.log('[E2E] Audio extraction verified with FFprobe.');

    // 6. Cancellation test
    console.log('[E2E] Testing download cancellation...');
    const cancelJob: DownloadJob = {
      ...videoJob,
      id: 'e2e-cancel',
      request: {
        ...videoJob.request,
        outputDir: path.join(testDir, 'cancel-sub'),
      },
    };
    await new Promise<void>((resolve, reject) => {
      const handle = startDownloadProcess(cancelJob, {
        onUpdate: () => {},
        onComplete: () => reject(new Error('Cancelled job should not complete')),
        onFail: () => reject(new Error('Cancelled job should not fail')),
        onCancelled: () => resolve(),
      });
      setTimeout(() => handle.cancel(), 400);
    });
    console.log('[E2E] Cancellation verified.');

    // 7. History persistence test
    databaseService.addHistoryItem({
      id: 'e2e-history-1',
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
    const history = databaseService.listHistory();
    assert(history.some((h) => h.id === 'e2e-history-1'), 'History item must persist in SQLite');
    databaseService.removeHistoryItem('e2e-history-1');
    console.log('[E2E] SQLite history persistence verified.');

    console.log('[E2E] ALL CHECKS PASSED SUCCESSFULLY.');
    const reportPath = path.join(app.getPath('userData'), 'e2e-report.txt');
    fs.writeFileSync(
      reportPath,
      [
        `E2E PASSED at ${new Date().toISOString()}`,
        `Dependencies: ${deps.dependencies.map((d) => `${d.id}=${d.version}`).join(' | ')}`,
        `Video Title: ${info.title} (${info.extractorKey})`,
        `Video Streams: ${streamTypes.join(', ')}`,
        `Audio File: ${path.basename(audioPath)}`,
        `Cancellation: Verified`,
        `SQLite History & Settings: Verified`,
      ].join('\n'),
      'utf8',
    );
  } finally {
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}
