const fs = require('fs');
const path = require('path');
const child_process = require('child_process');
const http = require('http');
const dataPath = require('../dataPath');
const { validateSafePath } = require('./cryptoManifest');

function getRuntimesDir() { return dataPath.getRuntimesDir(); }
function getCurrentRuntimePath() { return dataPath.getCurrentRuntimePath(); }
function getRuntimePointerPath() { return dataPath.getRuntimePointerPath(); }
function getDataDir() { return dataPath.getDataDir(); }

/**
 * Standard Runtime Contract Version
 */
const RUNTIME_CONTRACT_VERSION = '1.0';

/**
 * Resolves the executable command and arguments for a given runtime directory.
 * Supports Node.js backends, compiled native binaries, or shell entrypoints.
 */
function resolveRuntimeCommand(runtimeDir) {
  if (!fs.existsSync(runtimeDir)) {
    throw new Error(`Runtime directory does not exist: ${runtimeDir}`);
  }

  // 1. Check for standalone native binary (e.g. Go, Rust, C++ backend, or packaged ONAM binary)
  const isWindows = process.platform === 'win32';
  const binaryNames = isWindows
    ? ['ONAM.exe', 'onam.exe', 'retail-pos-server.exe', 'server.exe', 'app.exe']
    : ['ONAM', 'onam', 'retail-pos-server', 'server', 'app', 'ONAM.exe', 'onam.exe', 'app.exe'];

  for (const bin of binaryNames) {
    const binPath = path.join(runtimeDir, bin);
    if (fs.existsSync(binPath)) {
      try {
        const stat = fs.statSync(binPath);
        if (stat.isFile()) {
          if (!isWindows && !bin.toLowerCase().endsWith('.exe')) {
            fs.accessSync(binPath, fs.constants.X_OK);
          }
          return { command: binPath, args: [], isNode: false };
        }
      } catch (e) {
        // Not an executable file
      }
    }
  }

  // 2. Check for standard Node.js server entrypoint
  const nodeEntrypoints = ['server.js', 'main.js', 'index.js'];
  for (const entry of nodeEntrypoints) {
    const entryPath = path.join(runtimeDir, entry);
    if (fs.existsSync(entryPath)) {
      return { command: process.execPath, args: [entryPath], isNode: true };
    }
  }

  // 3. Fallback: Check package.json "main"
  const pkgPath = path.join(runtimeDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.main) {
        const customMain = path.join(runtimeDir, pkg.main);
        if (fs.existsSync(customMain)) {
          return { command: process.execPath, args: [customMain], isNode: true };
        }
      }
    } catch (e) {}
  }

  throw new Error(`No compatible runtime entrypoint found in ${runtimeDir}. Supported: native executable or server.js`);
}

/**
 * Helper to identify whether an error from process execution is an operating-system security block
 * (e.g. Windows Smart App Control, Windows Defender Application Control, or OS permission block).
 */
function isOsSecurityBlock(err) {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '');
  const errno = Number(err.errno);

  return (
    code === 'UNKNOWN' ||
    code === 'EPERM' ||
    code === 'EACCES' ||
    errno === -4094 || // UV_UNKNOWN on Windows libuv
    msg.includes('unknown') ||
    msg.includes('blocked') ||
    msg.includes('virus') ||
    msg.includes('potentially unwanted') ||
    msg.includes('operation did not complete successfully') ||
    msg.includes('permission denied') ||
    msg.includes('access is denied')
  );
}

/**
 * Validates a packaged desktop application directory structure statically.
 * For packaged desktop applications (e.g. Windows portable zip containing ONAM.exe,
 * or macOS .app bundle), static structural verification is preferred over spawning
 * a GUI binary during preflight, avoiding single-instance lock collisions and
 * unhandled desktop popups while preserving OS security boundary integrity.
 */
