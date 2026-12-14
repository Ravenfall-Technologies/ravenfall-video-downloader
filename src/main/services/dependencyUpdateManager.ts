import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import type {
  DependencyUpdateId,
  DependencyUpdateInfo,
  UpdateHistoryEntry,
  UpdateNotificationEvent,
  YtDlpChannel,
} from '../../shared/types';
import { databaseService } from './database';
import { dependencyManager, type ActiveComponentRecord } from './dependencyManager';
import { settingsService } from './settingsService';
import { queueManager } from './queueManager';
import { logger } from './logger';
import {
  verifySha256Buffer,
  verifySignedManifest,
  type SignedDependencyManifest,
} from './manifestVerifier';
import { parseSha256Checksum } from './checksumParser';

export interface DiscoveredComponentRelease {
  id: DependencyUpdateId;
  version: string;
  downloadUrl: string;
  sha256: string;
  archiveType: 'exe' | 'zip';
  releaseNotes: string | null;
  sourceLabel: string;
}

interface PendingActivation {
  id: DependencyUpdateId;
  release: DiscoveredComponentRelease;
  targetDir: string;
  targetExeOrDir: string;
  previousVersion: string | null;
  previousPath: string | null;
}

function assertAllowedUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const allowLocalHttp =
    process.env['RAVENFALL_ALLOW_LOCAL_HTTP_UPDATES'] === '1' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !(allowLocalHttp && parsed.protocol === 'http:')) {
    throw new Error(`Blocked non-HTTPS update URL: ${rawUrl}`);
  }
  return parsed;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 15000): Promise<T> {
  assertAllowedUrl(url);
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'Ravenfall-Video-Downloader-Updater/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} from ${url}`);
  }
  return (await res.json()) as T;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 15000): Promise<string> {
  assertAllowedUrl(url);
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'Ravenfall-Video-Downloader-Updater/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} from ${url}`);
  }
  return await res.text();
}

async function expandZipSafe(zipPath: string, destDir: string): Promise<void> {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  const escapedZip = zipPath.replace(/'/g, "''");
  const escapedDest = destDir.replace(/'/g, "''");
  const runOnce = () =>
    new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escapedZip}', '${escapedDest}')`,
        ],
        { windowsHide: true, timeout: 60000 },
        (error, _stdout, stderr) => {
          if (error) {
            reject(new Error(stderr?.trim() || error.message));
            return;
          }
          resolve();
        },
      );
    });

  try {
    await runOnce();
  } catch {
    fs.rmSync(destDir, { recursive: true, force: true });
    await runOnce();
  }
}

function findFileRecursive(dir: string, filename: string): string | null {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
  }
  return null;
}

function normalizeVersion(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^v/i, '')
    .replace(/^deno\s+/i, '')
    .replace(/^ffmpeg\s+version\s+/i, '')
    .split(/\s+/)[0]
    ?.trim() ?? '';
}

function versionsDiffer(currentRaw: string | null, availableRaw: string | null): boolean {
  const cur = normalizeVersion(currentRaw);
  const avail = normalizeVersion(availableRaw);
  if (!avail) return false;
  if (!cur) return true;
  if (cur === avail) return false;
  // Handle FFmpeg gyan release version (e.g. "7.1.1" vs git build "N-129944-...")
  if (cur.startsWith('N-') && !avail.startsWith('N-')) {
    return true;
  }
  return !cur.includes(avail) && !avail.includes(cur);
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  body?: string;
  assets?: GitHubReleaseAsset[];
}

