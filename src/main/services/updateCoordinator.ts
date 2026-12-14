import { BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { DependencyUpdateId, UpdateNotificationEvent, UpdateOverview } from '../../shared/types';
import { appUpdaterService } from './appUpdater';
import { dependencyUpdateManager } from './dependencyUpdateManager';
import { settingsService } from './settingsService';
import { logger } from './logger';

class UpdateCoordinator {
  private timer: NodeJS.Timeout | null = null;

  init(): void {
    const broadcastOverview = () => {
      const overview = this.getOverview();
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.UPDATES_UPDATED, overview);
        }
      }
    };

    const broadcastNotification = (event: UpdateNotificationEvent) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.UPDATES_NOTIFICATION, event);
        }
      }
    };

    appUpdaterService.init(broadcastOverview, broadcastNotification);
    dependencyUpdateManager.init(broadcastOverview, broadcastNotification);

    this.scheduleBackgroundChecks();
  }

  getOverview(): UpdateOverview {
    return {
      app: appUpdaterService.getState(),
      dependencies: dependencyUpdateManager.getInfos(),
      lastCheckedAt: settingsService.get().lastUpdateCheckAt,
    };
  }

  notifySettingsChanged(): void {
    const overview = this.getOverview();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.UPDATES_UPDATED, overview);
      }
    }
  }

  async checkAll(force = true): Promise<UpdateOverview> {
    await Promise.all([
      appUpdaterService.checkForUpdates(),
      dependencyUpdateManager.checkForUpdates(force),
    ]);
    return this.getOverview();
  }

  async checkAppOnly(): Promise<UpdateOverview> {
    await appUpdaterService.checkForUpdates();
    return this.getOverview();
  }

  async downloadAppUpdate(): Promise<boolean> {
    return appUpdaterService.downloadUpdate();
  }

  installAppUpdate(): boolean {
    return appUpdaterService.installAndRestart();
  }

  async updateDependency(id: DependencyUpdateId): Promise<boolean> {
    return dependencyUpdateManager.updateComponent(id);
  }

  async updateAllDependencies(): Promise<boolean> {
    return dependencyUpdateManager.updateAll();
  }

  async rollbackDependency(id: DependencyUpdateId): Promise<boolean> {
    return dependencyUpdateManager.rollback(id, false);
  }

  private scheduleBackgroundChecks(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const settings = settingsService.get();
    if (!settings.autoCheckUpdates || settings.updateCheckInterval === 'manual') {
      return;
    }

    const intervalMs =
      settings.updateCheckInterval === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const lastMs = settings.lastUpdateCheckAt ? new Date(settings.lastUpdateCheckAt).getTime() : 0;
    const elapsed = Number.isFinite(lastMs) ? Date.now() - lastMs : intervalMs;
    const initialDelay = elapsed >= intervalMs ? 8000 : Math.max(8000, intervalMs - elapsed);

    this.timer = setTimeout(() => {
      logger.info('Updates', 'Running scheduled background update check');
      void this.checkAll(false).finally(() => {
        this.scheduleBackgroundChecks();
      });
    }, initialDelay);
  }

  shutdown(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

export const updateCoordinator = new UpdateCoordinator();
