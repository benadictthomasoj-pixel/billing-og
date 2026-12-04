const path = require('path');
const fs = require('fs');
const os = require('os');

const KNOWN_PLACEHOLDERS = [
  'your_supabase_project_id',
  'your_supabase_anon_public_key',
  'your_supabase_service_role_secret_key',
  '[PROJECT_ID]',
  '[YOUR_PASSWORD]',
  '[REGION]',
  'aws-0-[REGION]',
  'retail-pos-auth-secret-key-2026-production-change-me'
];

function isPlaceholder(value) {
  if (!value || typeof value !== 'string') return false;
  return KNOWN_PLACEHOLDERS.some(ph => value.includes(ph));
}

/**
 * Loads application environment variables safely.
 * Prevents invalid/dummy placeholders in persistent user data directory from
 * clobbering valid environment credentials.
 */
function loadAppEnvironment() {
  const dotenv = require('dotenv');

  // Preserve any explicit PORT passed by caller
  const explicitPort = process.env.PORT;

  // 1. Locate valid base .env file
  const candidateBasePaths = [
    process.env.RETAIL_POS_BASE_ENV,
    process.resourcesPath ? path.join(process.resourcesPath, '.env') : null,
    process.env.RETAIL_POS_IGNORE_ROOT_ENV === '1' ? null : path.join(__dirname, '..', '.env'),
  ].filter(Boolean);

  let validBaseEnvPath = null;
  for (const p of candidateBasePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        if (!KNOWN_PLACEHOLDERS.some(ph => content.includes(ph))) {
          validBaseEnvPath = p;
          break;
        } else if (!validBaseEnvPath) {
          validBaseEnvPath = p; // fallback candidate
        }
      } catch (_) {}
    }
  }

  if (validBaseEnvPath) {
    dotenv.config({ path: validBaseEnvPath });
  } else if (process.env.RETAIL_POS_IGNORE_ROOT_ENV !== '1') {
    dotenv.config();
  }

  // 2. If RETAIL_POS_DATA_DIR is set, inspect persistent .env in data directory
  if (process.env.RETAIL_POS_DATA_DIR && process.env.RETAIL_POS_DATA_DIR.trim()) {
    const customDir = process.env.RETAIL_POS_DATA_DIR.trim();
    const customEnvPath = path.join(customDir, '.env');
    if (fs.existsSync(customEnvPath)) {
      try {
        const customContent = fs.readFileSync(customEnvPath, 'utf8');
        const customParsed = dotenv.parse(customContent);

        let hasPlaceholders = false;
        for (const [key, val] of Object.entries(customParsed)) {
          if (isPlaceholder(val)) {
            hasPlaceholders = true;
            // CRITICAL: NEVER inject placeholder values into process.env!
            // If process.env[key] was already set to a placeholder, remove it.
            if (isPlaceholder(process.env[key])) {
              delete process.env[key];
            }
          } else {
            // Legitimate custom value overrides
            if (key === 'PORT' && explicitPort) {
              process.env.PORT = explicitPort;
            } else {
              process.env[key] = val;
            }
          }
        }

        // Self-heal: If customEnv had placeholders and valid base .env has real credentials, heal customEnv
        if (hasPlaceholders && validBaseEnvPath && fs.existsSync(validBaseEnvPath)) {
          try {
            const baseContent = fs.readFileSync(validBaseEnvPath, 'utf8');
            if (!KNOWN_PLACEHOLDERS.some(ph => baseContent.includes(ph))) {
              fs.copyFileSync(validBaseEnvPath, customEnvPath);
              const healedParsed = dotenv.parse(baseContent);
              for (const [k, v] of Object.entries(healedParsed)) {
                if (!isPlaceholder(v)) {
                  process.env[k] = v;
                }
              }
            }
          } catch (_) {}
        }
      } catch (e) {
        console.warn('Notice loading custom .env:', e.message);
      }
    }
  }

  // Restore explicit PORT if caller specified one
  if (explicitPort) {
    process.env.PORT = explicitPort;
  }
}

/**
 * Resolves the persistent application data directory.
 * When packaged in Electron, points to OS UserData directory (e.g. ~/Library/Application Support/Retail POS & Inventory).
 * In development or testing, defaults to the project root directory.
 */
function getDataDir() {
  if (process.env.RETAIL_POS_DATA_DIR && process.env.RETAIL_POS_DATA_DIR.trim()) {
    const customDir = process.env.RETAIL_POS_DATA_DIR.trim();
    if (!fs.existsSync(customDir)) {
      try {
        fs.mkdirSync(customDir, { recursive: true });
      } catch (e) {
        console.warn('Notice creating data directory:', e.message);
      }
    }
    return customDir;
  }
  if (process.env.VERCEL === '1' || process.env.NOW_REGION) {
    const serverlessDir = path.join(os.tmpdir(), 'ONAM');
    if (!fs.existsSync(serverlessDir)) {
      try {
        fs.mkdirSync(serverlessDir, { recursive: true });
      } catch (e) {
        console.warn('Notice creating serverless data directory:', e.message);
      }
    }
    return serverlessDir;
  }
  const candidate = path.join(__dirname, '..');
  if (candidate.endsWith('.asar') || candidate.includes('.asar' + path.sep)) {
    let appDataDir = '';
    try {
      appDataDir = process.platform === 'win32'
        ? (process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming'))
        : (process.platform === 'darwin'
            ? path.join(process.env.HOME || '', 'Library', 'Application Support')
            : (process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || '', '.config')));
    } catch (_) {}
    const fallbackDir = path.join(appDataDir || process.resourcesPath || __dirname, 'ONAM');
    if (!fs.existsSync(fallbackDir)) {
      try { fs.mkdirSync(fallbackDir, { recursive: true }); } catch (_) {}
    }
    return fallbackDir;
  }
  return candidate;
}

