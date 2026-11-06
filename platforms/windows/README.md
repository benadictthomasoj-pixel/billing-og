# ONAM Windows Platform Architecture & Build Guide

## Overview

This directory contains Windows-specific packaging configurations, updater settings, platform test suites, and deployment documentation for **ONAM** on Windows 10/11 (`win32-x64`).

---

## Directory Structure

```
platforms/windows/
├── electron-builder.json       # Windows-specific Electron Builder configuration
├── updaterConfig.json          # Windows updater source and channel defaults
├── buildWinSafe.js             # Dedicated safe build runner for Windows
├── test/
│   └── windowsPlatformTest.js  # Dedicated Windows platform tests
└── README.md                   # This documentation
```

---

## Configuration Details

### 1. Packaging (`platforms/windows/electron-builder.json`)
- **Target:** NSIS Installer (`ONAM Setup <version>.exe`) and unpacked directory (`dist/windows/win-unpacked/ONAM.exe`).
- **Architecture:** `x64` (Standard 64-bit Windows).
- **Output Directory:** `dist/windows`
- **Exclusion Rules:** Strictly excludes `platforms/macos/*` to prevent macOS plists, icns, or shell scripts from entering the Windows package.
- **NSIS Configuration:**
  - `oneClick: false` (Allows user to select destination folder).
  - `allowToChangeInstallationDirectory: true`
  - `createDesktopShortcut: true`
  - `createStartMenuShortcut: true`
  - `shortcutName: "ONAM"`
  - `deleteAppDataOnUninstall: false` (**Critical:** Ensures user business databases and local settings at `%APPDATA%\ONAM` are preserved upon uninstall or upgrade).

### 2. Updater (`platforms/windows/updaterConfig.json`)
- **Platform:** `win32`
- **Allowed Update Sources:** `general` (`og-billing`) and `windows_specific` (`ONAM-updates-for-Windows`).
- **Default Source:** `general`
- **Supported Package Formats:** `.exe`, `.zip`
- **Cross-Platform Security Guard:** macOS packages (`.dmg`, `.pkg`) are strictly rejected with a `Security Violation` if attempted on Windows.

---

## Windows Build Capability on macOS (Current Status & Blockers)

### 1. Unpacked Binary Build: ✅ Fully Functional
Running `electron-builder --win --x64 --dir` succeeds natively on macOS ARM64 without any third-party tools. It downloads the Windows Electron binary and packages `ONAM.exe` along with all required DirectX/Vulkan runtime DLLs into `win-unpacked/`.

### 2. NSIS Installer Compilation: ⚠️ Requires Rosetta 2 or Windows Host
When compiling the final NSIS `.exe` installer (`target: nsis`), `electron-builder` invokes `makensis`. The bundled `makensis` binary is compiled for `x86_64`.
On an Apple Silicon Mac without Rosetta 2, this fails with:
```
Error: spawn Unknown system error -86 (EBADARCH: Bad CPU type in executable)
```

#### How to Enable NSIS Compilation on macOS:
1. **Install Rosetta 2 (One-Time Command):**
   ```bash
   softwareupdate --install-rosetta --agree-to-license
   ```
2. **Alternative (Homebrew ARM64 makensis):**
   ```bash
   brew install makensis
   ```

#### Recommended Production Pipeline:
For production distribution, compile Windows releases on:
- A dedicated **Windows 10/11 development machine or VM**; OR
- A **GitHub Actions Windows runner** (`runs-on: windows-latest`).

---

## Build Commands

All desktop application builds enforce **Tier C Security Authorization Gates** via [`scripts/buildSafe.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/scripts/buildSafe.js):

```bash
# Option 1: Standard npm script with authorization environment flag
CONFIRM_BUILD=1 npm run build:win

# Option 2: Using the dedicated Windows safe runner
node platforms/windows/buildWinSafe.js --confirm

# Option 3: Direct supervisor invocation
node scripts/buildSafe.js --confirm --win --x64
```

### Safety Guarantees During Build
1. **Existing Installer Archival:** Any existing `.exe` or `.msi` in `dist/` or `dist/windows/` is automatically archived to `dist/archive/` with its SHA-256 digest before compilation begins.
2. **Installed App Protection:** On Windows hosts, `%LOCALAPPDATA%\Programs\ONAM` is protected from modification during builds.
3. **macOS Installer Preservation:** macOS DMGs in `dist/` remain untouched.

---

## Windows Runtime Paths & Data Preservation

When running on Windows, the application automatically resolves paths via `app.getPath('appData')`:

| Resource | Path on Windows |
| :--- | :--- |
| **User Data Directory** | `%APPDATA%\ONAM` (`C:\Users\<User>\AppData\Roaming\ONAM`) |
| **Legacy Fallback** | `%APPDATA%\Retail POS & Inventory` (auto-detected if present) |
| **Local Config** | `%APPDATA%\ONAM\config\config.json` |
| **Local Backups** | `%APPDATA%\ONAM\backups\` |
| **Update Downloads** | `%APPDATA%\ONAM\backups\updates\downloads\` |
| **Runtimes / Pointer** | `%APPDATA%\ONAM\runtimes\current_runtime.json` |

---

## Release Pipeline & Publishing Workflow

Windows releases enforce a two-phase protected publication pipeline via [`platforms/windows/releaseWinSafe.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/platforms/windows/releaseWinSafe.js):

- **Target Repository:** `benadictthomasoj-pixel/ONAM-updates-for-Windows`
- **Phase 1 (Stage Draft):**
  ```bash
  node platforms/windows/releaseWinSafe.js --stage-draft v1.0.1
  ```
  Stages a private draft release (`draft: true`), checks package integrity (SHA-256), verifies cryptographic Ed25519 signature of `manifest.json` against `trusted_keys/official_release_2026.pub`, strictly quarantines any macOS files, and uploads release assets.

