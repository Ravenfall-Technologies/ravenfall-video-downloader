import { useState, useEffect, useCallback } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  History,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  DependencyUpdateId,
  UpdateCheckInterval,
  UpdateComponentStatus,
  UpdateHistoryEntry,
  UpdateOverview,
  YtDlpChannel,
} from '../../shared/types';
import { formatBytes, formatDate } from '../utils/formatters';

interface UpdatesMaintenanceSectionProps {
  settings: AppSettings;
  overview: UpdateOverview | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
}

function statusLabel(status: UpdateComponentStatus): string {
  switch (status) {
    case 'not_configured':
      return 'Not configured';
    case 'not_checked':
      return 'Not checked';
    case 'up_to_date':
      return 'Up to date';
    case 'update_available':
      return 'Update available';
    case 'downloading':
      return 'Downloading';
    case 'verifying':
      return 'Verifying';
    case 'installing':
      return 'Installing';
    case 'restart_required':
      return 'Restart required';
    case 'failed':
      return 'Check failed';
    case 'rolled_back':
      return 'Rolled back';
  }
}

function statusBadgeClass(status: UpdateComponentStatus): string {
  if (status === 'up_to_date') return 'badge badge-success';
  if (status === 'failed') return 'badge badge-danger';
  if (status === 'rolled_back') return 'badge badge-warning';
  if (status === 'not_configured' || status === 'not_checked') return 'badge';
  return 'badge badge-accent';
}

