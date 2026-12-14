import { useEffect, useState, useCallback } from 'react';
import type {
  AppSettings,
  DependencyReport,
  DownloadJob,
  DownloadRequest,
  NavTab,
  UpdateNotificationEvent,
  UpdateOverview,
} from '../shared/types';
import { Sidebar } from './components/Sidebar';
import { BrandIcon } from './components/BrandIcon';
import { HomeView } from './components/HomeView';
import { DownloadsView } from './components/DownloadsView';
import { QueueView } from './components/QueueView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { AboutView } from './components/AboutView';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [depsReport, setDepsReport] = useState<DependencyReport | null>(null);
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [updateOverview, setUpdateOverview] = useState<UpdateOverview | null>(null);
  const [notifications, setNotifications] = useState<UpdateNotificationEvent[]>([]);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    let unsubscribeQueue: (() => void) | undefined;
    let unsubscribeDeps: (() => void) | undefined;
    let unsubscribeUpdates: (() => void) | undefined;
    let unsubscribeNotify: (() => void) | undefined;

    async function bootstrap() {
      if (!window.ravenfall) {
        setBootError('Preload bridge (window.ravenfall) failed to initialize.');
        return;
      }
      try {
        const [loadedSettings, initialJobs, initialUpdates] = await Promise.all([
          window.ravenfall.getSettings(),
          window.ravenfall.listQueue(),
          window.ravenfall.getUpdateOverview(),
        ]);
        setSettings(loadedSettings);
        setJobs(initialJobs);
        setUpdateOverview(initialUpdates);

        unsubscribeQueue = window.ravenfall.onQueueUpdated((updatedJobs) => {
          setJobs(updatedJobs);
        });
        unsubscribeDeps = window.ravenfall.onDepsUpdated((report) => {
          setDepsReport(report);
        });
        unsubscribeUpdates = window.ravenfall.onUpdatesUpdated((overview) => {
          setUpdateOverview(overview);
        });
        unsubscribeNotify = window.ravenfall.onUpdateNotification((ev) => {
          setNotifications((prev) => [...prev.slice(-3), ev]);
          setTimeout(() => {
            setNotifications((prev) => prev.filter((item) => item.id !== ev.id));
          }, 7000);
        });

        const loadedDeps = await window.ravenfall.checkDependencies(false);
        setDepsReport(loadedDeps);
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Failed to initialize application.');
      }
    }

    void bootstrap();

    return () => {
      unsubscribeQueue?.();
      unsubscribeDeps?.();
      unsubscribeUpdates?.();
      unsubscribeNotify?.();
    };
  }, []);

  useEffect(() => {
    if (!settings) return;
    document.documentElement.setAttribute('data-theme', settings.darkTheme ? 'dark' : 'light');
  }, [settings]);

  const handleUpdateSettings = useCallback(async (partial: Partial<AppSettings>) => {
    const next = await window.ravenfall.updateSettings(partial);
    setSettings(next);
  }, []);

  const handleResetSettings = useCallback(async () => {
    const next = await window.ravenfall.resetSettings();
    setSettings(next);
  }, []);

  const handleRefreshDeps = useCallback(async () => {
    const report = await window.ravenfall.checkDependencies(true);
    setDepsReport(report);
  }, []);

  const handleEnqueue = useCallback(async (requests: DownloadRequest[]) => {
    if (requests.length === 1 && requests[0]) {
      await window.ravenfall.addDownload(requests[0]);
    } else if (requests.length > 1) {
      await window.ravenfall.addBatchDownloads(requests);
    }
  }, []);

  if (bootError) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div className="alert alert-error" style={{ maxWidth: 520 }}>
          <div>
            <strong>Startup Error</strong>
            <div style={{ marginTop: 4 }}>{bootError}</div>
          </div>
        </div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ color: 'var(--text-secondary)' }}>Loading Ravenfall Video Downloader...</div>
      </div>
    );
  }

  const activeCount = jobs.filter((j) =>
    ['analysing', 'downloading', 'merging', 'converting'].includes(j.status),
  ).length;
  const queueCount = jobs.filter((j) => j.status === 'queued').length;
  const tabLabels: Record<NavTab, string> = {
    home: 'Home',
    downloads: 'Downloads',
    queue: 'Queue',
    history: 'History',
    settings: 'Settings',
    about: 'About',
  };

  return (
    <div className="app-shell">
      <header className="client-topbar">
        <div className="topbar-left">
          <BrandIcon size={18} />
          <span className="topbar-app-name">Ravenfall Video Downloader</span>
          <span className="topbar-sep">/</span>
          <span className="topbar-section">{tabLabels[activeTab]}</span>
        </div>
        <div className="topbar-right">
          {activeCount > 0 && (
            <button
              type="button"
              className="badge badge-accent"
              style={{ cursor: 'pointer' }}
              onClick={() => setActiveTab('downloads')}
            >
              {activeCount} Active Download{activeCount > 1 ? 's' : ''}
            </button>
          )}
        </div>
      </header>

      <div className="client-body">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          activeCount={activeCount}
          queueCount={queueCount}
          depsReport={depsReport}
        />

        <main className="main-content">
          {activeTab === 'home' && (
            <HomeView
              settings={settings}
              depsReport={depsReport}
              onUpdateSettings={handleUpdateSettings}
              onEnqueue={handleEnqueue}
              onNavigateDownloads={() => setActiveTab('downloads')}
              onNavigateSettings={() => setActiveTab('settings')}
              onRefreshDeps={handleRefreshDeps}
            />
          )}

          {activeTab === 'downloads' && <DownloadsView jobs={jobs} />}

          {activeTab === 'queue' && <QueueView jobs={jobs} />}

          {activeTab === 'history' && (
            <HistoryView
              settings={settings}
              onNavigateDownloads={() => setActiveTab('downloads')}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              depsReport={depsReport}
              updateOverview={updateOverview}
              onUpdateSettings={handleUpdateSettings}
              onResetSettings={handleResetSettings}
              onRefreshDeps={handleRefreshDeps}
            />
          )}

          {activeTab === 'about' && <AboutView depsReport={depsReport} />}
        </main>
      </div>

      {notifications.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {notifications.map((n) => (
            <div key={n.id} className={`toast toast-${n.level}`}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{n.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{n.message}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setNotifications((prev) => prev.filter((item) => item.id !== n.id))}
                aria-label="Dismiss notification"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