/**
 * Returns path to persistent configuration directory
 */
function getConfigDir() {
  const dir = path.join(getDataDir(), 'config');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating config directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to store configuration file (config.json).
 * Preserves backward compatibility: if config.json exists in root dataDir, continues to use it;
 * otherwise defaults to dataDir/config.json with automatic initial template copy.
 */
function getConfigPath() {
  const rootTarget = path.join(getDataDir(), 'config.json');
  const nestedTarget = path.join(getConfigDir(), 'config.json');

  // If nested exists, prefer it; otherwise use rootTarget
  const targetPath = fs.existsSync(nestedTarget) ? nestedTarget : rootTarget;

  // If running in packaged or serverless mode and target does not exist, copy initial template if available
  if ((process.env.RETAIL_POS_DATA_DIR || process.env.VERCEL === '1' || process.env.NOW_REGION) && !fs.existsSync(targetPath)) {
    const rootTemplate = path.join(__dirname, '..', 'config.json');
    if (fs.existsSync(rootTemplate)) {
      try {
        fs.copyFileSync(rootTemplate, targetPath);
      } catch (e) {
        // Fallback to write defaults
      }
    }
  }
  return targetPath;
}

/**
 * Returns path to persistent backups directory
 */
function getBackupDir() {
  const dir = path.join(getDataDir(), 'backups');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating backups directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to persistent updates directory.
 * Preserves backward compatibility with existing tests and installations that expect backups/updates.
 */
function getUpdatesDir() {
  const dir = path.join(getBackupDir(), 'updates');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating updates directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to update downloads directory
 */
function getDownloadsDir() {
  const dir = path.join(getUpdatesDir(), 'downloads');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating downloads directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to update staging directory
 */
function getStagingDir() {
  const dir = path.join(getUpdatesDir(), 'staging');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating staging directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to persistent update journal directory
 */
function getJournalDir() {
  const dir = path.join(getDataDir(), 'journal');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating journal directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to persistent update journal file
 */
function getJournalPath() {
  return path.join(getJournalDir(), 'update_journal.json');
}

/**
 * Returns path to persistent runtime metadata directory
 */
function getRuntimeDir() {
  const dir = path.join(getDataDir(), 'runtime');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating runtime directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to financial operation cross-process coordination lock file
 */
function getFinancialLockPath() {
  return path.join(getRuntimeDir(), 'financial_operations.json');
}

/**
 * Returns path to updater maintenance window lock file
 */
function getMaintenanceLockPath() {
  return path.join(getRuntimeDir(), 'maintenance_window.lock');
}

/**
 * Returns path to versioned application runtimes directory
 */
function getRuntimesDir() {
  const dir = path.join(getDataDir(), 'runtimes');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating runtimes directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to current active runtime symlink
 */
function getCurrentRuntimePath() {
  return path.join(getRuntimesDir(), 'current');
}

/**
 * Returns path to current runtime pointer JSON file (platform fallback for non-symlink systems)
 */
function getRuntimePointerPath() {
  return path.join(getRuntimesDir(), 'current_runtime.json');
}

/**
 * Returns path to persistent trusted keys directory
 */
function getTrustedKeysDir() {
  const dir = path.join(getDataDir(), 'trusted_keys');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating trusted keys directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to persistent supervisor logs directory
 */
function getLogsDir() {
  const dir = path.join(getDataDir(), 'logs');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating logs directory:', e.message);
    }
  }
  return dir;
}

/**
 * Returns path to persistent offline transaction queue directory
 */
function getOfflineQueueDir() {
  const dir = path.join(getDataDir(), 'offline');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Notice creating offline directory:', e.message);
    }
  }
  return dir;
}

/**
 * Initializes all persistent data directories safely.
 */
function initDataDirectories() {
  getDataDir();
  getConfigDir();
  getBackupDir();
  getUpdatesDir();
  getDownloadsDir();
  getStagingDir();
  getJournalDir();
  getRuntimeDir();
  getRuntimesDir();
  getTrustedKeysDir();
  getLogsDir();
  getOfflineQueueDir();
}

// Initialize directories upon module load
initDataDirectories();

module.exports = {
  getDataDir,
  getConfigDir,
  getConfigPath,
  getBackupDir,
  getUpdatesDir,
  getDownloadsDir,
  getStagingDir,
  getJournalDir,
  getJournalPath,
  getRuntimeDir,
  getFinancialLockPath,
  getMaintenanceLockPath,
  getRuntimesDir,
  getCurrentRuntimePath,
  getRuntimePointerPath,
  getTrustedKeysDir,
  getLogsDir,
  getOfflineQueueDir,
  initDataDirectories,
  loadAppEnvironment,
  isPlaceholder
};
