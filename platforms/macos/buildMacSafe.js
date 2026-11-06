#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM macOS Safe Build Runner
 * File: platforms/macos/buildMacSafe.js
 * ==============================================================================
 * Dedicated macOS build runner using platforms/macos/electron-builder.json.
 * Forwards execution to the centralized Tier C build supervisor (scripts/buildSafe.js).
 * ==============================================================================
 */

const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const BUILD_SAFE_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'buildSafe.js');
const CONFIG_PATH = path.join(__dirname, 'electron-builder.json');

const forwardedArgs = process.argv.slice(2);
const args = ['--mac', '--arm64', `--config=${CONFIG_PATH}`, ...forwardedArgs];

const res = spawnSync(process.execPath, [BUILD_SAFE_SCRIPT, ...args], {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
  env: { ...process.env }
});

process.exit(res.status || 0);

