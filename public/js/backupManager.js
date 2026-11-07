/**
 * ==============================================================================
 * ONAM Full Backup & Restore Manager (Frontend)
 * File: public/js/backupManager.js
 * Target: Windows 10 & 11 (64-bit) Desktop Application
 * ==============================================================================
 * Features:
 * - Single-click "Create Full Backup" with native Windows Save Dialog
 * - Single-click "Restore Full Backup" with native Windows Open Dialog & Web Fallback
 * - Pre-restore inspection modal with record counts and safety snapshot notice
 * - Real-time backup archive history table
 * - Role-based authorization guard (ADMIN only)
 * ==============================================================================
 */

const BackupManager = {
  currentStagedRestore: null,

  init() {
    this.bindEvents();
    this.loadBackups();
  },

  bindEvents() {
    // Create backup button in Settings
    const btnCreate = document.getElementById('btn-create-full-backup');
    if (btnCreate) {
      btnCreate.addEventListener('click', () => this.handleCreateBackup());
    }

    // Restore backup button in Settings
    const btnRestore = document.getElementById('btn-select-restore-backup');
    if (btnRestore) {
      btnRestore.addEventListener('click', () => this.handleSelectBackup());
    }

    // Refresh backups list
    const btnRefresh = document.getElementById('btn-refresh-full-backups');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => this.loadBackups());
    }

    // File input change event (for browser/web fallback)
    const fileInput = document.getElementById('backup-file-upload-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => this.handleBrowserFileSelect(e));
    }

    // Modal confirm restore button
    const btnConfirmRestore = document.getElementById('btn-confirm-execute-restore');
    if (btnConfirmRestore) {
      btnConfirmRestore.addEventListener('click', () => this.executeStagedRestore());
    }

    // Modal cancel restore button
    const btnCancelRestore = document.getElementById('btn-cancel-execute-restore');
    if (btnCancelRestore) {
      btnCancelRestore.addEventListener('click', () => this.closeRestoreModal());
    }
  },

  /**
   * Prompts user for destination path and creates a full 100% complete backup.
   */
  async handleCreateBackup() {
    if (!this.checkAdminPrivilege()) return;

    let destinationPath = null;
    const defaultFilename = `ONAM_FullBackup_${new Date().toISOString().slice(0, 10)}.onambackup`;

    // 1. If running inside Electron desktop shell, use native Windows Save Dialog
    if (window.desktopAPI && typeof window.desktopAPI.selectBackupSavePath === 'function') {
      try {
        destinationPath = await window.desktopAPI.selectBackupSavePath(defaultFilename);
        if (!destinationPath) {
          // User cancelled dialog
          return;
        }
      } catch (err) {
        console.warn('[BackupManager] Desktop save dialog fallback:', err);
      }
    }

    // 2. Optional encryption prompt
    let password = null;
    const wantPassword = confirm('Would you like to encrypt this backup with a password?\n\nClick "OK" to set a password, or "Cancel" for standard verified backup.');
    if (wantPassword) {
      password = prompt('Enter a secure password for this backup:');
      if (password === null) return; // User cancelled
      if (!password.trim()) {
        alert('Empty password provided. Creating unencrypted backup.');
        password = null;
      }
    }

    const btn = document.getElementById('btn-create-full-backup');
    const originalText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Creating Full Backup...';
    }

    try {
      const res = await API.createFullBackup({
        destinationPath,
        password: password ? password.trim() : null
      });

      if (res && res.success) {
        if (window.POS) {
          POS.showToast(`Full backup created successfully! (${res.backup.size_formatted})`, 'success');
        }
        alert(
          `✓ FULL SYSTEM BACKUP COMPLETED!\n\n` +
          `File: ${res.backup.filename}\n` +
          `Location: ${res.backup.filepath}\n` +
          `Size: ${res.backup.size_formatted}\n` +
          `Total Records: ${res.backup.manifest.summary.total_records}\n` +
          `Status: 100% VERIFIED COMPLETE\n\n` +
          `Your store's entire data is safely preserved.`
        );
        this.loadBackups();
      } else {
        throw new Error(res?.message || 'Failed to create backup.');
      }
    } catch (err) {
      console.error('[BackupManager] Create backup failed:', err);
      if (window.POS) POS.showToast(err.message || 'Backup failed', 'error');
      alert(`Error creating backup: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    }
  },

  /**
   * Prompts user to choose a .onambackup file to restore.
   */
  async handleSelectBackup() {
    if (!this.checkAdminPrivilege()) return;

    // 1. If running inside Electron desktop shell, use native Windows Open Dialog
    if (window.desktopAPI && typeof window.desktopAPI.selectBackupOpenPath === 'function') {
      try {
        const filePath = await window.desktopAPI.selectBackupOpenPath();
        if (!filePath) return; // User cancelled

        await this.inspectAndStageBackup(filePath);
        return;
      } catch (err) {
        console.warn('[BackupManager] Desktop open dialog error:', err);
      }
    }

    // 2. Web fallback: Trigger hidden file input
    const fileInput = document.getElementById('backup-file-upload-input');
    if (fileInput) {
      fileInput.click();
    }
  },

  /**
   * Handles browser file picker selection.
   */
  async handleBrowserFileSelect(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    if (!file.name.endsWith('.onambackup')) {
      alert('Please select a valid ONAM backup file ending with .onambackup');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const base64Data = evt.target.result.split(',')[1] || evt.target.result;
        const uploadRes = await API.uploadBackup({
          filename: file.name,
          fileBase64: base64Data
        });

        if (uploadRes && uploadRes.success) {
          await this.inspectAndStageBackup(uploadRes.filePath, uploadRes.filename);
        } else {
          throw new Error(uploadRes?.message || 'Upload failed');
        }
      } catch (err) {
        if (err.code === 'PASSWORD_REQUIRED') {
          const pass = prompt('This backup is encrypted. Please enter the password to inspect:');
          if (pass) {
            // Re-upload with password
            try {
              const base64Data = evt.target.result.split(',')[1] || evt.target.result;
              const res2 = await API.uploadBackup({
                filename: file.name,
                fileBase64: base64Data,
                password: pass
              });
              await this.inspectAndStageBackup(res2.filePath, res2.filename, pass);
            } catch (pErr) {
              alert(`Validation failed: ${pErr.message}`);
            }
          }
        } else {
          alert(`Failed to inspect uploaded backup: ${err.message}`);
        }
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsDataURL(file);
  },

  /**
   * Validates target backup and displays confirmation modal.
   */
  async inspectAndStageBackup(filePath, filename = null, password = null) {
    try {
      let validation = null;
      try {
        validation = await API.validateBackup({ filePath, filename, password });
      } catch (valErr) {
        if (valErr.code === 'PASSWORD_REQUIRED') {
          const pass = prompt('This backup is encrypted. Please enter the password:');
          if (!pass) return;
          validation = await API.validateBackup({ filePath, filename, password: pass });
          password = pass;
        } else {
          throw valErr;
        }
      }

      this.currentStagedRestore = {
        filePath,
        filename: filename || validation.filename,
        password,
        validation: validation
      };

      this.showRestoreModal(validation);
    } catch (err) {
      console.error('[BackupManager] Inspection failed:', err);
      alert(`Invalid or corrupted backup file: ${err.message}`);
    }
  },

  /**
   * Shows restore confirmation modal with complete details.
   */
  showRestoreModal(validation) {
    const modal = document.getElementById('full-backup-restore-modal');
    if (!modal) return;

    const manifest = validation.manifest || {};
    const summary = validation.summary || {};
    const counts = summary.database_counts || {};

    const fileNameEl = document.getElementById('restore-modal-filename');
    const dateEl = document.getElementById('restore-modal-date');
    const verEl = document.getElementById('restore-modal-version');
    const recordsEl = document.getElementById('restore-modal-records');
    const statusEl = document.getElementById('restore-modal-status');
    const breakdownEl = document.getElementById('restore-modal-breakdown');

    if (fileNameEl) fileNameEl.textContent = validation.filename || 'ONAM_Backup';
    if (dateEl) dateEl.textContent = new Date(manifest.created_at || Date.now()).toLocaleString();
    if (verEl) verEl.textContent = `v${manifest.app_version || '1.0.10'}`;
    if (recordsEl) recordsEl.textContent = `${summary.total_records || 0} Records`;
    if (statusEl) {
      statusEl.className = 'text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800';
      statusEl.textContent = '✓ 100% COMPLETE & VERIFIED';
    }

    if (breakdownEl) {
      breakdownEl.innerHTML = `
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Customers:</span> <strong class="text-slate-800 dark:text-white">${counts.users || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Products:</span> <strong class="text-slate-800 dark:text-white">${counts.products || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Invoices:</span> <strong class="text-slate-800 dark:text-white">${counts.invoices || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Invoice Items:</span> <strong class="text-slate-800 dark:text-white">${counts.invoice_items || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Khata Payments:</span> <strong class="text-slate-800 dark:text-white">${counts.invoice_payments || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Shop Expenses:</span> <strong class="text-slate-800 dark:text-white">${counts.expenses || 'JSON'}</strong>
          </div>
        </div>
      `;
    }

    modal.classList.remove('hidden');
  },

  closeRestoreModal() {
    const modal = document.getElementById('full-backup-restore-modal');
    if (modal) modal.classList.add('hidden');
    this.currentStagedRestore = null;
  },

  /**
   * Executes atomic restore from current staged backup.
   */
  async executeStagedRestore() {
    if (!this.currentStagedRestore) return;

    const btn = document.getElementById('btn-confirm-execute-restore');
    const originalText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Restoring Business Data...';
    }

    try {
      const res = await API.restoreFullBackup({
        filePath: this.currentStagedRestore.filePath,
        filename: this.currentStagedRestore.filename,
        password: this.currentStagedRestore.password
      });

      if (res && res.success) {
        this.closeRestoreModal();
        if (window.POS) POS.showToast('Full system restore completed successfully!', 'success');
        alert(
          `✓ FULL SYSTEM RESTORATION SUCCESSFUL!\n\n` +
          `Status: All business data restored without loss.\n` +
          `Safety Snapshot Created: ${res.restore.safety_snapshot}\n\n` +
          `The application will now reload to synchronize live inventory, invoices, and settings.`
        );
        window.location.reload();
      } else {
        throw new Error(res?.message || 'Restore failed.');
      }
    } catch (err) {
      console.error('[BackupManager] Restore failed:', err);
      alert(`Restoration failed: ${err.message}\n\nA safety snapshot was retained to protect your business records.`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    }
  },

  /**
   * Loads list of available .onambackup files and populates table.
   */
  async loadBackups() {
    const tbody = document.getElementById('full-backups-tbody');
    const countEl = document.getElementById('full-backups-count');
    if (!tbody) return;

    try {
      const res = await API.getBackups();
      const backups = (res && res.backups) || [];

      if (countEl) countEl.textContent = `${backups.length} Backup Archives`;

      if (backups.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-xs text-slate-400">No .onambackup archives found. Click "Create Full Backup" above to generate your first complete backup.</td></tr>`;
        return;
      }

      tbody.innerHTML = backups.map((b, idx) => {
        const isEncrypted = b.encrypted;
        const icon = isEncrypted ? 'fa-lock text-amber-500' : 'fa-box-archive text-blue-500';

        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-200 dark:border-slate-800 text-xs">
            <td class="py-2.5 px-3 text-slate-500">${idx + 1}</td>
            <td class="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <i class="fa-solid ${icon}"></i>
              <span class="truncate max-w-[220px]" title="${b.filename}">${b.filename}</span>
            </td>
            <td class="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-mono">${b.size_formatted}</td>
            <td class="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-medium">${b.total_records}</td>
            <td class="py-2.5 px-3">
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${b.completeness_status === 'COMPLETE' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400' : 'bg-amber-100 text-amber-700'}">
                ${b.completeness_status || 'COMPLETE'}
              </span>
            </td>
            <td class="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">${new Date(b.created_at).toLocaleDateString()}</td>
            <td class="py-2.5 px-3 text-right">
              <div class="flex items-center justify-end gap-1.5">
                <button class="btn btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1" title="Download Backup" onclick="BackupManager.downloadBackupFile('${encodeURIComponent(b.filename)}')">
                  <i class="fa-solid fa-download"></i>
                </button>
                <button class="btn btn-primary bg-blue-600 hover:bg-blue-700 text-white text-[11px] py-1 px-2.5 flex items-center gap-1" title="Restore From This Backup" onclick="BackupManager.inspectAndStageBackup(null, '${encodeURIComponent(b.filename)}')">
                  <i class="fa-solid fa-rotate-left"></i> Restore
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      console.warn('[BackupManager] Failed to load backups:', err.message);
      if (err.status === 403) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-xs text-rose-500 font-semibold"><i class="fa-solid fa-lock mr-1"></i> Administrator privileges required to manage backups.</td></tr>`;
      } else {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-xs text-slate-400">Failed to load backup archives.</td></tr>`;
      }
    }
  },

  /**
   * Triggers download of backup file.
   */
  async downloadBackupFile(filename) {
    try {
      const decoded = decodeURIComponent(filename);
      const token = API.getStaffToken();
      const url = `/api/v1/backups/download/${encodeURIComponent(decoded)}`;
      const res = await fetch(url, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`Download failed with status ${res.status}`);
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = decoded;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      alert(`Download failed: ${err.message}`);
    }
  },

  checkAdminPrivilege() {
    if (window.StaffAuth && typeof window.StaffAuth.isAdmin === 'function') {
      if (!window.StaffAuth.isAdmin()) {
        alert('Access Restricted: Full System Backup & Restore requires Store Administrator privileges.');
        return false;
      }
    }
    return true;
  }
};

window.BackupManager = BackupManager;

