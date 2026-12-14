import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { assertSafePublicUrlWithDns } from './ssrf.js';

const PORT = Number(process.env['PORT'] || 8080);
const SHARED_SECRET = process.env['MEDIA_WORKER_SHARED_SECRET'] || '';
const JOB_TMP_ROOT = process.env['JOB_TMP_ROOT'] || '/tmp/jobs';
const MAX_CONCURRENT_JOBS = Number(process.env['MAX_CONCURRENT_JOBS'] || 2);
const JOB_TIMEOUT_MS = Number(process.env['JOB_TIMEOUT_MS'] || 900_000);
const DENO_BIN = process.env['DENO_BIN'] || '/usr/local/bin/deno';
const YTDLP_BIN = process.env['YTDLP_BIN'] || '/usr/local/bin/yt-dlp';
const FFMPEG_DIR = process.env['FFMPEG_DIR'] || '/usr/bin';

let activeJobs = 0;

function verifyWorkerHmac(ts: string, sig: string, rawBody: string): boolean {
  if (!SHARED_SECRET || !ts || !sig) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false;
  const expected = crypto.createHmac('sha256', SHARED_SECRET).update(`${ts}.${rawBody}`).digest('hex');
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig.toLowerCase()), Buffer.from(expected.toLowerCase()));
}

function execVersion(bin: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 10_000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.trim().split(/\r?\n/)[0]?.trim() || null);
    });
  });
}

async function runHealthCheck() {
  const [ytDlp, ffmpeg, ffprobe, deno] = await Promise.all([
    execVersion(YTDLP_BIN, ['--version']),
    execVersion(path.join(FFMPEG_DIR, 'ffmpeg'), ['-version']),
    execVersion(path.join(FFMPEG_DIR, 'ffprobe'), ['-version']),
    execVersion(DENO_BIN, ['--version']),
  ]);
  const allReady = Boolean(ytDlp && ffmpeg && ffprobe && deno);
  return {
    ok: allReady,
    activeJobs,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    engines: { ytDlp, ffmpeg, ffprobe, deno },
  };
}

function readJsonBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > 256 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname === '/health' && req.method === 'GET') {
    const health = await runHealthCheck();
    res.writeHead(health.ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(health));
    return;
  }

  const rawBody = await readJsonBody(req).catch(() => '');
  const ts = String(req.headers['x-ravenfall-timestamp'] || '');
  const sig = String(req.headers['x-ravenfall-signature'] || '');
  if (!verifyWorkerHmac(ts, sig, rawBody)) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  if (url.pathname === '/analyse' && req.method === 'POST') {
    const payload = JSON.parse(rawBody) as { url?: string };
    const { safeUrl } = await assertSafePublicUrlWithDns(payload.url || '');
    const args = [
      '--dump-single-json',
      '--flat-playlist',
      '--no-warnings',
      '--no-update',
      '--encoding',
      'utf-8',
      '--js-runtimes',
      `deno:${DENO_BIN}`,
      '--ffmpeg-location',
      FFMPEG_DIR,
      safeUrl,
    ];
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(YTDLP_BIN, args, { shell: false });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Analysis timed out'));
      }, 60_000);
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && stdout.trim()) resolve(stdout);
        else reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
      });
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(out);
    return;
  }

  if (url.pathname === '/jobs' && req.method === 'POST') {
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Worker concurrency limit reached' }));
      return;
    }
    const payload = JSON.parse(rawBody) as { jobId: string; request: { url: string } };
    const { safeUrl } = await assertSafePublicUrlWithDns(payload.request.url);
    const jobDir = path.join(JOB_TMP_ROOT, payload.jobId.replace(/[^a-zA-Z0-9_-]/g, ''));
    fs.mkdirSync(jobDir, { recursive: true });
    activeJobs++;

    // Phase 2 will wire full R2 multipart upload + progress callback loop
    setImmediate(() => {
      const timer = setTimeout(() => {
        activeJobs = Math.max(0, activeJobs - 1);
        fs.rmSync(jobDir, { recursive: true, force: true });
      }, JOB_TIMEOUT_MS);
      clearTimeout(timer);
      void safeUrl;
      activeJobs = Math.max(0, activeJobs - 1);
      fs.rmSync(jobDir, { recursive: true, force: true });
    });

    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ accepted: true, jobId: payload.jobId }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Ravenfall Media Worker listening on :${PORT}`);
});