export function UpdatesMaintenanceSection({
  settings,
  overview,
  onUpdateSettings,
}: UpdatesMaintenanceSectionProps) {
  const [checking, setChecking] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [dismissedAppBanner, setDismissedAppBanner] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<UpdateHistoryEntry[]>([]);

  const loadHistory = useCallback(async () => {
    const list = await window.ravenfall.listUpdateHistory();
    setHistory(list);
  }, []);

  useEffect(() => {
    if (showHistory) {
      void loadHistory();
    }
  }, [showHistory, overview, loadHistory]);

  const handleCheckAll = async () => {
    setChecking(true);
    setDismissedAppBanner(false);
    try {
      await window.ravenfall.checkAllUpdates();
    } finally {
      setChecking(false);
    }
  };

  const handleUpdateDep = async (id: DependencyUpdateId) => {
    await window.ravenfall.updateDependency(id);
  };

  const handleRollbackDep = async (id: DependencyUpdateId) => {
    await window.ravenfall.rollbackDependency(id);
  };

  const appState = overview?.app;
  const deps = overview?.dependencies ?? [];
  const anyDepUpdateAvailable = deps.some((d) => d.status === 'update_available' || d.status === 'failed');

  return (
    <section id="sec-updates" className="card settings-section">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>
            Updates &amp; Maintenance
          </h2>
          <div className="setting-desc">
            Last checked: {overview?.lastCheckedAt ? formatDate(overview.lastCheckedAt) : 'Never'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={handleCheckAll} disabled={checking}>
            <RefreshCw size={13} className={checking ? 'spin' : ''} />{' '}
            {checking ? 'Checking...' : 'Check for Updates'}
          </button>
          {anyDepUpdateAvailable && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void window.ravenfall.updateAllDependencies()}
            >
              <ArrowDownToLine size={13} /> Update All Components
            </button>
          )}
        </div>
      </div>

      {/* Application Updates */}
      {appState && (
        <div
          style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="setting-label">Ravenfall Video Downloader (Application)</div>
              <div className="setting-desc mono">
                Installed: v{appState.currentVersion}
                {appState.availableVersion ? ` • Available: v${appState.availableVersion}` : ''}
              </div>
              {!appState.feedConfigured ? (
                <div className="setting-desc">
                  Remote application updates are unavailable until an HTTPS release feed URL is configured below.
                </div>
              ) : (
                <div className="setting-desc">
                  Source: {settings.appUpdateFeedUrl ? settings.appUpdateFeedUrl : 'GitHub Releases (Ravenfall-Technologies/ravenfall-video-downloader)'}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className={statusBadgeClass(appState.status)}>{statusLabel(appState.status)}</span>
              {appState.releaseNotes && (
                <button type="button" className="btn btn-sm" onClick={() => setShowNotes((v) => !v)}>
                  {showNotes ? 'Hide Notes' : 'Release Notes'}
                </button>
              )}
              {appState.status === 'update_available' && !dismissedAppBanner && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void window.ravenfall.downloadAppUpdate()}
                  >
                    Download Update
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setDismissedAppBanner(true)}>
                    Remind Me Later
                  </button>
                </>
              )}
              {appState.status === 'restart_required' && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void window.ravenfall.installAppUpdate()}
                >
                  Install &amp; Restart
                </button>
              )}
            </div>
          </div>

          {appState.status === 'downloading' && (
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${appState.progressPercent}%` }} />
            </div>
          )}

          {appState.errorMessage && (
            <div style={{ fontSize: 12.5, color: '#fca5a5' }}>{appState.errorMessage}</div>
          )}

          {showNotes && appState.releaseNotes && (
            <div className="mono selectable" style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
              {appState.releaseNotes}
            </div>
          )}
        </div>
      )}

      {/* Managed Dependencies */}
      {deps.map((dep) => (
        <div key={dep.id} className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {dep.status === 'up_to_date' && <CheckCircle2 size={15} style={{ color: 'var(--success)' }} />}
                <span className="setting-label">{dep.name}</span>
                <span className={statusBadgeClass(dep.status)}>{statusLabel(dep.status)}</span>
                {dep.pendingWhenIdle && <span className="badge badge-warning">Pending idle queue</span>}
              </div>
              <div className="setting-desc mono" style={{ marginTop: 3 }}>
                Current: {dep.currentVersion ?? 'Bundled'}
                {dep.availableVersion ? ` • Latest: ${dep.availableVersion}` : ''}
                {dep.previousVersion ? ` • Backup: ${dep.previousVersion}` : ''}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {(dep.status === 'update_available' || dep.status === 'failed') && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void (dep.availableVersion ? handleUpdateDep(dep.id) : handleCheckAll())}
                >
                  {dep.status === 'failed' ? (dep.availableVersion ? 'Retry Update' : 'Retry Check') : 'Update'}
                </button>
              )}
              {dep.hasBackup && (
                <button type="button" className="btn btn-sm" onClick={() => void handleRollbackDep(dep.id)}>
                  <RotateCcw size={13} /> Rollback
                </button>
              )}
            </div>
          </div>

          {dep.status === 'downloading' && (
            <div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${dep.progressPercent}%` }} />
              </div>
              <div className="setting-desc mono" style={{ marginTop: 4 }}>
                {dep.progressPercent.toFixed(1)}% ({formatBytes(dep.downloadedBytes)} / {formatBytes(dep.totalBytes)})
              </div>
            </div>
          )}

          {dep.errorMessage && (
            <div style={{ fontSize: 12.5, color: '#fca5a5' }}>{dep.errorMessage}</div>
          )}
        </div>
      ))}

      {/* Preferences */}
      <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
        <div className="setting-row">
          <div>
            <div className="setting-label">Automatically Check for Updates</div>
            <div className="setting-desc">Run background update checks without blocking startup</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.autoCheckUpdates}
              onChange={(e) => void onUpdateSettings({ autoCheckUpdates: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Check Interval</div>
            <div className="setting-desc">How often automatic update checks run</div>
          </div>
          <select
            className="select-input"
            style={{ width: 180 }}
            value={settings.updateCheckInterval}
            onChange={(e) => void onUpdateSettings({ updateCheckInterval: e.target.value as UpdateCheckInterval })}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="manual">Manually</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Automatically Download Application Updates</div>
            <div className="setting-desc">Download verified app updates in the background</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.autoDownloadUpdates}
              onChange={(e) => void onUpdateSettings({ autoDownloadUpdates: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Ask Before Installing Updates</div>
            <div className="setting-desc">Prompt before restarting to apply updates</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.askBeforeInstallingUpdates}
              onChange={(e) => void onUpdateSettings({ askBeforeInstallingUpdates: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">Allow Updates Only When Download Queue is Idle</div>
            <div className="setting-desc">Defer dependency activation until active downloads finish</div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={settings.updateOnlyWhenIdle}
              onChange={(e) => void onUpdateSettings({ updateOnlyWhenIdle: e.target.checked })}
            />
            <span className="toggle-track" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">yt-dlp Release Channel</div>
            <div className="setting-desc">Stable is recommended; Nightly provides the latest extractor fixes</div>
          </div>
          <select
            className="select-input"
            style={{ width: 180 }}
            value={settings.ytDlpChannel}
            onChange={(e) => void onUpdateSettings({ ytDlpChannel: e.target.value as YtDlpChannel })}
          >
            <option value="stable">Stable</option>
            <option value="nightly">Nightly</option>
          </select>
        </div>

        <div className="setting-row">
          <div style={{ flex: 1 }}>
            <div className="setting-label">Application Update Feed URL (HTTPS)</div>
            <div className="setting-desc">Optional generic release feed URL for electron-updater</div>
          </div>
          <input
            type="text"
            className="text-input mono"
            style={{ width: 280 }}
            placeholder="https://updates.example.com/win"
            value={settings.appUpdateFeedUrl}
            onChange={(e) => void onUpdateSettings({ appUpdateFeedUrl: e.target.value })}
          />
        </div>

        <div className="setting-row">
          <div style={{ flex: 1 }}>
            <div className="setting-label">Signed Dependency Manifest URL (HTTPS)</div>
            <div className="setting-desc">Optional Ravenfall Ed25519-signed manifest (leave blank for official providers)</div>
          </div>
          <input
            type="text"
            className="text-input mono"
            style={{ width: 280 }}
            placeholder="Official GitHub / gyan.dev providers"
            value={settings.dependencyManifestUrl}
            onChange={(e) => void onUpdateSettings({ dependencyManifestUrl: e.target.value })}
          />
        </div>
      </div>

      {/* Update History */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button type="button" className="btn btn-sm" onClick={() => setShowHistory((v) => !v)}>
          <History size={13} /> {showHistory ? 'Hide Update History' : 'View Update History'}
        </button>
        {showHistory && history.length > 0 && (
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={async () => {
              await window.ravenfall.clearUpdateHistory();
              await loadHistory();
            }}
          >
            <Trash2 size={13} /> Clear Update History
          </button>
        )}
      </div>

      {showHistory && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {history.length === 0 ? (
            <div className="setting-desc">No update events recorded yet.</div>
          ) : (
            history.map((entry) => (
              <div
                key={entry.id}
                style={{
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 10,
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                  <span>
                    {entry.componentName}: {entry.previousVersion ?? '—'} → {entry.newVersion ?? '—'}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>{formatDate(entry.updateDate)}</span>
                </div>
                <div className="mono" style={{ color: 'var(--text-secondary)', marginTop: 3 }}>
                  Source: {entry.updateSource} • Download: {entry.downloadStatus} • Verify: {entry.verificationStatus} • Install: {entry.installationStatus} • Rollback: {entry.rollbackStatus}
                </div>
                {entry.errorDetails && (
                  <div style={{ color: '#fca5a5', marginTop: 3 }}>{entry.errorDetails}</div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
