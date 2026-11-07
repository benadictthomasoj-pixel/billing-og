/**
 * Retail POS - Complete Software Update & System Information Manager
 */
const UpdateManager = {
  systemInfo: null,
  latestRelease: null,
  isChecking: false,
  isDownloading: false,

  init() {
    this.bindEvents();
    this.loadSystemInfo();
    this.loadHistory();
  },

  bindEvents() {
    const sourceSelect = document.getElementById('update-source-select');
    if (sourceSelect) {
      sourceSelect.addEventListener('change', (e) => {
        this.setUpdateSource(e.target.value);
      });
    }

    const channelSelect = document.getElementById('update-channel-select');
    if (channelSelect) {
      channelSelect.addEventListener('change', (e) => {
        this.setUpdateChannel(e.target.value);
      });
    }
  },

  async loadSystemInfo() {
    try {
      const data = await API.request('/api/v1/updates/system-info');
      this.systemInfo = data;
      this.renderSystemInfo(data);
    } catch (err) {
      console.warn('System info load error:', err.message);
    }
  },

  renderSystemInfo(data) {
    const app = data.application || {};
    const comp = data.computer || {};
    const conn = data.connectivity || {};

    // Application Info
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val || 'N/A';
    };

    setTxt('sys-app-name', app.name);
    setTxt('sys-installed-version', `v${app.installed_version}`);
    setTxt('sys-build-id', app.build_id);
    setTxt('sys-channel', app.channel?.toUpperCase());

    const compPlatform = comp.platform || (navigator.userAgent.includes('Windows') ? 'win32' : (navigator.userAgent.includes('Mac') ? 'darwin' : 'unknown'));
    const isWinClient = compPlatform === 'win32';
    const isMacClient = compPlatform === 'darwin';

    // Populate both update channels (Mac Updates and Windows Updates)
    const sourceSelect = document.getElementById('update-source-select');
    const defaultSource = isWinClient ? 'windows_specific' : (isMacClient ? 'mac_specific' : 'windows_specific');
    const activeSource = (app.selected_source === 'windows_specific' || app.selected_source === 'mac_specific')
      ? app.selected_source
      : defaultSource;

    if (sourceSelect) {
      sourceSelect.innerHTML = `
        <option value="windows_specific">Windows Updates</option>
        <option value="mac_specific">Mac Updates</option>
      `;
      sourceSelect.value = activeSource;
    }

    const channelTitle = activeSource === 'windows_specific'
      ? 'Windows Updates (ONAM-updates-for-Windows)'
      : 'Mac Updates (ONAM-updates-for-Mac)';
    setTxt('sys-selected-source', channelTitle);

    const sourceUrl = activeSource === 'windows_specific'
      ? 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows'
      : 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac';

    const sourceUrlEl = document.getElementById('sys-source-url');
    if (sourceUrlEl) {
      sourceUrlEl.textContent = sourceUrl.replace('https://github.com/', '');
      sourceUrlEl.href = sourceUrl;
    }

    const repoHintEl = document.getElementById('update-source-repo-url');
    if (repoHintEl) {
      repoHintEl.textContent = `Repository: ${sourceUrl}`;
    }

    // Computer Info
    setTxt('sys-os-name', comp.operating_system);
    setTxt('sys-os-platform', `${comp.platform} (${comp.os_version})`);
    setTxt('sys-cpu-arch', `${comp.cpu_architecture} (${comp.cpu_model})`);
    setTxt('sys-app-arch', comp.application_architecture);
    setTxt('sys-electron-ver', comp.electron_version);
    setTxt('sys-node-ver', comp.node_version);
    setTxt('sys-memory', `${comp.free_memory_gb} GB Free / ${comp.total_memory_gb} GB Total`);

    // Connectivity Status Badges
    this.renderBadge('conn-internet-badge', conn.internet ? 'Online' : 'Offline', conn.internet ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-300');
    this.renderBadge('conn-update-badge', conn.update_service ? 'Reachable' : 'Unavailable', conn.update_service ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-300' : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-300');
    this.renderBadge('conn-database-badge', conn.database ? 'Connected' : 'Offline Gateway', conn.database ? 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300');

    setTxt('sys-last-check', conn.last_successful_check ? new Date(conn.last_successful_check).toLocaleString() : 'Never checked');
    setTxt('sys-last-install', conn.last_successful_install ? new Date(conn.last_successful_install).toLocaleString() : 'No updates installed yet');

    const channelSelect = document.getElementById('update-channel-select');
    if (channelSelect) {
      channelSelect.value = app.channel || 'stable';
    }
  },

  renderBadge(id, text, classList) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = `text-[11px] font-semibold px-2 py-0.5 rounded border inline-block ${classList}`;
  },

  async checkForUpdates(force = false) {
    if (this.isChecking) return;
    this.isChecking = true;

    const compPlatform = (this.systemInfo?.computer?.platform) 
      || (navigator.userAgent.includes('Windows') ? 'win32' : (navigator.userAgent.includes('Mac') ? 'darwin' : 'unknown'));
    const sourceSelect = document.getElementById('update-source-select');
    const channelSelect = document.getElementById('update-channel-select');
    
    // Use the explicitly selected update channel from dropdown, defaulting to the running OS's channel
    let source = sourceSelect ? sourceSelect.value : null;
    if (!source || (source !== 'windows_specific' && source !== 'mac_specific')) {
      source = compPlatform === 'win32' ? 'windows_specific' : (compPlatform === 'darwin' ? 'mac_specific' : 'windows_specific');
    }
    const channel = channelSelect ? channelSelect.value : 'stable';

    const repoTarget = source === 'windows_specific' ? 'ONAM-updates-for-Windows' : 'ONAM-updates-for-Mac';
    this.setStatusBanner('CHECKING', `Checking ${repoTarget} for compatible software updates...`, 'fa-spinner fa-spin text-blue-500');

    const checkBtn = document.getElementById('btn-check-updates');
    if (checkBtn) {
      checkBtn.disabled = true;
      checkBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Checking...';
    }

    try {
      const data = await API.request(`/api/v1/updates/check?source=${encodeURIComponent(source)}&channel=${encodeURIComponent(channel)}&force=${force ? 'true' : 'false'}`);

      this.latestRelease = data;
      this.renderCheckResult(data);
    } catch (err) {
      this.setStatusBanner('UNAVAILABLE', `Update check failed: ${err.message}`, 'fa-triangle-exclamation text-amber-500');
    } finally {
      this.isChecking = false;
      if (checkBtn) {
        checkBtn.disabled = false;
        checkBtn.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> Check for Updates';
      }
      this.loadSystemInfo();
    }
  },

  renderCheckResult(data) {
    const notesContainer = document.getElementById('update-release-notes-container');
    const notesBody = document.getElementById('update-release-notes-body');
    const releaseVersionSpan = document.getElementById('update-target-version');
    const releaseDateSpan = document.getElementById('update-target-date');
    const updateNowBtn = document.getElementById('btn-update-now');

    if (!data.success) {
      const bannerStatus = data.status === 'INCOMPATIBLE_UPDATE' ? 'INCOMPATIBLE' : 'UNAVAILABLE';
      const icon = data.status === 'INCOMPATIBLE_UPDATE' ? 'fa-circle-xmark text-rose-500' : 'fa-triangle-exclamation text-amber-500';
      this.setStatusBanner(bannerStatus, data.message || data.error || 'Update check failed. Current version retained.', icon);
      if (updateNowBtn) updateNowBtn.classList.add('hidden');
      if (notesContainer) notesContainer.classList.add('hidden');
      return;
    }

    if (data.status === 'UP_TO_DATE') {
      const repoInfo = data.repo ? ` (${data.repo})` : '';
      this.setStatusBanner('UP_TO_DATE', data.message || `Application is up to date (v${data.current_version})${repoInfo}.`, 'fa-circle-check text-emerald-500');
      if (updateNowBtn) updateNowBtn.classList.add('hidden');
      if (notesContainer) notesContainer.classList.add('hidden');
      return;
    }

    if (data.status === 'UNAVAILABLE') {
      const repoInfo = data.repo ? ` from ${data.repo}` : '';
      this.setStatusBanner('UNAVAILABLE', data.message || `Update source${repoInfo} is currently unavailable. Current version retained.`, 'fa-triangle-exclamation text-amber-500');
      if (updateNowBtn) updateNowBtn.classList.add('hidden');
      if (notesContainer) notesContainer.classList.add('hidden');
      return;
    }

    if (data.is_update_available && data.status === 'UPDATE_AVAILABLE') {
      const repoInfo = data.repo ? ` from ${data.repo}` : '';
      if (!data.has_signed_manifest && !data.manifest_url) {
        this.setStatusBanner('INCOMPATIBLE', `Release v${data.latest_version}${repoInfo} is available but lacks an official cryptographic signature. Unsigned releases cannot be installed.`, 'fa-shield-halved text-rose-500');
        if (releaseVersionSpan) releaseVersionSpan.textContent = `v${data.latest_version} (Unsigned)`;
        if (releaseDateSpan) releaseDateSpan.textContent = data.release_date ? new Date(data.release_date).toLocaleDateString() : 'Recent';
        if (notesBody) notesBody.textContent = (data.release_notes || 'No release notes provided.') + '\n\n[Security Notice: Release cannot be installed because it does not include a verified manifest.json and manifest.sig]';
        if (notesContainer) notesContainer.classList.remove('hidden');
        if (updateNowBtn) updateNowBtn.classList.add('hidden');
        return;
      }

      this.setStatusBanner('UPDATE_AVAILABLE', `New Verified Version v${data.latest_version} Available${repoInfo}! Review release notes before updating.`, 'fa-circle-arrow-up text-blue-500');

      if (releaseVersionSpan) releaseVersionSpan.textContent = `v${data.latest_version}`;
      if (releaseDateSpan) releaseDateSpan.textContent = data.release_date ? new Date(data.release_date).toLocaleDateString() : 'Recent';
      if (notesBody) notesBody.textContent = data.release_notes || 'No release notes provided.';

      if (notesContainer) notesContainer.classList.remove('hidden');
      if (updateNowBtn) {
        updateNowBtn.classList.remove('hidden');
        updateNowBtn.disabled = false;
        updateNowBtn.innerHTML = `<i class="fa-solid fa-cloud-arrow-down"></i> Update Now (v${data.latest_version})`;
      }
    }
  },

  setStatusBanner(stateKey, message, iconClass) {
    const banner = document.getElementById('update-status-banner');
    const textEl = document.getElementById('update-status-text');
    const iconEl = document.getElementById('update-status-icon');

    if (!banner || !textEl) return;

    textEl.textContent = message;
    if (iconEl) iconEl.className = `fa-solid ${iconClass} text-base`;

    const stateStyles = {
      CHECKING: 'bg-blue-50 dark:bg-slate-800 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-slate-700',
      UP_TO_DATE: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      UPDATE_AVAILABLE: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800',
      DOWNLOADING: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800',
      VERIFYING: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-800',
      PREPARING: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800',
      WAITING_FOR_OPERATIONS: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800',
      INSTALLING: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800',
      RESTART_REQUIRED: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800',
      FAILED: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800',
      UNAVAILABLE: 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
      INCOMPATIBLE: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800',
      RECOVERY_REQUIRED: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
    };

    banner.className = `p-4 rounded-xl border flex items-center gap-3 transition-all ${stateStyles[stateKey] || stateStyles.UNAVAILABLE}`;
  },

  async startUpdateProcess() {
    if (this.isInstalling) return;

    if (!this.latestRelease || !this.latestRelease.is_update_available) {
      if (window.POS) POS.showToast('No update available to install.', 'warning');
      return;
    }

    const rel = this.latestRelease;
    const targetVer = rel.latest_version;
    const source = rel.source;
    const manifestUrl = rel.manifest_url;
    const signatureUrl = rel.signature_url;
    const hasSignedManifest = rel.has_signed_manifest;

    // Reject unsigned releases safely
    if (!hasSignedManifest && !manifestUrl) {
      this.setStatusBanner('INCOMPATIBLE', 'This release is not cryptographically signed. In accordance with safety rules, unsigned updates cannot be installed.', 'fa-shield-halved text-rose-500');
      if (window.POS) POS.showToast('Security Alert: Unsigned updates cannot be installed.', 'error');
      return;
    }

    // Confirm dialog with user
    const confirmed = confirm(
      `Are you sure you want to install ONAM v${targetVer} from ${rel.source_name}?\n\n` +
      `RECOMMENDED SAFETY STEP: You may create a Full System Backup in Settings → Backup & Restore before updating.\n\n` +
      `This will cryptographically verify the release manifest, execute pre-migration backups, verify business invariants, and activate the runtime without losing sales or customer records.`
    );
    if (!confirmed) return;

    this.isInstalling = true;
    const updateNowBtn = document.getElementById('btn-update-now');
    const progressBar = document.getElementById('update-progress-bar');
    const progressContainer = document.getElementById('update-progress-container');
    const progressLabel = document.getElementById('update-progress-label');

    if (updateNowBtn) updateNowBtn.disabled = true;
    if (progressContainer) progressContainer.classList.remove('hidden');

    let progressInterval = null;
    try {
      this.setStatusBanner('DOWNLOADING', `Downloading verified release manifest and package v${targetVer}...`, 'fa-spinner fa-spin text-amber-500');
      if (progressBar) progressBar.value = 30;
      if (progressLabel) progressLabel.textContent = 'Verifying cryptographic signatures & downloading update package... 30%';

      // Periodic progress ticker during installation
      let currentProgress = 30;
      progressInterval = setInterval(() => {
        if (currentProgress < 90) {
          currentProgress += 5;
          if (progressBar) progressBar.value = currentProgress;
          if (currentProgress < 65) {
            if (progressLabel) progressLabel.textContent = `Streaming update package & verifying SHA-256... ${currentProgress}%`;
          } else if (currentProgress < 85) {
            if (progressLabel) progressLabel.textContent = `Extracting & staging runtime files... ${currentProgress}%`;
          } else {
            if (progressLabel) progressLabel.textContent = `Running preflight checks & verifying contracts... ${currentProgress}%`;
          }
        }
      }, 1200);

      // Call install endpoint connected to supervisor engine with generous timeout (3 minutes)
      const instData = await API.request('/api/v1/updates/install', {
        method: 'POST',
        timeout: 180000,
        body: JSON.stringify({
          target_version: targetVer,
          source,
          manifest_url: manifestUrl,
          signature_url: signatureUrl
        })
      });

      if (progressInterval) clearInterval(progressInterval);
      if (progressBar) progressBar.value = 100;
      if (progressLabel) progressLabel.textContent = 'Installation ready. Restart required! 100%';
      this.setStatusBanner('RESTART_REQUIRED', `Release v${targetVer} verified and activated! Click "Restart Now" to load the new version.`, 'fa-circle-check text-emerald-500');

      if (updateNowBtn) {
        updateNowBtn.classList.remove('hidden');
        updateNowBtn.disabled = false;
        updateNowBtn.innerHTML = '<i class="fa-solid fa-power-off"></i> Restart Now';
        updateNowBtn.onclick = () => this.restartApplication();
      }

      if (window.POS) POS.showToast(`Release v${targetVer} verified and activated! Click Restart Now to finish.`, 'success');
      this.loadHistory();
    } catch (err) {
      if (progressInterval) clearInterval(progressInterval);
      if (err.status === 409) {
        this.setStatusBanner('WAITING_FOR_OPERATIONS', err.message || 'Active cashier checkout is in progress. Please complete transaction first.', 'fa-clock text-amber-500');
        if (window.POS) POS.showToast(err.message, 'warning');
        return;
      }
      const userMsg = err.message === 'NETWORK_TIMEOUT'
        ? 'Update operation timed out. Please check network connection and click Update Now to retry.'
        : `Update failed: ${err.message}`;
      this.setStatusBanner('FAILED', userMsg, 'fa-circle-exclamation text-rose-500');
      if (window.POS) POS.showToast(userMsg, 'error');
    } finally {
      if (progressInterval) clearInterval(progressInterval);
      this.isInstalling = false;
    }
  },

  async restartApplication() {
    const updateNowBtn = document.getElementById('btn-update-now');
    if (updateNowBtn) {
      updateNowBtn.disabled = true;
      updateNowBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Restarting...';
    }
    this.setStatusBanner('RESTART_REQUIRED', 'Restarting application... please wait.', 'fa-spinner fa-spin text-emerald-500');

    try {
      await API.request('/api/v1/updates/restart', {
        method: 'POST'
      });
      setTimeout(() => {
        window.location.reload();
      }, 2500);
    } catch (err) {
      if (err.status === 409) {
        if (window.POS) POS.showToast(err.message || 'Cannot restart during active checkout.', 'warning');
        if (updateNowBtn) updateNowBtn.disabled = false;
        return;
      }
      if (window.POS) POS.showToast('Could not restart automatically. Please close and reopen the app.', 'info');
      setTimeout(() => {
        window.location.reload();
      }, 3000);
    }
  },

  async setUpdateSource(source) {
    try {
      await API.request('/api/v1/updates/config', {
        method: 'POST',
        body: JSON.stringify({ selectedSource: source })
      });
      const channelLabel = source === 'windows_specific' ? 'Windows Updates' : 'Mac Updates';
      const repoUrl = source === 'windows_specific'
        ? 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows'
        : 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac';

      const sourceUrlEl = document.getElementById('sys-source-url');
      if (sourceUrlEl) {
        sourceUrlEl.textContent = repoUrl.replace('https://github.com/', '');
        sourceUrlEl.href = repoUrl;
      }
      const repoHintEl = document.getElementById('update-source-repo-url');
      if (repoHintEl) {
        repoHintEl.textContent = `Repository: ${repoUrl}`;
      }
      const selectedSourceEl = document.getElementById('sys-selected-source');
      if (selectedSourceEl) {
        selectedSourceEl.textContent = `${channelLabel} (${repoUrl.replace('https://github.com/benadictthomasoj-pixel/', '')})`;
      }

      if (window.POS) POS.showToast(`Switched update channel to ${channelLabel}`, 'success');
      this.checkForUpdates(true);
    } catch (err) {
      if (window.POS) POS.showToast(err.message, 'error');
      const compPlatform = (this.systemInfo?.computer?.platform) 
        || (navigator.userAgent.includes('Windows') ? 'win32' : (navigator.userAgent.includes('Mac') ? 'darwin' : 'unknown'));
      const fallbackSource = compPlatform === 'win32' ? 'windows_specific' : 'mac_specific';
      const sourceSelect = document.getElementById('update-source-select');
      if (sourceSelect) sourceSelect.value = fallbackSource;
    }
  },

  async setUpdateChannel(channel) {
    try {
      await API.request('/api/v1/updates/config', {
        method: 'POST',
        body: JSON.stringify({ channel })
      });
      if (window.POS) POS.showToast(`Update channel set to ${channel.toUpperCase()}`, 'success');
      this.checkForUpdates(true);
    } catch (err) {
      if (window.POS) POS.showToast(err.message, 'error');
    }
  },

  async loadHistory() {
    const tbody = document.getElementById('update-history-tbody');
    if (!tbody) return;

    try {
      const data = await API.request('/api/v1/updates/history');
      const history = data.history || [];

      if (history.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="text-center py-4 text-xs text-slate-400">No software update records found.</td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = history.map(item => `
        <tr class="border-b border-slate-100 dark:border-slate-800 text-xs">
          <td class="py-2.5 px-3 font-mono font-medium">${new Date(item.timestamp).toLocaleString()}</td>
          <td class="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200">v${item.previous_version} &rarr; v${item.installed_version || 'N/A'}</td>
          <td class="py-2.5 px-3">
            <span class="px-2 py-0.5 rounded text-[10px] font-semibold ${item.update_source === 'mac_specific' ? 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300' : 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'}">
              ${item.update_source === 'mac_specific' ? 'Mac-Specific' : 'General'}
            </span>
          </td>
          <td class="py-2.5 px-3 text-slate-500">${item.os} (${item.arch})</td>
          <td class="py-2.5 px-3">
            <span class="px-2 py-0.5 rounded text-[10px] font-semibold ${item.status === 'SUCCESS' ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'}">
              ${item.status}
            </span>
          </td>
          <td class="py-2.5 px-3 text-slate-500 truncate max-w-xs" title="${item.details || ''}">${item.details || 'N/A'}</td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-xs text-rose-500">Failed to load update history.</td></tr>`;
    }
  }
};

window.UpdateManager = UpdateManager;
