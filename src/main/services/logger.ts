import fs from 'node:fs';
import path from 'node:path';
import type { LogEntry } from '../../shared/types';

class LoggerService {
  private logDir = '';
  private logFilePath = '';
  private diagnosticEnabled = true;
  private recentEntries: LogEntry[] = [];
  private readonly maxRecent = 400;

  init(userDataDir: string, diagnosticEnabled = true): void {
    this.logDir = path.join(userDataDir, 'logs');
    this.logFilePath = path.join(this.logDir, 'ravenfall.log');
    this.diagnosticEnabled = diagnosticEnabled;
    fs.mkdirSync(this.logDir, { recursive: true });
    this.rotateIfNeeded();
    this.info('Logger', `Logging initialized at ${this.logFilePath}`);
  }

  setDiagnosticEnabled(enabled: boolean): void {
    this.diagnosticEnabled = enabled;
  }

  getLogsDir(): string {
    return this.logDir;
  }

  getLogFilePath(): string {
    return this.logFilePath;
  }

  getRecent(limit = 150): LogEntry[] {
    return this.recentEntries.slice(-limit);
  }

  info(scope: string, message: string): void {
    this.write('info', scope, message);
  }

  warn(scope: string, message: string): void {
    this.write('warn', scope, message);
  }

  error(scope: string, message: string): void {
    this.write('error', scope, message);
  }

  debug(scope: string, message: string): void {
    if (!this.diagnosticEnabled) return;
    this.write('debug', scope, message);
  }

  private write(level: LogEntry['level'], scope: string, message: string): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      scope,
      message,
    };

    this.recentEntries.push(entry);
    if (this.recentEntries.length > this.maxRecent) {
      this.recentEntries.shift();
    }

    const line = `[${entry.timestamp}] [${level.toUpperCase()}] [${scope}] ${message}\n`;
    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, line, 'utf8');
      } catch {
        // Ignore disk write errors inside logger to avoid recursive crashes
      }
    }
  }

  private rotateIfNeeded(): void {
    try {
      if (!fs.existsSync(this.logFilePath)) return;
      const stats = fs.statSync(this.logFilePath);
      if (stats.size > 5 * 1024 * 1024) {
        const backup = path.join(this.logDir, 'ravenfall.log.old');
        if (fs.existsSync(backup)) fs.unlinkSync(backup);
        fs.renameSync(this.logFilePath, backup);
      }
    } catch {
      // Ignore rotation failures
    }
  }
}

export const logger = new LoggerService();