- **Phase 2 (Publish to Production):**
  ```bash
  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --publish <release_id>
  ```
  Requires explicit, separate owner authorization (`AUTHORIZE_PUBLISH=1`) to promote the draft release to public production status.

---

## Testing

Run the dedicated Windows platform and cross-platform isolation test suite:
```bash
node test/windowsPlatformTest.js
```
This test suite verifies:
- Platform target and architecture matching (win32 / x64).
- Cross-platform quarantine guards (preventing Windows from downloading DMG and Mac from downloading EXE).
- Ed25519 cryptographic manifest compatibility verification.
- Anti-rollback protection on Windows releases.
- `%APPDATA%\ONAM` data path resolution and preservation.
- NSIS `deleteAppDataOnUninstall` protection flags.
- Shared billing integer-paise math consistency.
- Release pipeline publication authorization gates and signature verification.

---

## Windows Code Signing, Smart App Control (SAC) & Authenticode

### 1. Smart App Control (SAC) Overview
Windows 11 (22H2+) includes **Smart App Control (SAC)**, an AI-powered security layer enforcing publisher verification:
- **Unsigned Binaries Blocked:** If a binary has no digital signature (`IMAGE_DIRECTORY_ENTRY_SECURITY` is empty), SAC blocks execution immediately with *"Smart App Control blocked an app that may be unsafe: ONAM.exe"*.
- **No "Run Anyway" Bypass:** Unlike legacy SmartScreen, SAC in strict/enforce mode does not provide a user bypass for unsigned executables.
- **Untrusted Certificates Rejected:** Self-signed certificates fail with `CERT_E_UNTRUSTEDROOT` because they do not chain up to the Microsoft Trusted Root Certificate Program.

### 2. Architecture: In-App Manifest Signing vs Authenticode PE Signing
ONAM employs two distinct cryptographic layers:
1. **Application-Level Manifest Signing (Ed25519):**
   - Implemented via `cryptoManifest.js` using `trusted_keys/official_release_2026.pub` and `ed25519_release.key`.
   - Protects the in-app software update feed (`manifest.json`, `manifest.sig`) from tampering and network MITM.
   - Decoupled from Windows OS kernel policies.
2. **OS-Level Authenticode PE Signing (X.509 PKCS#7):**
   - Embedded directly in the Windows Portable Executable (PE) Certificate Table of `ONAM.exe`, helper DLLs, and installers.
   - Evaluated by Windows Smart App Control, Gatekeeper/SmartScreen, and User Account Control (UAC).

### 3. Requirements for Production Authenticode Signing
As of June 1, 2023, the CA/Browser Forum mandates that private keys for all code-signing certificates must be stored on FIPS 140-2 Level 2 or Common Criteria EAL 4+ hardware (USB token or Cloud HSM).

#### Supported Certificate Options:
1. **Microsoft Azure Trusted Signing (Recommended for Cloud & CI/CD):**
   - Direct Microsoft first-party integration.
   - No physical USB hardware required; utilizes Azure-managed HSMs.
   - Native integration with `electron-builder` and GitHub Actions.
2. **Extended Validation (EV) Code Signing Certificate:**
   - Issued by DigiCert, Sectigo, GlobalSign, or SSL.com.
   - Hardware token (e.g. SafeNet USB) or Cloud HSM (e.g. DigiCert ONE, SSL.com eSigner).
   - Provides immediate positive reputation for SmartScreen and SAC.
3. **Standard Organization Validation (OV) Code Signing Certificate:**
   - Validates legal organization identity.
   - Accumulates reputation over time across Windows installations.

### 4. Timestamping Configuration
Electron Builder is configured to use RFC 3161 SHA-256 timestamping:
```json
"win": {
  "rfc3161TimeStampServer": "http://timestamp.digicert.com"
}
```
Timestamping guarantees signatures remain valid and trusted after certificate expiration.

### 5. How to Verify Authenticode Signatures on Windows

#### Option A: PowerShell (Built-In)
```powershell
Get-AuthenticodeSignature .\ONAM.exe | Format-List
```
- **Valid Signature:** `Status: Valid`, `StatusMessage: Signature verified.`
- **Unsigned:** `Status: NotSigned`, `StatusMessage: The file ... is not digitally signed.`

#### Option B: File Explorer GUI
1. Right-click `ONAM.exe` $\to$ **Properties**.
2. Switch to the **Digital Signatures** tab (if missing, the file is unsigned).
3. Select the certificate and click **Details** $\to$ Verify: *"This digital signature is OK."*

#### Option C: Windows SDK Signtool
```cmd
signtool verify /pa /v ONAM.exe
```

---

## Instructions for Windows Users

1. **Download:** Download `ONAM-1.0.3-win.zip` from [ONAM Windows Releases](https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows/releases/tag/v1.0.3).
2. **Extract:** Right-click the `.zip` file, select **Extract All...**, and extract to a local directory (e.g., `C:\ONAM` or Desktop).
3. **Launch:** Open the extracted directory and run `ONAM.exe`.
4. **Data Isolation:** All local configuration, transaction logs, and SQLite fallbacks are automatically initialized in `%APPDATA%\ONAM`.

### Remaining Windows-Only Testing Requirements
The following items require physical or VM-based Windows 10/11 testing:
1. Native Windows GUI window frame, DPI scaling, and hardware acceleration on varying GPU drivers.
2. Windows Defender SmartScreen reputation dialog behavior for unnotarized binaries.
3. Native Windows hardware peripheral connections (ESC/POS thermal receipt printers on COM/USB ports, cash drawers, barcode scanners).
4. Full background update download and in-place replacement workflow on active Windows filesystem (handling NTFS file locks on running `.exe` files).

