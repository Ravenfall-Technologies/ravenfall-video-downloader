import {
  Download,
  History,
  Home,
  Info,
  ListOrdered,
  Settings,
} from 'lucide-react';
import type { DependencyReport, NavTab } from '../../shared/types';
import { BrandIcon } from './BrandIcon';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeCount: number;
  queueCount: number;
  depsReport: DependencyReport | null;
}

const PRIMARY_NAV: Array<{ id: NavTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'queue', label: 'Queue', icon: ListOrdered },
  { id: 'history', label: 'History', icon: History },
];

const SYSTEM_NAV: Array<{ id: NavTab; label: string; icon: typeof Home }> = [
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'about', label: 'About', icon: Info },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  activeCount,
  queueCount,
  depsReport,
}: SidebarProps) {
  const isChecking = depsReport === null;
  const allReady = depsReport?.allReady ?? false;

  const renderItem = (item: { id: NavTab; label: string; icon: typeof Home }) => {
    const Icon = item.icon;
    const badge =
      item.id === 'downloads' && activeCount > 0
        ? activeCount
        : item.id === 'queue' && queueCount > 0
          ? queueCount
          : null;

    return (
      <button
        key={item.id}
        type="button"
        className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
        onClick={() => onSelectTab(item.id)}
        aria-current={activeTab === item.id ? 'page' : undefined}
      >
        <Icon size={16} />
        <span>{item.label}</span>
        {badge !== null && <span className="nav-badge">{badge}</span>}
      </button>
    );
  };

  return (
    <aside className="sidebar" aria-label="Primary Navigation">
      <div className="brand-header">
        <BrandIcon size={32} />
        <div>
          <div className="brand-title">Ravenfall</div>
          <div className="brand-subtitle">Video Downloader</div>
        </div>
      </div>

      <nav className="nav-list">
        <div className="nav-group-label">Media</div>
        {PRIMARY_NAV.map(renderItem)}
        <div className="nav-divider" />
        <div className="nav-group-label">System</div>
        {SYSTEM_NAV.map(renderItem)}
      </nav>

      <div className="sidebar-footer">
        <button
          type="button"
          className="engine-pill"
          onClick={() => onSelectTab('settings')}
          title="View bundled engine status in Settings"
        >
          <span className={`status-dot ${isChecking ? 'checking' : allReady ? 'ok' : 'error'}`} />
          <span>{isChecking ? 'Verifying Engines...' : allReady ? 'Engine Ready' : 'Check Dependencies'}</span>
        </button>
      </div>
    </aside>
  );
}
