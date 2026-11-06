# ONAM Windows Build & Development Guide

## 1. Quick Start / Prerequisites
- **Node.js:** Node.js v18 or v20 LTS recommended.
- **Package Manager:** npm (bundled with Node.js).
- **Target OS:** Windows 10/11 x64 (Can be built on Windows, or cross-compiled for Windows from macOS/Linux).

---

## 2. Dependency Installation
Install production and development dependencies:
```bash
npm install
```

---

## 3. Running ONAM in Development
### Option A: Web / Express Server Mode (Browser POS)
```bash
# Starts the backend server on port 3000
npm start

# Or with custom port:
PORT=3001 node server.js
```
Open your browser to `http://localhost:3000` (or `http://localhost:3001`).

### Option B: Full Desktop Mode (Electron + Express)
```bash
npm run dev:desktop
```
This concurrently starts `server.js` and launches the Electron desktop shell once the server port is live.

---

## 4. Running Verification & Regression Tests
Run the complete automated test suite (all 31 test scripts covering retail billing, portals, dues, GST, inventory, feature controls, and Windows platform isolation):
```bash
npm test
```

### Targeted Test Commands:
- **Windows Platform Isolation & Updater Tests (72 tests):**
  ```bash
  node test/windowsPlatformTest.js
  ```
- **Retail Billing & Feature Controls Tests (25 tests):**
  ```bash
  node test/retailCustomiseFeatureControlsTest.js
  ```
- **Admin / Staff Portals & Financial Privacy Tests (25 tests):**
  ```bash
  node test/adminStaffPortalsAndExpensesTest.js
  ```
- **Archival Deduplication & BuildSafe Tests (9 tests):**
  ```bash
  node test/buildSafeDeduplicationTest.js
  ```
- **V1 Core Retail Stabilization Tests (8 groups):**
  ```bash
  node test/v1StabilizationTest.js
  ```

---

## 5. Building the Windows x64 Desktop Application
All production packaging builds enforce **Tier C Security Authorization Gates** via [`scripts/buildSafe.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/scripts/buildSafe.js):

```bash
# Standard authorized Windows 64-bit build
CONFIRM_BUILD=1 npm run build

# Or using the explicit Windows script alias:
CONFIRM_BUILD=1 npm run build:win

# Or directly via the buildSafe supervisor:
node scripts/buildSafe.js --confirm --win --x64
```

### Build Outputs:
- **Output Directory:** `dist/windows/`
- **Installer:** `dist/windows/ONAM Setup <version>.exe` (NSIS 64-bit installer)
- **Unpacked Directory:** `dist/windows/win-unpacked/ONAM.exe`
- **Archive Deduplication:** Existing production packages are backed up to `dist/archive/` with SHA-256 deduplication to prevent storage bloat.

---

## 6. Verifying the Windows Installer
After building:
1. Verify executable binary header integrity:
   ```bash
   node test/windowsPlatformTest.js
   ```
2. Check that `%APPDATA%\ONAM` user data is preserved by the NSIS installer configuration.
3. Validate Ed25519 signature of the update manifest:
   ```bash
   node scripts/signRelease.js --verify
   ```

---

## 7. Publishing Windows Updates
Releases for Windows are published to the dedicated repository:
`https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows`

1. Package the Windows zip artifact:
   ```bash
   node scripts/prepareWin1010Release.js
   ```
2. Verify SHA-256 and generate Ed25519 cryptographic signature:
   ```bash
   node platforms/windows/releaseWinSafe.js --version=1.0.10
   ```
3. Commit and push the updated `manifest.json` and `manifest.sig` to the update repository.

