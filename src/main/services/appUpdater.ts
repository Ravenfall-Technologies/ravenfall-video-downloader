import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { AppUpdateState, UpdateNotificationEvent } from '../../shared/types';
import { databaseService } from './database';
import { settingsService } from './settingsService';
import { queueManager } from './queueManager';
import { logger } from './logger';

function validateFeedUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowLocalHttp =
      process.env['RAVENFALL_ALLOW_LOCAL_HTTP_UPDATES'] === '1' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (parsed.protocol === 'https:' || (allowLocalHttp && parsed.protocol === 'http:')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatReleaseNotes(notes: unknown): string | null {
  if (!notes) return null;
  if (typeof notes === 'string') return notes;
  if (Array.isArray(notes)) {
    return notes
      .map((n) => (typeof n === 'object' && n && 'note' in n ? String((n as { note: unknown }).note) : String(n)))
      .join('\n\n');
  }
  return null;
}

class AppUpdaterService {
  private state: AppUpdateState = {
    status: 'not_configured',
    currentVersion: app.getVersion(),
    availableVersion: null,
    releaseNotes: null,
    progressPercent: 0,
    downloadedBytes: null,
    totalBytes: null,
    errorMessage: null,
    lastCheckedAt: null,
    feedConfigured: false,
  };

  private onChangeCallback: (() => void) | null = null;
  private onNotifyCallback: ((event: UpdateNotificationEvent) => void) | null = null;
  private listenersBound = false;

  init(onChange: () => void, onNotify: (event: UpdateNotificationEvent) => void): void {
    this.onChangeCallback = onChange;
    this.onNotifyCallback = onNotify;
    this.state.currentVersion = app.getVersion();
    const configured = this.hasConfiguredFeed();
    this.state.feedConfigured = configured;
    if (!configured) {
      this.state.status = 'not_configured';
    } else if (this.state.status === 'not_configured') {
      this.state.status = 'not_checked';
    }

    if (this.listenersBound) return;
    this.listenersBound = true;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;

    autoUpdater.on('update-available', (info) => {
      logger.info('AppUpdater', `Application update available: v${info.version}`);
      this.patchState({
        status: 'update_available',
        availableVersion: info.version,
        releaseNotes: formatReleaseNotes(info.releaseNotes),
        errorMessage: null,
        lastCheckedAt: new Date().toISOString(),
      });
      this.emitNotification(
        'Application update available',
        `Ravenfall Video Downloader v${info.version} is available.`,
        'info',
      );
      if (settingsService.get().autoDownloadUpdates) {
        void this.downloadUpdate();
      }
    });

    autoUpdater.on('update-not-available', () => {
      logger.info('AppUpdater', 'Application is up to date');
      this.patchState({
        status: 'up_to_date',
        availableVersion: this.state.currentVersion,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString(),
      });
    });

    autoUpdater.on('download-progress', (prog) => {
      this.patchState({
        status: 'downloading',
        progressPercent: Math.max(0, Math.min(100, prog.percent)),
        downloadedBytes: prog.transferred,
        totalBytes: prog.total,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      logger.info('AppUpdater', `Application update v${info.version} downloaded and ready to install`);
      this.patchState({
        status: 'restart_required',
        availableVersion: info.version,
        progressPercent: 100,
        errorMessage: null,
      });
      databaseService.addUpdateHistoryEntry({
        id: crypto.randomUUID(),
        componentName: 'Ravenfall Video Downloader',
        previousVersion: this.state.currentVersion,
        newVersion: info.version,
        updateDate: new Date().toISOString(),
        updateSource: settingsService.get().appUpdateFeedUrl || 'Configured Release Feed',
        downloadStatus: 'completed',
        verificationStatus: 'verified',
        installationStatus: 'pending_restart',
        rollbackStatus: 'not_needed',
        errorDetails: null,
      });
      this.emitNotification(
        'Application update ready',
        `Version ${info.version} has been downloaded. Restart to apply the update.`,
        'success',
      );
    });

    autoUpdater.on('error', (err) => {
      const msg = err?.message || 'Application update failed';
      logger.error('AppUpdater', `electron-updater error: ${msg}`);
      this.patchState({
        status: 'failed',
        errorMessage: msg,
        lastCheckedAt: new Date().toISOString(),
      });
      databaseService.addUpdateHistoryEntry({
        id: crypto.randomUUID(),
        componentName: 'Ravenfall Video Downloader',
        previousVersion: this.state.currentVersion,
        newVersion: this.state.availableVersion,
        updateDate: new Date().toISOString(),
        updateSource: settingsService.get().appUpdateFeedUrl || 'Configured Release Feed',
        downloadStatus: 'failed',
        verificationStatus: 'failed',
        installationStatus: 'failed',
        rollbackStatus: 'kept_previous',
        errorDetails: msg,
      });
      this.emitNotification('Application update failed', msg, 'error');
    });
  }

  private hasConfiguredFeed(): boolean {
    const customUrl = validateFeedUrl(settingsService.get().appUpdateFeedUrl);
    if (customUrl) return true;
    if (app.isPackaged) {
      const ymlPath = path.join(process.resourcesPath, 'app-update.yml');
      if (!fs.existsSync(ymlPath)) return false;
      try {
        const content = fs.readFileSync(ymlPath, 'utf8');
        return !content.includes('https://localhost.invalid');
      } catch {
        return false;
      }
    }
    return false;
  }

  getState(): AppUpdateState {
    const feedConfigured = this.hasConfiguredFeed();
    let status = this.state.status;
    if (!feedConfigured) {
      status = 'not_configured';
    } else if (status === 'not_configured') {
      status = 'not_checked';
    }
    return {
      ...this.state,
      status,
      feedConfigured,
    };
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    const feedUrl = validateFeedUrl(settingsService.get().appUpdateFeedUrl);
    const hasPackagedConfig = this.hasConfiguredFeed();

    if (!feedUrl && !hasPackagedConfig) {
      this.patchState({
        status: 'not_configured',
        feedConfigured: false,
        availableVersion: null,
        errorMessage: null,
      });
      return this.getState();
    }

    if (feedUrl) {
      autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
    }

    try {
      this.patchState({ feedConfigured: true, errorMessage: null });
      await autoUpdater.checkForUpdates();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn('AppUpdater', `Check failed: ${msg}`);
      this.patchState({
        status: 'failed',
        errorMessage: msg,
        lastCheckedAt: new Date().toISOString(),
      });
    }

    return this.getState();
  }

  async downloadUpdate(): Promise<boolean> {
    if (!this.hasConfiguredFeed()) return false;
    try {
      this.patchState({ status: 'downloading', progressPercent: 0, errorMessage: null });
      await autoUpdater.downloadUpdate();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.patchState({ status: 'failed', errorMessage: msg });
      return false;
    }
  }

  installAndRestart(): boolean {
    if (this.state.status !== 'restart_required') return false;
    if (queueManager.hasActiveDownloads()) {
      this.emitNotification(
        'Restart deferred',
        'Active downloads are in progress. Restart will be available once the queue is idle.',
        'warning',
      );
      return false;
    }
    logger.info('AppUpdater', 'Installing downloaded application update and restarting');
    autoUpdater.quitAndInstall(true, true);
    return true;
  }

  private patchState(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.onChangeCallback?.();
  }

  private emitNotification(title: string, message: string, level: UpdateNotificationEvent['level']): void {
    this.onNotifyCallback?.({
      id: crypto.randomUUID(),
      title,
      message,
      level,
      timestamp: new Date().toISOString(),
    });
  }
}

export const appUpdaterService = new AppUpdaterService();
