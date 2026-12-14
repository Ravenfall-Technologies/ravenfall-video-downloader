import { useState, useEffect, useCallback } from 'react';
import {
  Copy,
  FolderOpen,
  History,
  Play,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { AppSettings, HistoryItem } from '../../shared/types';
import { formatBytes, formatDate } from '../utils/formatters';

interface HistoryViewProps {
  settings: AppSettings;
  onNavigateDownloads: () => void;
}

export function HistoryView({ settings, onNavigateDownloads }: HistoryViewProps) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    const list = await window.ravenfall.listHistory();
    setItems(list);
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleCopyUrl = async (item: HistoryItem) => {
    await window.ravenfall.copyText(item.url);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleRemove = async (id: string) => {
    await window.ravenfall.removeHistoryItem(id);
    await loadHistory();
  };

  const handleClearAll = async () => {
    await window.ravenfall.clearHistory();
    await loadHistory();
  };

  const handleOpenFile = async (filePath: string) => {
    const ok = await window.ravenfall.openFile(filePath);
    if (!ok) {
      setNotice('File could not be opened — it may have been moved or deleted.');
      setTimeout(() => setNotice(null), 3500);
    }
  };

  const handleShowInFolder = async (filePath: string) => {
    const ok = await window.ravenfall.showInFolder(filePath);
    if (!ok) {
      setNotice('File location no longer exists on disk.');
      setTimeout(() => setNotice(null), 3500);
    }
  };

  const handleRetry = async (item: HistoryItem) => {
    await window.ravenfall.addDownload({
      url: item.url,
      title: item.title,
      thumbnail: item.thumbnail,
      extractorKey: item.extractorKey,
      downloadType: item.downloadType,
      videoQuality: settings.defaultVideoQuality,
      audioQuality: settings.defaultAudioQuality,
      videoContainer: settings.defaultVideoContainer,
      audioFormat: settings.defaultAudioFormat,
      outputDir: settings.downloadDir,
      cookiesBrowser: settings.cookiesBrowser,
      preserveOriginalStreams: settings.preserveOriginalStreams,
    });
    onNavigateDownloads();
  };

  const filtered = items.filter((item) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      item.url.toLowerCase().includes(q) ||
      item.extractorKey.toLowerCase().includes(q)
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Download History</h1>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={handleClearAll}
          disabled={items.length === 0}
        >
          <Trash2 size={14} /> Clear History
        </button>
      </div>

      <div className="input-wrap">
        <Search size={16} className="input-icon-left" />
        <input
          type="text"
          className="text-input with-icon"
          placeholder="Search history by title, website, or URL..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {notice && (
        <div className="alert alert-warning" role="status">
          <div>{notice}</div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <History size={36} style={{ color: 'var(--accent)', opacity: 0.9 }} />
          <h3>No History Entries</h3>
          <p>{items.length === 0 ? 'Completed downloads will appear here.' : 'No entries match your search.'}</p>
        </div>
      ) : (
        <div className="item-list">
          {filtered.map((item) => (
            <div key={item.id} className="job-card">
              <div className="job-header">
                {item.thumbnail && (
                  <img
                    src={item.thumbnail}
                    alt=""
                    style={{
                      width: 64,
                      height: 36,
                      objectFit: 'cover',
                      borderRadius: 4,
                      border: '1px solid var(--border-subtle)',
                      flexShrink: 0,
                    }}
                  />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="job-title selectable">{item.title}</div>
                  <div className="job-meta-row" style={{ marginTop: 4 }}>
                    <span className="badge badge-accent">{item.extractorKey}</span>
                    <span>{item.selectedQuality}</span>
                    <span>{formatBytes(item.fileSize)}</span>
                    <span>{formatDate(item.downloadDate)}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    className={`badge ${
                      item.status === 'completed'
                        ? 'badge-success'
                        : item.status === 'failed'
                          ? 'badge-danger'
                          : 'badge-warning'
                    }`}
                  >
                    {item.status}
                  </span>

                  {item.status === 'completed' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleOpenFile(item.fileLocation)}
                      >
                        <Play size={13} /> Open
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleShowInFolder(item.fileLocation)}
                      >
                        <FolderOpen size={13} /> Folder
                      </button>
                    </>
                  )}

                  {item.status !== 'completed' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleRetry(item)}
                    >
                      <RotateCcw size={13} /> Retry
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCopyUrl(item)}
                  >
                    <Copy size={13} /> {copiedId === item.id ? 'Copied' : 'Copy URL'}
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleRemove(item.id)}
                    title="Remove from history (keeps file)"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {item.errorMessage && (
                <div style={{ fontSize: 12.5, color: '#fca5a5' }}>{item.errorMessage}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
