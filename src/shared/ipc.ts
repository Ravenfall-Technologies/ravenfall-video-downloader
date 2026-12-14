import type {
  AppInfo,
  AppSettings,
  CookiesBrowser,
  DependencyReport,
  DependencyUpdateId,
  DownloadJob,
  DownloadRequest,
  HistoryItem,
  LogEntry,
  MediaInfo,
  UpdateHistoryEntry,
  UpdateNotificationEvent,
  UpdateOverview,
} from './types';

export const IPC_CHANNELS = {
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

export interface RavenfallApi {
  analyseUrl: (url: string, cookiesBrowser?: CookiesBrowser) => Promise<MediaInfo>;
  addDownload: (request: DownloadRequest) => Promise<DownloadJob>;
  addBatchDownloads: (requests: DownloadRequest[]) => Promise<DownloadJob[]>;
  listQueue: () => Promise<DownloadJob[]>;
  cancelDownload: (jobId: string) => Promise<boolean>;
  removeQueueItem: (jobId: string) => Promise<boolean>;
  retryDownload: (jobId: string) => Promise<DownloadJob | null>;
  clearCompletedQueue: () => Promise<number>;
  onQueueUpdated: (callback: (jobs: DownloadJob[]) => void) => () => void;

  listHistory: () => Promise<HistoryItem[]>;
  removeHistoryItem: (id: string) => Promise<boolean>;
  clearHistory: () => Promise<boolean>;

  getSettings: () => Promise<AppSettings>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  resetSettings: () => Promise<AppSettings>;

  checkDependencies: (forceRefresh?: boolean) => Promise<DependencyReport>;
  onDepsUpdated: (callback: (report: DependencyReport) => void) => () => void;

  selectDirectory: (defaultPath?: string) => Promise<string | null>;
  openFolder: (folderPath: string) => Promise<boolean>;
  openFile: (filePath: string) => Promise<boolean>;
  showInFolder: (filePath: string) => Promise<boolean>;
  copyText: (text: string) => Promise<boolean>;
  openAppDataDir: () => Promise<boolean>;
  getAppInfo: () => Promise<AppInfo>;

  getRecentLogs: (limit?: number) => Promise<LogEntry[]>;
  openLogFile: () => Promise<boolean>;

  getUpdateOverview: () => Promise<UpdateOverview>;
  checkAllUpdates: () => Promise<UpdateOverview>;
  checkAppUpdate: () => Promise<UpdateOverview>;
  downloadAppUpdate: () => Promise<boolean>;
  installAppUpdate: () => Promise<boolean>;
  updateDependency: (id: DependencyUpdateId) => Promise<boolean>;
  updateAllDependencies: () => Promise<boolean>;
  rollbackDependency: (id: DependencyUpdateId) => Promise<boolean>;
  listUpdateHistory: () => Promise<UpdateHistoryEntry[]>;
  clearUpdateHistory: () => Promise<boolean>;
  onUpdatesUpdated: (callback: (overview: UpdateOverview) => void) => () => void;
  onUpdateNotification: (callback: (event: UpdateNotificationEvent) => void) => () => void;
}
