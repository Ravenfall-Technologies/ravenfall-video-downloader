export type NavTab = 'home' | 'downloads' | 'queue' | 'history' | 'settings' | 'about';

export type DownloadType = 'video' | 'audio';

export type VideoQuality = 'best' | '4320' | '2160' | '1440' | '1080' | '720' | '480' | 'custom';

export type AudioQuality = 'best' | 'original' | '320' | '256' | '192' | 'flac' | 'wav';

export type VideoContainer = 'mp4' | 'mkv' | 'webm';

export type AudioFormat = 'original' | 'mp3' | 'flac' | 'wav' | 'm4a';

export type CookiesBrowser = 'none' | 'chrome' | 'edge' | 'firefox' | 'brave';

export type UpdateCheckInterval = 'daily' | 'weekly' | 'manual';

export type YtDlpChannel = 'stable' | 'nightly';

export type UpdateComponentStatus =
  | 'not_configured'
  | 'not_checked'
  | 'up_to_date'
  | 'update_available'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'restart_required'
  | 'failed'
  | 'rolled_back';

export type DependencyUpdateId = 'yt-dlp' | 'ffmpeg-suite' | 'deno';

export type JobStatus =
  | 'queued'
  | 'analysing'
  | 'downloading'
  | 'merging'
  | 'converting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface FormatInfo {
  formatId: string;
  ext: string;
  resolution: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  vcodec: string;
  acodec: string;
  abr: number | null;
  vbr: number | null;
  tbr: number | null;
  filesize: number | null;
  filesizeApprox: number | null;
  formatNote: string;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface PlaylistEntry {
  id: string;
  index: number;
  title: string;
  url: string;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
}

export interface MediaInfo {
  id: string;
  title: string;
  webpageUrl: string;
  extractor: string;
  extractorKey: string;
  uploader: string;
  channel: string;
  duration: number | null;
  thumbnail: string | null;
  isPlaylist: boolean;
  playlistTitle: string | null;
  playlistCount: number;
  entries: PlaylistEntry[];
  formats: FormatInfo[];
  availableResolutions: number[];
  hasAudioOnly: boolean;
  estimatedSizeBytes: number | null;
}

export interface DownloadRequest {
  url: string;
  title: string;
  thumbnail: string | null;
  extractorKey: string;
  downloadType: DownloadType;
  videoQuality: VideoQuality;
  audioQuality: AudioQuality;
  videoContainer: VideoContainer;
  audioFormat: AudioFormat;
  customFormatId?: string;
  outputDir: string;
  playlistTitle?: string | null;
  playlistIndex?: number | null;
  playlistTotal?: number | null;
  cookiesBrowser?: CookiesBrowser;
  preserveOriginalStreams?: boolean;
}

export interface DownloadJob {
  id: string;
  request: DownloadRequest;
  status: JobStatus;
  progressPercent: number;
  downloadedBytes: number | null;
  totalBytes: number | null;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  stageLabel: string;
  filename: string | null;
  outputPath: string | null;
  errorMessage: string | null;
  errorDetail: string | null;
  warningCount: number;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  thumbnail: string | null;
  extractorKey: string;
  downloadDate: string;
  fileLocation: string;
  fileSize: number | null;
  downloadType: DownloadType;
  selectedQuality: string;
  status: 'completed' | 'failed' | 'cancelled';
  errorMessage: string | null;
}

export interface AppSettings {
  downloadDir: string;
  startWithWindows: boolean;
  minimizeToTray: boolean;
  darkTheme: boolean;
  notificationsEnabled: boolean;
  cookiesBrowser: CookiesBrowser;

  defaultVideoQuality: VideoQuality;
  defaultVideoContainer: VideoContainer;
  preferBestQuality: boolean;
  preserveOriginalStreams: boolean;

  defaultAudioFormat: AudioFormat;
  defaultAudioQuality: AudioQuality;

  maxConcurrentDownloads: number;
  retryAttempts: number;
  fragmentRetryAttempts: number;
  resumeInterrupted: boolean;
  autoOpenFolder: boolean;
  playlistSubfolder: boolean;

  diagnosticLogging: boolean;

  autoCheckUpdates: boolean;
  updateCheckInterval: UpdateCheckInterval;
  autoDownloadUpdates: boolean;
  askBeforeInstallingUpdates: boolean;
  updateOnlyWhenIdle: boolean;
  ytDlpChannel: YtDlpChannel;
  appUpdateFeedUrl: string;
  dependencyManifestUrl: string;
  lastUpdateCheckAt: string | null;
}

export type DependencyId = 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'deno';

export interface DependencyStatus {
  id: DependencyId;
  name: string;
  executablePath: string;
  exists: boolean;
  accessible: boolean;
  functional: boolean;
  version: string | null;
  status: 'ok' | 'missing' | 'error';
  message: string;
  license: string;
}

export interface DependencyReport {
  allReady: boolean;
  checkedAt: string;
  dependencies: DependencyStatus[];
}

export interface AppInfo {
  name: string;
  version: string;
  developer: string;
  electronVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  appDataDir: string;
  logsDir: string;
  isPackaged: boolean;
}

export interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  scope: string;
  message: string;
}

export interface AppUpdateState {
  status: UpdateComponentStatus;
  currentVersion: string;
  availableVersion: string | null;
  releaseNotes: string | null;
  progressPercent: number;
  downloadedBytes: number | null;
  totalBytes: number | null;
  errorMessage: string | null;
  lastCheckedAt: string | null;
  feedConfigured: boolean;
}

export interface DependencyUpdateInfo {
  id: DependencyUpdateId;
  name: string;
  currentVersion: string | null;
  availableVersion: string | null;
  status: UpdateComponentStatus;
  progressPercent: number;
  downloadedBytes: number | null;
  totalBytes: number | null;
  releaseNotes: string | null;
  sourceUrl: string | null;
  hasBackup: boolean;
  previousVersion: string | null;
  errorMessage: string | null;
  lastCheckedAt: string | null;
  pendingWhenIdle: boolean;
}

export interface UpdateOverview {
  app: AppUpdateState;
  dependencies: DependencyUpdateInfo[];
  lastCheckedAt: string | null;
}

export interface UpdateHistoryEntry {
  id: string;
  componentName: string;
  previousVersion: string | null;
  newVersion: string | null;
  updateDate: string;
  updateSource: string;
  downloadStatus: string;
  verificationStatus: string;
  installationStatus: string;
  rollbackStatus: string;
  errorDetails: string | null;
}

export interface UpdateNotificationEvent {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
  timestamp: string;
}
