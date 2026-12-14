import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type {
  CookiesBrowser,
  DownloadJob,
  FormatInfo,
  MediaInfo,
  PlaylistEntry,
} from '../../shared/types';
import { dependencyManager } from './dependencyManager';
import { settingsService } from './settingsService';
import { logger } from './logger';

interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  resolution?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  vcodec?: string;
  acodec?: string;
  abr?: number | null;
  vbr?: number | null;
  tbr?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  format_note?: string;
}

interface RawYtDlpEntry {
  id?: string;
  title?: string;
  url?: string;
  webpage_url?: string;
  duration?: number | null;
  thumbnail?: string | null;
  thumbnails?: Array<{ url?: string }>;
  uploader?: string | null;
  channel?: string | null;
}

interface RawYtDlpInfo {
  id?: string;
  title?: string;
  webpage_url?: string;
  original_url?: string;
  extractor?: string;
  extractor_key?: string;
  uploader?: string;
  channel?: string;
  duration?: number | null;
  thumbnail?: string | null;
  _type?: string;
  playlist_count?: number | null;
  entries?: RawYtDlpEntry[];
  formats?: RawYtDlpFormat[];
  filesize_approx?: number | null;
}

export function validateHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Please enter a media URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Please paste a complete http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  return parsed;
}

export function translateYtDlpError(rawStderr: string): { userMessage: string; detail: string } {
  const detail = rawStderr.trim() || 'Unknown yt-dlp error';
  const lower = detail.toLowerCase();

  if (lower.includes('unsupported url')) {
    return {
      userMessage: 'This website or URL format is not supported by the current extractors.',
      detail,
    };
  }
  if (lower.includes('drm') || lower.includes('widevine') || lower.includes('encrypted')) {
    return {
      userMessage: 'This media is protected by DRM and cannot be downloaded.',
      detail,
    };
  }
  if (lower.includes('private video') || lower.includes('sign in') || lower.includes('login required') || lower.includes('cookies')) {
    return {
      userMessage:
        'This media requires authentication or is private. If you have access, select your browser under Cookies in Settings.',
      detail,
    };
  }
  if (lower.includes('video unavailable') || lower.includes('not available') || lower.includes('404')) {
    return {
      userMessage: 'This video is unavailable, removed, or restricted in your region.',
      detail,
    };
  }
  if (lower.includes('http error 403') || lower.includes('403 forbidden')) {
    return {
      userMessage: 'Access was denied by the server (HTTP 403). Try refreshing the URL or using browser cookies.',
      detail,
    };
  }
  if (lower.includes('no space left') || lower.includes('enospc')) {
    return {
      userMessage: 'Insufficient disk space in the selected download directory.',
      detail,
    };
  }
  if (lower.includes('ffmpeg') || lower.includes('postprocessing') || lower.includes('merger')) {
    return {
      userMessage: 'FFmpeg encountered an error while merging or converting the media streams.',
      detail,
    };
  }
  if (lower.includes('timed out') || lower.includes('connection reset') || lower.includes('network')) {
    return {
      userMessage: 'A network error interrupted the download. You can retry the download.',
      detail,
    };
  }
  if (lower.includes('requested format is not available')) {
    return {
      userMessage: 'The requested quality or format is not available for this media.',
      detail,
    };
  }

  return {
    userMessage: 'Download failed. Check diagnostic logs for technical details.',
    detail,
  };
}