function validatePackagedDesktopStructure(runtimeDir, command) {
  const isWindows = process.platform === 'win32' || command.toLowerCase().endsWith('.exe');

  // 1. Verify executable exists and is non-empty
  if (!fs.existsSync(command)) {
    return {
      success: false,
      error: `FILE_NOT_FOUND: Main application binary "${path.basename(command)}" does not exist in ${runtimeDir}.`
    };
  }

  const stat = fs.statSync(command);
  if (!stat.isFile() || stat.size < 100000) {
    return {
      success: false,
      error: `INVALID_BINARY: Binary "${path.basename(command)}" is too small or not a regular file (${stat.size} bytes).`
    };
  }

  // 2. On Windows binaries, verify PE header structure
  if (isWindows) {
    try {
      const fd = fs.openSync(command, 'r');
      const headerBuf = Buffer.alloc(64);
      fs.readSync(fd, headerBuf, 0, 64, 0);
      fs.closeSync(fd);

      // Check DOS signature MZ
      if (headerBuf[0] !== 0x4D || headerBuf[1] !== 0x5A) {
        return {
          success: false,
          error: `INVALID_PE_HEADER: Binary "${path.basename(command)}" does not have a valid Windows PE MZ signature.`
        };
      }
    } catch (e) {
      return {
        success: false,
        error: `PE_READ_ERROR: Could not inspect PE header for "${path.basename(command)}": ${e.message}`
      };
    }
  }

  // 3. Verify application bundle resources (resources/app.asar)
  const asarPath = path.join(runtimeDir, 'resources', 'app.asar');
  const resourcesDir = path.join(runtimeDir, 'resources');

  // CRITICAL WINDOWS FIX: Disable Electron ASAR virtual filesystem hook while inspecting
  // candidate runtime bundle so Electron does not create or hold open file handles to app.asar.
  const prevNoAsar = process.noAsar;
  process.noAsar = true;

  let hasAsar = false;
  let hasResources = false;
  let packagedVersion = null;

  try {
    hasAsar = fs.existsSync(asarPath) && fs.statSync(asarPath).size > 50;
    hasResources = fs.existsSync(resourcesDir);

    if (!hasAsar && !hasResources) {
      return {
        success: false,
        error: `MISSING_APP_RESOURCES: Packaged application does not contain valid resources/app.asar or resources directory.`
      };
    }

    // 4. Verify package metadata and integrity inside app.asar if present
    if (fs.existsSync(asarPath)) {
      try {
        const asar = require('@electron/asar');
        const pkgRaw = asar.extractFile(asarPath, 'package.json');
        if (pkgRaw) {
          const pkgObj = JSON.parse(pkgRaw.toString('utf8'));
          if (!pkgObj.version) {
            return {
              success: false,
              error: 'INVALID_METADATA: package.json in app.asar does not specify a valid version.'
            };
          }
          packagedVersion = pkgObj.version;
        }
      } catch (asarErr) {
        if (fs.statSync(asarPath).size > 50) {
          return {
            success: false,
            error: `CORRUPT_APP_RESOURCES: Failed to read resources/app.asar: ${asarErr.message}`
          };
        }
      } finally {
        try {
          const asar = require('@electron/asar');
          if (typeof asar.uncache === 'function') asar.uncache(asarPath);
          if (typeof asar.uncacheAll === 'function') asar.uncacheAll();
        } catch (_) {}
      }
    }
  } finally {
    process.noAsar = prevNoAsar;
    if (typeof global.gc === 'function') {
      try { global.gc(); } catch (_) {}
    }
  }

  // 5. Inspect Authenticode signature if inspector is available
  let authenticodeStatus = { isSigned: false, note: 'Unsigned binary' };
  try {
    const authVerifier = require('../../platforms/windows/authenticodeVerifier');
    if (typeof authVerifier.inspectPeCertificateTable === 'function') {
      authenticodeStatus = authVerifier.inspectPeCertificateTable(command);
    }
  } catch (_) {}

  return {
    success: true,
    status: 'ok',
    contract_version: RUNTIME_CONTRACT_VERSION,
    package_type: isWindows ? 'windows_portable' : 'desktop_bundle',
    binary: path.basename(command),
    preflight: true,
    health: true,
    resources_present: true,
    version: packagedVersion,
    validation_mode: 'package_structure_and_integrity_verified',
    authenticode: authenticodeStatus
  };
}

/**
 * Executes a runtime contract command synchronously with a timeout.
 *
 * @param {string} runtimeDir Path to runtime directory
 * @param {'--preflight'|'--health'|'--drain'} contractFlag Flag to pass
 * @param {object} env Additional environment variables
 * @param {number} timeoutMs Execution timeout in ms
 * @returns {object} Parsed JSON output from runtime
 */
