import fs from 'node:fs';
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { AppInfo, AppSettings, CookiesBrowser, DependencyUpdateId, DownloadRequest } from '../../shared/types';
import { updateCoordinator } from '../services/updateCoordinator';
import { analyseUrl, validateHttpUrl } from '../services/downloadEngine';
import { queueManager } from '../services/queueManager';
import { databaseService } from '../services/database';
import { settingsService } from '../services/settingsService';
import { dependencyManager } from '../services/dependencyManager';
import { logger } from '../services/logger';

function assertString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid ${label}: expected a non-empty string.`);
  }
  return value.trim();
}

function validateDownloadRequest(raw: unknown): DownloadRequest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid download request payload.');
  }
  const r = raw as Record<string, unknown>;
  const parsedUrl = validateHttpUrl(assertString(r['url'], 'URL'));

  const downloadType = r['downloadType'] === 'audio' ? 'audio' : 'video';
  const videoQuality =
    typeof r['videoQuality'] === 'string' &&
    ['best', '4320', '2160', '1440', '1080', '720', '480', 'custom'].includes(r['videoQuality'])
      ? (r['videoQuality'] as DownloadRequest['videoQuality'])
      : 'best';
  const audioQuality =
    typeof r['audioQuality'] === 'string' &&
    ['best', 'original', '320', '256', '192', 'flac', 'wav'].includes(r['audioQuality'])
      ? (r['audioQuality'] as DownloadRequest['audioQuality'])
      : '320';
  const videoContainer =
    typeof r['videoContainer'] === 'string' && ['mp4', 'mkv', 'webm'].includes(r['videoContainer'])
      ? (r['videoContainer'] as DownloadRequest['videoContainer'])
      : 'mp4';
  const audioFormat =
    typeof r['audioFormat'] === 'string' && ['original', 'mp3', 'flac', 'wav', 'm4a'].includes(r['audioFormat'])
      ? (r['audioFormat'] as DownloadRequest['audioFormat'])
      : 'mp3';

  return {
    url: parsedUrl.toString(),
    title: typeof r['title'] === 'string' && r['title'].trim() ? r['title'].trim() : 'Untitled Media',
    thumbnail: typeof r['thumbnail'] === 'string' ? r['thumbnail'] : null,
    extractorKey: typeof r['extractorKey'] === 'string' && r['extractorKey'].trim() ? r['extractorKey'].trim() : 'Generic',
    downloadType,
    videoQuality,
    audioQuality,
    videoContainer,
    audioFormat,
    customFormatId: typeof r['customFormatId'] === 'string' ? r['customFormatId'].trim() : undefined,
    outputDir:
      typeof r['outputDir'] === 'string' && r['outputDir'].trim()
        ? r['outputDir'].trim()
        : settingsService.get().downloadDir,
    playlistTitle: typeof r['playlistTitle'] === 'string' ? r['playlistTitle'] : null,
    playlistIndex: typeof r['playlistIndex'] === 'number' ? r['playlistIndex'] : null,
    playlistTotal: typeof r['playlistTotal'] === 'number' ? r['playlistTotal'] : null,
    cookiesBrowser:
      typeof r['cookiesBrowser'] === 'string' &&
      ['none', 'chrome', 'edge', 'firefox', 'brave'].includes(r['cookiesBrowser'])
        ? (r['cookiesBrowser'] as CookiesBrowser)
        : undefined,
    preserveOriginalStreams:
      typeof r['preserveOriginalStreams'] === 'boolean' ? r['preserveOriginalStreams'] : undefined,
  };
}

export function registerIpcHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle(IPC_CHANNELS.ANALYSE_URL, async (_event, url: unknown, cookiesBrowser?: unknown) => {
    const validUrl = assertString(url, 'URL');
    const cookies =
      typeof cookiesBrowser === 'string' && ['none', 'chrome', 'edge', 'firefox', 'brave'].includes(cookiesBrowser)
        ? (cookiesBrowser as CookiesBrowser)
        : undefined;
    return analyseUrl(validUrl, cookies);
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_ADD, async (_event, request: unknown) => {
    const validReq = validateDownloadRequest(request);
    return queueManager.add(validReq);
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_ADD_BATCH, async (_event, requests: unknown) => {
    if (!Array.isArray(requests) || requests.length === 0) {
      throw new Error('Invalid batch download request: expected non-empty array.');
    }
    const validReqs = requests.map(validateDownloadRequest);
    return queueManager.addBatch(validReqs);
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_LIST, () => {
    return queueManager.list();
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_CANCEL, (_event, jobId: unknown) => {
    return queueManager.cancel(assertString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_REMOVE, (_event, jobId: unknown) => {
    return queueManager.remove(assertString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_RETRY, (_event, jobId: unknown) => {
    return queueManager.retry(assertString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC_CHANNELS.QUEUE_CLEAR_COMPLETED, () => {
    return queueManager.clearCompleted();
  });

  ipcMain.handle(IPC_CHANNELS.HISTORY_LIST, () => {
    return databaseService.listHistory();
  });

  ipcMain.handle(IPC_CHANNELS.HISTORY_REMOVE, (_event, id: unknown) => {
    return databaseService.removeHistoryItem(assertString(id, 'history id'));
  });

  ipcMain.handle(IPC_CHANNELS.HISTORY_CLEAR, () => {
    databaseService.clearHistory();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => {
    return settingsService.get();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, partial: unknown) => {
    if (!partial || typeof partial !== 'object') {
      throw new Error('Invalid settings payload.');
    }
    const updated = settingsService.update(partial as Partial<AppSettings>);
    updateCoordinator.notifySettingsChanged();
    return updated;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_RESET, () => {
    return settingsService.reset();
  });

  ipcMain.handle(IPC_CHANNELS.DEPS_CHECK, async (_event, forceRefresh?: unknown) => {
    return dependencyManager.checkAll(Boolean(forceRefresh));
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY, async (_event, defaultPath?: unknown) => {
    const win = getMainWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Select Download Folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: typeof defaultPath === 'string' && defaultPath.trim() ? defaultPath : settingsService.get().downloadDir,
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_FOLDER, async (_event, folderPath: unknown) => {
    const target = assertString(folderPath, 'folderPath');
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    const err = await shell.openPath(target);
    return err === '';
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_FILE, async (_event, filePath: unknown) => {
    const target = assertString(filePath, 'filePath');
    if (!fs.existsSync(target)) {
      return false;
    }
    const err = await shell.openPath(target);
    return err === '';
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_SHOW_IN_FOLDER, (_event, filePath: unknown) => {
    const target = assertString(filePath, 'filePath');
    if (!fs.existsSync(target)) {
      return false;
    }
    shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_COPY_TEXT, (_event, text: unknown) => {
    const value = assertString(text, 'text');
    clipboard.writeText(value);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_APP_DATA, async () => {
    const err = await shell.openPath(app.getPath('userData'));
    return err === '';
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_APP_INFO, (): AppInfo => {
    return {
      name: 'Ravenfall Video Downloader',
      version: app.getVersion(),
      developer: 'Ravenfall Technologies',
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      appDataDir: app.getPath('userData'),
      logsDir: logger.getLogsDir(),
      isPackaged: app.isPackaged,
    };
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_GET_RECENT, (_event, limit?: unknown) => {
    const num = typeof limit === 'number' && limit > 0 ? Math.min(limit, 400) : 150;
    return logger.getRecent(num);
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_OPEN_FILE, async () => {
    const logFile = logger.getLogFilePath();
    if (!fs.existsSync(logFile)) return false;
    const err = await shell.openPath(logFile);
    return err === '';
  });

  const assertDepId = (raw: unknown): DependencyUpdateId => {
    if (raw === 'yt-dlp' || raw === 'ffmpeg-suite' || raw === 'deno') return raw;
    throw new Error('Invalid dependency component identifier.');
  };

  ipcMain.handle(IPC_CHANNELS.UPDATES_GET_OVERVIEW, () => {
    return updateCoordinator.getOverview();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_CHECK_ALL, async () => {
    return updateCoordinator.checkAll(true);
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_CHECK_APP, async () => {
    return updateCoordinator.checkAppOnly();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_DOWNLOAD_APP, async () => {
    return updateCoordinator.downloadAppUpdate();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_INSTALL_APP, () => {
    return updateCoordinator.installAppUpdate();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_UPDATE_DEP, async (_event, id: unknown) => {
    return updateCoordinator.updateDependency(assertDepId(id));
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_UPDATE_ALL_DEPS, async () => {
    return updateCoordinator.updateAllDependencies();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_ROLLBACK_DEP, async (_event, id: unknown) => {
    return updateCoordinator.rollbackDependency(assertDepId(id));
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_HISTORY_LIST, () => {
    return databaseService.listUpdateHistory();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATES_HISTORY_CLEAR, () => {
    databaseService.clearUpdateHistory();
    return true;
  });
}
