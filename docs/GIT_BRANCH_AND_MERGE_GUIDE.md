# ONAM Git Branch and Merge Workflow Guide (Windows 10 & 11)

## 1. Branch Topology Overview

To support dedicated Windows application development while keeping stable release history completely synchronized, the repository uses a streamlined Windows-focused branch structure:

```mermaid
gitGraph
   commit id: "Initial Release"
   branch v1-stabilization
   checkout v1-stabilization
   commit id: "Stabilize POS & Retail Engine"
   branch platform/windows
   checkout platform/windows
   commit id: "Windows NSIS & %APPDATA% config"
   checkout v1-stabilization
   commit id: "Fix Shared Billing Math"
   checkout platform/windows
   merge v1-stabilization id: "Sync Shared Fix into Windows"
   checkout main
   merge platform/windows id: "Release Tag v1.0.10"
```

---

## 2. Branch Roles & Responsibilities

| Branch | Primary Purpose | Allowed Changes | Forbidden Changes |
| :--- | :--- | :--- | :--- |
| `main` | Production-ready stable code. Only tagged release commits live here. | Fast-forward merges from verified release branches after full test passes. | Unreviewed, experimental, or unverified commits. |
| `v1-stabilization` | Active core development and feature branch. | Shared business logic, database migrations, security rules, offline sync, retail features. | Direct unverified production releases. |
| `platform/windows` | Windows-specific desktop shell and installer tuning. | `platforms/windows/*`, NSIS script overrides, Windows path handling, electron Windows builds. | Non-Windows platform files or configurations. |

> [!NOTE]
> All macOS platform branches and configurations (`platforms/macos`) have been completely decommissioned and removed. ONAM exclusively targets Windows 10 and Windows 11 (64-bit).

---

## 3. Daily Workflow Instructions

### A. Working on Features or Bug Fixes (e.g., Billing Math, Inventory, Database)
Always make core improvements on `v1-stabilization`:
```bash
# 1. Switch to v1-stabilization
git checkout v1-stabilization

# 2. Make your edits and run the full test suite
npm test

# 3. Commit with standard semantic message
git add server/routes/billing.js
git commit -m "fix(billing): correct reverse GST rounding on bulk discounts"
```

### B. Propagating Fixes to the Windows Platform Branch
Keep the Windows platform branch in sync with core improvements:
```bash
# Update Windows branch
git checkout platform/windows
git merge v1-stabilization

# Run Windows platform regression tests
node test/windowsPlatformTest.js
```

### C. Working on Windows Platform-Specific Features
For Windows-specific work (e.g., custom NSIS installer options, Windows notification hooks, %APPDATA% handling):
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

1. **Windows Target Invariant:**
   - The application strictly targets Windows 10 and Windows 11 (x64). Never reintroduce macOS-specific build configurations, DMG packaging, or Darwin plist entitlements.
2. **Path Abstraction Invariant:**
   - Always use `path.join()`, `path.resolve()`, or `server/dataPath.js`.
   - Never assume POSIX commands like `unzip` or `sed` exist in runtime scripts; use Node.js standard libraries or platform-checked fallbacks.
3. **No Force-Pushes:**
   - Never use `git push --force` on `main`, `v1-stabilization`, or published branches.
4. **Credential Isolation:**
   - Secrets, `.env`, `.p12` certificates, `.p8` keys, and private update signing keys are strictly ignored via `.gitignore` and must never be committed.
