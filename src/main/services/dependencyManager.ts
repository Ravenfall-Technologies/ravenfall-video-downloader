import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { app, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { DependencyId, DependencyReport, DependencyStatus } from '../../shared/types';
import { logger } from './logger';

export interface BinaryPaths {
  binariesRoot: string;
  ytDlpPath: string;
  ffmpegDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  denoPath: string;
  denoCacheDir: string;
}

export interface ActiveComponentRecord {
  version: string;
  executablePath: string;
  dirPath: string;
  previousVersion: string | null;
  previousExecutablePath: string | null;
  previousDirPath: string | null;
  activatedAt: string;
}

export interface ActiveDependenciesState {
  ytDlp?: ActiveComponentRecord;
  ffmpegSuite?: ActiveComponentRecord;
  deno?: ActiveComponentRecord;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  elapsedMs: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getChildEnv(denoCacheDir: string): NodeJS.ProcessEnv {
  fs.mkdirSync(denoCacheDir, { recursive: true });
  return {
    ...process.env,
    DENO_DIR: denoCacheDir,
    DENO_NO_UPDATE_CHECK: '1',
  };
}

async function execFileWithRetries(
  filePath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 25000,
  maxAttempts = 4,
): Promise<ExecResult> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const start = Date.now();
    try {
      const result = await new Promise<ExecResult>((resolve, reject) => {
        execFile(
          filePath,
          args,
          { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024, env },
          (error, stdout, stderr) => {
            const elapsedMs = Date.now() - start;
            if (error) {
              const exitCode = typeof (error as NodeJS.ErrnoException & { code?: number | string }).code === 'number'
                ? (error as { code: number }).code
                : null;
              const detail = stderr?.trim() || stdout?.trim() || error.message;
              const err = new Error(`exit=${exitCode ?? 'unknown'} (${elapsedMs}ms): ${detail}`);
              (err as Error & { exitCode?: number | null }).exitCode = exitCode;
              reject(err);
              return;
            }
            resolve({
              stdout: (stdout || '').trim(),
              stderr: (stderr || '').trim(),
              exitCode: 0,
              elapsedMs,
            });
          },
        );
      });
      return result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      logger.warn(
        'Dependencies',
        `${path.basename(filePath)} ${args[0] ?? ''} attempt ${attempt}/${maxAttempts} failed: ${lastError.message}`,
      );
      if (attempt < maxAttempts) {
        await sleep(250);
      }
    }
  }

  throw lastError ?? new Error(`Failed to execute ${filePath}`);
}

class DependencyManager {
  private lastReport: DependencyReport | null = null;
  private inflightCheck: Promise<DependencyReport> | null = null;

  getManagedRoot(): string {
    return path.join(app.getPath('userData'), 'dependencies');
  }

  getActiveStatePath(): string {
    return path.join(this.getManagedRoot(), 'active.json');
  }

  readActiveState(): ActiveDependenciesState {
    const activePath = this.getActiveStatePath();
    if (!fs.existsSync(activePath)) return {};
    try {
      return JSON.parse(fs.readFileSync(activePath, 'utf8')) as ActiveDependenciesState;
    } catch {
      return {};
    }
  }

