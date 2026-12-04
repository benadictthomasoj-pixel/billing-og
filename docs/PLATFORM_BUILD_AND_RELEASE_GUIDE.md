# ONAM Windows Platform Build and Release Guide

## 1. Overview

This guide details the build, packaging, verification, and release workflow for **ONAM** exclusively targeting **Windows 10 and Windows 11 (64-bit)**. 

All historical macOS development, build configurations, and runtime packaging have been completely deprecated and removed from the codebase.

The project enforces strict operational security boundaries:
- **Tier A (Read/Inspect):** Unrestricted inspection of code, logs, and database records.
- **Tier B (Source Edit & Test):** Automated testing and local code development.
- **Tier C (Build Desktop Packages):** Requires explicit authorization (`CONFIRM_BUILD=1` or `--confirm`). Archives existing installers before compilation.
- **Tier D (Publish Releases):** Requires explicit owner confirmation (`AUTHORIZE_PUBLISH=1`). Creates draft releases before public promotion.

---

## 2. Directory Structure

```
dist/
├── windows/                   # Windows build output
│   ├── win-unpacked/          # Unpacked Windows executable directory (ONAM.exe)
│   ├── ONAM-<version>-win.zip # Verified Windows release archive
│   ├── manifest.json          # Ed25519-signed update manifest
│   ├── manifest.sig           # Ed25519 signature
│   ├── checksums.txt          # SHA-256 release checksums
│   └── builder-debug.yml      # Electron-builder debug logs
└── archive/                   # Immutable deduplicated archive of historical installers
    ├── ONAM-1.0.1-win-<timestamp>.zip
    ├── ONAM-1.0.1-win-<timestamp>.json
    └── ...
```

---

## 3. Windows Build Workflow

### Prerequisites
- Target Platform: **Windows 10 and Windows 11 (64-bit)**.
- Node.js v18+ and npm installed.
- For **Unpacked Windows Directory (`win-unpacked/ONAM.exe`)**:
  - Compiles standard Windows portable package using `electron-builder`.
- For **Compiling the Final NSIS `.exe` Installer**:
  - **Native Windows Host / VM (Recommended):** Windows 10/11 x64, Node.js v18+, Git.
  - **Automated CI Runner:** Runs on `windows-latest` GitHub runner.
  - **Host Cross-Compilation (macOS Workstation):** Requires Rosetta 2 or Homebrew makensis (`brew install makensis`). Note: Host environment limitations on macOS arm64 without makensis will build the complete `win-unpacked` application directory while NSIS binary packaging is finalized on native Windows / GitHub Actions.

### Execution Commands
```bash
# 1. Run full test suite including platform tests
npm test

# 2. Build Windows package with Tier C authorization
CONFIRM_BUILD=1 npm run build:win
# Or directly:
node scripts/buildSafe.js --confirm --win --x64
```

### Build Output
- `dist/windows/ONAM Setup <version>.exe` (or `ONAM-<version>-win.zip`)
- `dist/windows/win-unpacked/ONAM.exe`
- `dist/windows/manifest.json`
- `dist/windows/manifest.sig`
- `dist/windows/checksums.txt`

### Post-Build Integrity Verification
- Verify that `dist/windows/win-unpacked/ONAM.exe` and release archives are generated.
- Compute SHA-256:
  ```bash
  shasum -a 256 dist/windows/ONAM-*.zip
  ```
- Verify Ed25519 manifest signature:
  ```bash
  node platforms/windows/authenticodeVerifier.js
  ```

---

## 4. Automated CI/CD Workflow Template (GitHub Actions)

To reliably produce Windows releases on every version release tag:

```yaml
name: Build and Package ONAM Windows

on:
  push:
    tags:
      - 'v*.*.*'

jobs:
  build-windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: node test/windowsPlatformTest.js
      - name: Build Windows Installer
        run: npm run build:win:authorized
      - uses: actions/upload-artifact@v4
        with:
          name: ONAM-Windows
          path: dist/windows/*
```

---

## 5. Release Publication Process (Tier D Gate)

Creating and publishing a release requires two distinct authorization phases:

### Phase 1: Create Draft Release & Upload Assets
```bash
node platforms/windows/releaseWinSafe.js --version 1.0.10 --draft
```
Assets uploaded:
- Windows release package (`ONAM-<version>-win.zip` / `ONAM Setup <version>.exe`).
- Signed update manifest (`manifest.json` and `manifest.sig`).
- SHA-256 checksums (`checksums.txt`).

### Phase 2: Explicit Owner Promotion
After manual verification in GitHub Releases UI:
1. Review the draft release notes, asset sizes, and digests.
2. Click **Publish release** (or pass `AUTHORIZE_PUBLISH=1` to the publication script).
3. The release is now discoverable by installed Windows clients via `server/updateEngine.js`.
