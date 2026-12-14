# Ravenfall Video Downloader

**Ravenfall Video Downloader** is a standalone Windows desktop application developed by [Ravenfall Technologies](https://ravenfall.uk) for downloading publicly accessible videos, audio streams, and playlists from 1,000+ supported websites.

Powered by **yt-dlp**, **FFmpeg / FFprobe**, and **Deno**, everything is bundled inside a single Windows x64 installer — no Python, Node.js, or command-line tools required.

---

## Screenshots

| Home Workspace | Analysed Media & Format Selection |
| :---: | :---: |
| ![Home Workspace](docs/screenshots/01-home-ready.png) | ![Analysed Media](docs/screenshots/02-home-analysed.png) |

| Downloads | Settings (Light Theme) |
| :---: | :---: |
| ![Downloads](docs/screenshots/03-downloads-completed.png) | ![Settings Light Theme](docs/screenshots/04-settings-light-theme.png) |

| Updates & Maintenance | About |
| :---: | :---: |
| ![Updates & Maintenance](docs/screenshots/05-settings-updates.png) | ![About](docs/screenshots/06-about.png) |

---

## Main Features

- **Universal Site Support:** Powered by `yt-dlp` extractors across YouTube, Vimeo, TikTok, Twitch, Facebook, Instagram, Reddit, Dailymotion, SoundCloud, Bilibili, and 1,000+ other supported platforms.
- **Self-Contained Engine:** Bundles `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe`, and `deno.exe` (for JavaScript challenge solving) with built-in health verification and no global `PATH` modifications.
- **Format & Quality Control:** Displays only formats and resolutions actually offered by the source (up to 8K/4K where available, or custom format selection), plus audio extraction (Original, MP3, FLAC, WAV, M4A) and container selection (MP4, MKV, WebM).
- **Playlist Support:** Detects playlists, shows track counts, and lets you download full playlists or selected items.
- **Live Progress & Persistent Queue:** Real-time download percentage, speed, ETA, and stage indicators (`Downloading`, `Merging`, `Converting`) with configurable concurrency, safe cancellation, and SQLite persistence across restarts.
- **Download History:** Persistent SQLite history with quick actions to open files, open containing folders, copy URLs, or retry failed jobs without deleting media files when removing entries.
- **Desktop Polish:** Layered graphite Dark theme (default) and soft Light theme, native right-click Cut/Copy/Paste context menu, optional system tray minimisation, and optional browser cookie support for user-authorised content.

---

## System Requirements

- **Operating System:** Windows 10 or Windows 11 (64-bit / x64)
- **Prerequisites:** None — all required runtime binaries (`yt-dlp`, `FFmpeg`, `FFprobe`, `Deno`) are included in the installer.

---

## Installation

1. Download **`Ravenfall-Video-Downloader-Setup.exe`** from the [GitHub Releases](https://github.com/Ravenfall-Technologies/ravenfall-video-downloader/releases/latest) page.
2. Run the installer and follow the setup wizard (per-user installation by default; administrator privileges are not required).
3. Launch **Ravenfall Video Downloader** from the Start Menu or Desktop shortcut.

### Unsigned Installer & Windows SmartScreen Notice

Ravenfall Video Downloader is currently distributed as an **unsigned** Windows installer (it does not carry a paid Authenticode code-signing certificate). Because of this, Windows Defender SmartScreen may display *"Windows protected your PC"* the first time you run `Ravenfall-Video-Downloader-Setup.exe`.

To proceed after verifying you downloaded the installer from the official GitHub Releases page:
1. Click **More info** on the SmartScreen prompt.
2. Confirm the filename is `Ravenfall-Video-Downloader-Setup.exe`, then click **Run anyway**.

Release integrity is still verified via **SHA-512** checksums published in `latest.yml` on GitHub Releases.

---

## Automatic Updates

Ravenfall Video Downloader includes two independent update systems under **Settings → Updates & Maintenance**:

1. **Application Updates:** Checks [GitHub Releases](https://github.com/Ravenfall-Technologies/ravenfall-video-downloader/releases) over HTTPS, displays release notes and download progress, verifies installer integrity using **SHA-512** (`latest.yml`), and defers restarts while active downloads are running. Your settings, SQLite history, and downloaded media are preserved across upgrades.
2. **Independent Dependency Updates:** Updates `yt-dlp` (Stable or Nightly channel), `FFmpeg + FFprobe`, and `Deno` independently into a user-writable `userData/dependencies` directory without reinstalling the application. Every dependency update is verified via **SHA-256** checksums (and **Ed25519** signed manifests when configured), tested before activation, and automatically rolled back if post-update verification fails.

---

## Troubleshooting

- **SmartScreen blocks the installer:** Click **More info → Run anyway** (see *Unsigned Installer & Windows SmartScreen Notice* above).
- **Engine indicator shows a dependency warning:** Open **Settings → Bundled Dependencies** and click **Retry Verification** to inspect individual component paths and versions.
- **Site requires login or age/region verification:** Select your browser under **Settings → Cookies** (only for content you are authorised to access; DRM-protected streams cannot be downloaded).
- **Download or analysis errors:** Open **Settings → Advanced** to inspect diagnostic logs or open the application data directory.

---

## Development

```bash
npm install
npm run fetch-binaries
node scripts/generate-icon.mjs
npm run typecheck
npm run lint
npm run build
```

---

## License & Attribution

Developed by **[Ravenfall Technologies](https://ravenfall.uk)**.  
Licensed under **GPL-3.0-or-later**. Bundled third-party components (`yt-dlp`, `FFmpeg`/`FFprobe` win64-gpl, `Deno`) retain their respective licences; see `resources/licenses/` in the installation directory.
