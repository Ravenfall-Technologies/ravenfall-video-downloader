FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
RUN npm install && npm run build

FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    python3 \
    unzip \
  && rm -rf /var/lib/apt/lists/*

# Install Deno (latest stable Linux x64)
RUN curl -fsSL https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip -o /tmp/deno.zip \
  && unzip -q /tmp/deno.zip -d /usr/local/bin \
  && chmod 0755 /usr/local/bin/deno \
  && rm -f /tmp/deno.zip

# Install yt-dlp and verify SHA-256 from official release SHA2-256SUMS
RUN curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS -o /tmp/SHA2-256SUMS \
  && grep " yt-dlp$" /tmp/SHA2-256SUMS | sed 's| yt-dlp$| /usr/local/bin/yt-dlp|' | sha256sum -c - \
  && chmod 0755 /usr/local/bin/yt-dlp \
  && rm -f /tmp/SHA2-256SUMS

RUN useradd --create-home --shell /usr/sbin/nologin ravenfall \
  && mkdir -p /tmp/jobs /tmp/deno-cache \
  && chown -R ravenfall:ravenfall /tmp/jobs /tmp/deno-cache

WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./package.json
RUN chown -R ravenfall:ravenfall /app

USER ravenfall
ENV NODE_ENV=production \
    PORT=8080 \
    DENO_DIR=/tmp/deno-cache \
    DENO_NO_UPDATE_CHECK=1 \
    JOB_TMP_ROOT=/tmp/jobs

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
