/**
 * ==============================================================================
 * Retail POS & Inventory - Electron Preload Script
 * File: electron/preload.js
 * ==============================================================================
 * Provides a secure, strictly-scoped context bridge between the native macOS
 * desktop shell and the POS web renderer.
 * 
 * Rules:
 * 1. contextIsolation is TRUE.
 * 2. nodeIntegration is FALSE.
 * 3. Never leak raw ipcRenderer, Node require, file system, or credentials.
 * ==============================================================================
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  platform: process.platform,
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getSystemInfo: () => ipcRenderer.invoke('app:get-system-info'),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  openLogsFolder: () => ipcRenderer.invoke('app:open-logs-folder'),
  restartApp: () => ipcRenderer.invoke('app:restart'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-updates'),
  selectBackupSavePath: (defaultFilename) => ipcRenderer.invoke('backup:select-save-path', defaultFilename),
  selectBackupOpenPath: () => ipcRenderer.invoke('backup:select-open-path')
});

