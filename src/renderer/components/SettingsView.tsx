import { useState } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  AudioFormat,
  AudioQuality,
  CookiesBrowser,
  DependencyReport,
  LogEntry,
  UpdateOverview,
  VideoContainer,
  VideoQuality,
} from '../../shared/types';
import { UpdatesMaintenanceSection } from './UpdatesMaintenanceSection';

interface SettingsViewProps {
  settings: AppSettings;
  depsReport: DependencyReport | null;
  updateOverview: UpdateOverview | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onResetSettings: () => Promise<void>;
  onRefreshDeps: () => Promise<void>;
}

export function SettingsView({
  settings,
  depsReport,
  updateOverview,
  onUpdateSettings,
  onResetSettings,
  onRefreshDeps,
}: SettingsViewProps) {
  const [checkingDeps, setCheckingDeps] = useState(false);
  const [logs, setLogs] = useState<LogEntry[] | null>(null);
  const [activeSection, setActiveSection] = useState('sec-general');

  const jumpTo = (id: string) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleBrowseDownloadDir = async () => {
    const selected = await window.ravenfall.selectDirectory(settings.downloadDir);
    if (selected) {
      await onUpdateSettings({ downloadDir: selected });
    }
  };

  const handleRecheckDeps = async () => {
    setCheckingDeps(true);
    try {
      await onRefreshDeps();
    } finally {
      setCheckingDeps(false);
    }
  };

  const handleToggleLogs = async () => {
    if (logs) {
      setLogs(null);
      return;
    }
    const recent = await window.ravenfall.getRecentLogs(120);
    setLogs(recent);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Configure download defaults, concurrency, bundled engines, and diagnostics.
          </p>
        </div>
      </div>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings Sections">
          {[
            { id: 'sec-general', label: 'General' },
            { id: 'sec-media', label: 'Video & Audio' },
            { id: 'sec-downloads', label: 'Downloads' },
            { id: 'sec-deps', label: 'Dependencies' },
            { id: 'sec-updates', label: 'Updates & Maintenance' },
            { id: 'sec-advanced', label: 'Advanced' },
          ].map((sec) => (
            <button
              key={sec.id}
              type="button"
              className={`settings-nav-item ${activeSection === sec.id ? 'active' : ''}`}
              onClick={() => jumpTo(sec.id)}
            >
              {sec.label}
            </button>
          ))}
        </nav>

        <div className="settings-panels">
      {/* General */}
      <section id="sec-general" className="card settings-section">
        <h2 className="card-title">General</h2>

        <div className="setting-row">
          <div>
            <div className="setting-label">Default Download Directory</div>
            <div className="setting-desc mono selectable">{settings.downloadDir}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={handleBrowseDownloadDir}>
              Browse...
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => window.ravenfall.openFolder(settings.downloadDir)}
            >
              <FolderOpen size={13} /> Open
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Dark Theme</div>
            <div className="setting-desc">Midnight graphite & charcoal interface (recommended)</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.darkTheme}
              onChange={(e) => onUpdateSettings({ darkTheme: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Start with Windows</div>
            <div className="setting-desc">Launch automatically when signing into Windows</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.startWithWindows}
              onChange={(e) => onUpdateSettings({ startWithWindows: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Minimise to System Tray</div>
            <div className="setting-desc">Keep running in the Windows notification area when closed</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.minimizeToTray}
              onChange={(e) => onUpdateSettings({ minimizeToTray: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Desktop Notifications</div>
            <div className="setting-desc">Show a Windows notification when a download finishes</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) => onUpdateSettings({ notificationsEnabled: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Browser Cookies (Authenticated Sites)</div>
            <div className="setting-desc">
              Optional: use cookies from an installed browser for authorised account access
            </div>
          </div>
          <select
            className="select-input"
            style={{ width: 180 }}
            value={settings.cookiesBrowser}
            onChange={(e) => onUpdateSettings({ cookiesBrowser: e.target.value as CookiesBrowser })}
          >
            <option value="none">None</option>
            <option value="chrome">Google Chrome</option>
            <option value="edge">Microsoft Edge</option>
            <option value="firefox">Mozilla Firefox</option>
            <option value="brave">Brave</option>
          </select>
        </div>
      </section>

      {/* Video & Audio */}
      <section id="sec-media" className="card settings-section">
        <h2 className="card-title">Video & Audio Defaults</h2>

        <div className="setting-row">
          <div>
            <div className="setting-label">Default Video Quality</div>
            <div className="setting-desc">Preferred resolution ceiling when available</div>
          </div>
          <select
            className="select-input"
            style={{ width: 200 }}
            value={settings.defaultVideoQuality}
            onChange={(e) => onUpdateSettings({ defaultVideoQuality: e.target.value as VideoQuality })}
          >
            <option value="best">Best available</option>
            <option value="4320">8K (4320p)</option>
            <option value="2160">4K (2160p)</option>
            <option value="1440">1440p</option>
            <option value="1080">1080p</option>
            <option value="720">720p</option>
            <option value="480">480p</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Default Video Container</div>
            <div className="setting-desc">Preferred output container for merged streams</div>
          </div>
          <select
            className="select-input"
            style={{ width: 200 }}
            value={settings.defaultVideoContainer}
            onChange={(e) => onUpdateSettings({ defaultVideoContainer: e.target.value as VideoContainer })}
          >
            <option value="mp4">MP4</option>
            <option value="mkv">MKV</option>
            <option value="webm">WebM</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Preserve Original Downloaded Streams</div>
            <div className="setting-desc">Keep raw intermediate streams alongside the merged file</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.preserveOriginalStreams}
              onChange={(e) => onUpdateSettings({ preserveOriginalStreams: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Default Audio Format</div>
            <div className="setting-desc">Target format for audio-only downloads</div>
          </div>
          <select
            className="select-input"
            style={{ width: 200 }}
            value={settings.defaultAudioFormat}
            onChange={(e) => onUpdateSettings({ defaultAudioFormat: e.target.value as AudioFormat })}
          >
            <option value="original">Original</option>
            <option value="mp3">MP3</option>
            <option value="m4a">M4A</option>
            <option value="flac">FLAC</option>
            <option value="wav">WAV</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Default Audio Quality</div>
            <div className="setting-desc">Bitrate or quality preset for audio conversion</div>
          </div>
          <select
            className="select-input"
            style={{ width: 200 }}
            value={settings.defaultAudioQuality}
            onChange={(e) => onUpdateSettings({ defaultAudioQuality: e.target.value as AudioQuality })}
          >
            <option value="best">Best available</option>
            <option value="320">320 kbps</option>
            <option value="256">256 kbps</option>
            <option value="192">192 kbps</option>
            <option value="original">Original</option>
          </select>
        </div>
      </section>

      {/* Downloads */}
      <section id="sec-downloads" className="card settings-section">
        <h2 className="card-title">Downloads & Resilience</h2>

        <div className="setting-row">
          <div>
            <div className="setting-label">Maximum Simultaneous Downloads</div>
            <div className="setting-desc">Number of concurrent active downloads (1–6)</div>
          </div>
          <input
            type="number"
            min={1}
            max={6}
            className="text-input"
            style={{ width: 90 }}
            value={settings.maxConcurrentDownloads}
            onChange={(e) =>
              onUpdateSettings({ maxConcurrentDownloads: Number(e.target.value) || 2 })
            }
          />
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Connection Retry Attempts</div>
            <div className="setting-desc">Automatic retries on transient network errors</div>
          </div>
          <input
            type="number"
            min={0}
            max={20}
            className="text-input"
            style={{ width: 90 }}
            value={settings.retryAttempts}
            onChange={(e) => onUpdateSettings({ retryAttempts: Number(e.target.value) || 0 })}
          />
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Fragment Retry Attempts</div>
            <div className="setting-desc">Automatic retries for individual DASH/HLS fragments</div>
          </div>
          <input
            type="number"
            min={0}
            max={20}
            className="text-input"
            style={{ width: 90 }}
            value={settings.fragmentRetryAttempts}
            onChange={(e) =>
              onUpdateSettings({ fragmentRetryAttempts: Number(e.target.value) || 0 })
            }
          />
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Resume Interrupted Downloads</div>
            <div className="setting-desc">Continue partial downloads when supported by the server</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.resumeInterrupted}
              onChange={(e) => onUpdateSettings({ resumeInterrupted: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Create Playlist Subfolders</div>
            <div className="setting-desc">Organize playlist downloads into a folder named after the playlist</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.playlistSubfolder}
              onChange={(e) => onUpdateSettings({ playlistSubfolder: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Open Folder After Completion</div>
            <div className="setting-desc">Automatically reveal finished files in File Explorer</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.autoOpenFolder}
              onChange={(e) => onUpdateSettings({ autoOpenFolder: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>
      </section>

      {/* Dependencies */}
      <section id="sec-deps" className="card settings-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Bundled Dependencies
          </h2>
          <button type="button" className="btn btn-sm" onClick={handleRecheckDeps} disabled={checkingDeps}>
            <RefreshCw size={13} className={checkingDeps ? 'spin' : ''} />{' '}
            {checkingDeps ? 'Verifying...' : 'Retry Verification'}
          </button>
        </div>

        {!depsReport ? (
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
            Verifying bundled yt-dlp, FFmpeg, FFprobe, and Deno executables...
          </div>
        ) : (
          depsReport.dependencies.map((dep) => (
            <div key={dep.id} className="setting-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {dep.status === 'ok' ? (
                    <CheckCircle2 size={15} style={{ color: 'var(--success)' }} />
                  ) : (
                    <XCircle size={15} style={{ color: 'var(--danger)' }} />
                  )}
                  <span className="setting-label">{dep.name}</span>
                  <span className="badge">{dep.license}</span>
                </div>
                <div className="setting-desc mono selectable" style={{ marginTop: 4 }}>
                  {dep.version ? `Version: ${dep.version}` : 'Version: Not detected'}
                </div>
                {dep.status !== 'ok' && (
                  <div className="setting-desc selectable" style={{ marginTop: 3, color: '#fca5a5' }}>
                    Error: {dep.message}
                  </div>
                )}
                <div className="setting-desc mono selectable" style={{ fontSize: 11, marginTop: 2 }}>
                  Path: {dep.executablePath}
                </div>
              </div>
              <span className={`badge ${dep.status === 'ok' ? 'badge-success' : 'badge-danger'}`}>
                {dep.status === 'ok' ? 'Installed / Ready' : dep.status === 'missing' ? 'Missing' : 'Failed'}
              </span>
            </div>
          ))
        )}
      </section>

      {/* Updates & Maintenance */}
      <UpdatesMaintenanceSection
        settings={settings}
        overview={updateOverview}
        onUpdateSettings={onUpdateSettings}
      />

      {/* Advanced */}
      <section id="sec-advanced" className="card settings-section">
        <h2 className="card-title">Advanced & Diagnostics</h2>

        <div className="setting-row">
          <div>
            <div className="setting-label">Diagnostic Logging</div>
            <div className="setting-desc">Record detailed yt-dlp and FFmpeg output for troubleshooting</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.diagnosticLogging}
              onChange={(e) => onUpdateSettings({ diagnosticLogging: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={handleToggleLogs}>
            <Terminal size={13} /> {logs ? 'Hide Recent Logs' : 'View Recent Logs'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => window.ravenfall.openLogFile()}>
            Open Log File
          </button>
          <button type="button" className="btn btn-sm" onClick={() => window.ravenfall.openAppDataDir()}>
            <FolderOpen size={13} /> Open App Data Directory
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={onResetSettings}>
            <RotateCcw size={13} /> Reset Settings
          </button>
        </div>

        {logs && (
          <div
            className="mono selectable"
            style={{
              maxHeight: 240,
              overflowY: 'auto',
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: 12,
              fontSize: 11.5,
              lineHeight: 1.5,
            }}
          >
            {logs.length === 0 ? (
              <div style={{ color: 'var(--text-muted)' }}>No log entries recorded yet.</div>
            ) : (
              logs.map((entry, idx) => (
                <div key={`${entry.timestamp}-${idx}`}>
                  <span style={{ color: 'var(--text-muted)' }}>[{entry.timestamp}]</span>{' '}
                  <span style={{ color: 'var(--accent-bright)' }}>[{entry.scope}]</span> {entry.message}
                </div>
              ))
            )}
          </div>
        )}
      </section>
        </div>
      </div>
    </div>
  );
}
