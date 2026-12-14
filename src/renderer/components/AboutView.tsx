import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { AppInfo, DependencyReport } from '../../shared/types';
import { BrandIcon } from './BrandIcon';

interface AboutViewProps {
  depsReport: DependencyReport | null;
}

export function AboutView({ depsReport }: AboutViewProps) {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    window.ravenfall.getAppInfo().then(setAppInfo).catch(() => {});
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">About</h1>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <BrandIcon size={56} />
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>Ravenfall Video Downloader</h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)' }}>
            Version {appInfo?.version ?? '1.0.0'} • Developed by{' '}
            <a
              href="https://ravenfall.uk"
              target="_blank"
              rel="noopener noreferrer"
              className="brand-link"
            >
              Ravenfall Technologies
            </a>
          </p>
          {appInfo && (
            <p className="mono" style={{ margin: '6px 0 0', color: 'var(--text-muted)', fontSize: 12 }}>
              Electron {appInfo.electronVersion} • Node {appInfo.nodeVersion} • {appInfo.platform} ({appInfo.arch})
            </p>
          )}
        </div>
      </div>

      <div className="card">
        <h3 className="card-title">Self-Contained Universal Architecture</h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
          Ravenfall Video Downloader bundles yt-dlp, FFmpeg, FFprobe, and Deno directly inside the application package. No external Python, Node.js, or system PATH configuration is required. Website compatibility is powered by yt-dlp&apos;s universal extractor engine for publicly accessible media.
        </p>
      </div>

      <div className="card">
        <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={17} style={{ color: 'var(--accent-bright)' }} />
          Bundled Components & Licensing
        </h3>
        <div className="settings-section">
          {depsReport?.dependencies.map((dep) => (
            <div key={dep.id} className="setting-row">
              <div>
                <div className="setting-label">{dep.name}</div>
                <div className="setting-desc mono">{dep.version ?? dep.message}</div>
              </div>
              <span className="badge">{dep.license}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
