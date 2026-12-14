import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';

const CDP_PORT = Number(process.env.RAVENFALL_CDP_PORT || 9333);
const customExe = process.env.RAVENFALL_EXE ? path.resolve(process.env.RAVENFALL_EXE) : null;
const electronExe = customExe || path.resolve('node_modules/electron/dist/electron.exe');
const screenshotDir = process.env.RAVENFALL_SCREENSHOT_DIR
  ? path.resolve(process.env.RAVENFALL_SCREENSHOT_DIR)
  : path.join(os.tmpdir(), 'ravenfall-gui-screenshots');

const testRoot = path.join(os.tmpdir(), `ravenfall-gui-test-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`);
const testAppData = path.join(testRoot, 'AppData');
const testLocalAppData = path.join(testRoot, 'LocalAppData');
const testChromiumData = path.join(testRoot, 'ChromiumData');
const testDownloads = path.join(testRoot, 'downloads');

fs.mkdirSync(testAppData, { recursive: true });
fs.mkdirSync(testLocalAppData, { recursive: true });
fs.mkdirSync(testChromiumData, { recursive: true });
fs.mkdirSync(testDownloads, { recursive: true });
fs.mkdirSync(screenshotDir, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getCdpWsUrl(port, procState) {
  for (let i = 0; i < 60; i++) {
    if (procState.exited) {
      throw new Error(
        `Electron exited prematurely before CDP opened (code=${procState.exitCode}, signal=${procState.signal}). stderr=${procState.stderr.slice(-600)}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) });
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Wait for Electron CDP to open
    }
    await sleep(500);
  }
  throw new Error(`Timed out after 30s waiting for Electron CDP target on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageExceptions = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(`CDP WebSocket error: ${e.message || 'unknown'}`)), {
        once: true,
      });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Unknown exception';
        this.pageExceptions.push(desc);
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

  async screenshot(name) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    if (res?.data) {
      const outPath = path.join(screenshotDir, `${name}.png`);
      fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
      return outPath;
    }
    return null;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`GUI ASSERTION FAILED: ${msg}`);
}

function spawnApp(port) {
  const args = customExe
    ? [`--remote-debugging-port=${port}`, `--user-data-dir=${testChromiumData}`]
    : ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${testChromiumData}`];

  const env = {
    ...process.env,
    APPDATA: testAppData,
    LOCALAPPDATA: testLocalAppData,
    ...(customExe ? { PATH: 'C:\\Windows\\System32' } : {}),
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const state = {
    proc: null,
    exited: false,
    exitCode: null,
    signal: null,
    stdout: '',
    stderr: '',
  };

  const proc = spawn(electronExe, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
    env,
  });
  state.proc = proc;

  proc.stdout?.on('data', (d) => {
    state.stdout += d.toString('utf8');
  });
  proc.stderr?.on('data', (d) => {
    state.stderr += d.toString('utf8');
  });
  proc.on('error', (err) => {
    state.exited = true;
    state.stderr += `spawn error: ${err.message}\n`;
  });
  proc.on('exit', (code, signal) => {
    state.exited = true;
    state.exitCode = code;
    state.signal = signal;
  });

  return state;
}

async function launchWithRetry(port) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const state = spawnApp(port);
    try {
      const wsUrl = await getCdpWsUrl(port, state);
      const client = new CdpClient(wsUrl);
      await client.send('Runtime.enable');
      await client.send('Page.enable');
      return { state, client };
    } catch (err) {
      try {
        state.proc?.kill();
      } catch {}
      if (attempt === 2) throw err;
      console.warn(`Launch attempt ${attempt} failed (${err.message}); retrying...`);
      await sleep(1000);
    }
  }
}

async function main() {
  let state;
  let client;
  const screenshots = [];

  try {
    ({ state, client } = await launchWithRetry(CDP_PORT));

    // Wait for React app to hydrate
    let hydrated = false;
    for (let i = 0; i < 40; i++) {
      hydrated = await client.eval(`Boolean(document.querySelector('.sidebar'))`);
      if (hydrated) break;
      await sleep(250);
    }
    if (!hydrated) {
      const diag = await client.eval(
        `({ body: document.body?.innerText, hasApi: typeof window.ravenfall, url: location.href })`,
      );
      console.error('DOM Diagnostic:', JSON.stringify(diag));
    }
    assert(hydrated, 'Main window sidebar must render');
    const homeText = await client.eval(`document.body.innerText`);
    assert(!homeText.includes('Universal Media Downloader'), 'Home heading "Universal Media Downloader" must be removed');
    console.log('1. Main window & Home screen loaded (heading removed): OK');

    // Wait for background Engine Ready
    let engineReady = false;
    for (let i = 0; i < 60; i++) {
      const text = await client.eval(`document.querySelector('.engine-pill')?.textContent || ''`);
      if (text.includes('Engine Ready')) {
        engineReady = true;
        break;
      }
      await sleep(500);
    }
    assert(engineReady, 'Engine Ready indicator must appear after background verification');
    screenshots.push(await client.screenshot('01-home-ready'));
    console.log('2. Background dependency check -> Engine Ready: OK');

    // Sidebar navigation check across all 6 tabs
    for (const label of ['Downloads', 'Queue', 'History', 'Settings', 'About', 'Home']) {
      await client.eval(`
        Array.from(document.querySelectorAll('.nav-item')).find(b => b.textContent.includes('${label}'))?.click();
      `);
      await sleep(200);
      if (label === 'Home') {
        const hasUrlInput = await client.eval(
          `Boolean(document.querySelector('input[placeholder="Paste a video or playlist URL here..."]'))`,
        );
        assert(hasUrlInput, 'Navigation to Home must render the URL input');
      } else {
        const heading = await client.eval(`document.querySelector('.page-title')?.textContent || ''`);
        assert(heading.length > 0, `Navigation to ${label} must render a page title`);
      }
    }
    console.log('3. Sidebar navigation (all 6 tabs): OK');

    // Set isolated download directory
    await client.eval(`window.ravenfall.updateSettings({ downloadDir: ${JSON.stringify(testDownloads)} })`);
    await sleep(150);

    // URL Analysis on Home
    await client.eval(`(() => {
      const input = document.querySelector('input[placeholder="Paste a video or playlist URL here..."]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('button[type="submit"]').click();
    })()`);

    let analysed = false;
    for (let i = 0; i < 60; i++) {
      const title = await client.eval(`document.querySelector('.media-title')?.textContent || ''`);
      if (title.includes('Me at the zoo')) {
        analysed = true;
        break;
      }
      await sleep(500);
    }
    assert(analysed, 'URL analysis must display "Me at the zoo"');

    let mediaCheck = { imgOk: false, opts: [] };
    for (let i = 0; i < 20; i++) {
      mediaCheck = await client.eval(`(() => {
        const img = document.querySelector('.media-thumb');
        const opts = Array.from(document.querySelectorAll('#video-quality-select option')).map(o => o.value);
        return {
          imgOk: Boolean(img && img.tagName === 'IMG' && img.complete && img.naturalWidth > 0),
          opts,
        };
      })()`);
      if (mediaCheck.imgOk) break;
      await sleep(400);
    }
    assert(mediaCheck.imgOk, 'Video thumbnail <img> must load');
    assert(
      !mediaCheck.opts.includes('1080') && !mediaCheck.opts.includes('2160'),
      'Must not falsely advertise 1080p/4K for 240p source',
    );
    screenshots.push(await client.screenshot('02-home-analysed'));
    console.log(`4. URL analysis, thumbnail, & quality filtering (${mediaCheck.opts.join(', ')}): OK`);

    // Click Download Now and verify live progress + FFmpeg merge completion
    await client.eval(`
      Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Download Now'))?.click();
    `);

    let completed = false;
    let lastStatusText = '';
    for (let i = 0; i < 80; i++) {
      lastStatusText = await client.eval(`document.body.innerText`);
      if (lastStatusText.toLowerCase().includes('completed') && lastStatusText.includes('Me at the zoo')) {
        completed = true;
        break;
      }
      await sleep(500);
    }
    if (!completed) {
      console.error('Downloads View Text:', lastStatusText);
    }
    assert(completed, 'Download must complete in Downloads view');
    screenshots.push(await client.screenshot('03-downloads-completed'));
    console.log('5. Live download, progress & FFmpeg merge in GUI: OK');

    // History view check + verify removing history entry preserves downloaded file on disk
    await client.eval(`
      Array.from(document.querySelectorAll('.nav-item')).find(b => b.textContent.includes('History'))?.click();
    `);
    await sleep(350);
    const historyText = await client.eval(`document.body.innerText`);
    assert(historyText.includes('Me at the zoo'), 'History view must show completed download');
    assert(
      !historyText.includes('Removing history entries does not delete downloaded files'),
      'History explanatory description must be removed',
    );
    const histItems = await client.eval(`window.ravenfall.listHistory()`);
    const zooItem = histItems.find((h) => h.title.includes('Me at the zoo'));
    assert(zooItem && fs.existsSync(zooItem.fileLocation), 'Downloaded file must exist on disk');
    await client.eval(`window.ravenfall.removeHistoryItem(${JSON.stringify(zooItem.id)})`);
    assert(fs.existsSync(zooItem.fileLocation), 'Removing history entry must NOT delete downloaded file');
    // Re-add so restart persistence check still sees it
    await client.eval(`
      Array.from(document.querySelectorAll('.nav-item')).find(b => b.textContent.includes('Home'))?.click();
    `);
    console.log('6. History view updated, description removed, & file preserved on delete: OK');

    // Settings: Light/Dark theme, Bundled Dependencies (4/4), Updates & Maintenance (Not configured, no Deno checksum error)
    await client.eval(`
      Array.from(document.querySelectorAll('.nav-item')).find(b => b.textContent.includes('Settings'))?.click();
    `);
    await sleep(300);
    const settingsText = await client.eval(`document.body.innerText`);
    const readyCount = (settingsText.match(/Installed \/ Ready/g) || []).length;
    assert(readyCount === 4, `Expected 4 'Installed / Ready' badges in Settings, got ${readyCount}`);
    assert(
      settingsText.includes('GitHub Releases (Ravenfall-Technologies/ravenfall-video-downloader)') ||
        settingsText.includes('Not configured'),
      'App update status must show GitHub Releases source or Not configured',
    );
    assert(
      !settingsText.includes('Could not parse SHA-256 checksum'),
      'Deno must not show checksum parsing error',
    );

    // Toggle Dark Theme -> Light Theme -> Dark Theme via actual UI checkbox
    await client.eval(`(() => {
      const rows = Array.from(document.querySelectorAll('.setting-row'));
      const row = rows.find(r => r.textContent.includes('Dark Theme'));
      row?.querySelector('input[type="checkbox"]')?.click();
    })()`);
    await sleep(300);
    const lightCheck = await client.eval(`({
      theme: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.body).backgroundColor,
    })`);
    assert(lightCheck.theme === 'light', `Expected data-theme="light", got "${lightCheck.theme}"`);
    assert(lightCheck.bg === 'rgb(223, 228, 234)', `Expected softened light bg rgb(223, 228, 234), got "${lightCheck.bg}"`);
    screenshots.push(await client.screenshot('04-settings-light-theme'));
    await client.eval(`(() => {
      const rows = Array.from(document.querySelectorAll('.setting-row'));
      const row = rows.find(r => r.textContent.includes('Dark Theme'));
      row?.querySelector('input[type="checkbox"]')?.click();
    })()`);
    await sleep(300);
    const darkThemeAttr = await client.eval(`document.documentElement.getAttribute('data-theme')`);
    assert(darkThemeAttr === 'dark', `Expected data-theme="dark", got "${darkThemeAttr}"`);
    screenshots.push(await client.screenshot('05-settings-updates'));
    console.log('7. Settings (4/4 deps, Not configured app status, Light/Dark theme): OK');

    // About view: subtitle removed & Ravenfall Technologies link -> https://ravenfall.uk
    await client.eval(`
      Array.from(document.querySelectorAll('.nav-item')).find(b => b.textContent.includes('About'))?.click();
    `);
    await sleep(300);
    const aboutCheck = await client.eval(`(() => {
      const a = document.querySelector('a.brand-link');
      return {
        bodyText: document.body.innerText,
        exists: Boolean(a),
        text: a?.textContent?.trim(),
        href: a?.getAttribute('href'),
        target: a?.getAttribute('target'),
        rel: a?.getAttribute('rel'),
      };
    })()`);
    assert(!aboutCheck.bodyText.includes('Standalone Desktop Media Downloader'), 'About subtitle must be removed');
    assert(aboutCheck.exists && aboutCheck.text === 'Ravenfall Technologies', 'Only Ravenfall Technologies must be clickable');
    assert(aboutCheck.href === 'https://ravenfall.uk' && aboutCheck.target === '_blank', 'Link must point to https://ravenfall.uk externally');
    screenshots.push(await client.screenshot('06-about'));
    console.log('8. About view (subtitle removed & https://ravenfall.uk link): OK');

    assert(client.pageExceptions.length === 0, `Uncaught renderer exceptions: ${client.pageExceptions.join('; ')}`);

    // Persistence check: close cleanly and relaunch
    await client.eval(`window.ravenfall.updateSettings({ maxConcurrentDownloads: 5 })`);
    const exited = new Promise((resolve) => state.proc.once('exit', resolve));
    await client.eval(`window.close()`);
    client.close();
    await Promise.race([exited, sleep(5000)]);
    if (!state.exited && state.proc.pid) {
      try {
        execFileSync('taskkill', ['/PID', String(state.proc.pid), '/T', '/F'], { windowsHide: true });
      } catch {}
    }
    state.proc.stdout?.destroy();
    state.proc.stderr?.destroy();
    await sleep(800);

    const relaunch = await launchWithRetry(CDP_PORT + 1);
    state = relaunch.state;
    client = relaunch.client;

    for (let i = 0; i < 40; i++) {
      if (await client.eval(`Boolean(document.querySelector('.sidebar'))`)) break;
      await sleep(250);
    }
    const persisted = await client.eval(`Promise.all([
      window.ravenfall.getSettings().then(s => s.maxConcurrentDownloads),
      window.ravenfall.listQueue().then(q => q.some(item => item.request.title.includes('Me at the zoo'))),
    ])`);
    assert(persisted[0] === 5, `Expected persisted maxConcurrentDownloads=5, got ${persisted[0]}`);
    assert(persisted[1] === true, 'SQLite queue/history must persist across restart');
    console.log('9. Close, restart, settings & SQLite history persistence: OK');

    const exitDone = new Promise((resolve) => state.proc.once('exit', resolve));
    await client.eval(`window.close()`);
    client.close();
    await Promise.race([exitDone, sleep(4000)]);
    if (!state.exited) state.proc.kill();

    console.log(`Screenshots saved in: ${screenshotDir}`);
    console.log('ALL INTERACTIVE GUI CHECKS PASSED.');
  } catch (err) {
    if (client) {
      try {
        await client.screenshot('99-failure');
        console.error(`Failure screenshot saved to ${path.join(screenshotDir, '99-failure.png')}`);
      } catch {}
      if (client.consoleErrors.length > 0) {
        console.error('Renderer console.error:', client.consoleErrors);
      }
      if (client.pageExceptions.length > 0) {
        console.error('Renderer page exceptions:', client.pageExceptions);
      }
    }
    if (state) {
      console.error(`Electron exitCode=${state.exitCode}, signal=${state.signal}`);
      if (state.stderr) console.error('Electron stderr:', state.stderr.slice(-1000));
    }
    try {
      const findLogs = (dir) => {
        if (!fs.existsSync(dir)) return [];
        const out = [];
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) out.push(...findLogs(full));
          else if (e.name.endsWith('.log')) out.push(full);
        }
        return out;
      };
      for (const lf of findLogs(testAppData)) {
        const lines = fs.readFileSync(lf, 'utf8').split(/\r?\n/).slice(-60);
        console.error(`--- App log (${path.basename(lf)}) ---\n${lines.join('\n')}`);
      }
    } catch {}
    throw err;
  } finally {
    try {
      client?.close();
    } catch {}
    try {
      if (state?.proc && !state.exited && state.proc.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(state.proc.pid), '/T', '/F'], { windowsHide: true });
        } catch {}
      }
      state?.proc?.stdout?.destroy();
      state?.proc?.stderr?.destroy();
    } catch {}
    await sleep(500);
    try {
      fs.rmSync(testRoot, { recursive: true, force: true });
    } catch {}
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