export async function analyseUrl(rawUrl: string, cookiesBrowser?: CookiesBrowser): Promise<MediaInfo> {
  const parsedUrl = validateHttpUrl(rawUrl);
  const deps = await dependencyManager.checkAll();
  if (!deps.allReady) {
    throw new Error('Required bundled dependencies (yt-dlp, FFmpeg, FFprobe, or Deno) are missing or not ready.');
  }

  const paths = dependencyManager.getPaths();
  const settings = settingsService.get();
  const activeCookies = cookiesBrowser ?? settings.cookiesBrowser;

  const args: string[] = [
    '--dump-single-json',
    '--flat-playlist',
    '--no-warnings',
    '--no-update',
    '--encoding',
    'utf-8',
    '--js-runtimes',
    `deno:${paths.denoPath}`,
    '--ffmpeg-location',
    paths.ffmpegDir,
  ];

  if (activeCookies && activeCookies !== 'none') {
    args.push('--cookies-from-browser', activeCookies);
  }

  args.push(parsedUrl.toString());

  logger.info('Engine', `Analysing URL: ${parsedUrl.toString()}`);

  const runAnalysis = (attempt: number): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      fs.mkdirSync(paths.denoCacheDir, { recursive: true });
      const proc = spawn(paths.ytDlpPath, args, {
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          DENO_DIR: paths.denoCacheDir,
          DENO_NO_UPDATE_CHECK: '1',
        },
      });

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        killProcessTree(proc.pid);
        reject(new Error('URL analysis timed out after 60 seconds.'));
      }, 60000);

      proc.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && stdout.trim().length > 0) {
          resolve(stdout);
        } else if (code === 3221225477 && attempt < 3) {
          logger.warn('Engine', `Transient process init error (exit 3221225477), retrying analysis (attempt ${attempt + 1})...`);
          runAnalysis(attempt + 1).then(resolve, reject);
        } else {
          const translated = translateYtDlpError(stderr);
          logger.error('Engine', `Analysis failed (exit ${code}): ${translated.detail}`);
          reject(new Error(translated.userMessage));
        }
      });
    });

  const jsonOutput = await runAnalysis(1);

  const raw = JSON.parse(jsonOutput) as RawYtDlpInfo;
  const isPlaylist = raw._type === 'playlist' && Array.isArray(raw.entries) && raw.entries.length > 0;

  const entries: PlaylistEntry[] = isPlaylist
    ? (raw.entries ?? []).map((entry, idx) => {
        const entryUrl =
          entry.webpage_url ||
          (entry.url && entry.url.startsWith('http') ? entry.url : null) ||
          parsedUrl.toString();
        const thumb =
          entry.thumbnail ||
          (Array.isArray(entry.thumbnails) && entry.thumbnails.length > 0
            ? (entry.thumbnails[entry.thumbnails.length - 1]?.url ?? null)
            : null);
        return {
          id: entry.id || `entry-${idx + 1}`,
          index: idx + 1,
          title: entry.title || `Item ${idx + 1}`,
          url: entryUrl,
          duration: typeof entry.duration === 'number' ? entry.duration : null,
          thumbnail: thumb,
          uploader: entry.uploader || entry.channel || null,
        };
      })
    : [];

  const formats: FormatInfo[] = (raw.formats ?? []).map((f) => {
    const vcodec = f.vcodec || 'none';
    const acodec = f.acodec || 'none';
    const hasVideo = vcodec !== 'none';
    const hasAudio = acodec !== 'none';
    const height = typeof f.height === 'number' ? f.height : null;
    const width = typeof f.width === 'number' ? f.width : null;

    return {
      formatId: f.format_id || '',
      ext: f.ext || 'unknown',
      resolution: f.resolution || (height ? `${width ?? '?'}x${height}` : hasAudio ? 'audio only' : 'unknown'),
      width,
      height,
      fps: typeof f.fps === 'number' ? f.fps : null,
      vcodec,
      acodec,
      abr: typeof f.abr === 'number' ? f.abr : null,
      vbr: typeof f.vbr === 'number' ? f.vbr : null,
      tbr: typeof f.tbr === 'number' ? f.tbr : null,
      filesize: typeof f.filesize === 'number' ? f.filesize : null,
      filesizeApprox: typeof f.filesize_approx === 'number' ? f.filesize_approx : null,
      formatNote: f.format_note || '',
      hasVideo,
      hasAudio,
    };
  });

  const resolutionSet = new Set<number>();
  for (const f of formats) {
    if (f.hasVideo && f.height && f.height > 0) {
      resolutionSet.add(f.height);
    }
  }
  const availableResolutions = Array.from(resolutionSet).sort((a, b) => b - a);

  const hasAudioOnly = formats.some((f) => f.hasAudio && !f.hasVideo) || formats.some((f) => f.hasAudio);
  const estimatedSizeBytes = estimateBestSize(formats, raw.filesize_approx ?? null);

  return {
    id: raw.id || 'media',
    title: raw.title || 'Untitled Media',
    webpageUrl: raw.webpage_url || raw.original_url || parsedUrl.toString(),
    extractor: raw.extractor || 'generic',
    extractorKey: raw.extractor_key || raw.extractor || 'Generic',
    uploader: raw.uploader || raw.channel || 'Unknown uploader',
    channel: raw.channel || raw.uploader || 'Unknown channel',
    duration: typeof raw.duration === 'number' ? raw.duration : null,
    thumbnail: raw.thumbnail || entries[0]?.thumbnail || null,
    isPlaylist,
    playlistTitle: isPlaylist ? raw.title || 'Playlist' : null,
    playlistCount: isPlaylist ? (raw.playlist_count ?? entries.length) : 0,
    entries,
    formats,
    availableResolutions,
    hasAudioOnly,
    estimatedSizeBytes,
  };
}