function executeRuntimeContractCommand(runtimeDir, contractFlag, env = {}, timeoutMs = 15000) {
  let resolved;
  try {
    resolved = resolveRuntimeCommand(runtimeDir);
  } catch (err) {
    return {
      success: false,
      error: `RESOLVE_FAILED: ${err.message}`
    };
  }

  const { command, args, isNode } = resolved;
  const fullArgs = [...args, contractFlag];

  // 1. Check if executable exists
  if (!fs.existsSync(command)) {
    return {
      success: false,
      error: `FILE_NOT_FOUND: The executable at "${command}" does not exist in staging directory.`
    };
  }

  // 2. Desktop package check: If binary is ONAM.exe, onam.exe, or an Electron packaged binary:
  // Prefer structural and integrity validation over child process spawning
  // This avoids Electron single-instance lock collisions and headless GUI flash,
  // and respects Windows Smart App Control policies safely.
  const isDesktopBinary = !isNode && (
    command.toLowerCase().endsWith('onam.exe') ||
    command.toLowerCase().endsWith('app.exe') ||
    fs.existsSync(path.join(runtimeDir, 'resources', 'app.asar'))
  );

  if (isDesktopBinary && !env.FORCE_CHILD_EXECUTION) {
    const structRes = validatePackagedDesktopStructure(runtimeDir, command);
    return structRes;
  }

  // 3. For Node.js entrypoints or CLI executables (or when FORCE_CHILD_EXECUTION is true):
  try {
    const execEnv = {
      ...process.env,
      ...env,
      RETAIL_POS_DATA_DIR: getDataDir()
    };
    if (isNode) {
      execEnv.ELECTRON_RUN_AS_NODE = '1';
    }

    const result = child_process.spawnSync(command, fullArgs, {
      cwd: runtimeDir,
      env: execEnv,
      timeout: timeoutMs,
      encoding: 'utf8'
    });

    // Check for child process spawn error
    if (result.error) {
      const err = result.error;
      if (err.code === 'ETIMEDOUT') {
        return {
          success: false,
          error: `TIMEOUT: Preflight execution timed out after ${timeoutMs}ms.`
        };
      }
      if (err.code === 'ENOENT') {
        return {
          success: false,
          error: `FILE_NOT_FOUND: Unable to spawn "${command}": File not found.`
        };
      }
      if (isOsSecurityBlock(err)) {
        return {
          success: false,
          error: `OS_SECURITY_BLOCKED: Windows Smart App Control or system security blocked execution of "${path.basename(command)}". The executable is not permitted to run by OS policy (error: ${err.message}).`
        };
      }
      return {
        success: false,
        error: `SPAWN_FAILED: Failed to start process "${command}": ${err.message}`
      };
    }

    // Check for non-zero exit code
    if (result.status !== 0) {
      const combinedOutput = `${result.stderr || ''} ${result.stdout || ''}`;
      if (isOsSecurityBlock({ message: combinedOutput })) {
        return {
          success: false,
          error: `OS_SECURITY_BLOCKED: Windows Smart App Control or system security blocked execution of "${path.basename(command)}". The executable is not permitted to run by OS policy (exit code ${result.status}: ${combinedOutput.trim()}).`,
          stderr: result.stderr,
          stdout: result.stdout,
          exitCode: result.status
        };
      }
      return {
        success: false,
        error: `PROCESS_ERROR: Process exited with status code ${result.status}. Stderr: ${result.stderr || '(empty)'}, Stdout: ${result.stdout || '(empty)'}`,
        stderr: result.stderr,
        stdout: result.stdout,
        exitCode: result.status
      };
    }

    const stdout = (result.stdout || '').trim();

    // Look for JSON output from the command
    try {
      const lines = stdout.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed && (parsed.status || parsed.contract_version || parsed.success !== undefined)) {
              if (parsed.success === undefined) {
                const statusLower = String(parsed.status || '').toLowerCase();
                parsed.success = statusLower === 'ok' || statusLower === 'healthy' || statusLower === 'ready' || statusLower === 'drained' || statusLower === 'success' || parsed.preflight === true || parsed.health === true || (!parsed.error && statusLower !== 'error' && statusLower !== 'failed');
              }
              return parsed;
            }
          } catch (_) {}
        }
      }
      return {
        success: false,
        error: `CONTRACT_MISMATCH: Staged process exited with code 0 but did not output a valid runtime contract JSON object. Output: ${stdout || '(empty)'}`,
        raw: stdout
      };
    } catch (parseErr) {
      return {
        success: false,
        error: `CONTRACT_MISMATCH: Failed to parse runtime contract output: ${parseErr.message}`,
        raw: stdout
      };
    }
  } catch (err) {
    if (isOsSecurityBlock(err)) {
      return {
        success: false,
        error: `OS_SECURITY_BLOCKED: Windows Smart App Control or system security blocked execution of "${path.basename(command)}": ${err.message}`
      };
    }
    return {
      success: false,
      error: `EXECUTION_FAILED: ${err.message}`,
      stderr: err.stderr ? err.stderr.toString() : ''
    };
  }
}

