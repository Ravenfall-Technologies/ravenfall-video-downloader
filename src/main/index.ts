import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Menu, nativeImage, shell, Tray } from 'electron';
import { logger } from './services/logger';
import { databaseService } from './services/database';
import { settingsService } from './services/settingsService';
import { dependencyManager } from './services/dependencyManager';
import { queueManager } from './services/queueManager';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { runE2ESelfTest } from './e2eTest';
import { updateCoordinator } from './services/updateCoordinator';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

function getIconPath(filename = 'icon.ico'): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, filename);
  }
  return path.resolve(__dirname, '../../build', filename);
}

function createTray(): void {
  if (tray) return;
  const icon = nativeImage.createFromPath(getIconPath('icon-32.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('Ravenfall Video Downloader');
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show Ravenfall Video Downloader',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function createWindow(): BrowserWindow {
  const preloadPath = path.join(__dirname, '../preload/index.js');
  const indexHtmlPath = path.join(__dirname, '../../dist/index.html');
  logger.info('App', `Creating main window (preload=${preloadPath}, isPackaged=${app.isPackaged})`);

  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 980,
    minHeight: 660,
    title: 'Ravenfall Video Downloader',
    backgroundColor: '#0d1117',
    icon: getIconPath('icon.ico'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  const showFallbackTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      logger.warn('App', 'ready-to-show did not fire within 4s; forcing window show');
      win.show();
    }
  }, 4000);

  win.once('ready-to-show', () => {
    clearTimeout(showFallbackTimer);
    logger.info('App', 'Main window ready-to-show');
    win.show();
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logger.error('Renderer', `did-fail-load (${errorCode}): ${errorDescription} [${validatedURL}]`);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error('Renderer', `render-process-gone: reason=${details.reason}, exitCode=${details.exitCode}`);
  });

  win.on('close', (event) => {
    const settings = settingsService.get();
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      createTray();
      win.hide();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const menu = Menu.buildFromTemplate([
      { role: 'cut', enabled: params.editFlags.canCut },
      { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: params.editFlags.canSelectAll },
    ]);
    menu.popup({ window: win });
  });

  const devUrl = process.env['VITE_DEV_SERVER_URL'];
  if (devUrl) {
    logger.info('App', `Loading dev URL: ${devUrl}`);
    win.loadURL(devUrl);
  } else {
    logger.info('App', `Loading production file: ${indexHtmlPath} (exists=${fs.existsSync(indexHtmlPath)})`);
    win.loadFile(indexHtmlPath);
  }

  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (process.platform === 'win32') {
  app.setAppUserModelId('com.ravenfall.videodownloader');
}
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  process.on('uncaughtException', (err) => {
    logger.error('Main', `uncaughtException: ${err.stack || err.message}`);
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('Main', `unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
  });

  app.on('child-process-gone', (_event, details) => {
    logger.error('App', `child-process-gone: type=${details.type}, reason=${details.reason}, exitCode=${details.exitCode}`);
  });

  app.whenReady().then(async () => {
    const t0 = Date.now();
    const userDataDir = app.getPath('userData');
    logger.init(userDataDir, true);
    logger.info('App', `Starting Ravenfall Video Downloader v${app.getVersion()} (electron=${process.versions.electron}, node=${process.versions.node})`);

    await databaseService.init(userDataDir);
    logger.info('App', `Database ready in ${Date.now() - t0}ms`);
    settingsService.init();
    logger.info('App', `Settings ready in ${Date.now() - t0}ms`);

    registerIpcHandlers(() => mainWindow);

    if (process.env['RAVENFALL_E2E_TEST'] === '1') {
      try {
        await dependencyManager.checkAll(true);
        await runE2ESelfTest();
        app.exit(0);
      } catch (err) {
        console.error('[E2E] FAILED:', err);
        app.exit(1);
      }
      return;
    }

    mainWindow = createWindow();
    queueManager.init();
    updateCoordinator.init();
    logger.info('App', `Startup window initialized in ${Date.now() - t0}ms; verifying bundled binaries in background...`);

    void dependencyManager.checkAll(true);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    updateCoordinator.shutdown();
    queueManager.shutdownAll();
    databaseService.close();
    tray?.destroy();
    tray = null;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