function estimateBestSize(formats: FormatInfo[], fallback: number | null): number | null {
  const bestVideo = formats
    .filter((f) => f.hasVideo)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.tbr ?? 0) - (a.tbr ?? 0))[0];
  const bestAudio = formats
    .filter((f) => f.hasAudio && !f.hasVideo)
    .sort((a, b) => (b.abr ?? 0) - (a.abr ?? 0) || (b.tbr ?? 0) - (a.tbr ?? 0))[0];

  const vSize = bestVideo ? (bestVideo.filesize ?? bestVideo.filesizeApprox ?? 0) : 0;
  const aSize = bestAudio ? (bestAudio.filesize ?? bestAudio.filesizeApprox ?? 0) : 0;

  if (vSize > 0) {
    return vSize + aSize;
  }
  return fallback;
}

export function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      // Ignore errors if process already exited
    });
  } catch {
    // Ignore
  }
}

export interface RunningProcessHandle {
  cancel: () => void;
}

export function startDownloadProcess(
  job: DownloadJob,
  callbacks: {
    onUpdate: (patch: Partial<DownloadJob>) => void;
    onComplete: (finalPath: string | null, fileSize: number | null) => void;
    onFail: (userMessage: string, detail: string) => void;
    onCancelled: () => void;
  },
): RunningProcessHandle {
  const paths = dependencyManager.getPaths();
  const settings = settingsService.get();
  const req = job.request;

  let targetDir = req.outputDir || settings.downloadDir;
  if (req.playlistTitle && settings.playlistSubfolder) {
    const safePlaylistName = req.playlistTitle.replace(/[<>:"/\\|?*]+/g, '_').trim();
    if (safePlaylistName) {
      targetDir = path.join(targetDir, safePlaylistName);
    }
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const outputTemplate =
    req.playlistIndex && req.playlistTotal
      ? path.join(targetDir, `${String(req.playlistIndex).padStart(2, '0')} - %(title).180B.%(ext)s`)
      : path.join(targetDir, '%(title).200B.%(ext)s');

  const args: string[] = [
    '--newline',
    '--no-quiet',
    '--progress',
    '--no-playlist',
    '--no-update',
    '--encoding',
    'utf-8',
    '--js-runtimes',
    `deno:${paths.denoPath}`,
    '--ffmpeg-location',
    paths.ffmpegDir,
    '--retries',
    String(settings.retryAttempts),
    '--fragment-retries',
    String(settings.fragmentRetryAttempts),
    '--progress-template',
    'download:RF_PROG|%(progress.status)s|%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
    '--print',
    'after_move:RF_FINAL_PATH|%(filepath)s',
    '-o',
    outputTemplate,
  ];

  if (settings.resumeInterrupted) {
    args.push('--continue');
  } else {
    args.push('--no-continue');
  }

  if (req.preserveOriginalStreams ?? settings.preserveOriginalStreams) {
    args.push('--keep-video');
  }

  const cookies = req.cookiesBrowser ?? settings.cookiesBrowser;
  if (cookies && cookies !== 'none') {
    args.push('--cookies-from-browser', cookies);
  }

  if (req.downloadType === 'audio') {
    args.push('-f', 'ba/b', '-x');
    if (req.audioFormat !== 'original') {
      args.push('--audio-format', req.audioFormat);
    } else {
      args.push('--audio-format', 'best');
    }

    if (req.audioFormat === 'mp3' || req.audioFormat === 'm4a') {
      if (req.audioQuality === '320' || req.audioQuality === '256' || req.audioQuality === '192') {
        args.push('--audio-quality', `${req.audioQuality}K`);
      } else {
        args.push('--audio-quality', '0');
      }
    }
  } else {
    // Video download
    if (req.videoQuality === 'custom' && req.customFormatId) {
      args.push('-f', `${req.customFormatId}+ba/${req.customFormatId}/bv*+ba/b`);
    } else if (req.videoQuality === 'best') {
      args.push('-f', 'bv*+ba/b');
    } else {
      const h = req.videoQuality;
      args.push('-f', `bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b`);
    }
    args.push('--merge-output-format', req.videoContainer);
  }

  args.push(req.url);

  logger.info('Engine', `Starting download job ${job.id}: ${req.url}`);
  logger.debug('Engine', `yt-dlp args: ${JSON.stringify(args)}`);

  let cancelled = false;
  let finalFilePath: string | null = null;
  let lastDestination: string | null = null;
  let stderrBuffer = '';
  let warningCount = 0;
  let currentProc: ChildProcessWithoutNullStreams | null = null;

  const spawnAttempt = (attempt: number) => {
    if (cancelled) return;
    stderrBuffer = '';
    fs.mkdirSync(paths.denoCacheDir, { recursive: true });
    const proc: ChildProcessWithoutNullStreams = spawn(paths.ytDlpPath, args, {
      windowsHide: true,
      shell: false,
      env: {
        ...process.env,
        DENO_DIR: paths.denoCacheDir,
        DENO_NO_UPDATE_CHECK: '1',
      },
    });
    currentProc = proc;

    const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('RF_PROG|')) {
      const parts = trimmed.split('|');
      const progStatus = parts[1] || '';
      const pctRaw = (parts[2] || '').replace('%', '').trim();
      const dlBytes = parseOptionalNumber(parts[3]);
      const totalBytes = parseOptionalNumber(parts[4]) ?? parseOptionalNumber(parts[5]);
      const speed = parseOptionalNumber(parts[6]);
      const eta = parseOptionalNumber(parts[7]);
      const pct = Number.isFinite(Number(pctRaw)) ? Math.max(0, Math.min(100, Number(pctRaw))) : job.progressPercent;

      callbacks.onUpdate({
        status: progStatus === 'finished' ? 'merging' : 'downloading',
        progressPercent: progStatus === 'finished' ? 100 : pct,
        downloadedBytes: dlBytes,
        totalBytes,
        speedBytesPerSec: speed,
        etaSeconds: eta,
        stageLabel: progStatus === 'finished' ? 'Finalising stream...' : 'Downloading media...',
      });
      return;
    }

    if (trimmed.startsWith('RF_FINAL_PATH|')) {
      finalFilePath = trimmed.slice('RF_FINAL_PATH|'.length).trim();
      callbacks.onUpdate({
        outputPath: finalFilePath,
        filename: path.basename(finalFilePath),
      });
      return;
    }

    if (trimmed.startsWith('[download] Destination:')) {
      lastDestination = trimmed.slice('[download] Destination:'.length).trim();
      callbacks.onUpdate({
        status: 'downloading',
        filename: path.basename(lastDestination),
        stageLabel: 'Downloading media...',
      });
      return;
    }

    if (trimmed.startsWith('[Merger]')) {
      callbacks.onUpdate({
        status: 'merging',
        stageLabel: 'Merging video and audio with FFmpeg...',
      });
      return;
    }

    if (trimmed.startsWith('[ExtractAudio]') || trimmed.startsWith('[VideoConvertor]')) {
      callbacks.onUpdate({
        status: 'converting',
        stageLabel: 'Converting media with FFmpeg...',
      });
      return;
    }

    if (trimmed.startsWith('WARNING:')) {
      warningCount += 1;
      logger.warn('yt-dlp', trimmed);
      callbacks.onUpdate({ warningCount });
      return;
    }

    logger.debug('yt-dlp', trimmed);
  };

  let stdoutRemainder = '';
  proc.stdout.on('data', (chunk: Buffer) => {
    const text = stdoutRemainder + chunk.toString('utf8');
    const lines = text.split(/\r?\n/);
    stdoutRemainder = lines.pop() ?? '';
    for (const l of lines) handleLine(l);
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    stderrBuffer += text;
    for (const l of text.split(/\r?\n/)) {
      const t = l.trim();
      if (!t) continue;
      if (t.startsWith('WARNING:')) {
        warningCount += 1;
        logger.warn('yt-dlp', t);
        callbacks.onUpdate({ warningCount });
      } else {
        logger.debug('yt-dlp:err', t);
      }
    }
  });

  proc.on('error', (err) => {
    if (cancelled) return;
    logger.error('Engine', `Process error for job ${job.id}: ${err.message}`);
    callbacks.onFail('Failed to start download engine process.', err.message);
  });

    proc.on('close', (code) => {
      if (stdoutRemainder.trim()) {
        handleLine(stdoutRemainder);
      }

      if (cancelled) {
        cleanupPartialFiles(lastDestination);
        callbacks.onCancelled();
        return;
      }

      if (code === 3221225477 && attempt < 3) {
        logger.warn('Engine', `Job ${job.id} hit transient process init error (exit 3221225477), retrying (attempt ${attempt + 1})...`);
        spawnAttempt(attempt + 1);
        return;
      }

      if (code === 0) {
        const resolvedPath = finalFilePath || lastDestination;
        let fileSize: number | null = null;
        if (resolvedPath && fs.existsSync(resolvedPath)) {
          try {
            fileSize = fs.statSync(resolvedPath).size;
          } catch {
            fileSize = null;
          }
        }
        logger.info('Engine', `Job ${job.id} completed: ${resolvedPath ?? 'unknown path'}`);
        callbacks.onComplete(resolvedPath, fileSize);
      } else {
        const translated = translateYtDlpError(stderrBuffer);
        logger.error('Engine', `Job ${job.id} failed (exit ${code}): ${translated.detail}`);
        callbacks.onFail(translated.userMessage, translated.detail);
      }
    });
  };

  spawnAttempt(1);

  return {
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      logger.info('Engine', `Cancelling job ${job.id} (PID ${currentProc?.pid ?? 'unknown'})`);
      killProcessTree(currentProc?.pid);
    },
  };
}

function parseOptionalNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'NA' || trimmed === 'None') return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function cleanupPartialFiles(destinationPath: string | null): void {
  if (!destinationPath) return;
  const candidates = [destinationPath, `${destinationPath}.part`, `${destinationPath}.ytdl`];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch {
      // File may still be releasing handle; ignore
    }
  }
}