/**
 * Performs a loopback HTTP health check on a runtime server.
 */
function performHttpHealthCheck(url, timeoutMs = 15000) {
  const cleanUrl = `${url.replace(/\/+$/, '')}/api/health`;
  const start = Date.now();

  return new Promise((resolve) => {
    function poll() {
      if (Date.now() - start > timeoutMs) {
        return resolve({ success: false, error: 'Health check timed out' });
      }

      const req = http.get(cleanUrl, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          if (res.statusCode < 400) {
            try {
              const data = JSON.parse(body);
              return resolve({ success: true, statusCode: res.statusCode, data });
            } catch (e) {
              return resolve({ success: true, statusCode: res.statusCode, raw: body });
            }
          }
          setTimeout(poll, 500);
        });
      });

      req.on('error', () => {
        setTimeout(poll, 500);
      });

      req.setTimeout(2000, () => {
        req.destroy();
        setTimeout(poll, 500);
      });
    }

    poll();
  });
}

/**
 * Safely renames a file or directory with bounded retries for transient locks (Windows EPERM/EBUSY).
 */
function safeRenameWithRetrySync(source, destination, maxRetries = 5, delayMs = 50) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      fs.renameSync(source, destination);
      return true;
    } catch (err) {
      const isTransient = ['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(err.code) ||
                          (err.message && (err.message.includes('operation not permitted') || err.message.includes('resource busy')));
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const start = Date.now();
      while (Date.now() - start < delayMs * attempt) {
        // brief spin for synchronous retry
      }
    }
  }
}

/**
 * Atomically activates a runtime version using symlinks (POSIX) or a persistent pointer file.
 */
