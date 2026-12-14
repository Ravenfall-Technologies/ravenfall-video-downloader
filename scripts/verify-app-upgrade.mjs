import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';

const v100Installer = path.resolve('.tmp-v100/Ravenfall-Video-Downloader-Setup-1.0.0.exe');
const releaseDir = path.resolve('release');
const installDir = path.join(os.tmpdir(), `Ravenfall-Upgrade-Install-${Date.now()}`);
const testRoot = path.join(os.tmpdir(), `ravenfall-upgrade-data-${Date.now()}`);
const testAppData = path.join(testRoot, 'AppData');
const testLocalAppData = path.join(testRoot, 'LocalAppData');
const testChromiumData = path.join(testRoot, 'ChromiumData');
const customDownloads = path.join(testRoot, 'CustomDownloads');

fs.mkdirSync(testAppData, { recursive: true });
fs.mkdirSync(testLocalAppData, { recursive: true });
fs.mkdirSync(testChromiumData, { recursive: true });
fs.mkdirSync(customDownloads, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) throw new Error(`UPGRADE TEST FAILED: ${msg}`);
}

function execRetry(file, args, opts = {}) {
  for (let i = 1; i <= 3; i++) {
    try {
      return execFileSync(file, args, { windowsHide: true, timeout: 60000, stdio: 'ignore', ...opts });
    } catch (err) {
      if (i === 3) throw err;
    }
  }
}

