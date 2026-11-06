/**
 * First-Run Onboarding Wizard (Store Profile Setup)
 */
const SetupWizard = {
  async init() {
    try {
      const res = await fetch('/api/setup/status');
      const data = await res.json();

      const wizardEl = document.getElementById('onboarding-wizard');
      if (!wizardEl) return;

      if (data.success && data.isSetupComplete) {
        wizardEl.classList.add('hidden');
        return;
      }

      // If setup is not complete, show wizard
      wizardEl.classList.remove('hidden');
      this.bindEvents();
    } catch (err) {
      console.warn('Waiting for backend setup status API to boot...');
    }
  },

  bindEvents() {
    const form = document.getElementById('wizard-setup-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const shopName = document.getElementById('wizard-shop-name')?.value.trim();
        const ownerName = document.getElementById('wizard-owner-name')?.value.trim();
        const phoneNumber = document.getElementById('wizard-phone-number')?.value.trim();
        const address = document.getElementById('wizard-shop-address')?.value.trim() || '';
        const gstin = document.getElementById('wizard-shop-gstin')?.value.trim() || '';

        const errEl = document.getElementById('wizard-error-msg');
        if (errEl) errEl.classList.add('hidden');

        if (!shopName || !ownerName || !phoneNumber) {
          if (errEl) {
            errEl.textContent = 'Please fill in all required fields (Shop Name, Owner Name, Phone).';
            errEl.classList.remove('hidden');
          }
          return;
        }

        const saveBtn = document.getElementById('wizard-save-btn');
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i> Saving...';
        }

        try {
          const token = (window.API && typeof API.getStaffToken === 'function') ? API.getStaffToken() : localStorage.getItem('staff_token');
          const headers = { 'Content-Type': 'application/json' };
          if (token) headers['Authorization'] = `Bearer ${token}`;

          const res = await fetch('/api/setup/save', {
            method: 'POST',
            headers,
            body: JSON.stringify({ shopName, ownerName, phoneNumber, address, gstin })
          });
          const result = await res.json();

          if (!res.ok || !result.success) {
            throw new Error(result.error || 'Failed to save setup details');
          }

          // Update header / branding if present
          const brandEl = document.querySelector('.brand-title');
          if (brandEl && shopName) {
            brandEl.textContent = shopName.toUpperCase();
          }

          if (window.POS && typeof window.POS.showToast === 'function') {
            window.POS.showToast('Store profile configured successfully!', 'success');
          }

          this.finishWizard();
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || 'Error saving settings.';
            errEl.classList.remove('hidden');
          }
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = '<i class="fa-solid fa-check mr-2"></i> Complete Setup & Launch POS';
          }
        }
      });
    }
  },

  finishWizard() {
    const wizardEl = document.getElementById('onboarding-wizard');
    if (wizardEl) {
      wizardEl.style.transition = 'opacity 0.4s ease';
      wizardEl.style.opacity = '0';
      setTimeout(() => {
        wizardEl.classList.add('hidden');
      }, 400);
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  SetupWizard.init();
});
