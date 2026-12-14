# Ravenfall Video Downloader v1.0.2 Release Notes

## Overview

Version `1.0.2` is a maintenance and documentation release for Ravenfall Video Downloader on Windows 10/11 (64-bit), continuing unsigned distribution via GitHub Releases with SHA-512 update verification.

## Changes Since v1.0.1

- **Documentation:** Added comprehensive project [README.md](../README.md) with product overview, screenshots, Windows x64 requirements, installation steps, unsigned SmartScreen guidance, automatic update details, and troubleshooting.
- **Diagnostics & Verification:** Improved [scripts/verify-gui-interactive.mjs](../scripts/verify-gui-interactive.mjs) to automatically dump application diagnostic logs on test failure.
- **Release Metadata:** Updated application version to `1.0.2` across `package.json`, `package-lock.json`, installer metadata, and `latest.yml`.

## Packaging & Updates

- **Installer:** `Ravenfall-Video-Downloader-Setup.exe` (Windows x64 NSIS, unsigned).
- **Auto-Updates:** Existing `v1.0.0` and `v1.0.1` installations receive `v1.0.2` automatically from GitHub Releases with SHA-512 integrity verification, preserving settings, SQLite history, managed dependencies, and downloaded media.
- **SmartScreen Note:** Because the installer is unsigned, Windows Defender SmartScreen may prompt *"Windows protected your PC"* on first run. Click **More info → Run anyway** to install.
