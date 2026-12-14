import { contextBridge, ipcRenderer } from 'electron';
import type { IPC_CHANNELS as SharedChannels, RavenfallApi } from '../shared/ipc';
import type {
  DependencyReport,
  DependencyUpdateId,
  DownloadJob,
  UpdateNotificationEvent,
  UpdateOverview,
} from '../shared/types';

// Inlined so the preload script has zero relative require() calls and runs cleanly under Electron's Chromium sandbox.
const IPC_CHANNELS: typeof SharedChannels = {
  ANALYSE_URL: 'media:analyse-url',
  QUEUE_ADD: 'queue:add',
  QUEUE_ADD_BATCH: 'queue:add-batch',
  QUEUE_LIST: 'queue:list',
  QUEUE_CANCEL: 'queue:cancel',
  QUEUE_REMOVE: 'queue:remove',
  QUEUE_RETRY: 'queue:retry',
  QUEUE_CLEAR_COMPLETED: 'queue:clear-completed',
  QUEUE_UPDATED: 'queue:updated',

  HISTORY_LIST: 'history:list',
  HISTORY_REMOVE: 'history:remove',
  HISTORY_CLEAR: 'history:clear',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',

  DEPS_CHECK: 'deps:check',
  DEPS_UPDATED: 'deps:updated',

  SYSTEM_SELECT_DIRECTORY: 'system:select-directory',
  SYSTEM_OPEN_FOLDER: 'system:open-folder',
  SYSTEM_OPEN_FILE: 'system:open-file',
  SYSTEM_SHOW_IN_FOLDER: 'system:show-in-folder',
  SYSTEM_COPY_TEXT: 'system:copy-text',
  SYSTEM_OPEN_APP_DATA: 'system:open-app-data',
  SYSTEM_GET_APP_INFO: 'system:get-app-info',

  LOGS_GET_RECENT: 'logs:get-recent',
  LOGS_OPEN_FILE: 'logs:open-file',

  UPDATES_GET_OVERVIEW: 'updates:get-overview',
  UPDATES_CHECK_ALL: 'updates:check-all',
  UPDATES_CHECK_APP: 'updates:check-app',
  UPDATES_DOWNLOAD_APP: 'updates:download-app',
  UPDATES_INSTALL_APP: 'updates:install-app',
  UPDATES_UPDATE_DEP: 'updates:update-dep',
  UPDATES_UPDATE_ALL_DEPS: 'updates:update-all-deps',
  UPDATES_ROLLBACK_DEP: 'updates:rollback-dep',
  UPDATES_HISTORY_LIST: 'updates:history-list',
  UPDATES_HISTORY_CLEAR: 'updates:history-clear',
  UPDATES_UPDATED: 'updates:updated',
  UPDATES_NOTIFICATION: 'updates:notification',
} as const;

const api: RavenfallApi = {
  analyseUrl: (url, cookiesBrowser) => ipcRenderer.invoke(IPC_CHANNELS.ANALYSE_URL, url, cookiesBrowser),
  addDownload: (request) => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_ADD, request),
  addBatchDownloads: (requests) => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_ADD_BATCH, requests),
  listQueue: () => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_LIST),
  cancelDownload: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_CANCEL, jobId),
  removeQueueItem: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_REMOVE, jobId),
  retryDownload: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_RETRY, jobId),
  clearCompletedQueue: () => ipcRenderer.invoke(IPC_CHANNELS.QUEUE_CLEAR_COMPLETED),
  onQueueUpdated: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, jobs: DownloadJob[]) => {
      callback(jobs);
    };
    ipcRenderer.on(IPC_CHANNELS.QUEUE_UPDATED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.QUEUE_UPDATED, listener);
    };
  },

  listHistory: () => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_LIST),
  removeHistoryItem: (id) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_REMOVE, id),
  clearHistory: () => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_CLEAR),

  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (partial) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, partial),
  resetSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET),

  checkDependencies: (forceRefresh) => ipcRenderer.invoke(IPC_CHANNELS.DEPS_CHECK, forceRefresh),
  onDepsUpdated: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, report: DependencyReport) => {
      callback(report);
    };
    ipcRenderer.on(IPC_CHANNELS.DEPS_UPDATED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.DEPS_UPDATED, listener);
    };
  },

  selectDirectory: (defaultPath) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY, defaultPath),
  openFolder: (folderPath) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_FOLDER, folderPath),
  openFile: (filePath) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_FILE, filePath),
  showInFolder: (filePath) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_SHOW_IN_FOLDER, filePath),
  copyText: (text) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_COPY_TEXT, text),
  openAppDataDir: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_APP_DATA),
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_APP_INFO),

  getRecentLogs: (limit) => ipcRenderer.invoke(IPC_CHANNELS.LOGS_GET_RECENT, limit),
  openLogFile: () => ipcRenderer.invoke(IPC_CHANNELS.LOGS_OPEN_FILE),

  getUpdateOverview: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_GET_OVERVIEW),
  checkAllUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_CHECK_ALL),
  checkAppUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_CHECK_APP),
  downloadAppUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_DOWNLOAD_APP),
  installAppUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_INSTALL_APP),
  updateDependency: (id: DependencyUpdateId) => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_UPDATE_DEP, id),
  updateAllDependencies: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_UPDATE_ALL_DEPS),
  rollbackDependency: (id: DependencyUpdateId) => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_ROLLBACK_DEP, id),
  listUpdateHistory: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_HISTORY_LIST),
  clearUpdateHistory: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATES_HISTORY_CLEAR),
  onUpdatesUpdated: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, overview: UpdateOverview) => {
      callback(overview);
    };
    ipcRenderer.on(IPC_CHANNELS.UPDATES_UPDATED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.UPDATES_UPDATED, listener);
    };
  },
  onUpdateNotification: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: UpdateNotificationEvent) => {
      callback(event);
    };
    ipcRenderer.on(IPC_CHANNELS.UPDATES_NOTIFICATION, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.UPDATES_NOTIFICATION, listener);
    };
  },
};

contextBridge.exposeInMainWorld('ravenfall', api);
