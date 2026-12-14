import crypto from 'node:crypto';
import { BrowserWindow, Notification, shell } from 'electron';
import type { DownloadJob, DownloadRequest, HistoryItem } from '../../shared/types';
import { IPC_CHANNELS } from '../../shared/ipc';
import { databaseService } from './database';
import { dependencyManager } from './dependencyManager';
import { settingsService } from './settingsService';
import { startDownloadProcess, type RunningProcessHandle } from './downloadEngine';
import { logger } from './logger';

class QueueManager {
  private jobs: DownloadJob[] = [];
  private activeHandles = new Map<string, RunningProcessHandle>();

  init(): void {
    const saved = databaseService.listQueueJobs();
    this.jobs = saved.map((job) => {
      // Any job that was mid-flight when the app closed is reset to queued so it can resume
      if (
        job.status === 'analysing' ||
        job.status === 'downloading' ||
        job.status === 'merging' ||
        job.status === 'converting'
      ) {
        return {
          ...job,
          status: 'queued',
          stageLabel: 'Queued (resumed after restart)',
          speedBytesPerSec: null,
          etaSeconds: null,
          updatedAt: new Date().toISOString(),
        };
      }
      return job;
    });

    for (const job of this.jobs) {
      databaseService.upsertQueueJob(job);
    }

    logger.info('Queue', `Restored ${this.jobs.length} queue items from SQLite`);
    this.processNext();
  }

  list(): DownloadJob[] {
    return this.jobs.map((j) => ({ ...j }));
  }