  writeActiveState(state: ActiveDependenciesState): void {
    const root = this.getManagedRoot();
    fs.mkdirSync(root, { recursive: true });
    const activePath = this.getActiveStatePath();
    const tmpPath = `${activePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpPath, activePath);
    this.lastReport = null;
  }

  getBundledPaths(): BinaryPaths {
    const binariesRoot = app.isPackaged
      ? path.join(process.resourcesPath, 'binaries')
      : path.resolve(__dirname, '../../../resources/binaries');

    return {
      binariesRoot,
      ytDlpPath: path.join(binariesRoot, 'yt-dlp', 'yt-dlp.exe'),
      ffmpegDir: path.join(binariesRoot, 'ffmpeg'),
      ffmpegPath: path.join(binariesRoot, 'ffmpeg', 'ffmpeg.exe'),
      ffprobePath: path.join(binariesRoot, 'ffmpeg', 'ffprobe.exe'),
      denoPath: path.join(binariesRoot, 'deno', 'deno.exe'),
      denoCacheDir: path.join(app.getPath('userData'), 'deno-cache'),
    };
  }

  getPaths(): BinaryPaths {
    const bundled = this.getBundledPaths();
    const active = this.readActiveState();

    const ytDlpPath =
      active.ytDlp?.executablePath && fs.existsSync(active.ytDlp.executablePath)
        ? active.ytDlp.executablePath
        : bundled.ytDlpPath;

    const hasActiveFfmpeg =
      active.ffmpegSuite?.dirPath &&
      fs.existsSync(path.join(active.ffmpegSuite.dirPath, 'ffmpeg.exe')) &&
      fs.existsSync(path.join(active.ffmpegSuite.dirPath, 'ffprobe.exe'));

    const ffmpegDir = hasActiveFfmpeg ? active.ffmpegSuite!.dirPath : bundled.ffmpegDir;
    const ffmpegPath = path.join(ffmpegDir, 'ffmpeg.exe');
    const ffprobePath = path.join(ffmpegDir, 'ffprobe.exe');

    const denoPath =
      active.deno?.executablePath && fs.existsSync(active.deno.executablePath)
        ? active.deno.executablePath
        : bundled.denoPath;

    return {
      binariesRoot: bundled.binariesRoot,
      ytDlpPath,
      ffmpegDir,
      ffmpegPath,
      ffprobePath,
      denoPath,
      denoCacheDir: bundled.denoCacheDir,
    };
  }

  async verifyCandidate(
    kind: 'yt-dlp' | 'ffmpeg-suite' | 'deno',
    targetPath: string,
  ): Promise<{ ok: boolean; version: string | null; message: string }> {
    const env = getChildEnv(this.getBundledPaths().denoCacheDir);
    if (kind === 'yt-dlp') {
      const res = await this.checkBinary('yt-dlp', 'yt-dlp', targetPath, ['--version'], 'The Unlicense', env);
      return { ok: res.status === 'ok', version: res.version, message: res.message };
    }
    if (kind === 'deno') {
      const res = await this.checkDeno(targetPath, env);
      return { ok: res.status === 'ok', version: res.version, message: res.message };
    }
    const ffmpegExe = path.join(targetPath, 'ffmpeg.exe');
    const ffprobeExe = path.join(targetPath, 'ffprobe.exe');
    const ffRes = await this.checkFfmpeg(ffmpegExe, env);
    if (ffRes.status !== 'ok') {
      return { ok: false, version: null, message: ffRes.message };
    }
    const fpRes = await this.checkBinary('ffprobe', 'FFprobe', ffprobeExe, ['-version'], 'GPL v3.0', env);
    if (fpRes.status !== 'ok') {
      return { ok: false, version: null, message: fpRes.message };
    }
    return { ok: true, version: ffRes.version, message: 'FFmpeg & FFprobe verified' };
  }

  async checkAll(forceRefresh = false): Promise<DependencyReport> {
    if (this.lastReport && !forceRefresh) {
      return this.lastReport;
    }
    if (this.inflightCheck && !forceRefresh) {
      return this.inflightCheck;
    }

    const run = async (): Promise<DependencyReport> => {
      const paths = this.getPaths();
      const env = getChildEnv(paths.denoCacheDir);
      logger.info('Dependencies', `Verifying bundled binaries under ${paths.binariesRoot}`);

      const checks: DependencyStatus[] = [
        await this.checkBinary('yt-dlp', 'yt-dlp', paths.ytDlpPath, ['--version'], 'The Unlicense', env),
        await this.checkFfmpeg(paths.ffmpegPath, env),
        await this.checkBinary('ffprobe', 'FFprobe', paths.ffprobePath, ['-version'], 'GPL v3.0', env),
        await this.checkDeno(paths.denoPath, env),
      ];

      const report: DependencyReport = {
        allReady: checks.every((d) => d.status === 'ok'),
        checkedAt: new Date().toISOString(),
        dependencies: checks,
      };

      this.lastReport = report;
      if (report.allReady) {
        logger.info('Dependencies', 'All bundled dependencies verified and operational');
      } else {
        const failed = checks.filter((c) => c.status !== 'ok').map((c) => `${c.name}: ${c.message}`);
        logger.error('Dependencies', `Dependency check failed: ${failed.join(' | ')}`);
      }

      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.DEPS_UPDATED, report);
        }
      }

      return report;
    };

    this.inflightCheck = run().finally(() => {
      this.inflightCheck = null;
    });

    return this.inflightCheck;
  }

  private async checkBinary(
    id: DependencyId,
    name: string,
    executablePath: string,
    versionArgs: string[],
    license: string,
    env: NodeJS.ProcessEnv,
  ): Promise<DependencyStatus> {
    const exists = fs.existsSync(executablePath);
    if (!exists) {
      return {
        id,
        name,
        executablePath,
        exists: false,
        accessible: false,
        functional: false,
        version: null,
        status: 'missing',
        message: `${name} executable not found at ${executablePath}`,
        license,
      };
    }

    let accessible = false;
    try {
      fs.accessSync(executablePath, fs.constants.R_OK);
      accessible = true;
    } catch {
      return {
        id,
        name,
        executablePath,
        exists: true,
        accessible: false,
        functional: false,
        version: null,
        status: 'error',
        message: `${name} exists but is not readable/accessible`,
        license,
      };
    }

    try {
      const res = await execFileWithRetries(executablePath, versionArgs, env);
      const output = res.stdout || res.stderr;
      const firstLine = output.split(/\r?\n/)[0]?.trim() || 'Detected';
      return {
        id,
        name,
        executablePath,
        exists: true,
        accessible,
        functional: true,
        version: firstLine,
        status: 'ok',
        message: `${name} verified (${res.elapsedMs}ms)`,
        license,
      };
    } catch (err) {
      return {
        id,
        name,
        executablePath,
        exists: true,
        accessible,
        functional: false,
        version: null,
        status: 'error',
        message: `${name} failed functionality check: ${err instanceof Error ? err.message : String(err)}`,
        license,
      };
    }
  }

  private async checkFfmpeg(ffmpegPath: string, env: NodeJS.ProcessEnv): Promise<DependencyStatus> {
    const base = await this.checkBinary('ffmpeg', 'FFmpeg', ffmpegPath, ['-version'], 'GPL v3.0', env);
    if (base.status !== 'ok') {
      return base;
    }
    try {
      await execFileWithRetries(
        ffmpegPath,
        ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.05', '-f', 'null', '-'],
        env,
        20000,
        2,
      );
      return base;
    } catch (err) {
      return {
        ...base,
        functional: false,
        status: 'error',
        message: `FFmpeg media processing check failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private async checkDeno(denoPath: string, env: NodeJS.ProcessEnv): Promise<DependencyStatus> {
    const base = await this.checkBinary('deno', 'Deno', denoPath, ['--version'], 'MIT License', env);
    if (base.status !== 'ok') {
      return base;
    }
    try {
      const evalRes = await execFileWithRetries(denoPath, ['eval', 'console.log(40+2)'], env, 20000, 3);
      if (evalRes.stdout.trim() !== '42') {
        return {
          ...base,
          functional: false,
          status: 'error',
          message: `Deno runtime check returned unexpected output: ${evalRes.stdout}`,
        };
      }
      return base;
    } catch (err) {
      return {
        ...base,
        functional: false,
        status: 'error',
        message: `Deno JavaScript execution check failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}

export const dependencyManager = new DependencyManager();
