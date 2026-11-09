/**
 * ==============================================================================
 * Retail POS & Inventory - Electron Main Process
 * File: electron/main.js
 * ==============================================================================
 * Native macOS Desktop Shell & Lifecycle Supervisor.
 * 
 * Responsibilities:
 * 1. Single-instance locking (prevents duplicate instances & port conflicts).
 * 2. Seamless data path isolation & backward-compatible data directory resolution.
 * 3. Supervised backend lifecycle with automated crash recovery & release rollback.
 * 4. Native macOS application menus (About, Edit, View, Window, Help).
 * 5. Secure context isolation, validated preload API, and strict navigation policies.
 * 6. Graceful child process cleanup (never kills unrelated user processes).
 * ==============================================================================
 */

const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { fork, spawn } = require('child_process');
const http = require('http');

// Set application identity
app.name = 'ONAM';

// ==============================================================================
// 1. Single Instance Lock
// ==============================================================================
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.warn('[Electron Main] Another instance of ONAM is already running. Quitting duplicate.');
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let serverProcess = null;
const PORT = process.env.PORT || 3000;
const SERVER_HOST = '127.0.0.1';
const SERVER_URL = process.env.SERVER_URL || `http://${SERVER_HOST}:${PORT}`;

// ==============================================================================
// 2. Persistent Data Directory Resolution
// ==============================================================================
function resolvePersistentDataDir() {
  let appDataDir = '';
  try {
    appDataDir = app.getPath('appData');
  } catch (_) {
    appDataDir = process.platform === 'darwin'
      ? path.join(process.env.HOME || '', 'Library', 'Application Support')
      : (process.env.APPDATA || path.join(process.env.HOME || '', '.config'));
  }
  const onamUserDataDir = path.join(appDataDir, 'ONAM');
  const preferredUserDataDir = path.join(appDataDir, 'Retail POS & Inventory');
  const legacyUserDataDir = path.join(appDataDir, 'retail-pos-inventory-system');

  // Seamless backward-compatible migration:
  // 1. If ONAM exists, use it.
  // 2. If existing Retail POS & Inventory directory exists, use it so existing business data is 100% retained.
  // 3. If legacy retail-pos-inventory-system exists, use it.
  // 4. Default to ONAM for fresh installations.
  let targetDir = onamUserDataDir;
  if (!fs.existsSync(onamUserDataDir)) {
    if (fs.existsSync(preferredUserDataDir)) {
      targetDir = preferredUserDataDir;
    } else if (fs.existsSync(legacyUserDataDir)) {
      targetDir = legacyUserDataDir;
    }
  }

  if (!fs.existsSync(targetDir)) {
    try {
      fs.mkdirSync(targetDir, { recursive: true });
    } catch (_) {}
  }

  // Ensure app userData matches resolved directory
  try {
    app.setPath('userData', targetDir);
  } catch (_) {}

  process.env.RETAIL_POS_DATA_DIR = targetDir;
  return targetDir;
}

const persistentDataDir = resolvePersistentDataDir();

// ==============================================================================
// 3. Child Process Management (Scoped strictly to application's own child)
// ==============================================================================
function killBackgroundProcesses() {
  try {
    if (serverProcess) {
      const procToKill = serverProcess;
      serverProcess = null;
      try {
        procToKill.kill('SIGTERM');
      } catch (_) {}
      setTimeout(() => {
        try {
          if (procToKill.exitCode === null) {
            procToKill.kill('SIGKILL');
          }
        } catch (_) {}
      }, 1500);
    }
  } catch (e) {
    console.error('Error during backend process termination:', e);
  }
}

// ==============================================================================
// 4. Server Health Check & Startup Verification
// ==============================================================================
function isServerListening(url, timeout = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const req = http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (!settled) {
          settled = true;
          try {
            const data = JSON.parse(body);
            resolve(res.statusCode === 200 && data && data.status === 'ok');
          } catch (_) {
            resolve(res.statusCode === 200);
          }
        }
      });
    });
    req.on('error', () => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
    req.setTimeout(timeout, () => {
      req.destroy();
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
  });
}

