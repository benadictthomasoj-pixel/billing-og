#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM Windows Two-Phase Protected Release Supervisor
 * File: scripts/releaseSafe.js
 * ==============================================================================
 * Standard release supervisor entry point forwarding to the authoritative
 * Windows release pipeline in platforms/windows/releaseWinSafe.js.
 *
 * Enforces Tier D operational boundaries for Windows releases:
 * 1. Two-Phase Separation:
 *    - Phase 1 (--stage-draft): Prepares, verifies hashes/signatures, and uploads
 *      to GitHub Draft Release (draft: true) in ONAM-updates-for-Windows.
 *    - Phase 2 (--publish): Promotes draft release to published (draft: false).
 *      Strictly requires AUTHORIZE_PUBLISH=1.
 * 2. Strict Cross-Platform Isolation:
 *    - Strictly rejects any macOS artifacts (.dmg, .pkg, .app, .blockmap, darwin, macos, arm64).
 *    - Verifies Windows-specific packages (.zip / .exe) and platform: ["win32"].
 * 3. Pre-upload Manifest Signature Validation:
 *    - Verifies manifest.json against trusted_keys/official_release_2026.pub before upload.
 * ==============================================================================
 */

const winRelease = require('../platforms/windows/releaseWinSafe');

if (require.main === module) {
  winRelease.main();
}

module.exports = winRelease;
