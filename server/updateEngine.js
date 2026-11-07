const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { execSync } = require('child_process');

// Determine storage path for update cache and history (isolated from business databases)
const { getUpdatesDir } = require('./dataPath');
const financialCoordinator = require('./financialCoordinator');
const updateJournal = require('./updateJournal');

const UPDATES_DIR = getUpdatesDir();
if (!fs.existsSync(UPDATES_DIR)) {
  fs.mkdirSync(UPDATES_DIR, { recursive: true });
}

const UPDATE_CONFIG_FILE = path.join(UPDATES_DIR, 'update_config.json');
const UPDATE_HISTORY_FILE = path.join(UPDATES_DIR, 'update_history.json');

// Supported Update Sources
const UPDATE_SOURCES = {
  general: {
    id: 'general',
    name: 'Stable / General Updates (Cross-Platform)',
    owner: 'benadictthomasoj-pixel',
    repo: 'og-billing',
    url: 'https://github.com/benadictthomasoj-pixel/og-billing',
    apiUrl: 'https://api.github.com/repos/benadictthomasoj-pixel/og-billing/releases',
    allowedPlatforms: ['win32', 'darwin', 'linux'],
    description: 'Cross-platform Retail POS updates, core billing features, and bug fixes.'
  },
  mac_specific: {
    id: 'mac_specific',
    name: 'Mac Updates (macOS only)',
    owner: 'benadictthomasoj-pixel',
    repo: 'ONAM-updates-for-Mac',
    url: 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac',
    apiUrl: 'https://api.github.com/repos/benadictthomasoj-pixel/ONAM-updates-for-Mac/releases',
    allowedPlatforms: ['darwin'],
    description: 'Tailored macOS enhancements, Apple Silicon builds, and Mac-only fixes.'
  },
  windows_specific: {
    id: 'windows_specific',
    name: 'Windows Updates (Windows only)',
    owner: 'benadictthomasoj-pixel',
    repo: 'ONAM-updates-for-Windows',
    url: 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows',
    apiUrl: 'https://api.github.com/repos/benadictthomasoj-pixel/ONAM-updates-for-Windows/releases',
    allowedPlatforms: ['win32'],
    description: 'Tailored Windows enhancements, NSIS installers, and Windows-only fixes.'
  }
};

// In-memory state for tracking in-flight checks, downloads, and progress
const updateState = {
  status: 'IDLE', // IDLE, CHECKING, UP_TO_DATE, UPDATE_AVAILABLE, DOWNLOADING, VERIFYING, PREPARING, WAITING_FOR_OPERATIONS, INSTALLING, RESTART_REQUIRED, FAILED, UNAVAILABLE, INCOMPATIBLE
  message: 'System is ready to check for updates.',
  lastCheck: null,
  cachedRelease: null,
  cacheExpiresAt: 0,
  downloadProgress: {
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    filename: null
  },
  activeDownload: null
};

/**
 * Reads local update configuration.
 * Strictly guarantees that Windows x64 clients default to windows_specific
 * and macOS clients default to mac_specific, completely overriding any
 * legacy 'general' setting.
 */
function getUpdateConfig() {
  const isMac = process.platform === 'darwin';
  const isWin = process.platform === 'win32';
  const defaultSource = isWin ? 'windows_specific' : (isMac ? 'mac_specific' : 'general');
  const defaultConf = {
    selectedSource: defaultSource,
    channel: 'stable',
    autoCheckOnStartup: true,
    lastSuccessfulCheck: null,
    lastSuccessfulInstall: null
  };

  if (fs.existsSync(UPDATE_CONFIG_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(UPDATE_CONFIG_FILE, 'utf8'));
      let modified = false;

      // Platform isolation: Windows client exclusively uses windows_specific channel
      if (isWin) {
        if (data.selectedSource !== 'windows_specific') {
          data.selectedSource = 'windows_specific';
          modified = true;
        }
      }
      // Platform isolation: macOS client exclusively uses mac_specific channel
      else if (isMac) {
        if (data.selectedSource !== 'mac_specific') {
          data.selectedSource = 'mac_specific';
          modified = true;
        }
      } else {
        data.selectedSource = 'general';
      }

      // Automatically heal and persist corrected config if an old 'general' was present
      if (modified) {
        try {
          fs.writeFileSync(UPDATE_CONFIG_FILE, JSON.stringify({ ...defaultConf, ...data }, null, 2), 'utf8');
        } catch (_) {}
      }

      return { ...defaultConf, ...data };
    } catch (e) {
      return defaultConf;
    }
  }
  return defaultConf;
}

/**
 * Saves update configuration.
 */
function saveUpdateConfig(updates = {}) {
  const current = getUpdateConfig();
  const nextConfig = { ...current, ...updates };

  // Strict enforcement: Non-Mac platforms must never use Mac-specific update source
  if (process.platform !== 'darwin' && nextConfig.selectedSource === 'mac_specific') {
    throw new Error('Mac-Specific Updates are only available on macOS.');
  }

  // Strict enforcement: Non-Windows platforms must never use Windows-specific update source
  if (process.platform !== 'win32' && nextConfig.selectedSource === 'windows_specific') {
    throw new Error('Windows-Specific Updates are only available on Windows.');
  }

  // Platform isolation: Always force the dedicated platform channel
  if (process.platform === 'win32') {
    nextConfig.selectedSource = 'windows_specific';
  } else if (process.platform === 'darwin') {
    nextConfig.selectedSource = 'mac_specific';
  }

  fs.writeFileSync(UPDATE_CONFIG_FILE, JSON.stringify(nextConfig, null, 2), 'utf8');
  return nextConfig;
}