async function ensureBackendServer() {
  const listening = await isServerListening(`${SERVER_URL}/api/health`, 1500);
  if (listening) {
    console.log('[Electron Main] Existing backend detected and responding at', SERVER_URL);
    return;
  }

  const userDataDir = persistentDataDir;

  try {
    const dataPath = require('../server/dataPath');
    dataPath.initDataDirectories();

    const supervisorEngine = require('../server/supervisor/supervisorEngine');
    await supervisorEngine.handleStartupCrashRecovery();
  } catch (e) {
    console.warn('[Electron Main] Notice during startup supervisor recovery:', e.message);
  }

  let serverPath = app.isPackaged
    ? path.join(app.getAppPath(), 'server.js')
    : path.join(__dirname, '..', 'server.js');

  let serverCwd = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '..');

  let isNode = true;
  let serverCmd = process.execPath;
  let serverArgs = [];

  try {
    const runtimeContract = require('../server/supervisor/runtimeContract');
    const activeRuntimeDir = runtimeContract.getActiveRuntimeDirectory();
    try {
      const resolved = runtimeContract.resolveRuntimeCommand(activeRuntimeDir);
      serverCwd = activeRuntimeDir;
      isNode = resolved.isNode;
      serverCmd = resolved.command;
      serverArgs = resolved.args || [];
      if (isNode && serverArgs.length > 0) {
        serverPath = serverArgs[0];
      }
      console.log(`[Electron Main] Active versioned runtime command resolved: ${serverCmd} ${serverArgs.join(' ')} (cwd: ${serverCwd})`);
    } catch (resolveErr) {
      const candidatePath = path.join(activeRuntimeDir, 'server.js');
      if (fs.existsSync(candidatePath)) {
        serverPath = candidatePath;
        serverCwd = activeRuntimeDir;
        console.log(`[Electron Main] Active versioned runtime resolved via fallback: ${activeRuntimeDir}`);
      }
    }
  } catch (e) {}

  // Ensure serverCwd is a valid physical directory on disk, never an .asar archive
  if (serverCwd.endsWith('.asar') || serverCwd.includes('.asar' + path.sep)) {
    serverCwd = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  }

  // Known placeholders in template/example environments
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
  const hasAnyPlaceholder = (str) => {
    if (!str || typeof str !== 'string') return false;
    return KNOWN_PLACEHOLDERS.some((ph) => str.includes(ph));
  };

  // Initialize persistent .env from template if missing or placeholder
  let resolvedBaseEnv = null;
  try {
    const targetEnv = path.join(userDataDir, '.env');
    const rootEnv = app.isPackaged
      ? (fs.existsSync(path.join(process.resourcesPath, '.env')) ? path.join(process.resourcesPath, '.env') : path.join(process.resourcesPath, '.env.example'))
      : (fs.existsSync(path.join(__dirname, '..', '.env')) ? path.join(__dirname, '..', '.env') : path.join(__dirname, '..', '.env.example'));

    resolvedBaseEnv = rootEnv;

    if (!fs.existsSync(targetEnv)) {
      if (fs.existsSync(rootEnv)) {
        fs.copyFileSync(rootEnv, targetEnv);
      }
    } else {
      // If targetEnv has placeholder strings and rootEnv is available with real credentials, heal it
      const targetContent = fs.readFileSync(targetEnv, 'utf8');
      if (hasAnyPlaceholder(targetContent) && fs.existsSync(rootEnv)) {
        const rootContent = fs.readFileSync(rootEnv, 'utf8');
        if (!hasAnyPlaceholder(rootContent)) {
          fs.copyFileSync(rootEnv, targetEnv);
          console.log('[Electron Main] Successfully upgraded targetEnv with valid environment credentials.');
        }
      }
    }
  } catch (e) {}

  const spawnEnv = {
    ...process.env,
    PORT: String(PORT),
    HOST: SERVER_HOST,
    NODE_ENV: process.env.NODE_ENV || 'development',
    RETAIL_POS_DATA_DIR: userDataDir,
    RETAIL_POS_BASE_ENV: resolvedBaseEnv || '',
    ELECTRON_RUN_AS_NODE: '1'
  };

  const logsDir = path.join(userDataDir, 'logs');
  if (!fs.existsSync(logsDir)) {
    try { fs.mkdirSync(logsDir, { recursive: true }); } catch (_) {}
  }
  const serverLogStream = fs.createWriteStream(path.join(logsDir, 'server.log'), { flags: 'a' });

  const execCmd = isNode ? process.execPath : serverCmd;
  const execArgs = isNode ? [serverPath] : serverArgs;

  serverProcess = spawn(execCmd, execArgs, {
    cwd: serverCwd,
    env: spawnEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

  if (serverProcess.stdout) {
    serverProcess.stdout.pipe(serverLogStream);
    serverProcess.stdout.pipe(process.stdout);
  }
  if (serverProcess.stderr) {
    serverProcess.stderr.pipe(serverLogStream);
    serverProcess.stderr.pipe(process.stderr);
  }

  serverProcess.on('error', (err) => {
    console.error('Failed to start internal server process:', err);
    try {
      serverLogStream.write(`[CRITICAL] Server spawn error: ${err.message}\n${err.stack || ''}\n`);
    } catch (_) {}
  });

  serverProcess.on('exit', async (code, signal) => {
    console.log(`Server process exited with code ${code} / signal ${signal}`);
    if (code === 42) {
      console.log('[Electron Main] Controlled restart requested by backend (code 42). Restarting runtime...');
      serverProcess = null;
      try {
        await ensureBackendServer();
        if (mainWindow) {
          await waitForServer(SERVER_URL, 30000);
          mainWindow.loadURL(SERVER_URL);
          console.log('[Electron Main] Successfully reloaded POS window on restarted runtime.');
        }
      } catch (restartErr) {
        console.error('[Electron Main] Error restarting backend after code 42:', restartErr);
      }
    }
  });
}

function waitForServer(url, timeout = 30000) {
  const start = Date.now();
  const healthUrl = `${url.replace(/\/+$/, '')}/api/health`;

  return new Promise((resolve, reject) => {
    let done = false;

    function check() {
      if (done) return;

      if (serverProcess && serverProcess.exitCode !== null) {
        done = true;
        return reject(new Error(`Backend server process exited prematurely with code ${serverProcess.exitCode}`));
      }

      if (Date.now() - start > timeout) {
        done = true;
        return reject(new Error(`Backend server did not respond to health check within ${timeout}ms`));
      }

      let settled = false;
      const req = http.get(healthUrl, (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          if (!settled) {
            settled = true;
            if (res.statusCode < 500) {
              try {
                const parsed = JSON.parse(raw);
                console.log(`[Electron Main] Backend healthy. Version: ${parsed.version || 'v1.0.0'}, Status: ${parsed.status || 'OK'}`);
              } catch (_) {}
              done = true;
              return resolve();
            }
            setTimeout(check, 500);
          }
        });
      });

      req.on('error', () => {
        if (!settled) {
          settled = true;
          setTimeout(check, 500);
        }
      });

      req.setTimeout(2000, () => {
        req.destroy();
        if (!settled) {
          settled = true;
          setTimeout(check, 500);
        }
      });
    }

    check();
  });
}

