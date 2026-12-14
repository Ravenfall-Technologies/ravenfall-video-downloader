import { useState } from 'react';
import {
  FolderOpen,
  ListOrdered,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DownloadJob, JobStatus } from '../../shared/types';
import { formatBytes, formatDate } from '../utils/formatters';

interface QueueViewProps {
  jobs: DownloadJob[];
}

export function QueueView({ jobs }: QueueViewProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');

  const filtered = jobs.filter((job) => {
    if (filter === 'all') return true;
    if (filter === 'active') {
      return ['queued', 'analysing', 'downloading', 'merging', 'converting'].includes(job.status);
    }
    if (filter === 'completed') return job.status === 'completed';
    return job.status === 'failed' || job.status === 'cancelled';
  });

  const badgeClass = (status: JobStatus) => {
    if (status === 'completed') return 'badge badge-success';
    if (status === 'failed') return 'badge badge-danger';
    if (status === 'cancelled') return 'badge badge-warning';
    return 'badge badge-accent';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Download Queue</h1>
          <p className="page-subtitle">
            Manage queued, active, completed, and failed jobs. Queue state persists across restarts.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => window.ravenfall.clearCompletedQueue()}
          disabled={!jobs.some((j) => j.status === 'completed' || j.status === 'cancelled')}
        >
          <Trash2 size={14} /> Clear Completed
        </button>
      </div>

      <div className="segmented">
        <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
          All ({jobs.length})
        </button>
        <button type="button" className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>
          Active & Queued
        </button>
        <button type="button" className={filter === 'completed' ? 'active' : ''} onClick={() => setFilter('completed')}>
          Completed
        </button>
        <button type="button" className={filter === 'failed' ? 'active' : ''} onClick={() => setFilter('failed')}>
          Failed / Cancelled
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <ListOrdered size={36} style={{ color: 'var(--accent)', opacity: 0.9 }} />
          <h3>Queue is Empty</h3>
          <p>No jobs match the selected filter.</p>
        </div>
      ) : (
        <div className="item-list">
          {filtered.map((job, idx) => (
            <div key={job.id} className="job-card">
              <div className="job-header">
                <span className="mono" style={{ color: 'var(--text-muted)', minWidth: 26 }}>
                  #{idx + 1}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="job-title">{job.filename || job.request.title}</div>
                  <div className="job-meta-row" style={{ marginTop: 4 }}>
                    <span>{job.request.extractorKey}</span>
                    <span>{job.request.downloadType.toUpperCase()}</span>
                    <span>{formatBytes(job.totalBytes)}</span>
                    <span>{formatDate(job.createdAt)}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={badgeClass(job.status)}>{job.status}</span>

                  {['queued', 'downloading', 'analysing', 'merging', 'converting'].includes(job.status) && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => window.ravenfall.cancelDownload(job.id)}
                    >
                      <XCircle size={13} /> Cancel
                    </button>
                  )}

                  {(job.status === 'failed' || job.status === 'cancelled') && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => window.ravenfall.retryDownload(job.id)}
                    >
                      <RotateCcw size={13} /> Retry
                    </button>
                  )}

                  {job.status === 'completed' && job.outputPath && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => window.ravenfall.openFile(job.outputPath!)}
                      >
                        <Play size={13} /> Open
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => window.ravenfall.showInFolder(job.outputPath!)}
                      >
                        <FolderOpen size={13} /> Folder
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => window.ravenfall.removeQueueItem(job.id)}
                    title="Remove from queue"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {job.errorMessage && (
                <div style={{ fontSize: 12.5, color: '#fca5a5' }}>{job.errorMessage}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
