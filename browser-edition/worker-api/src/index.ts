import { validatePublicHttpUrl } from '../../../src/shared/urlValidation';
import { hmacSha256Hex, sha256Hex, signDownloadToken, timingSafeEqualHex, verifyDownloadToken } from './security';

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  JOB_HUB: DurableObjectNamespace;
  ENVIRONMENT: string;
  MAX_GUEST_CONCURRENT_JOBS: string;
  MAX_GUEST_FILE_BYTES: string;
  DOWNLOAD_TOKEN_TTL_SEC: string;
  ALLOWED_ORIGIN: string;
  SESSION_SIGNING_SECRET?: string;
  DOWNLOAD_SIGNING_SECRET?: string;
  MEDIA_WORKER_SHARED_SECRET?: string;
  MEDIA_WORKER_URL?: string;
  TURNSTILE_SECRET_KEY?: string;
}

interface SessionRecord {
  id: string;
  user_id: string;
  tier: string;
  expires_at: string;
}

export class JobCoordinatorDO implements DurableObject {
  private controllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private encoder = new TextEncoder();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/stream') {
      let ctrl!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          ctrl = controller;
          this.controllers.add(controller);
          controller.enqueue(this.encoder.encode('event: connected\ndata: {"ok":true}\n\n'));
        },
        cancel: () => {
          this.controllers.delete(ctrl);
        },
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
        },
      });
    }

    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const payload = await request.text();
      const chunk = this.encoder.encode(`event: job\ndata: ${payload}\n\n`);
      for (const ctrl of this.controllers) {
        try {
          ctrl.enqueue(chunk);
        } catch {
          this.controllers.delete(ctrl);
        }
      }
      return new Response('ok');
    }

    return new Response('Not found', { status: 404 });
  }
}