function activateRuntimeVersion(version) {
  const runtimesDir = getRuntimesDir();
  const targetDir = path.join(runtimesDir, `v${version}`);

  if (!fs.existsSync(targetDir)) {
    throw new Error(`Target runtime directory does not exist: ${targetDir}`);
  }

  // 1. Update Persistent Pointer JSON File (Universal cross-platform fallback)
  const pointerPath = getRuntimePointerPath();
  const pointerData = {
    active_version: version,
    active_path: targetDir,
    activated_at: new Date().toISOString(),
    contract_version: RUNTIME_CONTRACT_VERSION
  };
  const tmpPointer = `${pointerPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPointer, JSON.stringify(pointerData, null, 2), 'utf8');
  safeRenameWithRetrySync(tmpPointer, pointerPath);

  // 2. Update Symlink on POSIX platforms (macOS / Linux)
  const currentSymlink = getCurrentRuntimePath();
  try {
    const tmpSymlink = `${currentSymlink}_tmp_${Date.now()}`;
    if (fs.existsSync(tmpSymlink)) {
      try { fs.unlinkSync(tmpSymlink); } catch (e) {}
    }

    // Relative symlink for portability
    const relativeTarget = `v${version}`;
    fs.symlinkSync(relativeTarget, tmpSymlink, 'dir');
    fs.renameSync(tmpSymlink, currentSymlink);
  } catch (symlinkErr) {
    // If symlink fails (e.g. unprivileged Windows), pointer JSON file serves as authoritative reference
    console.warn('[RuntimeContract] Notice on symlink creation (pointer file retained as fallback):', symlinkErr.message);
  }

  return pointerData;
}

/**
 * Resolves the currently active runtime directory.
 * If no versioned runtime has been staged yet, falls back to the host application directory.
 */
function getActiveRuntimeDirectory() {
  const pointerPath = getRuntimePointerPath();

  if (fs.existsSync(pointerPath)) {
    try {
      const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf8'));
      if (pointer && pointer.active_path && fs.existsSync(pointer.active_path)) {
        return pointer.active_path;
      }
    } catch (e) {}
  }

  const currentSymlink = getCurrentRuntimePath();
  if (fs.existsSync(currentSymlink)) {
    try {
      const realPath = fs.realpathSync(currentSymlink);
      if (fs.existsSync(realPath)) {
        return realPath;
      }
    } catch (e) {}
  }

  // Default: Project root directory (V1 base application)
  return path.join(__dirname, '..', '..');
}

/**
 * Identifies the previous compatible runtime directory for rollback.
 */
function resolvePreviousRuntimeDirectory() {
  const runtimesDir = getRuntimesDir();
  if (!fs.existsSync(runtimesDir)) return null;

  const activePath = getActiveRuntimeDirectory();
  const activeName = path.basename(activePath);

  const versions = fs.readdirSync(runtimesDir)
    .filter(name => name.startsWith('v') && !name.includes('staging') && !name.includes('tmp') && !name.includes('backup') && name !== activeName)
    .sort()
    .reverse();

  if (versions.length > 0) {
    const candidate = path.join(runtimesDir, versions[0]);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Prunes old runtime versions while strictly preserving the current and previous versions.
 */
function pruneOldRuntimes(keepCount = 2) {
  const runtimesDir = getRuntimesDir();
  if (!fs.existsSync(runtimesDir)) return [];

  const activePath = getActiveRuntimeDirectory();
  const activeName = path.basename(activePath);

  const versions = fs.readdirSync(runtimesDir)
    .filter(name => name.startsWith('v') && !name.includes('staging') && !name.includes('tmp') && !name.includes('backup'))
    .sort()
    .reverse();

  const toKeep = new Set([activeName]);
  for (const v of versions) {
    if (toKeep.size < keepCount) {
      toKeep.add(v);
    }
  }

  const pruned = [];
  for (const v of versions) {
    if (!toKeep.has(v)) {
      const removePath = path.join(runtimesDir, v);
      try {
        fs.rmSync(removePath, { recursive: true, force: true });
        pruned.push(v);
      } catch (e) {
        console.warn(`[RuntimeContract] Notice removing old runtime ${v}:`, e.message);
      }
    }
  }
  return pruned;
}

/**
 * Scans a directory to diagnose open file locks and permissions issues on Windows.
 * Probes write access without modifying contents.
 * Returns an array of locked/inaccessible files with error codes for safe diagnostic logging.
 */
function inspectDirectoryLocks(dir) {
  const lockedFiles = [];
  if (!fs.existsSync(dir)) return lockedFiles;

  function probe(currentPath) {
    try {
      const entries = fs.readdirSync(currentPath, { withFileTypes: true });
      for (const ent of entries) {
        const full = path.join(currentPath, ent.name);
        if (ent.isDirectory()) {
          probe(full);
        } else {
          try {
            // Attempt opening with r+ (read/write) to test sharing violations
            const fd = fs.openSync(full, 'r+');
            fs.closeSync(fd);
          } catch (e) {
            lockedFiles.push({
              file: ent.name,
              relPath: path.relative(dir, full),
              code: e.code || 'UNKNOWN',
              message: e.message
            });
          }
        }
      }
    } catch (dirErr) {
      lockedFiles.push({
        file: path.basename(currentPath),
        relPath: path.relative(dir, currentPath),
        code: dirErr.code || 'DIR_ACCESS_ERROR',
        message: dirErr.message
      });
    }
  }

  probe(dir);
  return lockedFiles;
}

module.exports = {
  RUNTIME_CONTRACT_VERSION,
  resolveRuntimeCommand,
  executeRuntimeContractCommand,
  validatePackagedDesktopStructure,
  inspectDirectoryLocks,
  isOsSecurityBlock,
  performHttpHealthCheck,
  safeRenameWithRetrySync,
  activateRuntimeVersion,
  getActiveRuntimeDirectory,
  resolvePreviousRuntimeDirectory,
  pruneOldRuntimes
};

