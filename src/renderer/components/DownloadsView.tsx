import {
  CheckCircle2,
  FolderOpen,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
  Download,
} from 'lucide-react';
import type { DownloadJob } from '../../shared/types';
import { formatBytes, formatEta, formatSpeed } from '../utils/formatters';

interface DownloadsViewProps {
  jobs: DownloadJob[];
}

function getStatusBadgeClass(status: DownloadJob['status']): string {
  switch (status) {
    case 'completed':
      return 'badge badge-success';
    case 'failed':
      return 'badge badge-danger';
    case 'cancelled':
      return 'badge badge-warning';
    default:
      return 'badge badge-accent';
  }
}

export function DownloadsView({ jobs }: DownloadsViewProps) {
  const activeJobs = jobs.filter(
    (j) =>
      j.status === 'analysing' ||
      j.status === 'downloading' ||
      j.status === 'merging' ||
      j.status === 'converting' ||
      j.status === 'queued',
  );
  const recentFinished = jobs.filter(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled',
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Downloads</h1>
          <p className="page-subtitle">
            Real-time progress, FFmpeg stream merging, and active transfers.
          </p>
        </div>
        {recentFinished.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => window.ravenfall.clearCompletedQueue()}
          >
            <Trash2 size={14} /> Clear Finished
          </button>
        )}
      </div>

      {jobs.length === 0 ? (
        <div className="card empty-state">
          <Download size={36} style={{ color: 'var(--accent)', opacity: 0.9 }} />
          <h3>No Active Downloads</h3>
          <p>Start a download from the Home screen to monitor live progress here.</p>
        </div>
      ) : (
        <>
          {activeJobs.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="nav-group-label" style={{ padding: 0 }}>
                  Active Transfers
                </span>
                <span className="badge badge-accent">{activeJobs.length}</span>
              </div>
              <div className="item-list">
                {activeJobs.map((job) => (
                  <div key={job.id} className="job-card">
                    <div className="job-header">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="job-title" title={job.filename || job.request.title}>
                          {job.filename || job.request.title}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {job.stageLabel}
                          {job.request.playlistIndex && job.request.playlistTotal
                            ? ` • Item ${job.request.playlistIndex} of ${job.request.playlistTotal}`
                            : ''}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className={getStatusBadgeClass(job.status)}>{job.status}</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => window.ravenfall.cancelDownload(job.id)}
                        >
                          <XCircle size={13} /> Cancel
                        </button>
                      </div>
                    </div>

                    <div className="progress-track" aria-label="Download progress">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.max(0, Math.min(100, job.progressPercent))}%` }}
                      />
                    </div>

                    <div className="job-meta-row">
                      <span className="mono">{job.progressPercent.toFixed(1)}%</span>
                      <span>
                        {formatBytes(job.downloadedBytes)} / {formatBytes(job.totalBytes)}
                      </span>
                      <span>Speed: {formatSpeed(job.speedBytesPerSec)}</span>
                      <span>ETA: {formatEta(job.etaSeconds)}</span>
                      <span>{job.request.extractorKey}</span>
                      {job.warningCount > 0 && (
                        <span className="badge badge-warning">{job.warningCount} warning(s)</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {recentFinished.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: activeJobs.length > 0 ? 6 : 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="nav-group-label" style={{ padding: 0 }}>
                  Completed &amp; Recent
                </span>
                <span className="badge">{recentFinished.length}</span>
              </div>
              <div className="item-list">
                {recentFinished.map((job) => (
                  <div key={job.id} className="job-card">
                    <div className="job-header">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="job-title">{job.filename || job.request.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {job.status === 'failed' && job.errorMessage
                            ? job.errorMessage
                            : job.outputPath || job.request.outputDir}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className={getStatusBadgeClass(job.status)}>
                          {job.status === 'completed' && <CheckCircle2 size={12} />}
                          {job.status}
                        </span>

                        {job.status === 'completed' && job.outputPath && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => window.ravenfall.openFile(job.outputPath!)}
                              title="Open file"
                            >
                              <Play size={13} /> Open
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => window.ravenfall.showInFolder(job.outputPath!)}
                              title="Show in folder"
                            >
                              <FolderOpen size={13} /> Folder
                            </button>
                          </>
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
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