async function discoverFromSignedManifest(manifestUrl: string): Promise<Map<DependencyUpdateId, DiscoveredComponentRelease>> {
  const manifest = await fetchJsonWithTimeout<SignedDependencyManifest>(manifestUrl);
  if (!verifySignedManifest(manifest)) {
    throw new Error('Signed dependency manifest failed Ed25519 signature verification.');
  }
  const map = new Map<DependencyUpdateId, DiscoveredComponentRelease>();
  for (const comp of manifest.components) {
    assertAllowedUrl(comp.downloadUrl);
    map.set(comp.id, {
      id: comp.id,
      version: comp.version,
      downloadUrl: comp.downloadUrl,
      sha256: comp.sha256,
      archiveType: comp.archiveType,
      releaseNotes: comp.releaseNotes ?? null,
      sourceLabel: `Signed Manifest (${manifest.publisher})`,
    });
  }
  return map;
}

async function discoverOfficialYtDlp(channel: YtDlpChannel): Promise<DiscoveredComponentRelease> {
  const apiUrl =
    channel === 'nightly'
      ? 'https://api.github.com/repos/yt-dlp/yt-dlp-nightly-builds/releases/latest'
      : 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
  const rel = await fetchJsonWithTimeout<GitHubReleaseResponse>(apiUrl);
  const assets = rel.assets ?? [];
  const exeAsset = assets.find((a) => a.name === 'yt-dlp.exe');
  const sumsAsset = assets.find((a) => a.name === 'SHA2-256SUMS');
  if (!exeAsset?.browser_download_url || !sumsAsset?.browser_download_url) {
    throw new Error('yt-dlp release metadata missing yt-dlp.exe or SHA2-256SUMS.');
  }
  const sumsText = await fetchTextWithTimeout(sumsAsset.browser_download_url);
  const sha256 = parseSha256Checksum(sumsText, 'yt-dlp.exe');
  return {
    id: 'yt-dlp',
    version: normalizeVersion(rel.tag_name),
    downloadUrl: exeAsset.browser_download_url,
    sha256,
    archiveType: 'exe',
    releaseNotes: rel.body ? rel.body.slice(0, 1200) : null,
    sourceLabel: `yt-dlp (${channel})`,
  };
}

async function discoverOfficialGyanFfmpeg(): Promise<DiscoveredComponentRelease> {
  const versionText = (await fetchTextWithTimeout('https://www.gyan.dev/ffmpeg/builds/release-version')).trim();
  const shaText = await fetchTextWithTimeout('https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256');
  const sha256 = parseSha256Checksum(shaText, 'ffmpeg-release-essentials.zip');
  if (!versionText) {
    throw new Error('Invalid FFmpeg release version from gyan.dev.');
  }
  return {
    id: 'ffmpeg-suite',
    version: versionText,
    downloadUrl: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
    sha256,
    archiveType: 'zip',
    releaseNotes: `FFmpeg & FFprobe ${versionText} Windows x64 essentials build (GPLv3).`,
    sourceLabel: 'gyan.dev (FFmpeg release)',
  };
}

async function discoverOfficialDeno(): Promise<DiscoveredComponentRelease> {
  const rel = await fetchJsonWithTimeout<GitHubReleaseResponse>(
    'https://api.github.com/repos/denoland/deno/releases/latest',
  );
  const assets = rel.assets ?? [];
  const zipAsset = assets.find((a) => a.name === 'deno-x86_64-pc-windows-msvc.zip');
  const shaAsset = assets.find((a) => a.name === 'deno-x86_64-pc-windows-msvc.zip.sha256sum');
  if (!zipAsset?.browser_download_url || !shaAsset?.browser_download_url) {
    throw new Error('Deno release metadata missing Windows x64 zip or sha256sum.');
  }
  const shaText = await fetchTextWithTimeout(shaAsset.browser_download_url);
  const sha256 = parseSha256Checksum(shaText, 'deno-x86_64-pc-windows-msvc.zip');
  return {
    id: 'deno',
    version: normalizeVersion(rel.tag_name),
    downloadUrl: zipAsset.browser_download_url,
    sha256,
    archiveType: 'zip',
    releaseNotes: rel.body ? rel.body.slice(0, 1200) : null,
    sourceLabel: 'denoland/deno (stable)',
  };
}