// ==============================================================================
// 5. Native macOS Application Menus
// ==============================================================================
function createApplicationMenu() {
  const isMac = process.platform === 'darwin';

  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        {
          label: `About ${app.name}`,
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: `About ${app.name}`,
              message: `${app.name}`,
              detail: `Version: ${app.getVersion()}\nArchitecture: ${process.arch} (Apple Silicon)\nEnvironment: ${app.isPackaged ? 'Packaged Production' : 'Development'}\nData Directory: ${persistentDataDir}\n\nOffline-First POS & Inventory Management System\nCopyright © 2026 Onam Retail Systems`,
              buttons: ['OK']
            });
          }
        },
        {
          label: 'Check for Updates...',
          click: async () => {
            try {
              if (mainWindow) {
                mainWindow.webContents.executeJavaScript('if (window.UpdatesModal) window.UpdatesModal.openModal();');
              }
            } catch (_) {}
          }
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [
          { type: 'separator' },
          { role: 'toggleDevTools' }
        ])
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'window' }
        ] : [
          { role: 'close' }
        ])
      ]
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Open Data Directory in Finder',
          click: async () => {
            await shell.openPath(persistentDataDir);
          }
        },
        {
          label: 'Open Server Logs in Finder',
          click: async () => {
            const logsPath = path.join(persistentDataDir, 'logs');
            await shell.openPath(fs.existsSync(logsPath) ? logsPath : persistentDataDir);
          }
        },
        { type: 'separator' },
        {
          label: 'Online Documentation',
          click: async () => {
            await shell.openExternal('https://supabase.com');
          }
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ==============================================================================
// 6. Native Window Construction
// ==============================================================================
async function createWindow() {
  console.log('[Electron Main] Creating BrowserWindow...');
  
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#0f172a',
    title: 'ONAM',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  let windowShown = false;
  const showWindowSafely = () => {
    if (!windowShown && mainWindow && !mainWindow.isDestroyed()) {
      windowShown = true;
      mainWindow.show();
      mainWindow.focus();
    }
  };

  // Smooth appearance once content is ready, with fallback timeout to guarantee window visibility
  mainWindow.once('ready-to-show', showWindowSafely);
  setTimeout(showWindowSafely, 1500);

  // Security: Deny arbitrary external window spawning
  mainWindow.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' };
  });

  // Security: Block renderer navigation away from approved local SERVER_URL origin
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const targetOrigin = new URL(navigationUrl).origin;
      const allowedOrigin = new URL(SERVER_URL).origin;
      if (targetOrigin !== allowedOrigin) {
        event.preventDefault();
        console.warn(`[Electron Security] Blocked untrusted navigation to ${navigationUrl}`);
      }
    } catch (e) {
      event.preventDefault();
    }
  });

  try {
    console.log('[Electron Main] Waiting for backend server at', SERVER_URL);
    await waitForServer(SERVER_URL, 30000);
    console.log('[Electron Main] Server reachable. Loading URL in window:', SERVER_URL);
    await mainWindow.loadURL(SERVER_URL);
    console.log('[Electron Main] Window URL loaded successfully.');
    showWindowSafely();
  } catch (err) {
    console.error('Error loading POS interface:', err);
    showWindowSafely();

    // If an activated versioned runtime fails to respond, attempt automated rollback to previous runtime
    try {
      const runtimeContract = require('../server/supervisor/runtimeContract');
      const activeDir = runtimeContract.getActiveRuntimeDirectory();
      const baseDir = app.isPackaged ? app.getAppPath() : path.join(__dirname, '..');

      if (path.resolve(activeDir) !== path.resolve(baseDir)) {
        const supervisorEngine = require('../server/supervisor/supervisorEngine');
        const rollbackRes = await supervisorEngine.rollbackToPreviousRuntime();
        console.warn(`[Electron Main] Health check failed for versioned runtime. Emergency rollback executed to v${rollbackRes.rolledBackTo}. Restarting server...`);
        killBackgroundProcesses();
        await ensureBackendServer();
        await waitForServer(SERVER_URL, 20000);
        await mainWindow.loadURL(SERVER_URL);
        console.log('[Electron Main] Successfully recovered POS window on rolled back runtime.');
        showWindowSafely();
        return;
      }
    } catch (rbErr) {
      console.error('[Electron Main] Automated rollback attempt failed:', rbErr.message);
    }

    // Load dedicated graceful error screen
    try {
      showWindowSafely();
      const errorPage = path.join(__dirname, 'error.html');
      await mainWindow.loadFile(errorPage, {
        query: { msg: encodeURIComponent(err.message || 'Backend connection timeout') }
      });
      showWindowSafely();
    } catch (loadErr) {
      showWindowSafely();
      dialog.showErrorBox(
        'Connection Error',
        `Could not connect to the local POS backend server (${err.message}). Please restart the application.`
      );
    }
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ==============================================================================
// 7. IPC Handlers
// ==============================================================================
ipcMain.handle('app:get-version', () => app.getVersion());
ipcMain.handle('app:get-system-info', () => ({
  platform: process.platform,
  arch: process.arch,
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  userDataDir: persistentDataDir
}));

ipcMain.handle('app:open-data-folder', async () => {
  await shell.openPath(persistentDataDir);
  return true;
});

ipcMain.handle('app:open-logs-folder', async () => {
  const logsPath = path.join(persistentDataDir, 'logs');
  await shell.openPath(fs.existsSync(logsPath) ? logsPath : persistentDataDir);
  return true;
});

ipcMain.handle('app:restart', () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('app:check-updates', async () => {
  try {
    const updateEngine = require('../server/updateEngine');
    return await updateEngine.checkForUpdates();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// Native File Dialogs for Full Backup & Restore
ipcMain.handle('backup:select-save-path', async (event, defaultFilename) => {
  if (!mainWindow) return null;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save ONAM Full Backup',
    defaultPath: defaultFilename || 'ONAM_FullBackup.onambackup',
    filters: [
      { name: 'ONAM Full Backup (*.onambackup)', extensions: ['onambackup'] },
      { name: 'All Files (*.*)', extensions: ['*'] }
    ]
  });
  if (result.canceled) return null;
  return result.filePath;
});

ipcMain.handle('backup:select-open-path', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select ONAM Full Backup File to Restore',
    properties: ['openFile'],
    filters: [
      { name: 'ONAM Full Backup (*.onambackup)', extensions: ['onambackup'] },
      { name: 'All Files (*.*)', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// ==============================================================================
// 8. Application Lifecycle Hooks
// ==============================================================================
app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  console.log('[Electron Main] app.whenReady fired');
  createApplicationMenu();
  const windowPromise = createWindow();
  const serverPromise = ensureBackendServer();
  await Promise.all([windowPromise, serverPromise]);

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await Promise.all([createWindow(), ensureBackendServer()]);
    }
  });
}).catch((fatalErr) => {
  console.error('[Electron Main] Fatal error during app.whenReady:', fatalErr);
  dialog.showErrorBox(
    'ONAM Startup Error',
    `A fatal error occurred during startup:\n\n${fatalErr.message || fatalErr}\n\nPlease check server logs in ${persistentDataDir}`
  );
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    killBackgroundProcesses();
    app.quit();
  }
});

app.on('before-quit', () => {
  killBackgroundProcesses();
});

app.on('will-quit', () => {
  killBackgroundProcesses();
});

process.on('SIGINT', () => {
  killBackgroundProcesses();
  process.exit(0);
});

process.on('SIGTERM', () => {
  killBackgroundProcesses();
  process.exit(0);
});