function json(data: unknown, status = 200, corsOrigin?: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function getCorsOrigin(request: Request, env: Env): string | undefined {
  const origin = request.headers.get('Origin');
  if (!origin) return undefined;
  if (origin === env.ALLOWED_ORIGIN || /^https:\/\/[a-z0-9-]+\.ravenfall\.uk$/i.test(origin)) {
    return origin;
  }
  if (env.ENVIRONMENT === 'staging' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return origin;
  }
  return undefined;
}

async function checkRateLimit(db: D1Database, key: string, maxRequests: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, window_start_ms FROM rate_limits WHERE bucket_key = ?')
    .bind(key)
    .first<{ count: number; window_start_ms: number }>();

  if (!row || now - row.window_start_ms > windowMs) {
    await db
      .prepare(
        'INSERT INTO rate_limits (bucket_key, count, window_start_ms) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET count = 1, window_start_ms = excluded.window_start_ms',
      )
      .bind(key, now)
      .run();
    return true;
  }

  if (row.count >= maxRequests) {
    return false;
  }

  await db
    .prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?')
    .bind(key)
    .run();
  return true;
}

async function authenticateSession(request: Request, env: Env): Promise<SessionRecord | null> {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const sessionId = auth.slice(7).trim();
  if (!sessionId) return null;

  const row = await env.DB.prepare(
    'SELECT id, user_id, tier, expires_at FROM sessions WHERE id = ?',
  )
    .bind(sessionId)
    .first<SessionRecord>();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row;
}

async function callMediaWorker(
  env: Env,
  pathname: string,
  body: unknown,
): Promise<Response> {
  if (!env.MEDIA_WORKER_URL || !env.MEDIA_WORKER_SHARED_SECRET) {
    return json({ error: 'Media processing worker is not configured yet.' }, 503);
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify(body);
  const sig = await hmacSha256Hex(env.MEDIA_WORKER_SHARED_SECRET, `${timestamp}.${rawBody}`);

  return fetch(`${env.MEDIA_WORKER_URL.replace(/\/$/, '')}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Ravenfall-Timestamp': timestamp,
      'X-Ravenfall-Signature': sig,
    },
    body: rawBody,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsOrigin = getCorsOrigin(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsOrigin
          ? {
              'Access-Control-Allow-Origin': corsOrigin,
              'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type, Authorization',
              'Access-Control-Max-Age': '86400',
            }
          : undefined,
      });
    }

    const url = new URL(request.url);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

    if (url.pathname === '/api/health') {
      return json(
        {
          ok: true,
          environment: env.ENVIRONMENT,
          mediaWorkerConfigured: Boolean(env.MEDIA_WORKER_URL),
        },
        200,
        corsOrigin,
      );
    }

    // Create Turnstile-verified guest session
    if (url.pathname === '/api/auth/session' && request.method === 'POST') {
      const allowed = await checkRateLimit(env.DB, `session:${ip}`, 10, 60_000);
      if (!allowed) return json({ error: 'Too many session requests.' }, 429, corsOrigin);

      const body = (await request.json().catch(() => ({}))) as { turnstileToken?: string };
      if (env.TURNSTILE_SECRET_KEY) {
        if (!body.turnstileToken) {
          return json({ error: 'Turnstile verification required.' }, 400, corsOrigin);
        }
        const form = new URLSearchParams({
          secret: env.TURNSTILE_SECRET_KEY,
          response: body.turnstileToken,
          remoteip: ip,
        });
        const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          body: form,
        });
        const verifyJson = (await verifyRes.json()) as { success?: boolean };
        if (!verifyJson.success) {
          return json({ error: 'Turnstile verification failed.' }, 403, corsOrigin);
        }
      }

      const sessionId = crypto.randomUUID();
      const userId = `guest_${crypto.randomUUID()}`;
      const now = new Date();
      const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const ipHash = await sha256Hex(ip);

      await env.DB.prepare(
        'INSERT INTO sessions (id, user_id, tier, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
        .bind(sessionId, userId, 'guest', ipHash, now.toISOString(), expires.toISOString())
        .run();

      return json({ token: sessionId, userId, tier: 'guest', expiresAt: expires.toISOString() }, 201, corsOrigin);
    }

    // Internal signed callback from Media Worker for live progress & R2 completion
    if (url.pathname === '/api/internal/progress' && request.method === 'POST') {
      if (!env.MEDIA_WORKER_SHARED_SECRET) return json({ error: 'Misconfigured' }, 500);
      const ts = request.headers.get('X-Ravenfall-Timestamp') || '';
      const sig = request.headers.get('X-Ravenfall-Signature') || '';
      const rawBody = await request.text();
      const expected = await hmacSha256Hex(env.MEDIA_WORKER_SHARED_SECRET, `${ts}.${rawBody}`);
      if (!timingSafeEqualHex(sig.toLowerCase(), expected.toLowerCase())) {
        return json({ error: 'Invalid signature' }, 401);
      }

      const event = JSON.parse(rawBody) as {
        jobId: string;
        userId: string;
        status: string;
        progressPercent: number;
        downloadedBytes?: number | null;
        totalBytes?: number | null;
        speedBytesPerSec?: number | null;
        etaSeconds?: number | null;
        stageLabel: string;
        filename?: string | null;
        r2Key?: string | null;
        r2ExpiresAt?: string | null;
        errorMessage?: string | null;
      };

      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE jobs SET
          status = ?, progress_percent = ?, downloaded_bytes = ?, total_bytes = ?,
          speed_bytes_per_sec = ?, eta_seconds = ?, stage_label = ?,
          filename = COALESCE(?, filename), r2_key = COALESCE(?, r2_key),
          r2_expires_at = COALESCE(?, r2_expires_at), error_message = ?,
          updated_at = ?, completed_at = CASE WHEN ? IN ('completed','failed','cancelled') THEN ? ELSE completed_at END
         WHERE id = ? AND user_id = ?`,
      )
        .bind(
          event.status,
          event.progressPercent,
          event.downloadedBytes ?? null,
          event.totalBytes ?? null,
          event.speedBytesPerSec ?? null,
          event.etaSeconds ?? null,
          event.stageLabel,
          event.filename ?? null,
          event.r2Key ?? null,
          event.r2ExpiresAt ?? null,
          event.errorMessage ?? null,
          nowIso,
          event.status,
          nowIso,
          event.jobId,
          event.userId,
        )
        .run();

      const hubId = env.JOB_HUB.idFromName(event.userId);
      await env.JOB_HUB.get(hubId).fetch('https://do.internal/broadcast', {
        method: 'POST',
        body: rawBody,
      });
      return json({ ok: true });
    }

    // All user endpoints require a valid session
    const session = await authenticateSession(request, env);
    if (!session) {
      return json({ error: 'Unauthorized' }, 401, corsOrigin);
    }

    if (url.pathname === '/api/jobs/stream' && request.method === 'GET') {
      const hubId = env.JOB_HUB.idFromName(session.user_id);
      return env.JOB_HUB.get(hubId).fetch('https://do.internal/stream');
    }

    if (url.pathname === '/api/media/analyse' && request.method === 'POST') {
      const allowed = await checkRateLimit(env.DB, `analyse:${session.user_id}`, 10, 60_000);
      if (!allowed) return json({ error: 'Rate limit exceeded.' }, 429, corsOrigin);

      const body = (await request.json().catch(() => ({}))) as { url?: string };
      let parsed: URL;
      try {
        parsed = validatePublicHttpUrl(body.url || '');
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Invalid URL' }, 400, corsOrigin);
      }

      const workerRes = await callMediaWorker(env, '/analyse', { url: parsed.toString() });
      const data = await workerRes.json().catch(() => ({ error: 'Analysis failed' }));
      return json(data, workerRes.status, corsOrigin);
    }

    if (url.pathname === '/api/jobs' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      )
        .bind(session.user_id)
        .all();
      return json({ jobs: results }, 200, corsOrigin);
    }

    if (url.pathname === '/api/jobs' && request.method === 'POST') {
      const maxConcurrent = Number(env.MAX_GUEST_CONCURRENT_JOBS || '2');
      const active = await env.DB.prepare(
        "SELECT COUNT(*) as cnt FROM jobs WHERE user_id = ? AND status IN ('queued','analysing','downloading','merging','converting')",
      )
        .bind(session.user_id)
        .first<{ cnt: number }>();

      if ((active?.cnt ?? 0) >= maxConcurrent) {
        return json({ error: `Maximum ${maxConcurrent} concurrent jobs allowed.` }, 429, corsOrigin);
      }

      const body = (await request.json().catch(() => ({}))) as { url?: string; request?: Record<string, unknown> };
      let parsed: URL;
      try {
        parsed = validatePublicHttpUrl(body.url || String(body.request?.['url'] || ''));
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : 'Invalid URL' }, 400, corsOrigin);
      }

      const jobId = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const reqPayload = { ...(body.request || {}), url: parsed.toString() };

      await env.DB.prepare(
        'INSERT INTO jobs (id, user_id, request_json, status, stage_label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(jobId, session.user_id, JSON.stringify(reqPayload), 'queued', 'Queued', nowIso, nowIso)
        .run();

      const workerRes = await callMediaWorker(env, '/jobs', {
        jobId,
        userId: session.user_id,
        maxFileBytes: Number(env.MAX_GUEST_FILE_BYTES || '2147483648'),
        request: reqPayload,
      });

      return json({ id: jobId, status: 'queued', workerAccepted: workerRes.ok }, 202, corsOrigin);
    }

    // Issue short-lived signed download URL for an owned completed job
    const tokenMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/download-token$/);
    if (tokenMatch && request.method === 'POST') {
      const jobId = tokenMatch[1]!;
      const job = await env.DB.prepare('SELECT id, user_id, status, r2_key FROM jobs WHERE id = ? AND user_id = ?')
        .bind(jobId, session.user_id)
        .first<{ id: string; user_id: string; status: string; r2_key: string | null }>();
      if (!job || job.status !== 'completed' || !job.r2_key) {
        return json({ error: 'Downloadable job not found.' }, 404, corsOrigin);
      }
      if (!env.DOWNLOAD_SIGNING_SECRET) {
        return json({ error: 'Download signing secret not configured.' }, 500, corsOrigin);
      }
      const ttl = Number(env.DOWNLOAD_TOKEN_TTL_SEC || '900');
      const token = await signDownloadToken(env.DOWNLOAD_SIGNING_SECRET, job.id, session.user_id, ttl);
      return json({ downloadPath: `/api/jobs/${job.id}/download?token=${encodeURIComponent(token)}`, expiresInSec: ttl }, 200, corsOrigin);
    }

    // Stream R2 object directly without buffering in Worker memory, supporting HTTP Range
    const dlMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/download$/);
    if (dlMatch && request.method === 'GET') {
      const jobId = dlMatch[1]!;
      const token = url.searchParams.get('token') || '';
      if (!env.DOWNLOAD_SIGNING_SECRET) {
        return json({ error: 'Download signing secret not configured.' }, 500, corsOrigin);
      }
      const valid = await verifyDownloadToken(env.DOWNLOAD_SIGNING_SECRET, token, jobId, session.user_id);
      if (!valid) {
        return json({ error: 'Invalid or expired download token.' }, 403, corsOrigin);
      }
      const job = await env.DB.prepare('SELECT r2_key, filename FROM jobs WHERE id = ? AND user_id = ?')
        .bind(jobId, session.user_id)
        .first<{ r2_key: string | null; filename: string | null }>();
      if (!job?.r2_key) {
        return json({ error: 'Media file not found or expired.' }, 404, corsOrigin);
      }

      const rangeHeader = request.headers.get('Range');
      const obj = await env.MEDIA_BUCKET.get(job.r2_key, rangeHeader ? { range: request.headers } : undefined);
      if (!obj) {
        return json({ error: 'Media object expired.' }, 404, corsOrigin);
      }

      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('etag', obj.httpEtag);
      headers.set('Accept-Ranges', 'bytes');
      headers.set(
        'Content-Disposition',
        `attachment; filename="${(job.filename || 'download.mp4').replace(/"/g, '')}"`,
      );
      if (corsOrigin) headers.set('Access-Control-Allow-Origin', corsOrigin);

      return new Response(obj.body, {
        status: rangeHeader && obj.range ? 206 : 200,
        headers,
      });
    }

    if (url.pathname === '/api/history' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM history WHERE user_id = ? ORDER BY download_date DESC LIMIT 500',
      )
        .bind(session.user_id)
        .all();
      return json({ items: results }, 200, corsOrigin);
    }

    if (url.pathname === '/api/settings' && request.method === 'GET') {
      const row = await env.DB.prepare('SELECT json_payload FROM user_settings WHERE user_id = ?')
        .bind(session.user_id)
        .first<{ json_payload: string }>();
      return json({ settings: row ? JSON.parse(row.json_payload) : null }, 200, corsOrigin);
    }

    if (url.pathname === '/api/settings' && request.method === 'PATCH') {
      const body = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO user_settings (user_id, json_payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET json_payload = excluded.json_payload, updated_at = excluded.updated_at',
      )
        .bind(session.user_id, JSON.stringify(body), nowIso)
        .run();
      return json({ ok: true }, 200, corsOrigin);
    }

    if (url.pathname === '/api/engine/status' && request.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM engine_status ORDER BY id').all();
      return json({ components: results }, 200, corsOrigin);
    }

    return json({ error: 'Not found' }, 404, corsOrigin);
  },
};
