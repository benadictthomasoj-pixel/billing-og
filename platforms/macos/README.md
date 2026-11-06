# ONAM macOS Platform Architecture (Archived / Historical Reference)

> [!IMPORTANT]
> **DEVELOPMENT NOTICE (Windows-Only Target)**
> As of ONAM V1.0.10+, ONAM is developed and distributed **exclusively for Windows 10 and Windows 11 (64-bit)**.
> Active macOS desktop packaging, DMG installers, and macOS update publishing have been decommissioned to optimize repository footprint and focus development on Windows retail shop environments.
> The files in this directory are preserved strictly for regression test compatibility and platform boundary isolation tests. Do not run macOS builds during normal development.

## Overview

This directory contains legacy macOS-specific packaging configurations and updater settings preserved for test boundary checks.

---

## Directory Structure

```
platforms/macos/
├── electron-builder.json   # macOS-specific Electron Builder configuration
├── updaterConfig.json      # macOS updater source and channel defaults
├── buildMacSafe.js         # Dedicated safe build runner for macOS
└── README.md               # This documentation
```

---

## Configuration Details

### 1. Packaging (`platforms/macos/electron-builder.json`)
- **Targets:** DMG installer (`ONAM-<version>-arm64.dmg`) and unpacked app directory (`dist/macos/mac-arm64/ONAM.app`).
- **Architecture:** `arm64` (Apple Silicon M1/M2/M3/M4).
- **Output Directory:** `dist/macos`
- **Entitlements:** [`build/entitlements.mac.plist`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/build/entitlements.mac.plist) (Hardened runtime entitlements for JIT, dyld environment, and network access).
- **Exclusion Rules:** Strictly excludes `platforms/windows/*` to ensure zero Windows configuration enters the macOS application bundle.

### 2. Updater (`platforms/macos/updaterConfig.json`)
- **Platform:** `darwin`
- **Allowed Update Sources:** `general` (`og-billing`) and `mac_specific` (`ONAM-updates-for-Mac`).
- **Default Source:** `mac_specific`
- **Supported Package Formats:** `.dmg`, `.tar.gz`, `.zip`
- **Cross-Platform Security Guard:** Windows installers (`.exe`, `.msi`) are strictly rejected with a `Security Violation` if attempted on macOS.

---

## Build Commands

All desktop application builds enforce **Tier C Security Authorization Gates** via [`scripts/buildSafe.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/scripts/buildSafe.js):

```bash
# Option 1: Standard npm script with authorization environment flag
CONFIRM_BUILD=1 npm run build:mac

# Option 2: Using the dedicated macOS safe runner
node platforms/macos/buildMacSafe.js --confirm

# Option 3: Direct supervisor invocation
node scripts/buildSafe.js --confirm --mac --arm64
```

### Safety Guarantees During Build
1. **Existing Installer Archival:** Any existing `.dmg` in `dist/` or `dist/macos/` is automatically archived to `dist/archive/` with its SHA-256 digest before compilation begins.
2. **Installed App Protection:** The production application at `/Applications/ONAM.app` is monitored before and after the build; if modified, the pipeline aborts immediately.

---

## Code Signing & Gatekeeper Notes

- **Ad-Hoc Signing (Development/Testing):**  
  Setting `"identity": "-"` in `electron-builder.json` produces an internally valid bundle with sealed resources (`codesign --verify` passes). Recipient testers who download the DMG via a web browser must use standard macOS manual authorization (**Right-Click $\to$ Open**).
- **Official Distribution (Production):**  
  Requires an **Apple Developer ID Application** certificate installed in macOS Keychain and Apple Notary credentials (`xcrun notarytool`) to pass Gatekeeper natively without warnings.

---

## Testing

Run the full cross-platform test suite:
```bash
npm test
```
Or run the dedicated macOS packaged app test:
```bash
node test/macPackagedAppVerificationTest.js
node test/macPackagedAppIndependentInstallTest.js
```

