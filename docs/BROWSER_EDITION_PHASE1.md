# Ravenfall Video Downloader Browser Edition — Phase 1 Infrastructure

## Provisioned Cloudflare Staging Resources
- **D1 Database:** `ravenfall-vd-web-staging` (`uuid: e45e9fc4-d122-4c90-92bb-9a36ae58f218`, region `WEUR`, 7 tables via `migrations/0001_init.sql`)
- **R2 Bucket:** `ravenfall-vd-media-staging` (private, no public domain, lifecycle rule `expire-media-24h` expiring objects and aborting incomplete multipart uploads after 1 day)
- **Cloudflare Worker + Durable Object:** `ravenfall-vd-api-staging` (`https://ravenfall-vd-api-staging.valve-database.workers.dev`, `JobCoordinatorDO` SQLite-backed Durable Object)

## Secrets Management (Never Committed)
Configure via `wrangler secret put <NAME>` inside `browser-edition/worker-api/`:
- `DOWNLOAD_SIGNING_SECRET`
- `MEDIA_WORKER_SHARED_SECRET`
- `MEDIA_WORKER_URL`
- `TURNSTILE_SECRET_KEY`

## Recommended Linux x64 VPS (Within £15/Month Budget)
- **Recommended Initial Node:** Hetzner Cloud **CX22** (2 vCPU, 4 GB RAM, 40 GB NVMe, 20 TB traffic, ~€3.79/mo ≈ £3.20/mo) or **CX32** (4 vCPU, 8 GB RAM, 80 GB NVMe, 20 TB traffic, ~€6.80/mo ≈ £5.80/mo).
- **Cloudflare Workers Paid + D1 + R2:** \$5/mo base (≈ £3.95/mo) with R2 zero-egress delivery.
- **Total Initial Staging/Launch Cost:** **~£7.15 – £9.75 / month** (well under the £15/month budget).
