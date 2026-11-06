# ONAM Git Branch and Merge Workflow Guide

## 1. Branch Topology Overview

To support independent macOS and Windows development while keeping the shared core business logic completely synchronized, the repository uses a decoupled branch structure:

```mermaid
gitGraph
   commit id: "Initial Release"
   branch v1-stabilization
   checkout v1-stabilization
   commit id: "Stabilize POS & Supervisor"
   branch platform/macos
   checkout platform/macos
   commit id: "macOS Entitlements & DMG tuning"
   checkout v1-stabilization
   branch platform/windows
   checkout platform/windows
   commit id: "Windows NSIS & %APPDATA% config"
   checkout v1-stabilization
   commit id: "Fix Shared Billing Math"
   checkout platform/macos
   merge v1-stabilization id: "Sync Shared Fix into macOS"
   checkout platform/windows
   merge v1-stabilization id: "Sync Shared Fix into Windows"
```

---

## 2. Branch Roles & Responsibilities

| Branch | Primary Purpose | Allowed Changes | Forbidden Changes |
| :--- | :--- | :--- | :--- |
| `main` | Production-ready stable code. Only tagged release commits live here. | Merges from `v1-stabilization` after full verification. | Unreviewed, experimental, or platform-breaking commits. |
| `v1-stabilization` | Active integration and core development branch. | Shared business logic, database migrations, security rules, offline sync. | Platform-specific hacks that break either OS. |
| `platform/macos` | macOS-specific desktop shell and packaging tuning. | `platforms/macos/*`, `build/entitlements.mac.plist`, macOS menus in `electron/main.js`. | Windows-specific configuration, broken cross-platform paths. |
| `platform/windows` | Windows-specific desktop shell and installer tuning. | `platforms/windows/*`, NSIS script overrides, Windows path handling. | macOS-specific codesigning settings, hardcoded `/Applications` paths. |

---

## 3. Daily Workflow Instructions

### A. Working on Shared Features or Bug Fixes (e.g., Billing Math, Inventory, Database)
Always make core fixes on `v1-stabilization`:
```bash
# 1. Switch to v1-stabilization
git checkout v1-stabilization

# 2. Make your edits and run the full test suite
npm test

# 3. Commit with standard semantic message
git add server/routes/billing.js
git commit -m "fix(billing): correct reverse GST rounding on bulk discounts"
```

### B. Propagating Shared Fixes to Platform Branches
Keep platform branches up to date with core fixes:
```bash
# Update macOS branch
git checkout platform/macos
git merge v1-stabilization

# Update Windows branch
git checkout platform/windows
git merge v1-stabilization
```

### C. Working on Platform-Specific Features
For Windows-specific work (e.g., custom NSIS installer pages, Windows notification hooks):
```bash
git checkout platform/windows

# Edit files inside platforms/windows/
git add platforms/windows/
git commit -m "feat(windows): configure silent upgrade mode for enterprise deployments"

# Verify platform tests
node test/windowsPlatformTest.js
```

---

## 4. Conflict Prevention & Merge Rules

1. **Strict File Isolation:**
   - Edits inside `platforms/macos/` must NEVER be merged into `platforms/windows/`.
   - Edits inside `platforms/windows/` must NEVER be merged into `platforms/macos/`.
2. **Path Abstraction Invariant:**
   - Always use `path.join()`, `path.resolve()`, or `server/dataPath.js`.
   - Never hardcode backslashes (`\`) or forward slashes (`/`) in path strings.
   - Never assume POSIX commands like `unzip` or `sed` exist in runtime scripts; use Node.js standard libraries or platform-checked fallbacks.
3. **No Force-Pushes:**
   - Never use `git push --force` on `main`, `v1-stabilization`, or published platform branches.
4. **Credential Isolation:**
   - Secrets, `.env`, `.p12` certificates, `.p8` keys, and private update signing keys are strictly ignored via `.gitignore` and must never be committed.