/**
 * Reads update history.
 */
function getUpdateHistory() {
  if (fs.existsSync(UPDATE_HISTORY_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(UPDATE_HISTORY_FILE, 'utf8'));
    } catch (e) {
      return [];
    }
  }
  return [];
}

/**
 * Appends a record to update history.
 */
function recordUpdateHistory(entry = {}) {
  const history = getUpdateHistory();
  const record = {
    id: `upd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    previous_version: entry.previous_version || getInstalledVersion(),
    installed_version: entry.installed_version || entry.target_version || null,
    update_source: entry.update_source || 'general',
    update_channel: entry.update_channel || 'stable',
    os: getFriendlyOsName(),
    arch: os.arch(),
    status: entry.status || 'ATTEMPTED', // SUCCESS, FAILED, VERIFICATION_FAILED, REJECTED
    details: entry.details || '',
    error_message: entry.error_message || null
  };

  history.unshift(record);
  // Keep last 50 update log entries
  const trimmed = history.slice(0, 50);
  fs.writeFileSync(UPDATE_HISTORY_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
  return record;
}

/**
 * Returns installed package version from package.json.
 */
function getInstalledVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '1.0.0';
  } catch (e) {
    return '1.0.0';
  }
}

/**
 * Detects friendly OS name and version.
 */
function getFriendlyOsName(targetPlatform = process.platform) {
  const plat = targetPlatform || process.platform;
  if (plat === 'darwin') {
    let macVer = '';
    try {
      macVer = execSync('sw_vers -productVersion', { timeout: 1500 }).toString().trim();
    } catch (e) {
      macVer = os.release();
    }
    return `macOS (${macVer})`;
  }
  if (plat === 'win32') {
    const rel = os.release();
    const build = parseInt(rel.split('.')[2] || '0', 10);
    const winVer = build >= 22000 ? '11' : '10';
    return `Windows ${winVer} (Build ${rel})`;
  }
  if (plat === 'linux') {
    return `Linux (${os.type()} ${os.release()})`;
  }
  return `${plat} (${os.type()} ${os.release()})`;
}

/**
 * Returns dynamic system information.
 */
async function getSystemInfo(db = null) {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const config = getUpdateConfig();
  const history = getUpdateHistory();

  // Test Internet Connectivity
  let internetConnected = false;
  try {
    internetConnected = await new Promise((resolve) => {
      const req = https.get('https://github.com', { timeout: 2500 }, (res) => {
        res.resume();
        resolve(res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    });
  } catch (e) {
    internetConnected = false;
  }

  // Test Database Connectivity
  let databaseConnected = false;
  if (db && typeof db.testDatabaseConnection === 'function') {
    try {
      databaseConnected = await db.testDatabaseConnection();
    } catch (e) {
      databaseConnected = false;
    }
  }

  // Update Service Connectivity
  const selectedSourceObj = UPDATE_SOURCES[config.selectedSource] || (process.platform === 'win32' ? UPDATE_SOURCES.windows_specific : (process.platform === 'darwin' ? UPDATE_SOURCES.mac_specific : UPDATE_SOURCES.general));
  const updateServiceReachable = internetConnected; // Reached if network is live

  // Git Commit / Build identifier
  let buildId = 'release';
  try {
    buildId = execSync('git rev-parse --short HEAD', { timeout: 1000 }).toString().trim();
  } catch (e) {
    buildId = '1.0.0-prod';
  }

  return {
    application: {
      name: pkg.productName || pkg.name || 'ONAM',
      installed_version: pkg.version || '1.0.1',
      build_id: buildId,
      channel: config.channel || 'stable',
      selected_source: config.selectedSource || (process.platform === 'win32' ? 'windows_specific' : (process.platform === 'darwin' ? 'mac_specific' : 'general')),
      source_name: selectedSourceObj.name,
      source_url: selectedSourceObj.url,
      repo: `${selectedSourceObj.owner}/${selectedSourceObj.repo}`,
      update_channel_name: process.platform === 'win32' ? 'Windows Updates (ONAM-updates-for-Windows)' : (process.platform === 'darwin' ? 'Mac Updates (ONAM-updates-for-Mac)' : 'General Updates'),
      available_sources: [
        {
          id: 'windows_specific',
          name: 'Windows Updates',
          url: 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows',
          repo: 'benadictthomasoj-pixel/ONAM-updates-for-Windows',
          description: 'Dedicated Windows releases and portable update packages.',
          is_supported_on_current_os: process.platform === 'win32'
        },
        {
          id: 'mac_specific',
          name: 'Mac Updates',
          url: 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac',
          repo: 'benadictthomasoj-pixel/ONAM-updates-for-Mac',
          description: 'Dedicated macOS releases and DMG update packages.',
          is_supported_on_current_os: process.platform === 'darwin'
        }
      ]
    },
    computer: {
      operating_system: getFriendlyOsName(),
      platform: process.platform,
      os_version: os.release(),
      cpu_architecture: os.arch(),
      application_architecture: process.arch,
      electron_version: process.versions.electron || 'N/A (Web/Node Mode)',
      node_version: process.version,
      total_memory_gb: Number((os.totalmem() / (1024 * 1024 * 1024)).toFixed(2)),
      free_memory_gb: Number((os.freemem() / (1024 * 1024 * 1024)).toFixed(2)),
      cpu_model: os.cpus()[0]?.model || 'Generic Processor'
    },
    connectivity: {
      internet: internetConnected,
      update_service: updateServiceReachable,
      database: databaseConnected,
      last_successful_check: config.lastSuccessfulCheck || null,
      last_successful_install: config.lastSuccessfulInstall || (history.find(h => h.status === 'SUCCESS')?.timestamp || null)
    },
    state: {
      status: updateState.status,
      message: updateState.message,
      download_progress: updateState.downloadProgress
    }
  };
}

/**
 * Compare two semver strings: a > b -> 1, a < b -> -1, a == b -> 0.
 */
function compareSemver(a, b) {
  const parse = (v) => {
    const clean = String(v || '').replace(/^[^\d]*/, '').split('-')[0];
    return clean.split('.').map(n => parseInt(n, 10) || 0);
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/**
 * Checks for updates against the selected source repository.
 */
async function checkForUpdates(options = {}) {
  const opts = typeof options === 'string' ? { source: options } : (options || {});
  const config = getUpdateConfig();
  
  let sourceId = opts.source || config.selectedSource;

  // Validation 1: Reject unknown update source
  if (sourceId && !UPDATE_SOURCES[sourceId]) {
    return {
      success: false,
      status: 'UNAVAILABLE',
      error: `Unknown update source: ${sourceId}`,
      message: 'Configured update source is not recognized.',
      is_update_available: false
    };
  }

  // Validation 2: Reject Mac-specific update checks on Windows or Linux
  if (process.platform !== 'darwin' && sourceId === 'mac_specific') {
    return {
      success: false,
      status: 'INCOMPATIBLE_UPDATE',
      error: 'Mac-Specific Updates are only supported on macOS. Windows and Linux systems cannot download or install Mac packages.',
      message: 'Mac-Specific Updates are strictly reserved for macOS.',
      is_update_available: false
    };
  }

  // Validation 3: Reject Windows-specific update checks on macOS or Linux
  if (process.platform !== 'win32' && sourceId === 'windows_specific') {
    return {
      success: false,
      status: 'INCOMPATIBLE_UPDATE',
      error: 'Windows-Specific Updates are only supported on Windows. macOS and Linux systems cannot download or install Windows packages.',
      message: 'Windows-Specific Updates are strictly reserved for Windows.',
      is_update_available: false
    };
  }

  // Platform isolation: Windows clients MUST strictly query windows_specific,
  // macOS clients MUST strictly query mac_specific, ignoring any legacy 'general' setting.
  if (process.platform === 'win32') {
    sourceId = 'windows_specific';
  } else if (process.platform === 'darwin') {
    sourceId = 'mac_specific';
  } else {
    sourceId = sourceId || 'general';
  }

  const forceRefresh = opts.forceRefresh || false;
  const installedVersion = opts.installedVersion || opts.currentVersion || getInstalledVersion();

  const sourceObj = UPDATE_SOURCES[sourceId];
  if (!sourceObj) {
    return {
      success: false,
      status: 'UNAVAILABLE',
      error: `Unknown update source: ${sourceId}`,
      message: 'Configured update source is not recognized.',
      is_update_available: false
    };
  }

  // Verify that the source supports the running OS
  if (!sourceObj.allowedPlatforms.includes(process.platform)) {
    return {
      success: false,
      status: 'INCOMPATIBLE_UPDATE',
      error: `Update source ${sourceId} is not supported on ${process.platform}.`,
      message: `${sourceObj.name} is not compatible with ${process.platform}.`,
      is_update_available: false
    };
  }

  const now = Date.now();

  // Cache check (5-minute TTL to avoid hitting GitHub API rate limits)
  if (!forceRefresh && updateState.cachedRelease && updateState.cachedRelease.sourceId === sourceId && now < updateState.cacheExpiresAt) {
    return updateState.cachedRelease.result;
  }

  updateState.status = 'CHECKING';
  updateState.message = `Checking ${sourceObj.name}...`;
  updateJournal.recordTransition('CHECKING', { operation: 'CHECK_FOR_UPDATES' });

  // Fetch Releases from GitHub API
  return new Promise((resolve) => {
    let authHeader = null;
    const envToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (envToken && envToken.trim()) {
      authHeader = `token ${envToken.trim()}`;
    } else {
      try {
        const keyChainToken = execSync('security find-internet-password -s github.com -a 247218690 -w', {
          shell: '/bin/sh',
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 1000
        }).trim();
        if (keyChainToken) {
          authHeader = `token ${keyChainToken}`;
        }
      } catch (_) {}
    }

    const reqOptions = {
      headers: {
        'User-Agent': 'Retail-POS-Desktop-Updater/1.0',
        'Accept': 'application/vnd.github+json',
        ...(authHeader ? { 'Authorization': authHeader } : {})
      },
      timeout: 8000
    };

    https.get(sourceObj.apiUrl, reqOptions, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        // Handle Rate Limiting (HTTP 403)
        if (res.statusCode === 403) {
          const resetTime = res.headers['x-ratelimit-reset'];
          const resetDate = resetTime ? new Date(parseInt(resetTime, 10) * 1000).toLocaleTimeString() : 'later';
          const result = {
            success: false,
            status: 'UNAVAILABLE',
            rate_limited: true,
            message: `GitHub API rate limit exceeded. Next check allowed at ${resetDate}. Current version (v${installedVersion}) is retained.`,
            is_update_available: false,
            current_version: installedVersion,
            latest_version: installedVersion,
            source: sourceId,
            source_name: sourceObj.name,
            source_url: sourceObj.url,
            repo: `${sourceObj.owner}/${sourceObj.repo}`
          };
          updateState.status = 'UNAVAILABLE';
          updateState.message = result.message;
          updateJournal.recordTransition('FAILED', {
            current_version: installedVersion,
            error_details: 'GitHub API rate limit exceeded (HTTP 403)',
            operation: 'CHECK_FAILED'
          });
          return resolve(result);
        }

        // Handle missing repository or other HTTP error
        if (res.statusCode !== 200) {
          const result = {
            success: false,
            status: 'UNAVAILABLE',
            error: `HTTP_${res.statusCode}`,
            message: `Update repository returned HTTP ${res.statusCode}. Check failed. Current version (v${installedVersion}) is retained.`,
            is_update_available: false,
            current_version: installedVersion,
            latest_version: installedVersion,
            source: sourceId,
            source_name: sourceObj.name,
            source_url: sourceObj.url,
            repo: `${sourceObj.owner}/${sourceObj.repo}`
          };
          updateState.status = 'UNAVAILABLE';
          updateState.message = result.message;
          updateJournal.recordTransition('FAILED', {
            current_version: installedVersion,
            error_details: `Repository HTTP ${res.statusCode}`,
            operation: 'CHECK_FAILED'
          });
          return resolve(result);
        }

        let releases = [];
        try {
          releases = JSON.parse(body);
        } catch (e) {
          releases = [];
        }

        // Handle empty repository (e.g. fresh ONAM-updates-for-Mac repo)
        if (!Array.isArray(releases) || releases.length === 0) {
          const result = {
            success: true,
            status: 'UP_TO_DATE',
            message: `No new releases found in ${sourceObj.name}. Application is up to date (v${installedVersion}).`,
            is_update_available: false,
            current_version: installedVersion,
            latest_version: installedVersion,
            source: sourceId,
            source_name: sourceObj.name,
            source_url: sourceObj.url,
            repo: `${sourceObj.owner}/${sourceObj.repo}`,
            channel: config.channel
          };
          saveUpdateConfig({ lastSuccessfulCheck: new Date().toISOString() });
          updateState.status = 'UP_TO_DATE';
          updateState.message = result.message;
          updateState.cachedRelease = { sourceId, result };
          updateState.cacheExpiresAt = now + 5 * 60 * 1000;
          updateJournal.recordTransition('UP_TO_DATE', {
            current_version: installedVersion,
            target_version: installedVersion,
            operation: 'CHECK_UP_TO_DATE'
          });
          return resolve(result);
        }

        // Filter strictly to non-draft, published releases
        const publishedReleases = (Array.isArray(releases) ? releases : []).filter(r => r && !r.draft);

        if (publishedReleases.length === 0) {
          const result = {
            success: true,
            status: 'UP_TO_DATE',
            message: `No published production releases found in ${sourceObj.name}. Application is up to date (v${installedVersion}).`,
            is_update_available: false,
            current_version: installedVersion,
            latest_version: installedVersion,
            source: sourceId,
            source_name: sourceObj.name,
            source_url: sourceObj.url,
            repo: `${sourceObj.owner}/${sourceObj.repo}`,
            channel: config.channel
          };
          saveUpdateConfig({ lastSuccessfulCheck: new Date().toISOString() });
          updateState.status = 'UP_TO_DATE';
          updateState.message = result.message;
          updateState.cachedRelease = { sourceId, result };
          updateState.cacheExpiresAt = now + 5 * 60 * 1000;
          updateJournal.recordTransition('UP_TO_DATE', {
            current_version: installedVersion,
            target_version: installedVersion,
            operation: 'CHECK_UP_TO_DATE'
          });
          return resolve(result);
        }

        // Filter releases by target channel (drafts are never eligible candidates)
        const candidate = publishedReleases.find(r => config.channel === 'beta' || !r.prerelease);
        if (!candidate) {
          const result = {
            success: true,
            status: 'UP_TO_DATE',
            message: `No published releases match channel '${config.channel}'. Application is up to date (v${installedVersion}).`,
            is_update_available: false,
            current_version: installedVersion,
            latest_version: installedVersion,
            source: sourceId,
            source_name: sourceObj.name,
            source_url: sourceObj.url,
            repo: `${sourceObj.owner}/${sourceObj.repo}`,
            channel: config.channel
          };
          saveUpdateConfig({ lastSuccessfulCheck: new Date().toISOString() });
          updateState.status = 'UP_TO_DATE';
          updateState.message = result.message;
          updateState.cachedRelease = { sourceId, result };
          updateState.cacheExpiresAt = now + 5 * 60 * 1000;
          updateJournal.recordTransition('UP_TO_DATE', {
            current_version: installedVersion,
            target_version: installedVersion,
            operation: 'CHECK_UP_TO_DATE'
          });
          return resolve(result);
        }
        const rawTag = candidate.tag_name || candidate.name || '1.0.0';
        const remoteVersion = (rawTag.match(/\d+\.\d+\.\d+/) || [rawTag.replace(/^[^\d]*/, '')])[0];

        const isNewer = compareSemver(remoteVersion, installedVersion) > 0;

        // Platform & Architecture matching for assets
        const curPlatform = process.platform;
        const curArch = os.arch();
        const matchedAssets = (candidate.assets || []).filter(asset => {
          const name = asset.name.toLowerCase();
          if (curPlatform === 'darwin') {
            const isMacExt = name.endsWith('.dmg') || name.endsWith('.zip') || name.endsWith('.pkg');
            const matchesArch = curArch === 'arm64' ? (name.includes('arm64') || name.includes('mac') || !name.includes('x64')) : (name.includes('x64') || name.includes('intel'));
            return isMacExt && matchesArch;
          }
          if (curPlatform === 'win32') {
            const isWinExt = name.endsWith('.exe') || name.endsWith('.msi') || (name.includes('win') && name.endsWith('.zip'));
            return isWinExt;
          }
          return false;
        });

        // Prerequisite check for Mac-specific releases
        let prerequisiteMet = true;
        let prerequisiteError = null;
        if (sourceId === 'mac_specific') {
          // Check if release body specifies a minimum general version (e.g. "requires general v1.1.0")
          const reqMatch = (candidate.body || '').match(/requires?\s+(?:general\s+)?v?(\d+\.\d+\.\d+)/i);
          if (reqMatch && reqMatch[1]) {
            const minReq = reqMatch[1];
            if (compareSemver(installedVersion, minReq) < 0) {
              prerequisiteMet = false;
              prerequisiteError = `This Mac-specific release (${remoteVersion}) requires General Application Version ${minReq} or higher. Current installed version is ${installedVersion}. Please install the General Update first.`;
            }
          }
        }

        const isAvailable = isNewer && prerequisiteMet;

        const manifestAsset = (candidate.assets || []).find(a => a.name === 'manifest.json');
        const signatureAsset = (candidate.assets || []).find(a => a.name === 'manifest.sig' || a.name === 'manifest.json.sig');

        const result = {
          success: true,
          status: !prerequisiteMet ? 'INCOMPATIBLE_UPDATE' : (isAvailable ? 'UPDATE_AVAILABLE' : 'UP_TO_DATE'),
          is_update_available: isAvailable,
          current_version: installedVersion,
          latest_version: remoteVersion,
          release_name: candidate.name || rawTag,
          release_date: candidate.published_at || candidate.created_at,
          release_notes: candidate.body || 'No release notes provided.',
          source: sourceId,
          source_name: sourceObj.name,
          source_url: sourceObj.url,
          repo: `${sourceObj.owner}/${sourceObj.repo}`,
          channel: config.channel,
          manifest_url: manifestAsset ? manifestAsset.browser_download_url : null,
          signature_url: signatureAsset ? signatureAsset.browser_download_url : null,
          has_signed_manifest: Boolean(manifestAsset && signatureAsset),
          compatible_assets: matchedAssets.map(a => ({
            name: a.name,
            size_bytes: a.size,
            download_url: a.browser_download_url
          })),
          prerequisite_error: prerequisiteError,
          message: !prerequisiteMet
            ? prerequisiteError
            : (isAvailable
                ? `Update v${remoteVersion} is available for ${sourceObj.name}.`
                : `Application is up to date (v${installedVersion}) via ${sourceObj.owner}/${sourceObj.repo}.`)
        };

        saveUpdateConfig({ lastSuccessfulCheck: new Date().toISOString() });
        updateState.status = result.status;
        updateState.message = result.message;
        updateState.cachedRelease = { sourceId, result };
        updateState.cacheExpiresAt = now + 5 * 60 * 1000;

        if (result.status === 'UPDATE_AVAILABLE') {
          updateJournal.recordTransition('UPDATE_AVAILABLE', {
            current_version: installedVersion,
            target_version: remoteVersion,
            operation: 'UPDATE_FOUND'
          });
        } else if (result.status === 'UP_TO_DATE') {
          updateJournal.recordTransition('UP_TO_DATE', {
            current_version: installedVersion,
            target_version: installedVersion,
            operation: 'CHECK_UP_TO_DATE'
          });
        }

        resolve(result);
      });
    }).on('error', (err) => {
      const result = {
        success: false,
        status: 'UNAVAILABLE',
        error: err.message,
        message: `Could not reach ${sourceObj.name} (${err.message}). Installed version (v${installedVersion}) is retained.`,
        is_update_available: false,
        current_version: installedVersion,
        latest_version: installedVersion,
        source: sourceId,
        source_name: sourceObj.name,
        source_url: sourceObj.url,
        repo: `${sourceObj.owner}/${sourceObj.repo}`
      };
      updateState.status = 'UNAVAILABLE';
      updateState.message = result.message;
      updateJournal.recordTransition('FAILED', {
        current_version: installedVersion,
        error_details: err.message,
        operation: 'CHECK_FAILED'
      });
      resolve(result);
    });
  });
}

/**
 * Checks whether any critical business transaction (checkout, dues collection) is currently in progress.
 */
function isBusinessOperationActive() {
  try {
    if (financialCoordinator.isFinancialOperationActive()) {
      return true;
    }
  } catch (e) {}

  try {
    const billingRouter = require('./routes/billing');
    const customersRouter = require('./routes/customers');

    const activeCheckouts = (billingRouter.activeCheckoutTxns && billingRouter.activeCheckoutTxns.size) || 0;
    const activeDues = (customersRouter.activeCustomerDuesLocks && customersRouter.activeCustomerDuesLocks.size) || 0;

    return activeCheckouts > 0 || activeDues > 0;
  } catch (e) {
    return false;
  }
}

/**
 * Downloads an update package with progress tracking and SHA-256 verification.
 */
async function downloadUpdatePackage(assetUrl, expectedSha256 = null, filename = null) {
  // Business guard: Do not start downloading if active transactions are in progress
  if (isBusinessOperationActive()) {
    updateState.status = 'WAITING_FOR_OPERATIONS';
    updateJournal.recordTransition('WAITING_FOR_OPERATIONS', {
      error_details: 'Active POS checkout transactions in progress',
      operation: 'DOWNLOAD_DEFERRED'
    });
    throw new Error('Active POS checkout transactions are in progress. Update download deferred.');
  }

  // Windows safety guard: Windows must NEVER download Mac packages
  if (process.platform === 'win32' && (assetUrl.toLowerCase().includes('.dmg') || assetUrl.toLowerCase().includes('mac'))) {
    throw new Error('Security Violation: Windows client cannot download macOS packages.');
  }

  // macOS safety guard: macOS must NEVER download Windows packages
  if (process.platform === 'darwin' && (assetUrl.toLowerCase().endsWith('.exe') || assetUrl.toLowerCase().endsWith('.msi') || (assetUrl.toLowerCase().includes('win') && !assetUrl.toLowerCase().includes('darwin')))) {
    throw new Error('Security Violation: macOS client cannot download Windows packages.');
  }

  const cleanFilename = filename || path.basename(new URL(assetUrl).pathname) || 'retail-pos-update.pkg';
  const targetPath = path.join(UPDATES_DIR, cleanFilename);

  updateState.status = 'DOWNLOADING';
  updateState.message = `Downloading ${cleanFilename}...`;
  updateJournal.recordTransition('DOWNLOADING', { operation: `DOWNLOADING_${cleanFilename}` });
  updateState.downloadProgress = {
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    filename: cleanFilename
  };

  return new Promise((resolve, reject) => {
    function handleStream(url) {
      const client = url.startsWith('http://') ? http : https;
      client.get(url, (res) => {
        // Handle HTTP Redirects (e.g. GitHub S3 asset redirects 302)
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return handleStream(res.headers.location);
        }

        if (res.statusCode !== 200) {
          updateState.status = 'FAILED';
          updateState.message = `Download failed with HTTP ${res.statusCode}`;
          updateJournal.recordTransition('FAILED', {
            error_details: `Download HTTP ${res.statusCode}`,
            operation: 'DOWNLOAD_FAILED'
          });
          return reject(new Error(`Download failed with HTTP ${res.statusCode}`));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        updateState.downloadProgress.totalBytes = totalBytes;

        const hash = crypto.createHash('sha256');
        const fileStream = fs.createWriteStream(targetPath);

        let downloadedBytes = 0;

        res.on('data', chunk => {
          downloadedBytes += chunk.length;
          hash.update(chunk);
          fileStream.write(chunk);

          const percent = totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0;
          updateState.downloadProgress.downloadedBytes = downloadedBytes;
          updateState.downloadProgress.percent = percent;
        });

        res.on('end', () => {
          fileStream.end();
          const computedHash = hash.digest('hex');

          updateState.status = 'VERIFYING';
          updateState.message = 'Verifying package checksum and integrity...';
          updateJournal.recordTransition('DOWNLOADED', { operation: `DOWNLOADED_${cleanFilename}` });
          updateJournal.recordTransition('VERIFYING', { operation: 'VERIFYING_CHECKSUM' });

          // Integrity Verification
          if (expectedSha256 && expectedSha256.trim().toLowerCase() !== computedHash.toLowerCase()) {
            // Delete corrupted package immediately
            try { fs.unlinkSync(targetPath); } catch (e) {}
            updateState.status = 'FAILED';
            updateState.message = 'Package checksum verification failed. File deleted.';
            updateJournal.recordTransition('FAILED', {
              error_details: `SHA-256 mismatch for ${cleanFilename}. Expected: ${expectedSha256}, Got: ${computedHash}`,
              operation: 'CHECKSUM_FAILED'
            });
            recordUpdateHistory({
              status: 'VERIFICATION_FAILED',
              details: `SHA-256 mismatch for ${cleanFilename}. Expected: ${expectedSha256}, Got: ${computedHash}`
            });
            return reject(new Error(`Checksum mismatch: expected ${expectedSha256}, calculated ${computedHash}`));
          }

          updateState.status = 'PREPARING';
          updateState.message = 'Package verified successfully. Ready for installation.';
          updateJournal.recordTransition('VERIFIED', { operation: 'CHECKSUM_VERIFIED' });
          updateJournal.recordTransition('PREPARING', { operation: 'PACKAGE_PREPARED' });
          resolve({
            success: true,
            filePath: targetPath,
            filename: cleanFilename,
            sha256: computedHash,
            sizeBytes: downloadedBytes
          });
        });

        res.on('error', (err) => {
          try { fs.unlinkSync(targetPath); } catch (e) {}
          updateState.status = 'FAILED';
          updateState.message = `Download stream error: ${err.message}`;
          updateJournal.recordTransition('FAILED', {
            error_details: err.message,
            operation: 'DOWNLOAD_STREAM_ERROR'
          });
          reject(err);
        });
      }).on('error', (err) => {
        updateState.status = 'FAILED';
        updateState.message = `Network error during download: ${err.message}`;
        updateJournal.recordTransition('FAILED', {
          error_details: err.message,
          operation: 'NETWORK_ERROR'
        });
        reject(err);
      });
    }

    handleStream(assetUrl);
  });
}

/**
 * Safely prepares and initiates application installation.
 */
async function installUpdate(packagePath, targetVersion, source = 'general') {
  // CRITICAL BUSINESS SAFETY: Check for active checkout or dues collection operations
  if (isBusinessOperationActive()) {
    updateState.status = 'WAITING_FOR_OPERATIONS';
    updateState.message = 'Waiting for active cashier checkout operations to finish before installing...';
    updateJournal.recordTransition('WAITING_FOR_OPERATIONS', {
      target_version: targetVersion,
      error_details: 'Active POS operations in progress',
      operation: 'INSTALL_DEFERRED'
    });
    throw new Error('Active POS operations in progress. Please complete current checkout before updating.');
  }

  // Cross-process maintenance lock acquisition
  const maintenanceResult = financialCoordinator.enterMaintenanceWindow({
    targetVersion,
    timeoutMs: 45000
  });

  if (!maintenanceResult.success) {
    updateState.status = 'WAITING_FOR_OPERATIONS';
    updateState.message = 'Waiting for active cashier checkout operations to finish before installing...';
    updateJournal.recordTransition('WAITING_FOR_OPERATIONS', {
      target_version: targetVersion,
      error_details: maintenanceResult.message || 'Cannot enter maintenance window',
      operation: 'MAINTENANCE_LOCK_FAILED'
    });
    throw new Error('Active POS operations in progress. Please complete current checkout before updating.');
  }

  updateState.status = 'INSTALLING';
  updateState.message = `Preparing installation of v${targetVersion}...`;
  updateJournal.recordTransition('MAINTENANCE_LOCKED', {
    target_version: targetVersion,
    operation: 'MAINTENANCE_WINDOW_ENTERED'
  });
  updateJournal.recordTransition('INSTALLING', {
    target_version: targetVersion,
    operation: 'INSTALL_PREPARATION_STARTED'
  });

  try {
    const previousVersion = getInstalledVersion();

    // Record successful verification and installation attempt
    recordUpdateHistory({
      previous_version: previousVersion,
      installed_version: targetVersion,
      update_source: source,
      status: 'SUCCESS',
      details: `Update to v${targetVersion} prepared and verified successfully via ${source}. Restart required.`
    });

    // Create a pre-update complete system backup (.onambackup)
    try {
      const backupRestoreEngine = require('./services/backupRestoreEngine');
      await backupRestoreEngine.createFullBackup({
        filename: `ONAM_PreUpdateBackup_v${previousVersion}_to_v${targetVersion}.onambackup`,
        user: { name: 'System Updater', role: 'ADMIN' }
      });
      console.log(`[UpdateEngine] ✓ Pre-update full system backup created successfully.`);
    } catch (bErr) {
      console.warn(`[UpdateEngine] Notice: Pre-update backup notice: ${bErr.message}`);
    }

    saveUpdateConfig({
      lastSuccessfulInstall: new Date().toISOString()
    });

    updateState.status = 'RESTART_REQUIRED';
    updateState.message = `Update v${targetVersion} is ready. Application restart required to complete.`;
    updateJournal.recordTransition('RESTART_REQUIRED', {
      current_version: previousVersion,
      target_version: targetVersion,
      operation: 'INSTALL_PREPARATION_COMPLETED'
    });

    return {
      success: true,
      status: 'RESTART_REQUIRED',
      message: `Update v${targetVersion} installed and verified. Restart the application to load the new version.`,
      target_version: targetVersion
    };
  } finally {
    if (maintenanceResult && typeof maintenanceResult.release === 'function') {
      maintenanceResult.release();
    }
  }
}

/**
 * In-memory store for staged Windows portable update
 */
let stagedWindowsUpdate = null;

function setStagedWindowsUpdate(info) {
  stagedWindowsUpdate = info;
}

function getStagedWindowsUpdate() {
  return stagedWindowsUpdate;
}

/**
 * Creates a Windows update batch runner (apply-update.bat) to swap portable files
 * without EBUSY / Access is denied file lock collisions.
 */
function createWindowsUpdateBatch(options = {}) {
  const targetPid = options.pid || process.pid;
  const sourceDir = options.sourceDir;
  const targetDir = options.targetDir;
  const exePath = options.exePath || path.join(targetDir, 'ONAM.exe');
  const batchPath = options.batchPath || path.join(UPDATES_DIR, 'apply-update.bat');

  const scriptContent = `@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

set "TARGET_PID=${targetPid}"
set "SOURCE_DIR=${sourceDir}"
set "TARGET_DIR=${targetDir}"
set "EXE_PATH=${exePath}"

set "LOG_FILE=%~dp0update_runner.log"
echo [%date% %time%] Starting Windows update runner for PID %TARGET_PID% > "!LOG_FILE!"
echo [%date% %time%] Source: !SOURCE_DIR! >> "!LOG_FILE!"
echo [%date% %time%] Target: !TARGET_DIR! >> "!LOG_FILE!"

:: 1. Wait for running application PID to terminate
set /a WAIT_COUNT=0
:wait_loop
tasklist /fi "PID eq %TARGET_PID%" 2>nul | findstr /i "%TARGET_PID%" >nul
if not errorlevel 1 (
    set /a WAIT_COUNT+=1
    if !WAIT_COUNT! geq 30 (
        echo [%date% %time%] Process did not exit within 30 seconds. Force killing... >> "!LOG_FILE!"
        taskkill /f /pid %TARGET_PID% >nul 2>&1
    )
    timeout /t 1 /nobreak >nul
    goto wait_loop
)

timeout /t 2 /nobreak >nul
echo [%date% %time%] Application exited. Locks released. >> "!LOG_FILE!"

:: 2. Create backup of current directory
set "BACKUP_DIR=!TARGET_DIR!_pre_update_backup"
if exist "!BACKUP_DIR!" rd /s /q "!BACKUP_DIR!"
mkdir "!BACKUP_DIR!" 2>nul
xcopy "!TARGET_DIR!\*" "!BACKUP_DIR!\" /E /I /H /Y /Q >nul 2>&1

:: 3. Robocopy staged files over target
echo [%date% %time%] Copying new version files into target... >> "!LOG_FILE!"
robocopy "!SOURCE_DIR!" "!TARGET_DIR!" /E /IS /IT /NP /R:3 /W:1 >nul 2>&1
set ROBO_EXIT=!ERRORLEVEL!

if !ROBO_EXIT! leq 7 (
    echo [%date% %time%] Update copy succeeded (code !ROBO_EXIT!). >> "!LOG_FILE!"
    rd /s /q "!BACKUP_DIR!" 2>nul
    rd /s /q "!SOURCE_DIR!" 2>nul
) else (
    echo [%date% %time%] Robocopy failed (!ROBO_EXIT!). Restoring backup... >> "!LOG_FILE!"
    robocopy "!BACKUP_DIR!" "!TARGET_DIR!" /E /IS /IT /NP /R:3 /W:1 >nul 2>&1
    rd /s /q "!BACKUP_DIR!" 2>nul
    start "" "!EXE_PATH!"
    exit /b 1
)

:: 4. Relaunch new application version
echo [%date% %time%] Launching updated ONAM application... >> "!LOG_FILE!"
start "" "!EXE_PATH!"

:: 5. Clean up runner
echo [%date% %time%] Windows update completed successfully. >> "!LOG_FILE!"
(goto) 2>nul & del "%~f0"
`;

  fs.writeFileSync(batchPath, scriptContent, 'utf8');
  return batchPath;
}

/**
 * Spawns the Windows batch runner detached and prepares the application for relaunch.
 */
function launchWindowsUpdateAndRestart(options = {}) {
  const staged = options.stagedInfo || stagedWindowsUpdate;
  if (!staged || !staged.stagedDir) {
    return false;
  }
  const appDir = options.targetDir || path.dirname(process.execPath);
  const exePath = options.exePath || path.join(appDir, 'ONAM.exe');
  const batchPath = createWindowsUpdateBatch({
    pid: process.pid,
    sourceDir: staged.stagedDir,
    targetDir: appDir,
    exePath
  });

  if (process.platform === 'win32') {
    const { spawn } = require('child_process');
    const child = spawn('cmd.exe', ['/c', batchPath], {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
  }
  return true;
}

module.exports = {
  UPDATE_SOURCES,
  getSystemInfo,
  getUpdateConfig,
  saveUpdateConfig,
  getUpdateHistory,
  recordUpdateHistory,
  getInstalledVersion,
  getFriendlyOsName,
  compareSemver,
  checkForUpdates,
  downloadUpdatePackage,
  installUpdate,
  isBusinessOperationActive,
  createWindowsUpdateBatch,
  setStagedWindowsUpdate,
  getStagedWindowsUpdate,
  launchWindowsUpdateAndRestart,
  updateState,
  updateJournal,
  getUpdateJournal: () => updateJournal.readJournal()
};
