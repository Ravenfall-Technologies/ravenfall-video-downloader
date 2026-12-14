import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { AppSettings } from '../../shared/types';
import { databaseService } from './database';
import { logger } from './logger';

const SETTINGS_KEY = 'app_settings';

export function getDefaultSettings(): AppSettings {
  const videosDir = app.getPath('videos') || app.getPath('downloads');
  return {
    downloadDir: path.join(videosDir, 'Ravenfall Video Downloader'),
    startWithWindows: false,
    minimizeToTray: false,
    darkTheme: true,
    notificationsEnabled: true,
    cookiesBrowser: 'none',

    defaultVideoQuality: 'best',
    defaultVideoContainer: 'mp4',
    preferBestQuality: true,
    preserveOriginalStreams: false,

    defaultAudioFormat: 'mp3',
    defaultAudioQuality: '320',

    maxConcurrentDownloads: 2,
    retryAttempts: 5,
    fragmentRetryAttempts: 10,
    resumeInterrupted: true,
    autoOpenFolder: false,
    playlistSubfolder: true,

    diagnosticLogging: true,

    autoCheckUpdates: true,
    updateCheckInterval: 'daily',
    autoDownloadUpdates: false,
    askBeforeInstallingUpdates: true,
    updateOnlyWhenIdle: true,
    ytDlpChannel: 'stable',
    appUpdateFeedUrl: '',
    dependencyManifestUrl: '',
    lastUpdateCheckAt: null,
  };
}

class SettingsService {
  private current: AppSettings | null = null;

  init(): AppSettings {
    const defaults = getDefaultSettings();
    const saved = databaseService.getSetting<Partial<AppSettings>>(SETTINGS_KEY);
    this.current = this.sanitize({ ...defaults, ...(saved ?? {}) }, defaults);
    databaseService.setSetting(SETTINGS_KEY, this.current);
    logger.setDiagnosticEnabled(this.current.diagnosticLogging);
    this.ensureDownloadDir(this.current.downloadDir);
    return this.current;
  }

  get(): AppSettings {
    if (!this.current) {
      return this.init();
    }
    return { ...this.current };
  }

  update(partial: Partial<AppSettings>): AppSettings {
    const defaults = getDefaultSettings();
    const merged = { ...this.get(), ...partial };
    const next = this.sanitize(merged, defaults);
    this.current = next;
    databaseService.setSetting(SETTINGS_KEY, next);
    logger.setDiagnosticEnabled(next.diagnosticLogging);
    this.ensureDownloadDir(next.downloadDir);

    if (partial.startWithWindows !== undefined) {
      this.applyLoginItem(next.startWithWindows);
    }

    logger.info('Settings', 'Updated application settings');
    return { ...next };
  }

  reset(): AppSettings {
    const defaults = getDefaultSettings();
    this.current = defaults;
    databaseService.setSetting(SETTINGS_KEY, defaults);
    logger.setDiagnosticEnabled(defaults.diagnosticLogging);
    this.ensureDownloadDir(defaults.downloadDir);
    this.applyLoginItem(defaults.startWithWindows);
    logger.info('Settings', 'Reset application settings to defaults');
    return { ...defaults };
  }

  private ensureDownloadDir(dirPath: string): void {
    try {
      fs.mkdirSync(dirPath, { recursive: true });
    } catch (err) {
      logger.warn(
        'Settings',
        `Could not create download directory "${dirPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private applyLoginItem(enabled: boolean): void {
    try {
      if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: enabled });
      }
    } catch (err) {
      logger.warn(
        'Settings',
        `Failed to update Windows startup setting: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private sanitize(candidate: AppSettings, defaults: AppSettings): AppSettings {
    return {
      downloadDir:
        typeof candidate.downloadDir === 'string' && candidate.downloadDir.trim().length > 0
          ? candidate.downloadDir.trim()
          : defaults.downloadDir,
      startWithWindows: Boolean(candidate.startWithWindows),
      minimizeToTray: Boolean(candidate.minimizeToTray),
      darkTheme: Boolean(candidate.darkTheme),
      notificationsEnabled: Boolean(candidate.notificationsEnabled),
      cookiesBrowser: ['none', 'chrome', 'edge', 'firefox', 'brave'].includes(candidate.cookiesBrowser)
        ? candidate.cookiesBrowser
        : defaults.cookiesBrowser,

      defaultVideoQuality: ['best', '4320', '2160', '1440', '1080', '720', '480', 'custom'].includes(
        candidate.defaultVideoQuality,
      )
        ? candidate.defaultVideoQuality
        : defaults.defaultVideoQuality,
      defaultVideoContainer: ['mp4', 'mkv', 'webm'].includes(candidate.defaultVideoContainer)
        ? candidate.defaultVideoContainer
        : defaults.defaultVideoContainer,
      preferBestQuality: Boolean(candidate.preferBestQuality),
      preserveOriginalStreams: Boolean(candidate.preserveOriginalStreams),

      defaultAudioFormat: ['original', 'mp3', 'flac', 'wav', 'm4a'].includes(candidate.defaultAudioFormat)
        ? candidate.defaultAudioFormat
        : defaults.defaultAudioFormat,
      defaultAudioQuality: ['best', 'original', '320', '256', '192', 'flac', 'wav'].includes(
        candidate.defaultAudioQuality,
      )
        ? candidate.defaultAudioQuality
        : defaults.defaultAudioQuality,

      maxConcurrentDownloads: clampInt(candidate.maxConcurrentDownloads, 1, 6, defaults.maxConcurrentDownloads),
      retryAttempts: clampInt(candidate.retryAttempts, 0, 20, defaults.retryAttempts),
      fragmentRetryAttempts: clampInt(candidate.fragmentRetryAttempts, 0, 20, defaults.fragmentRetryAttempts),
      resumeInterrupted: Boolean(candidate.resumeInterrupted),
      autoOpenFolder: Boolean(candidate.autoOpenFolder),
      playlistSubfolder: Boolean(candidate.playlistSubfolder),

      diagnosticLogging: Boolean(candidate.diagnosticLogging),

      autoCheckUpdates:
        candidate.autoCheckUpdates !== undefined ? Boolean(candidate.autoCheckUpdates) : defaults.autoCheckUpdates,
      updateCheckInterval: ['daily', 'weekly', 'manual'].includes(candidate.updateCheckInterval)
        ? candidate.updateCheckInterval
        : defaults.updateCheckInterval,
      autoDownloadUpdates: Boolean(candidate.autoDownloadUpdates),
      askBeforeInstallingUpdates:
        candidate.askBeforeInstallingUpdates !== undefined
          ? Boolean(candidate.askBeforeInstallingUpdates)
          : defaults.askBeforeInstallingUpdates,
      updateOnlyWhenIdle:
        candidate.updateOnlyWhenIdle !== undefined ? Boolean(candidate.updateOnlyWhenIdle) : defaults.updateOnlyWhenIdle,
      ytDlpChannel: ['stable', 'nightly'].includes(candidate.ytDlpChannel)
        ? candidate.ytDlpChannel
        : defaults.ytDlpChannel,
      appUpdateFeedUrl: typeof candidate.appUpdateFeedUrl === 'string' ? candidate.appUpdateFeedUrl.trim() : '',
      dependencyManifestUrl:
        typeof candidate.dependencyManifestUrl === 'string' ? candidate.dependencyManifestUrl.trim() : '',
      lastUpdateCheckAt: typeof candidate.lastUpdateCheckAt === 'string' ? candidate.lastUpdateCheckAt : null,
    };
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? Math.round(value) : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export const settingsService = new SettingsService();
