const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

const tempRoot = path.join(os.tmpdir(), `ravenfall-ext-${Date.now()}`);
fs.mkdirSync(tempRoot, { recursive: true });

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getVersion: () => '1.0.0',
        getPath: () => tempRoot,
        setLoginItemSettings: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
    };
  }
  return originalLoad.apply(this, arguments);
};

async function main() {
  const { logger } = require('../dist-electron/main/services/logger.js');
  const { databaseService } = require('../dist-electron/main/services/database.js');
  const { settingsService } = require('../dist-electron/main/services/settingsService.js');
  const { dependencyManager } = require('../dist-electron/main/services/dependencyManager.js');
  const { analyseUrl } = require('../dist-electron/main/services/downloadEngine.js');

  logger.init(tempRoot, true);
  await databaseService.init(tempRoot);
  settingsService.init();
  await dependencyManager.checkAll(true);

  const testCases = [
    { name: 'YouTube', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', expectOk: true },
    { name: 'Vimeo', url: 'https://vimeo.com/76979871', expectOk: true },
    { name: 'SoundCloud', url: 'https://soundcloud.com/forss/flickermood', expectOk: true },
    { name: 'Archive.org', url: 'https://archive.org/details/BigBuckBunny_328', expectOk: true },
    { name: 'Unsupported site', url: 'https://example.com/', expectOk: false },
    { name: 'Malformed URL', url: 'not-a-valid-url', expectOk: false },
  ];

  for (const tc of testCases) {
    try {
      const info = await analyseUrl(tc.url);
      if (!tc.expectOk) {
        console.error(`FAIL [${tc.name}]: Expected error but succeeded`);
        process.exitCode = 1;
      } else {
        console.log(
          `PASS [${tc.name}]: extractor=${info.extractorKey} | title="${info.title}" | resolutions=[${info.availableResolutions.join(',')}] | formats=${info.formats.length}`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (tc.expectOk) {
        console.warn(`WARN [${tc.name}]: ${msg}`);
      } else {
        console.log(`PASS [${tc.name}]: User-facing error -> "${msg}"`);
      }
    }
  }

  databaseService.close();
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
