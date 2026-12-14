import { useState, useMemo, useEffect } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  Download,
  Film,
  FolderOpen,
  Globe,
  Link2,
  Loader2,
  Music,
  Search,
} from 'lucide-react';
import type {
  AppSettings,
  AudioFormat,
  AudioQuality,
  DependencyReport,
  DownloadRequest,
  DownloadType,
  MediaInfo,
  VideoContainer,
  VideoQuality,
} from '../../shared/types';
import { formatBytes, formatDuration } from '../utils/formatters';

interface HomeViewProps {
  settings: AppSettings;
  depsReport: DependencyReport | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onEnqueue: (requests: DownloadRequest[]) => Promise<void>;
  onNavigateDownloads: () => void;
  onNavigateSettings: () => void;
  onRefreshDeps: () => Promise<void>;
}

const STANDARD_VIDEO_TIERS: Array<{ value: VideoQuality; minHeight: number; label: string }> = [
  { value: '4320', minHeight: 4320, label: '8K (4320p)' },
  { value: '2160', minHeight: 2160, label: '4K (2160p)' },
  { value: '1440', minHeight: 1440, label: '1440p QHD' },
  { value: '1080', minHeight: 1080, label: '1080p Full HD' },
  { value: '720', minHeight: 720, label: '720p HD' },
  { value: '480', minHeight: 480, label: '480p SD' },
];

