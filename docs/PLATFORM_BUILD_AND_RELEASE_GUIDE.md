# ONAM Platform Build and Release Guide

## 1. Overview

This guide details the build, packaging, verification, and release workflow for **ONAM** across macOS (Apple Silicon ARM64) and Windows (x64).

The project enforces strict operational security boundaries:
- **Tier A (Read/Inspect):** Unrestricted inspection of code, logs, and database records.
- **Tier B (Source Edit & Test):** Automated testing and local code development.
- **Tier C (Build Desktop Packages):** Requires explicit authorization (`CONFIRM_BUILD=1` or `--confirm`). Archives existing installers before compilation.
- **Tier D (Publish Releases):** Requires explicit owner confirmation (`AUTHORIZE_PUBLISH=1`). Creates draft releases before public promotion.

---

## 2. Directory Structure

```
dist/
├── macos/                     # macOS build output
│   ├── mac-arm64/             # Unpacked macOS application bundle (ONAM.app)
│   ├── ONAM-<version>-arm64.dmg
│   └── ONAM-<version>-arm64.dmg.blockmap
├── windows/                   # Windows build output
│   ├── win-unpacked/          # Unpacked Windows executable directory (ONAM.exe)
│   ├── ONAM Setup <version>.exe
│   └── ONAM Setup <version>.exe.blockmap
└── archive/                   # Immutable archive of previous known-good installers
    ├── ONAM-1.0.0-arm64-known-good-<timestamp>.dmg
    ├── ONAM-1.0.0-arm64-known-good-<timestamp>.json
    └── ...
```

---

## 3. macOS Build Workflow

### Prerequisites
- macOS Apple Silicon workstation (M1, M2, M3, M4).
- Node.js v18+ and npm installed.
- (Optional for Gatekeeper pass): Apple Developer ID Application certificate and Apple Notary credentials.

### Execution Commands
```bash
# 1. Run all regression tests
npm test

# 2. Build macOS DMG with Tier C authorization
CONFIRM_BUILD=1 npm run build:mac
```

### Build Output
- `dist/macos/ONAM-<version>-arm64.dmg`
- `dist/macos/mac-arm64/ONAM.app`

### Post-Build Integrity Verification
```bash
# Verify internal bundle integrity and sealed resources
codesign --verify --deep --strict --verbose=2 dist/macos/mac-arm64/ONAM.app

# Display signature and entitlements metadata
codesign -dv --verbose=4 dist/macos/mac-arm64/ONAM.app

# Evaluate against Gatekeeper policy
spctl --assess --type execute --verbose=4 dist/macos/mac-arm64/ONAM.app
```

---

## 4. Windows Build Workflow

### Prerequisites
- For **Unpacked Windows Directory (`win-unpacked/ONAM.exe`)**:
  - Can be built directly on macOS Apple Silicon.
- For **Compiling the Final NSIS `.exe` Installer**:
  - **Option 1 (Windows Host / VM - Recommended):** Windows 10/11 x64, Node.js v18+, Git.
  - **Option 2 (GitHub Actions):** Runs on `windows-latest` runner.
  - **Option 3 (macOS Apple Silicon Host):** Requires Rosetta 2 (`softwareupdate --install-rosetta --agree-to-license`) or Homebrew makensis (`brew install makensis`).

### Execution Commands
```bash
# 1. Run multiplatform and Windows tests
node test/windowsPlatformTest.js

# 2. Build Windows installer with Tier C authorization
CONFIRM_BUILD=1 npm run build:win
```

### Build Output
- `dist/windows/ONAM Setup <version>.exe`
- `dist/windows/win-unpacked/ONAM.exe`

### Post-Build Integrity Verification
- Verify that `dist/windows/ONAM Setup <version>.exe` is generated.
- Compute SHA-256:
  ```bash
  shasum -a 256 "dist/windows/ONAM Setup <version>.exe"
  ```

---

## 5. Automated CI/CD Workflow Template (GitHub Actions)

To reliably produce both macOS and Windows installers on every release tag without platform cross-compilation errors:

```yaml
name: Build and Package ONAM

on:
  push:
    tags:
      - 'v*.*.*'

jobs:
  build-macos:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: npm test
      - name: Build macOS Application
        run: CONFIRM_BUILD=1 npm run build:mac
      - uses: actions/upload-artifact@v4
        with:
          name: ONAM-macOS
          path: dist/macos/*.dmg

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
          path: dist/windows/*.exe
```

---

## 6. Release Publication Process (Tier D Gate)

Creating and publishing a release requires two distinct authorization phases:

### Phase 1: Create Draft Release & Upload Assets
```bash
node scripts/publishUpdate.js --version 1.0.2 --draft
```
Assets uploaded:
- Installer (`.dmg` for Mac, `.exe` for Windows).
- Signed update manifest (`manifest.json` and `manifest.sig`).
- SHA-256 checksums (`checksums.txt`).

### Phase 2: Explicit Owner Promotion
After manual verification in GitHub Releases UI:
1. Review the draft release notes, asset sizes, and digests.
2. Click **Publish release** (or pass `AUTHORIZE_PUBLISH=1` to the publication script).
3. The release is now discoverable by installed clients.

