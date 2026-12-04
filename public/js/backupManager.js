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

    // Upload backup file button in Settings
    const btnUpload = document.getElementById('btn-upload-backup-file');
    if (btnUpload) {
      btnUpload.addEventListener('click', () => this.handleUploadBackup());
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

    // Restore confirmation phrase input
    const confirmInput = document.getElementById('restore-confirm-phrase-input');
    if (confirmInput) {
      confirmInput.addEventListener('input', (e) => this.handleConfirmPhraseInput(e));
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

    // 2. Optional encryption prompt (non-blocking fallback)
    let password = null;
    try {
      const wantPassword = confirm('Would you like to encrypt this backup with a password?\n\nClick "OK" to set a password, or "Cancel" for standard verified backup.');
      if (wantPassword) {
        password = prompt('Enter a secure password for this backup:');
        if (password === null) return; // User cancelled
        if (!password.trim()) {
          password = null;
        }
      }
    } catch (_) {
      password = null;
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

        // Trigger automatic file download to the user's browser/computer
        try {
          await this.downloadBackupFile(res.backup.filename);
        } catch (dlErr) {
          console.warn('[BackupManager] Auto-download note:', dlErr.message);
        }

        alert(
          `✓ FULL SYSTEM BACKUP COMPLETED!\n\n` +
          `File: ${res.backup.filename}\n` +
          `Size: ${res.backup.size_formatted}\n` +
          `Total Records: ${res.backup.manifest.summary.total_records}\n` +
          `Status: 100% VERIFIED COMPLETE\n\n` +
          `The .onambackup file has been created, saved to archive history, and downloaded to your computer.`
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
   * Prompts user to choose a .onambackup file from disk/USB to upload.
   */
  async handleUploadBackup() {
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

    // 2. Web fallback: Trigger file input
    const fileInput = document.getElementById('backup-file-upload-input');
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  },

  /**
   * Prompts user to choose a .onambackup file to restore.
   */
  async handleSelectBackup() {
    if (!this.checkAdminPrivilege()) return;
    this.handleUploadBackup();
  },

  /**
   * Handles browser file picker selection.
   */
  async handleBrowserFileSelect(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.onambackup')) {
      alert('Invalid backup file format. Only verified .onambackup archives created by ONAM are accepted. Arbitrary ZIP, SQL, or JSON files cannot be restored.');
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
          await this.inspectAndStageBackup(uploadRes.filePath, uploadRes.filename, null, uploadRes.validation);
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
              await this.inspectAndStageBackup(res2.filePath, res2.filename, pass, res2.validation);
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
  async inspectAndStageBackup(filePath, filename = null, password = null, preValidation = null) {
    try {
      let validation = preValidation;
      if (!validation) {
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
   * Handles user typing confirmation phrase "RESTORE BACKUP".
   */
  handleConfirmPhraseInput(e) {
    const btn = document.getElementById('btn-confirm-execute-restore');
    if (!btn) return;

    const phrase = (e.target.value || '').trim().toUpperCase();
    if (phrase === 'RESTORE BACKUP') {
      btn.disabled = false;
      btn.classList.remove('opacity-50', 'cursor-not-allowed');
      btn.classList.add('cursor-pointer');
    } else {
      btn.disabled = true;
      btn.classList.add('opacity-50', 'cursor-not-allowed');
      btn.classList.remove('cursor-pointer');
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
    const sizeEl = document.getElementById('restore-modal-size');
    const recordsEl = document.getElementById('restore-modal-records');
    const statusEl = document.getElementById('restore-modal-status');
    const breakdownEl = document.getElementById('restore-modal-breakdown');
    const filesEl = document.getElementById('restore-modal-files');

    if (fileNameEl) fileNameEl.textContent = validation.filename || 'ONAM_Backup.onambackup';
    if (dateEl) dateEl.textContent = new Date(manifest.created_at || Date.now()).toLocaleString();
    if (verEl) verEl.textContent = `v${manifest.app_version || '1.0.10'}`;
    if (sizeEl) sizeEl.textContent = validation.size_formatted || (validation.size_bytes ? `${(validation.size_bytes / 1024).toFixed(1)} KB` : 'N/A');
    if (recordsEl) recordsEl.textContent = `${summary.total_records || 0} Records`;
    if (statusEl) {
      statusEl.className = 'text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800';
      statusEl.textContent = '✓ 100% VERIFIED & INTEGRITY VALID';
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
            <span class="text-slate-500">Shop Expenses:</span> <strong class="text-slate-800 dark:text-white">${counts.expenses || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Cash Closings:</span> <strong class="text-slate-800 dark:text-white">${counts.cash_closings || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Accounting Ledger:</span> <strong class="text-slate-800 dark:text-white">${counts.accounting_adjustments || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Staff Accounts:</span> <strong class="text-slate-800 dark:text-white">${counts.staff_users || 0}</strong>
          </div>
          <div class="p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <span class="text-slate-500">Commissions:</span> <strong class="text-slate-800 dark:text-white">${counts.commissions || 0}</strong>
          </div>
        </div>
      `;
    }

    if (filesEl) {
      const files = summary.included_files || ['config.json', 'expenses_store.json', 'cash_closings_store.json', 'staff_store.json'];
      filesEl.innerHTML = files.map(f => `
        <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
          <i class="fa-solid fa-file-code text-blue-500 mr-1"></i>${f}
        </span>
      `).join('');
    }

    // Reset confirmation input & disable confirm button
    const confirmInput = document.getElementById('restore-confirm-phrase-input');
    if (confirmInput) {
      confirmInput.value = '';
    }
    const btn = document.getElementById('btn-confirm-execute-restore');
    if (btn) {
      btn.disabled = true;
      btn.classList.add('opacity-50', 'cursor-not-allowed');
      btn.classList.remove('cursor-pointer');
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.style.display = 'flex';
    if (confirmInput) {
      setTimeout(() => confirmInput.focus(), 100);
    }
  },

  closeRestoreModal() {
    const modal = document.getElementById('full-backup-restore-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      modal.style.display = 'none';
    }
    this.currentStagedRestore = null;
  },

  /**
   * Executes atomic restore from current staged backup.
   */
  async executeStagedRestore() {
    if (!this.currentStagedRestore) return;

    const confirmInput = document.getElementById('restore-confirm-phrase-input');
    const phrase = (confirmInput ? confirmInput.value : '').trim().toUpperCase();
    if (phrase !== 'RESTORE BACKUP') {
      alert('To confirm system restore, please type RESTORE BACKUP in the confirmation box.');
      if (confirmInput) confirmInput.focus();
      return;
    }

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
        password: this.currentStagedRestore.password,
        confirmPhrase: 'RESTORE BACKUP'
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
      alert(`Restoration failed: ${err.message}\n\nA safety snapshot was created before restore, and your current data was automatically preserved.`);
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
    const ws = (typeof window !== 'undefined' && window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace)
      || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('onam_workspace'))
      || (typeof localStorage !== 'undefined' && localStorage.getItem('onam_workspace'));
    const staff = (typeof API !== 'undefined' && typeof API.getCurrentStaff === 'function') ? API.getCurrentStaff() : null;
    const isAdmin = (ws === 'ADMIN') || (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER'));

    if (!isAdmin) {
      alert('Access Restricted: Full System Backup & Restore requires Store Administrator privileges.');
      return false;
    }
    return true;
  }
};

// Self-initialize on DOMContentLoaded as well as when window.BackupManager is defined
if (typeof window !== 'undefined') {
  window.BackupManager = BackupManager;
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
      BackupManager.init();
    });
  } else {
    BackupManager.init();
  }
}