export function HomeView({
  settings,
  depsReport,
  onUpdateSettings,
  onEnqueue,
  onNavigateDownloads,
  onNavigateSettings,
  onRefreshDeps,
}: HomeViewProps) {
  const [urlInput, setUrlInput] = useState('');
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);

  const [downloadType, setDownloadType] = useState<DownloadType>('video');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(settings.defaultVideoQuality);
  const [videoContainer, setVideoContainer] = useState<VideoContainer>(settings.defaultVideoContainer);
  const [audioQuality, setAudioQuality] = useState<AudioQuality>(settings.defaultAudioQuality);
  const [audioFormat, setAudioFormat] = useState<AudioFormat>(settings.defaultAudioFormat);
  const [customFormatId, setCustomFormatId] = useState<string>('');
  const [outputDir, setOutputDir] = useState<string>(settings.downloadDir);

  useEffect(() => {
    setOutputDir(settings.downloadDir);
  }, [settings.downloadDir]);

  const [playlistMode, setPlaylistMode] = useState<'all' | 'selected'>('all');
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [retryingDeps, setRetryingDeps] = useState(false);

  const availableVideoQualityOptions = useMemo(() => {
    const opts: Array<{ value: VideoQuality; label: string }> = [
      { value: 'best', label: 'Best available' },
    ];
    if (mediaInfo && !mediaInfo.isPlaylist && mediaInfo.availableResolutions.length > 0) {
      for (const tier of STANDARD_VIDEO_TIERS) {
        if (mediaInfo.availableResolutions.some((h) => h >= tier.minHeight)) {
          opts.push({ value: tier.value, label: tier.label });
        }
      }
      if (mediaInfo.formats.length > 0) {
        opts.push({ value: 'custom', label: 'Custom format selection' });
      }
    } else if (mediaInfo?.isPlaylist) {
      for (const tier of STANDARD_VIDEO_TIERS) {
        opts.push({ value: tier.value, label: tier.label });
      }
    }
    return opts;
  }, [mediaInfo]);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrlInput(text.trim());
    } catch {
      // Clipboard read might be denied if empty
    }
  };

  const handleAnalyse = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setError('Paste a video or playlist URL to analyse.');
      return;
    }

    setError(null);
    setAnalysing(true);
    setMediaInfo(null);

    try {
      const info = await window.ravenfall.analyseUrl(trimmed, settings.cookiesBrowser);
      setMediaInfo(info);

      if (info.isPlaylist) {
        setSelectedIndices(new Set(info.entries.map((entry) => entry.index)));
        setPlaylistMode('all');
      } else {
        if (info.availableResolutions.length === 0 && info.hasAudioOnly) {
          setDownloadType('audio');
        } else {
          setDownloadType('video');
        }
        // Ensure selected quality is valid for this source
        if (
          videoQuality !== 'best' &&
          videoQuality !== 'custom' &&
          info.availableResolutions.length > 0 &&
          !info.availableResolutions.some((h) => h >= Number(videoQuality))
        ) {
          setVideoQuality('best');
        }
        const firstVideoFmt = info.formats.find((f) => f.hasVideo);
        setCustomFormatId(firstVideoFmt?.formatId ?? '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyse this URL.');
    } finally {
      setAnalysing(false);
    }
  };

  const handleBrowseDir = async () => {
    const selected = await window.ravenfall.selectDirectory(outputDir);
    if (selected) {
      setOutputDir(selected);
      await onUpdateSettings({ downloadDir: selected });
    }
  };

  const handleStartDownload = async () => {
    if (!mediaInfo) return;
    setSubmitting(true);
    setError(null);

    try {
      if (mediaInfo.isPlaylist) {
        const chosenEntries =
          playlistMode === 'all'
            ? mediaInfo.entries
            : mediaInfo.entries.filter((entry) => selectedIndices.has(entry.index));

        if (chosenEntries.length === 0) {
          setError('Select at least one playlist video to download.');
          setSubmitting(false);
          return;
        }

        const requests: DownloadRequest[] = chosenEntries.map((entry) => ({
          url: entry.url,
          title: entry.title,
          thumbnail: entry.thumbnail ?? mediaInfo.thumbnail,
          extractorKey: mediaInfo.extractorKey,
          downloadType,
          videoQuality,
          audioQuality,
          videoContainer,
          audioFormat,
          outputDir,
          playlistTitle: mediaInfo.playlistTitle,
          playlistIndex: entry.index,
          playlistTotal: mediaInfo.playlistCount,
          cookiesBrowser: settings.cookiesBrowser,
          preserveOriginalStreams: settings.preserveOriginalStreams,
        }));

        await onEnqueue(requests);
      } else {
        const request: DownloadRequest = {
          url: mediaInfo.webpageUrl,
          title: mediaInfo.title,
          thumbnail: mediaInfo.thumbnail,
          extractorKey: mediaInfo.extractorKey,
          downloadType,
          videoQuality,
          audioQuality,
          videoContainer,
          audioFormat,
          customFormatId: videoQuality === 'custom' ? customFormatId : undefined,
          outputDir,
          cookiesBrowser: settings.cookiesBrowser,
          preserveOriginalStreams: settings.preserveOriginalStreams,
        };
        await onEnqueue([request]);
      }

      onNavigateDownloads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue download.');
    } finally {
      setSubmitting(false);
    }
  };

  const togglePlaylistEntry = (index: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const depsReady = depsReport?.allReady ?? true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <p className="page-subtitle" style={{ margin: 0 }}>
        Analyse and download video or audio from YouTube, Vimeo, TikTok, Twitch, Reddit, SoundCloud, Bilibili, and 1,000+ supported sites.
      </p>

      {!depsReady && depsReport && (
        <div className="alert alert-error" role="alert" style={{ flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Bundled engine check failed.</strong>{' '}
              {depsReport.dependencies
                .filter((d) => d.status !== 'ok')
                .map((d) => `${d.name} (${d.message})`)
                .join(' • ')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, paddingLeft: 28 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={retryingDeps}
              onClick={async () => {
                setRetryingDeps(true);
                try {
                  await onRefreshDeps();
                } finally {
                  setRetryingDeps(false);
                }
              }}
            >
              {retryingDeps ? 'Verifying...' : 'Retry Verification'}
            </button>
            <button type="button" className="btn btn-sm" onClick={onNavigateSettings}>
              Open Settings → Dependencies
            </button>
          </div>
        </div>
      )}

      <form className="card" onSubmit={handleAnalyse}>
        <div className="url-bar">
          <div className="input-wrap">
            <Link2 size={16} className="input-icon-left" />
            <input
              type="text"
              className="text-input with-icon selectable"
              placeholder="Paste a video or playlist URL here..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              aria-label="Media URL"
            />
            <button
              type="button"
              className="input-icon-right"
              onClick={handlePaste}
              title="Paste from clipboard"
              aria-label="Paste from clipboard"
            >
              <ClipboardPaste size={16} />
            </button>
          </div>
          <button type="submit" className="btn btn-primary" disabled={analysing || !depsReady}>
            {analysing ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
            <span>{analysing ? 'Analysing...' : 'Analyse'}</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            <span className="badge">
              <FolderOpen size={13} /> Save to:
            </span>
            <span className="mono selectable" style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {outputDir}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={handleBrowseDir}>
              Browse...
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => window.ravenfall.openFolder(outputDir)}
            >
              Open Folder
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {mediaInfo && (
        <div className="card">
          <div className="media-preview">
            {mediaInfo.thumbnail ? (
              <img src={mediaInfo.thumbnail} alt={mediaInfo.title} className="media-thumb" />
            ) : (
              <div className="media-thumb" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                <Film size={32} />
              </div>
            )}

            <div className="media-meta">
              <h2 className="media-title selectable">{mediaInfo.title}</h2>
              <div className="badge-row">
                <span className="badge badge-accent">
                  <Globe size={12} /> {mediaInfo.extractorKey}
                </span>
                <span className="badge">{mediaInfo.uploader}</span>
                {mediaInfo.duration !== null && (
                  <span className="badge">Duration: {formatDuration(mediaInfo.duration)}</span>
                )}
                {mediaInfo.isPlaylist ? (
                  <span className="badge badge-accent">
                    Playlist: {mediaInfo.playlistCount} videos
                  </span>
                ) : (
                  mediaInfo.estimatedSizeBytes !== null && (
                    <span className="badge">Est. Size: {formatBytes(mediaInfo.estimatedSizeBytes)}</span>
                  )
                )}
              </div>

              {!mediaInfo.isPlaylist && mediaInfo.availableResolutions.length > 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Detected resolutions: {mediaInfo.availableResolutions.map((r) => `${r}p`).join(', ')}
                </div>
              )}
            </div>
          </div>

          {mediaInfo.isPlaylist && (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div className="segmented">
                  <button
                    type="button"
                    className={playlistMode === 'all' ? 'active' : ''}
                    onClick={() => setPlaylistMode('all')}
                  >
                    Download Entire Playlist ({mediaInfo.entries.length})
                  </button>
                  <button
                    type="button"
                    className={playlistMode === 'selected' ? 'active' : ''}
                    onClick={() => setPlaylistMode('selected')}
                  >
                    Select Videos ({selectedIndices.size})
                  </button>
                </div>

                {playlistMode === 'selected' && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSelectedIndices(new Set(mediaInfo.entries.map((e) => e.index)))}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSelectedIndices(new Set())}
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {playlistMode === 'selected' && (
                <div className="playlist-list">
                  {mediaInfo.entries.map((entry) => (
                    <label key={`${entry.id}-${entry.index}`} className="playlist-row">
                      <input
                        type="checkbox"
                        checked={selectedIndices.has(entry.index)}
                        onChange={() => togglePlaylistEntry(entry.index)}
                      />
                      <span className="mono" style={{ color: 'var(--text-muted)', minWidth: 28 }}>
                        #{entry.index}
                      </span>
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.title}
                      </span>
                      {entry.duration !== null && (
                        <span className="mono" style={{ color: 'var(--text-muted)' }}>
                          {formatDuration(entry.duration)}
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 20, paddingTop: 18, borderTop: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div className="segmented" role="group" aria-label="Download Type">
                <button
                  type="button"
                  className={downloadType === 'video' ? 'active' : ''}
                  onClick={() => setDownloadType('video')}
                >
                  <Film size={15} /> Video
                </button>
                <button
                  type="button"
                  className={downloadType === 'audio' ? 'active' : ''}
                  onClick={() => setDownloadType('audio')}
                >
                  <Music size={15} /> Audio
                </button>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStartDownload}
                disabled={submitting || !depsReady}
              >
                <Download size={16} />
                <span>
                  {mediaInfo.isPlaylist
                    ? `Queue ${playlistMode === 'all' ? mediaInfo.entries.length : selectedIndices.size} Items`
                    : 'Download Now'}
                </span>
              </button>
            </div>

            {downloadType === 'video' ? (
              <div className="config-grid">
                <div>
                  <label className="field-label" htmlFor="video-quality-select">
                    Video Quality
                  </label>
                  <select
                    id="video-quality-select"
                    className="select-input"
                    value={videoQuality}
                    onChange={(e) => setVideoQuality(e.target.value as VideoQuality)}
                  >
                    {availableVideoQualityOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="field-label" htmlFor="video-container-select">
                    Container Format
                  </label>
                  <select
                    id="video-container-select"
                    className="select-input"
                    value={videoContainer}
                    onChange={(e) => setVideoContainer(e.target.value as VideoContainer)}
                  >
                    <option value="mp4">MP4 (Universal)</option>
                    <option value="mkv">MKV (Matroska)</option>
                    <option value="webm">WebM</option>
                  </select>
                </div>

                {videoQuality === 'custom' && !mediaInfo.isPlaylist && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label className="field-label" htmlFor="custom-format-select">
                      Source Format Stream
                    </label>
                    <select
                      id="custom-format-select"
                      className="select-input"
                      value={customFormatId}
                      onChange={(e) => setCustomFormatId(e.target.value)}
                    >
                      {mediaInfo.formats
                        .filter((f) => f.hasVideo)
                        .map((f) => (
                          <option key={f.formatId} value={f.formatId}>
                            [{f.formatId}] {f.ext.toUpperCase()} • {f.resolution}
                            {f.fps ? ` ${f.fps}fps` : ''} • {f.vcodec}
                            {f.filesize || f.filesizeApprox ? ` • ${formatBytes(f.filesize ?? f.filesizeApprox)}` : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="config-grid">
                <div>
                  <label className="field-label" htmlFor="audio-format-select">
                    Audio Format
                  </label>
                  <select
                    id="audio-format-select"
                    className="select-input"
                    value={audioFormat}
                    onChange={(e) => setAudioFormat(e.target.value as AudioFormat)}
                  >
                    <option value="original">Original (No Re-encode)</option>
                    <option value="mp3">MP3</option>
                    <option value="m4a">M4A (AAC)</option>
                    <option value="flac">FLAC (Lossless)</option>
                    <option value="wav">WAV (Uncompressed)</option>
                  </select>
                </div>

                <div>
                  <label className="field-label" htmlFor="audio-quality-select">
                    Audio Quality
                  </label>
                  <select
                    id="audio-quality-select"
                    className="select-input"
                    value={audioQuality}
                    onChange={(e) => setAudioQuality(e.target.value as AudioQuality)}
                    disabled={audioFormat === 'original' || audioFormat === 'flac' || audioFormat === 'wav'}
                  >
                    <option value="best">Best available</option>
                    <option value="320">320 kbps</option>
                    <option value="256">256 kbps</option>
                    <option value="192">192 kbps</option>
                    <option value="original">Original stream</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!mediaInfo && !analysing && (
        <div className="card empty-state">
          <Globe size={36} style={{ color: 'var(--accent)', opacity: 0.9 }} />
          <h3>Ready to Download</h3>
          <p>
            Paste any supported media or playlist URL above and click <strong>Analyse</strong> to inspect available formats, resolutions, and audio streams.
          </p>
        </div>
      )}
    </div>
  );
}