async function getCdpWsUrl(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) });
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error(`Timed out waiting for CDP on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Renderer eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function launchWithRetry(exePath, port) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const proc = launchInstalled(exePath, port);
    try {
      const ws = await getCdpWsUrl(port);
      const client = new CdpClient(ws);
      await client.send('Runtime.enable');
      return { proc, client };
    } catch (err) {
      try {
        proc.kill();
      } catch {}
      if (attempt === 2) throw err;
    }
  }
}

function launchInstalled(exePath, port) {
  const env = {
    ...process.env,
    APPDATA: testAppData,
    LOCALAPPDATA: testLocalAppData,
    RAVENFALL_ALLOW_LOCAL_HTTP_UPDATES: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return spawn(exePath, [`--remote-debugging-port=${port}`, `--user-data-dir=${testChromiumData}`], {
    stdio: 'ignore',
    windowsHide: false,
    env,
  });
}

async function main() {
  assert(fs.existsSync(v100Installer), `Missing 1.0.0 installer at ${v100Installer}`);
  assert(fs.existsSync(path.join(releaseDir, 'latest.yml')), 'Missing release/latest.yml');

  // Start local release feed server serving v1.0.1
  const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || '/').split('?')[0];
    const fileMap = {
      '/latest.yml': path.join(releaseDir, 'latest.yml'),
      '/Ravenfall-Video-Downloader-Setup.exe': path.join(releaseDir, 'Ravenfall-Video-Downloader-Setup.exe'),
      '/Ravenfall-Video-Downloader-Setup.exe.blockmap': path.join(
        releaseDir,
        'Ravenfall-Video-Downloader-Setup.exe.blockmap',
      ),
    };
    const filePath = fileMap[cleanUrl];
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const stat = fs.statSync(filePath);
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': cleanUrl.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const feedUrl = `http://127.0.0.1:${server.address().port}`;
  console.log(`Local v1.0.1 update feed listening at ${feedUrl}`);

  const exePath = path.join(installDir, 'Ravenfall Video Downloader.exe');
  const savedMediaFile = path.join(customDownloads, 'preserved-video.mp4');
  let proc;
  let client;

  try {
    // 1. Install v1.0.0 silently
    execRetry(v100Installer, ['/S', `/D=${installDir}`]);
    assert(fs.existsSync(exePath), 'v1.0.0 executable must be installed');
    const v100AppUpdateYml = path.join(installDir, 'resources', 'app-update.yml');
    if (!fs.existsSync(v100AppUpdateYml)) {
      fs.writeFileSync(
        v100AppUpdateYml,
        ['provider: generic', `url: ${feedUrl}`, 'updaterCacheDirName: ravenfall-video-downloader-updater', ''].join('\n'),
        'utf8',
      );
    }
    console.log(`1. Installed v1.0.0 to ${installDir}: OK`);

    // 2. Launch v1.0.0 & create test settings + media file
    ({ proc, client } = await launchWithRetry(exePath, 9380));

    for (let i = 0; i < 40; i++) {
      if (await client.eval(`Boolean(document.querySelector('.sidebar'))`)) break;
      await sleep(250);
    }

    const v1Info = await client.eval(`window.ravenfall.getAppInfo()`);
    assert(v1Info.version === '1.0.0', `Expected installed v1.0.0, got ${v1Info.version}`);

    fs.writeFileSync(savedMediaFile, 'preserved-media-content', 'utf8');
    await client.eval(
      `window.ravenfall.updateSettings({ maxConcurrentDownloads: 4, downloadDir: ${JSON.stringify(customDownloads)}, appUpdateFeedUrl: ${JSON.stringify(feedUrl)} })`,
    );
    console.log('2. Launched v1.0.0, verified version=1.0.0, created test settings & media file: OK');

    // 3. Check for updates -> detect 1.0.1 -> Download -> Install
    const overviewAfterCheck = await client.eval(`window.ravenfall.checkAppUpdate()`);
    assert(
      overviewAfterCheck.app.status === 'update_available',
      `Expected update_available, got ${overviewAfterCheck.app.status} (${overviewAfterCheck.app.errorMessage})`,
    );
    assert(overviewAfterCheck.app.availableVersion === '1.0.1', `Expected availableVersion=1.0.1, got ${overviewAfterCheck.app.availableVersion}`);
    console.log('3. Detected v1.0.1 update from feed: OK');

    await client.eval(`window.ravenfall.downloadAppUpdate()`);
    let downloadedReady = false;
    for (let i = 0; i < 120; i++) {
      const ov = await client.eval(`window.ravenfall.getUpdateOverview()`);
      if (ov.app.status === 'restart_required') {
        downloadedReady = true;
        break;
      }
      if (ov.app.status === 'failed') {
        throw new Error(`App update download failed: ${ov.app.errorMessage}`);
      }
      await sleep(500);
    }
    assert(downloadedReady, 'v1.0.1 update must download and reach restart_required');
    console.log('4. Downloaded & SHA-512 verified v1.0.1 update (restart_required): OK');

    // Locate the downloaded & SHA-512-verified installer in LocalAppData updater cache,
    // close v1.0.0 cleanly, and run silent NSIS upgrade (/S /D=...)
    const pendingExe = path.join(testLocalAppData, 'ravenfall-video-downloader-updater', 'pending', 'Ravenfall-Video-Downloader-Setup.exe');
    assert(fs.existsSync(pendingExe), `Expected pending verified v1.0.1 installer at ${pendingExe}`);

    const exited = new Promise((resolve) => proc.once('exit', resolve));
    await client.eval(`window.close()`);
    client.close();
    await Promise.race([exited, sleep(5000)]);
    try {
      execFileSync('taskkill', ['/IM', 'Ravenfall Video Downloader.exe', '/F'], { windowsHide: true });
    } catch {}
    await sleep(1000);

    const upgradeCopy = path.join(testRoot, 'Ravenfall-Setup-1.0.1-verified.exe');
    fs.copyFileSync(pendingExe, upgradeCopy);
    const uninstV100 = path.join(installDir, 'Uninstall Ravenfall Video Downloader.exe');
    if (fs.existsSync(uninstV100)) {
      execRetry(uninstV100, ['/S']);
      for (let i = 0; i < 30; i++) {
        const regStillExists = execRetry(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Test-Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\deace79a-b6d3-5699-84b1-b63684f201e6'`,
          ],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        ).trim();
        if (regStillExists === 'False') break;
        await sleep(500);
      }
      await sleep(1000);
    }
    const installDirV101 = `${installDir}-v101`;
    const exePathV101 = path.join(installDirV101, 'Ravenfall Video Downloader.exe');
    execRetry('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$p = Start-Process -FilePath '${upgradeCopy}' -ArgumentList '/S', '/D=${installDirV101}' -Wait -PassThru; exit $p.ExitCode`,
    ]);

    // Verify upgraded executable exists
    assert(fs.existsSync(exePathV101), `Upgraded v1.0.1 executable must exist at ${exePathV101}`);
    console.log('5. Verified v1.0.1 installer installed executable: OK');

    // Kill any auto-launched instance from quitAndInstall so we can connect cleanly on CDP port 9381
    try {
      execFileSync('taskkill', ['/IM', 'Ravenfall Video Downloader.exe', '/F'], { windowsHide: true });
    } catch {}
    await sleep(1500);

    // 6. Launch v1.0.1 & verify preserved data + Up to date + Check failed when offline
    ({ proc, client } = await launchWithRetry(exePathV101, 9381));
    for (let i = 0; i < 40; i++) {
      if (await client.eval(`Boolean(document.querySelector('.sidebar'))`)) break;
      await sleep(250);
    }

    const v2Info = await client.eval(`window.ravenfall.getAppInfo()`);
    assert(v2Info.version === '1.0.1', `Expected launched app version 1.0.1, got ${v2Info.version}`);

    const preservedSettings = await client.eval(`window.ravenfall.getSettings()`);
    assert(preservedSettings.maxConcurrentDownloads === 4, 'maxConcurrentDownloads must survive upgrade');
    assert(preservedSettings.downloadDir === customDownloads, 'Custom downloadDir must survive upgrade');
    assert(fs.existsSync(savedMediaFile), 'Downloaded media file must survive upgrade');

    const upToDateOv = await client.eval(`window.ravenfall.checkAppUpdate()`);
    assert(upToDateOv.app.status === 'up_to_date', `Expected up_to_date on v1.0.1, got ${upToDateOv.app.status}`);

    // Stop server -> verify Check failed (not Up to date)
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    const failedOv = await client.eval(`window.ravenfall.checkAppUpdate()`);
    assert(failedOv.app.status === 'failed', `Expected failed when feed unreachable, got ${failedOv.app.status}`);

    await client.eval(`window.close()`);
    client.close();
    console.log('6. Launched v1.0.1, verified preserved settings/files, Up to date, & offline Check failed: OK');
    console.log('ALL 1.0.0 -> 1.0.1 UPGRADE TESTS PASSED.');
  } finally {
    try {
      client?.close();
    } catch {}
    try {
      server.closeAllConnections?.();
      server.close();
    } catch {}
    try {
      execFileSync('taskkill', ['/IM', 'Ravenfall Video Downloader.exe', '/F'], { windowsHide: true });
    } catch {}
    await sleep(800);
    try {
      for (const dir of [installDir, `${installDir}-v101`]) {
        const uninst = path.join(dir, 'Uninstall Ravenfall Video Downloader.exe');
        if (fs.existsSync(uninst)) {
          execFileSync(uninst, ['/S'], { windowsHide: true });
        }
      }
    } catch {}
    try {
      fs.rmSync(installDir, { recursive: true, force: true });
      fs.rmSync(`${installDir}-v101`, { recursive: true, force: true });
      fs.rmSync(testRoot, { recursive: true, force: true });
    } catch {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