  async add(request: DownloadRequest): Promise<DownloadJob> {
    const deps = await dependencyManager.checkAll();
    if (!deps.allReady) {
      throw new Error('Cannot start download: one or more bundled dependencies are missing or invalid.');
    }

    const now = new Date().toISOString();
    const job: DownloadJob = {
      id: crypto.randomUUID(),
      request,
      status: 'queued',
      progressPercent: 0,
      downloadedBytes: null,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds: null,
      stageLabel: 'Queued',
      filename: null,
      outputPath: null,
      errorMessage: null,
      errorDetail: null,
      warningCount: 0,
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    this.jobs.unshift(job);
    databaseService.upsertQueueJob(job);
    this.emitUpdate();
    this.processNext();
    return { ...job };
  }

  async addBatch(requests: DownloadRequest[]): Promise<DownloadJob[]> {
    const deps = await dependencyManager.checkAll();
    if (!deps.allReady) {
      throw new Error('Cannot start downloads: one or more bundled dependencies are missing or invalid.');
    }

    const created: DownloadJob[] = [];
    const now = new Date().toISOString();

    for (const request of requests) {
      const job: DownloadJob = {
        id: crypto.randomUUID(),
        request,
        status: 'queued',
        progressPercent: 0,
        downloadedBytes: null,
        totalBytes: null,
        speedBytesPerSec: null,
        etaSeconds: null,
        stageLabel: 'Queued',
        filename: null,
        outputPath: null,
        errorMessage: null,
        errorDetail: null,
        warningCount: 0,
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };
      this.jobs.unshift(job);
      databaseService.upsertQueueJob(job);
      created.push({ ...job });
    }

    this.emitUpdate();
    this.processNext();
    return created;
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return false;

    const handle = this.activeHandles.get(jobId);
    if (handle) {
      handle.cancel();
      return true;
    }

    if (job.status === 'queued') {
      this.updateJob(jobId, {
        status: 'cancelled',
        stageLabel: 'Cancelled',
        speedBytesPerSec: null,
        etaSeconds: null,
      });
      this.recordHistory(jobId);
      return true;
    }

    return false;
  }

  remove(jobId: string): boolean {
    if (this.activeHandles.has(jobId)) {
      this.cancel(jobId);
    }
    const idx = this.jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return false;
    this.jobs.splice(idx, 1);
    databaseService.removeQueueJob(jobId);
    this.emitUpdate();
    return true;
  }

  retry(jobId: string): DownloadJob | null {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    if (this.activeHandles.has(jobId)) return null;

    this.updateJob(jobId, {
      status: 'queued',
      progressPercent: 0,
      speedBytesPerSec: null,
      etaSeconds: null,
      stageLabel: 'Queued for retry',
      errorMessage: null,
      errorDetail: null,
      retryCount: job.retryCount + 1,
    });

    this.processNext();
    return { ...job };
  }

  clearCompleted(): number {
    const before = this.jobs.length;
    const toKeep: DownloadJob[] = [];
    for (const job of this.jobs) {
      if (job.status === 'completed' || job.status === 'cancelled') {
        databaseService.removeQueueJob(job.id);
      } else {
        toKeep.push(job);
      }
    }
    this.jobs = toKeep;
    this.emitUpdate();
    return before - toKeep.length;
  }

  shutdownAll(): void {
    for (const [jobId, handle] of this.activeHandles.entries()) {
      logger.info('Queue', `Terminating active job ${jobId} on application shutdown`);
      handle.cancel();
    }
    this.activeHandles.clear();
  }

  hasActiveDownloads(): boolean {
    return this.activeHandles.size > 0;
  }

  private idleListeners: Array<() => void> = [];

  onIdle(cb: () => void): () => void {
    this.idleListeners.push(cb);
    return () => {
      this.idleListeners = this.idleListeners.filter((fn) => fn !== cb);
    };
  }

  private processNext(): void {
    const settings = settingsService.get();
    const limit = settings.maxConcurrentDownloads;

    while (this.activeHandles.size < limit) {
      // Pick oldest queued job
      const next = [...this.jobs].reverse().find((j) => j.status === 'queued');
      if (!next) break;
      this.startJob(next);
    }

    if (this.activeHandles.size === 0) {
      for (const listener of [...this.idleListeners]) {
        try {
          listener();
        } catch {
          // Ignore listener errors
        }
      }
    }
  }

  private startJob(job: DownloadJob): void {
    this.updateJob(job.id, {
      status: 'downloading',
      stageLabel: 'Starting download...',
    });

    const handle = startDownloadProcess(job, {
      onUpdate: (patch) => {
        this.updateJob(job.id, patch);
      },
      onComplete: (finalPath, fileSize) => {
        this.activeHandles.delete(job.id);
        const now = new Date().toISOString();
        this.updateJob(job.id, {
          status: 'completed',
          progressPercent: 100,
          speedBytesPerSec: null,
          etaSeconds: 0,
          stageLabel: 'Completed',
          outputPath: finalPath ?? job.outputPath,
          totalBytes: fileSize ?? job.totalBytes,
          completedAt: now,
        });
        this.recordHistory(job.id);
        this.notifyCompletion(job.id);
        this.processNext();
      },
      onFail: (userMessage, detail) => {
        this.activeHandles.delete(job.id);
        this.updateJob(job.id, {
          status: 'failed',
          speedBytesPerSec: null,
          etaSeconds: null,
          stageLabel: 'Failed',
          errorMessage: userMessage,
          errorDetail: detail,
        });
        this.recordHistory(job.id);
        this.processNext();
      },
      onCancelled: () => {
        this.activeHandles.delete(job.id);
        this.updateJob(job.id, {
          status: 'cancelled',
          speedBytesPerSec: null,
          etaSeconds: null,
          stageLabel: 'Cancelled',
        });
        this.recordHistory(job.id);
        this.processNext();
      },
    });

    this.activeHandles.set(job.id, handle);
  }

  private updateJob(jobId: string, patch: Partial<DownloadJob>): void {
    const idx = this.jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return;
    const current = this.jobs[idx]!;
    const updated: DownloadJob = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.jobs[idx] = updated;
    databaseService.upsertQueueJob(updated);
    this.emitUpdate();
  }

  private recordHistory(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;
    if (job.status !== 'completed' && job.status !== 'failed' && job.status !== 'cancelled') {
      return;
    }

    const req = job.request;
    const selectedQuality =
      req.downloadType === 'audio'
        ? `${req.audioFormat.toUpperCase()} (${req.audioQuality})`
        : `${req.videoQuality === 'best' ? 'Best' : `${req.videoQuality}p`} ${req.videoContainer.toUpperCase()}`;

    const item: HistoryItem = {
      id: job.id,
      title: job.filename || req.title,
      url: req.url,
      thumbnail: req.thumbnail,
      extractorKey: req.extractorKey,
      downloadDate: job.completedAt ?? job.updatedAt,
      fileLocation: job.outputPath ?? req.outputDir,
      fileSize: job.totalBytes,
      downloadType: req.downloadType,
      selectedQuality,
      status: job.status,
      errorMessage: job.errorMessage,
    };

    databaseService.addHistoryItem(item);
  }

  private notifyCompletion(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;
    const settings = settingsService.get();

    if (settings.notificationsEnabled && Notification.isSupported()) {
      new Notification({
        title: 'Download Completed',
        body: job.filename || job.request.title,
      }).show();
    }

    if (settings.autoOpenFolder && job.outputPath) {
      shell.showItemInFolder(job.outputPath);
    }
  }

  private emitUpdate(): void {
    const snapshot = this.list();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.QUEUE_UPDATED, snapshot);
      }
    }
  }
}

export const queueManager = new QueueManager();