class DependencyUpdateManager {
  private discovered = new Map<DependencyUpdateId, DiscoveredComponentRelease>();
  private stateMap = new Map<DependencyUpdateId, DependencyUpdateInfo>();
  private pendingActivations = new Map<DependencyUpdateId, PendingActivation>();
  private lastCheckAtMs = 0;
  private onChangeCallback: (() => void) | null = null;
  private onNotifyCallback: ((event: UpdateNotificationEvent) => void) | null = null;

  init(onChange: () => void, onNotify: (event: UpdateNotificationEvent) => void): void {
    this.onChangeCallback = onChange;
    this.onNotifyCallback = onNotify;
    this.cleanupStaging();
    this.refreshStateFromDisk();

    queueManager.onIdle(() => {
      if (this.pendingActivations.size > 0) {
        void this.flushPendingActivations();
      }
    });
  }

  private cleanupStaging(): void {
    const stagingDir = path.join(dependencyManager.getManagedRoot(), 'staging');
    try {
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  refreshStateFromDisk(): void {
    const active = dependencyManager.readActiveState();
    const report = null as null;
    void report;

    const defs: Array<{ id: DependencyUpdateId; name: string; rec?: ActiveComponentRecord }> = [
      { id: 'yt-dlp', name: 'yt-dlp', rec: active.ytDlp },
      { id: 'ffmpeg-suite', name: 'FFmpeg & FFprobe', rec: active.ffmpegSuite },
      { id: 'deno', name: 'Deno', rec: active.deno },
    ];

    for (const def of defs) {
      const existing = this.stateMap.get(def.id);
      const disc = this.discovered.get(def.id);
      const hasBackup = Boolean(def.rec?.previousVersion && def.rec?.previousExecutablePath && fs.existsSync(def.rec.previousExecutablePath));
      this.stateMap.set(def.id, {
        id: def.id,
        name: def.name,
        currentVersion: def.rec?.version ?? existing?.currentVersion ?? null,
        availableVersion: disc?.version ?? existing?.availableVersion ?? null,
        status: existing?.status ?? 'up_to_date',
        progressPercent: existing?.progressPercent ?? 0,
        downloadedBytes: existing?.downloadedBytes ?? null,
        totalBytes: existing?.totalBytes ?? null,
        releaseNotes: disc?.releaseNotes ?? existing?.releaseNotes ?? null,
        sourceUrl: disc?.downloadUrl ?? existing?.sourceUrl ?? null,
        hasBackup,
        previousVersion: def.rec?.previousVersion ?? null,
        errorMessage: existing?.errorMessage ?? null,
        lastCheckedAt: existing?.lastCheckedAt ?? null,
        pendingWhenIdle: this.pendingActivations.has(def.id),
      });
    }
  }

  getInfos(): DependencyUpdateInfo[] {
    this.refreshStateFromDisk();
    return ['yt-dlp', 'ffmpeg-suite', 'deno'].map((id) => ({
      ...this.stateMap.get(id as DependencyUpdateId)!,
    }));
  }

  async checkForUpdates(force = false): Promise<DependencyUpdateInfo[]> {
    const now = Date.now();
    if (!force && this.lastCheckAtMs > 0 && now - this.lastCheckAtMs < 15 * 60 * 1000) {
      return this.getInfos();
    }

    const report = await dependencyManager.checkAll(false);
    const settings = settingsService.get();
    const active = dependencyManager.readActiveState();

    const currentVersions: Record<DependencyUpdateId, string | null> = {
      'yt-dlp': active.ytDlp?.version ?? report.dependencies.find((d) => d.id === 'yt-dlp')?.version ?? null,
      'ffmpeg-suite':
        active.ffmpegSuite?.version ?? report.dependencies.find((d) => d.id === 'ffmpeg')?.version ?? null,
      deno: active.deno?.version ?? report.dependencies.find((d) => d.id === 'deno')?.version ?? null,
    };

    let manifestMap: Map<DependencyUpdateId, DiscoveredComponentRelease> | null = null;
    if (settings.dependencyManifestUrl) {
      try {
        manifestMap = await discoverFromSignedManifest(settings.dependencyManifestUrl);
      } catch (err) {
        logger.error('DepUpdater', `Signed manifest check failed: ${err instanceof Error ? err.message : String(err)}`);
        this.emitNotification(
          'Dependency Manifest Error',
          err instanceof Error ? err.message : 'Failed to verify signed dependency manifest.',
          'error',
        );
      }
    }

    const checkedAt = new Date().toISOString();
    const ids: DependencyUpdateId[] = ['yt-dlp', 'ffmpeg-suite', 'deno'];

    for (const id of ids) {
      const prev = this.stateMap.get(id)!;
      const curVer = currentVersions[id];
      try {
        let release: DiscoveredComponentRelease | undefined = manifestMap?.get(id);
        if (!release && !settings.dependencyManifestUrl) {
          if (id === 'yt-dlp') release = await discoverOfficialYtDlp(settings.ytDlpChannel);
          else if (id === 'ffmpeg-suite') release = await discoverOfficialGyanFfmpeg();
          else release = await discoverOfficialDeno();
        }

        if (release) {
          this.discovered.set(id, release);
          const hasUpdate = versionsDiffer(curVer, release.version);
          this.stateMap.set(id, {
            ...prev,
            currentVersion: curVer,
            availableVersion: release.version,
            status: hasUpdate ? 'update_available' : 'up_to_date',
            releaseNotes: release.releaseNotes,
            sourceUrl: release.downloadUrl,
            errorMessage: null,
            lastCheckedAt: checkedAt,
          });
          if (hasUpdate) {
            this.emitNotification(
              `${prev.name} update available`,
              `Version ${release.version} is available for download.`,
              'info',
            );
          }
        } else {
          this.stateMap.set(id, {
            ...prev,
            currentVersion: curVer,
            lastCheckedAt: checkedAt,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn('DepUpdater', `Could not check ${id} updates: ${msg}`);
        this.stateMap.set(id, {
          ...prev,
          currentVersion: curVer,
          status: 'failed',
          errorMessage: `Update check failed: ${msg}`,
          lastCheckedAt: checkedAt,
        });
        this.recordHistory({
          componentName: prev.name,
          previousVersion: curVer,
          newVersion: null,
          updateSource: settings.dependencyManifestUrl || `Official ${prev.name} provider`,
          downloadStatus: 'not_started',
          verificationStatus: 'check_failed',
          installationStatus: 'not_applicable',
          rollbackStatus: 'not_needed',
          errorDetails: msg,
        });
      }
    }

    this.lastCheckAtMs = now;
    settingsService.update({ lastUpdateCheckAt: checkedAt });
    this.onChangeCallback?.();
    return this.getInfos();
  }

  async updateComponent(id: DependencyUpdateId): Promise<boolean> {
    let release = this.discovered.get(id);
    if (!release) {
      await this.checkForUpdates(true);
      release = this.discovered.get(id);
    }
    if (!release) {
      this.patchState(id, { status: 'failed', errorMessage: 'No update metadata available.' });
      return false;
    }

    const active = dependencyManager.readActiveState();
    const curInfo = this.stateMap.get(id)!;
    const previousVersion = curInfo.currentVersion;
    const paths = dependencyManager.getPaths();
    const previousPath =
      id === 'yt-dlp' ? paths.ytDlpPath : id === 'ffmpeg-suite' ? paths.ffmpegDir : paths.denoPath;

    const managedRoot = dependencyManager.getManagedRoot();
    const stagingDir = path.join(managedRoot, 'staging', `${id}-${Date.now()}`);
    const versionDir = path.join(managedRoot, 'versions', id, normalizeVersion(release.version) || release.version);

    fs.mkdirSync(stagingDir, { recursive: true });
    let downloadStatus = 'failed';
    let verificationStatus = 'skipped';
    let installationStatus = 'skipped';
    let rollbackStatus = 'not_needed';

    try {
      // Step 3: Download into staging with real byte progress
      this.patchState(id, {
        status: 'downloading',
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: null,
        errorMessage: null,
      });

      const stagedFile = path.join(stagingDir, release.archiveType === 'zip' ? `${id}.zip` : `${id}.exe`);
      await this.downloadWithProgress(release.downloadUrl, stagedFile, (dl, total) => {
        const pct = total && total > 0 ? Math.min(100, (dl / total) * 100) : 0;
        this.patchState(id, {
          status: 'downloading',
          progressPercent: pct,
          downloadedBytes: dl,
          totalBytes: total,
        });
      });
      downloadStatus = 'completed';

      // Step 4: Verify SHA-256
      this.patchState(id, { status: 'verifying', progressPercent: 100 });
      const hashOk = await verifySha256Buffer(stagedFile, release.sha256);
      if (!hashOk) {
        verificationStatus = 'sha256_mismatch';
        throw new Error(`SHA-256 verification failed for ${curInfo.name}.`);
      }

      // Step 6: Extract into isolated version directory
      if (fs.existsSync(versionDir)) {
        fs.rmSync(versionDir, { recursive: true, force: true });
      }
      fs.mkdirSync(versionDir, { recursive: true });

      let candidateTarget: string;
      if (release.archiveType === 'exe') {
        candidateTarget = path.join(versionDir, 'yt-dlp.exe');
        fs.copyFileSync(stagedFile, candidateTarget);
      } else {
        const extractDir = path.join(stagingDir, 'extracted');
        await expandZipSafe(stagedFile, extractDir);

        if (id === 'ffmpeg-suite') {
          const foundFfmpeg = findFileRecursive(extractDir, 'ffmpeg.exe');
          const foundFfprobe = findFileRecursive(extractDir, 'ffprobe.exe');
          const foundLicense = findFileRecursive(extractDir, 'LICENSE') || findFileRecursive(extractDir, 'LICENSE.txt');
          if (!foundFfmpeg || !foundFfprobe) {
            throw new Error('Archive missing ffmpeg.exe or ffprobe.exe.');
          }
          fs.copyFileSync(foundFfmpeg, path.join(versionDir, 'ffmpeg.exe'));
          fs.copyFileSync(foundFfprobe, path.join(versionDir, 'ffprobe.exe'));
          if (foundLicense) {
            fs.copyFileSync(foundLicense, path.join(versionDir, 'LICENSE.txt'));
          }
          candidateTarget = versionDir;
        } else {
          const foundDeno = findFileRecursive(extractDir, 'deno.exe');
          if (!foundDeno) {
            throw new Error('Archive missing deno.exe.');
          }
          candidateTarget = path.join(versionDir, 'deno.exe');
          fs.copyFileSync(foundDeno, candidateTarget);
        }
      }

      // Steps 7 & 8: Verify executable version & functionality
      const check = await dependencyManager.verifyCandidate(id, candidateTarget);
      if (!check.ok) {
        verificationStatus = 'functionality_failed';
        throw new Error(check.message);
      }
      verificationStatus = 'verified';

      const settings = settingsService.get();
      const pending: PendingActivation = {
        id,
        release,
        targetDir: versionDir,
        targetExeOrDir: candidateTarget,
        previousVersion,
        previousPath,
      };

      if (settings.updateOnlyWhenIdle && queueManager.hasActiveDownloads()) {
        this.pendingActivations.set(id, pending);
        this.patchState(id, {
          status: 'update_available',
          pendingWhenIdle: true,
        });
        this.emitNotification(
          `${curInfo.name} update ready to install`,
          'Waiting for active downloads to finish before activating.',
          'info',
        );
        return true;
      }

      const activated = await this.activatePending(pending, active);
      installationStatus = activated ? 'installed' : 'rolled_back';
      rollbackStatus = activated ? 'not_needed' : 'rolled_back';

      this.recordHistory({
        componentName: curInfo.name,
        previousVersion,
        newVersion: release.version,
        updateSource: release.sourceLabel,
        downloadStatus,
        verificationStatus,
        installationStatus,
        rollbackStatus,
        errorDetails: activated ? null : 'Post-update verification failed; restored previous version.',
      });

      return activated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('DepUpdater', `Update failed for ${id}: ${msg}`);
      this.patchState(id, {
        status: 'failed',
        errorMessage: msg,
        pendingWhenIdle: false,
      });
      this.recordHistory({
        componentName: curInfo.name,
        previousVersion,
        newVersion: release.version,
        updateSource: release.sourceLabel,
        downloadStatus,
        verificationStatus,
        installationStatus: 'failed',
        rollbackStatus: 'kept_previous',
        errorDetails: msg,
      });
      this.emitNotification(
        `${curInfo.name} update failed`,
        `${msg} Your previous version remains active.`,
        'error',
      );
      return false;
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // Ignore staging cleanup errors
      }
    }
  }

  private async flushPendingActivations(): Promise<void> {
    const entries = Array.from(this.pendingActivations.values());
    this.pendingActivations.clear();
    for (const pending of entries) {
      const active = dependencyManager.readActiveState();
      await this.activatePending(pending, active);
    }
  }

  private async activatePending(
    pending: PendingActivation,
    activeSnapshot: ReturnType<typeof dependencyManager.readActiveState>,
  ): Promise<boolean> {
    const { id, release, targetDir, targetExeOrDir, previousVersion, previousPath } = pending;
    this.patchState(id, { status: 'installing', pendingWhenIdle: false });

    const nextActive = { ...activeSnapshot };
    const record: ActiveComponentRecord = {
      version: release.version,
      executablePath: targetExeOrDir,
      dirPath: targetDir,
      previousVersion,
      previousExecutablePath: previousPath,
      previousDirPath: previousPath ? path.dirname(previousPath) : null,
      activatedAt: new Date().toISOString(),
    };

    if (id === 'yt-dlp') nextActive.ytDlp = record;
    else if (id === 'ffmpeg-suite') nextActive.ffmpegSuite = record;
    else nextActive.deno = record;

    dependencyManager.writeActiveState(nextActive);

    // Step 10: Post-update verification
    const postReport = await dependencyManager.checkAll(true);
    const componentOk =
      id === 'yt-dlp'
        ? postReport.dependencies.find((d) => d.id === 'yt-dlp')?.status === 'ok'
        : id === 'deno'
          ? postReport.dependencies.find((d) => d.id === 'deno')?.status === 'ok'
          : postReport.dependencies.find((d) => d.id === 'ffmpeg')?.status === 'ok' &&
            postReport.dependencies.find((d) => d.id === 'ffprobe')?.status === 'ok';

    if (!componentOk) {
      // Automatic rollback!
      logger.error('DepUpdater', `Post-update check failed for ${id}; rolling back to previous version`);
      await this.rollback(id, true);
      return false;
    }

    this.patchState(id, {
      currentVersion: release.version,
      availableVersion: release.version,
      status: 'up_to_date',
      progressPercent: 100,
      errorMessage: null,
      hasBackup: Boolean(previousVersion),
      previousVersion,
    });
    this.emitNotification(
      'Update successfully installed',
      `${this.stateMap.get(id)?.name ?? id} updated to ${release.version}.`,
      'success',
    );
    return true;
  }

  async rollback(id: DependencyUpdateId, automatic = false): Promise<boolean> {
    if (queueManager.hasActiveDownloads() && !automatic) {
      this.emitNotification('Rollback deferred', 'Wait for active downloads to finish before rolling back.', 'warning');
      return false;
    }

    const active = dependencyManager.readActiveState();
    const rec = id === 'yt-dlp' ? active.ytDlp : id === 'ffmpeg-suite' ? active.ffmpegSuite : active.deno;
    if (!rec) return false;

    const nextActive = { ...active };
    const prevVer = rec.previousVersion;
    const prevPath = rec.previousExecutablePath;

    if (prevPath && fs.existsSync(prevPath) && !prevPath.startsWith(dependencyManager.getBundledPaths().binariesRoot)) {
      const restored: ActiveComponentRecord = {
        version: prevVer ?? 'restored',
        executablePath: prevPath,
        dirPath: id === 'ffmpeg-suite' ? prevPath : path.dirname(prevPath),
        previousVersion: null,
        previousExecutablePath: null,
        previousDirPath: null,
        activatedAt: new Date().toISOString(),
      };
      if (id === 'yt-dlp') nextActive.ytDlp = restored;
      else if (id === 'ffmpeg-suite') nextActive.ffmpegSuite = restored;
      else nextActive.deno = restored;
    } else {
      // Revert to original bundled binary
      if (id === 'yt-dlp') delete nextActive.ytDlp;
      else if (id === 'ffmpeg-suite') delete nextActive.ffmpegSuite;
      else delete nextActive.deno;
    }

    dependencyManager.writeActiveState(nextActive);
    await dependencyManager.checkAll(true);

    const name = this.stateMap.get(id)?.name ?? id;
    this.patchState(id, {
      status: 'rolled_back',
      currentVersion: prevVer,
      errorMessage: automatic ? 'Post-update check failed; previous version restored.' : null,
      hasBackup: false,
      previousVersion: null,
    });

    this.recordHistory({
      componentName: name,
      previousVersion: rec.version,
      newVersion: prevVer ?? 'bundled',
      updateSource: automatic ? 'Automatic Rollback' : 'Manual Rollback',
      downloadStatus: 'not_applicable',
      verificationStatus: 'restored',
      installationStatus: 'rolled_back',
      rollbackStatus: 'succeeded',
      errorDetails: null,
    });

    this.emitNotification(
      'Update rolled back',
      `${name} failed verification or was rolled back. Your previous version has been restored.`,
      'warning',
    );
    return true;
  }

  async updateAll(): Promise<boolean> {
    const infos = this.getInfos().filter((i) => i.status === 'update_available' || i.status === 'failed');
    let allOk = true;
    for (const info of infos) {
      const ok = await this.updateComponent(info.id);
      if (!ok) allOk = false;
    }
    return allOk;
  }

  private async downloadWithProgress(
    url: string,
    destPath: string,
    onProgress: (downloaded: number, total: number | null) => void,
  ): Promise<void> {
    assertAllowedUrl(url);
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120000),
      headers: { 'User-Agent': 'Ravenfall-Video-Downloader-Updater/1.0' },
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText} downloading ${url}`);
    }
    const contentLen = res.headers.get('content-length');
    const total = contentLen ? Number(contentLen) : null;
    const reader = res.body.getReader();
    const out = fs.createWriteStream(destPath);
    let downloaded = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloaded += value.byteLength;
          out.write(Buffer.from(value));
          onProgress(downloaded, Number.isFinite(total) ? total : null);
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.on('error', reject);
      });
    } catch (err) {
      out.destroy();
      throw err;
    }
  }

  private patchState(id: DependencyUpdateId, patch: Partial<DependencyUpdateInfo>): void {
    const cur = this.stateMap.get(id);
    if (!cur) return;
    this.stateMap.set(id, { ...cur, ...patch });
    this.onChangeCallback?.();
  }

  private recordHistory(fields: Omit<UpdateHistoryEntry, 'id' | 'updateDate'>): void {
    databaseService.addUpdateHistoryEntry({
      id: crypto.randomUUID(),
      updateDate: new Date().toISOString(),
      ...fields,
    });
  }

  private emitNotification(title: string, message: string, level: UpdateNotificationEvent['level']): void {
    this.onNotifyCallback?.({
      id: crypto.randomUUID(),
      title,
      message,
      level,
      timestamp: new Date().toISOString(),
    });
  }
}

export const dependencyUpdateManager = new DependencyUpdateManager();
