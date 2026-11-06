# ONAM Windows Installation & Updater Testing Checklist

## 1. Overview

This checklist provides an actionable protocol for validating ONAM on a physical Windows machine or a Windows 10/11 Virtual Machine (e.g. Parallels, VMware, or VirtualBox).

---

## 2. Test Environment Setup

- **Target OS:** Windows 10 (version 21H2 or later) or Windows 11 (64-bit x64).
- **Architecture:** `x64`
- **Network:** Connected to internet for update checks and Supabase database pooling.
- **Tools Needed:** PowerShell 5.1+, Windows File Explorer, Windows Task Manager.

---

## 3. Phase 1: Pre-Installation Verification

| Check | Expected Result | Pass / Fail |
| :--- | :--- | :--- |
| **Installer File Presence** | `ONAM Setup 1.0.1.exe` exists in downloads. | [ ] |
| **Checksum Verification** | `Get-FileHash -Algorithm SHA256 "ONAM Setup 1.0.1.exe"` matches release digest. | [ ] |
| **File Attributes** | File size is approximately 120–150 MB (compressed NSIS archive). | [ ] |

---

## 4. Phase 2: NSIS Installation Execution

| Step | Action | Expected Result | Pass / Fail |
| :--- | :--- | :--- | :--- |
| **Launch Setup** | Double-click `ONAM Setup 1.0.1.exe` | NSIS installation wizard opens cleanly. | [ ] |
| **SmartScreen Notice** | (If unsigned) Click *More info* $\to$ *Run anyway* | Installer proceeds without system abort. | [ ] |
| **Directory Selection** | Default: `C:\Users\<User>\AppData\Local\Programs\ONAM` | Path is editable and allows custom location. | [ ] |
| **Desktop Shortcut** | Ensure "Create Desktop Shortcut" is checked | Shortcut named `ONAM.lnk` created on Desktop. | [ ] |
| **Start Menu Shortcut** | Check Start Menu folder | `ONAM` appears in Windows Start Menu programs. | [ ] |
| **Installation Finish** | Complete wizard and check "Launch ONAM" | Installer exits cleanly and launches application. | [ ] |

---

## 5. Phase 3: Application Runtime & Persistence Verification

| Step | Action | Expected Result | Pass / Fail |
| :--- | :--- | :--- | :--- |
| **Process Inspection** | Open Task Manager $\to$ Details | `ONAM.exe` processes running (Electron main, renderer, GPU helper). | [ ] |
| **Port Binding** | Run `netstat -ano \| findstr 3000` | Local Express backend bound to `127.0.0.1:3000`. | [ ] |
| **User Data Path** | Open `%APPDATA%\ONAM` in File Explorer | Directory exists containing `config\config.json`, `backups\`, `logs\`. | [ ] |
| **Staff Authentication** | Log in with standard Cashier PIN / Admin credentials | Authenticates successfully without OTP prompt. | [ ] |
| **Inventory & Billing** | Load inventory, create invoice with inclusive GST | Integer-paise calculations match exactly. | [ ] |
| **Khata Directory** | View customer ledger and record partial payment | Balances update and reconcile correctly. | [ ] |

---

## 6. Phase 4: In-App Update Mechanism Verification

| Step | Action | Expected Result | Pass / Fail |
| :--- | :--- | :--- | :--- |
| **Check for Updates** | Navigate to Settings $\to$ Software Updates | System queries `general` or `windows_specific` channel. | [ ] |
| **Mac Rejection Guard** | Verify update source selection | `Mac-Specific Updates` is disabled or shows error if selected. | [ ] |
| **Asset Matching** | When release is detected | Downloader requests `.exe` or `.zip` Windows asset; never `.dmg`. | [ ] |
| **Integrity Verification** | During download stage | SHA-256 digest is verified before staging. | [ ] |
| **Preflight Contract** | Staging runtime | `v<version>-staging` passes `--preflight` contract. | [ ] |
| **Activation & Restart** | Click "Restart and Apply Update" | App closes gracefully, swaps pointer, and reopens updated version. | [ ] |

---

## 7. Phase 5: Uninstallation & Data Preservation Verification

| Step | Action | Expected Result | Pass / Fail |
| :--- | :--- | :--- | :--- |
| **Uninstall Application** | Run `Settings -> Apps -> Installed Apps -> ONAM -> Uninstall` | Uninstaller removes application binaries from `%LOCALAPPDATA%\Programs\ONAM`. | [ ] |
| **Data Preservation** | Open `%APPDATA%\ONAM` in File Explorer | **`%APPDATA%\ONAM` remains 100% intact!** Local database, configurations, and backups are NOT deleted. | [ ] |
| **Reinstallation** | Run `ONAM Setup 1.0.1.exe` again and launch | Previous database, invoices, and credentials load automatically without setup wizard. | [ ] |

