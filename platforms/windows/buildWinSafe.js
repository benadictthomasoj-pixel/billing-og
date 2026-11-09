#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM Windows Safe Build Runner
 * File: platforms/windows/buildWinSafe.js
 * ==============================================================================
 * Dedicated Windows build runner using platforms/windows/electron-builder.json.
 * Forwards execution to the centralized Tier C build supervisor (scripts/buildSafe.js).
 * ==============================================================================
 */

const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const BUILD_SAFE_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'buildSafe.js');
const CONFIG_PATH = path.join(__dirname, 'electron-builder.json');

const forwardedArgs = process.argv.slice(2);
const targetFlag = ['--win', '--x64'];
const args = [...targetFlag, `--config=${CONFIG_PATH}`, ...forwardedArgs];

const env = { ...process.env };
if (process.platform !== 'win32') {
  env.USE_SYSTEM_MAKENSIS = 'true';
}

const res = spawnSync(process.execPath, [BUILD_SAFE_SCRIPT, ...args], {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
  env
});

process.exit(res.status || 0);

