/**
 * Mobile-First Customer Web Portal Application Logic
 * Strict 2-Step Authentication & Clean Single Page App State Management
 */

const Portal = {
  token: localStorage.getItem('portal_token') || null,
  user: null,
  stats: null,
  currentTab: 'home',

  init() {
    this.bindEvents();

    const splashScreen = document.getElementById('splash-screen');
    const authView = document.getElementById('auth-view');
    const mainAppView = document.getElementById('main-app-view');

    // Strict view separation: Ensure auth-view and main-app-view are both hidden while splash screen is active
    if (authView) authView.classList.add('hidden');
    if (mainAppView) mainAppView.classList.add('hidden');

    // 1. Splash Screen Timer: initiate a setTimeout for exactly 3000 milliseconds (3 seconds)
    setTimeout(() => {
      if (splashScreen) {
        // 2. Routing Logic: apply .opacity-0 to #splash-screen
        splashScreen.classList.add('opacity-0');

        // Wait for CSS transition (duration-500 => 500ms)
        setTimeout(() => {
          // Add .hidden to completely remove it from the DOM
          splashScreen.classList.add('hidden');

          // 3. Authentication Check: immediately after hiding the splash screen
          this.checkAuthAndRoute();
        }, 500);
      } else {
        this.checkAuthAndRoute();
      }
    }, 3000);
  },

  checkAuthAndRoute() {
    // Check localStorage for a valid user token
    const token = localStorage.getItem('portal_token');
    const authView = document.getElementById('auth-view');
    const mainAppView = document.getElementById('main-app-view');

    if (token) {
      this.token = token;
      // If a token exists, remove .hidden from #main-app-view and load the user's data
      if (authView) authView.classList.add('hidden');
      if (mainAppView) mainAppView.classList.remove('hidden');
      this.switchTab(this.currentTab || 'home');
    } else {
      this.token = null;
      // If no token exists (or if it's expired), strictly remove .hidden from #auth-view ONLY
      // Ensure #main-app-view remains completely hidden so the login page stands alone
      if (mainAppView) mainAppView.classList.add('hidden');
      if (authView) authView.classList.remove('hidden');
      this.handleBackToMobile();
    }
  },

  bindEvents() {
    // 1. Send OTP Button
    const btnSendOtp = document.getElementById('btn-send-otp');
    if (btnSendOtp) {
      btnSendOtp.addEventListener('click', () => this.handleSendOtp());
    }

    // Quick Demo Login Button (Benadict)
    const btnQuickDemo = document.getElementById('btn-quick-demo-login');
    if (btnQuickDemo) {
      btnQuickDemo.addEventListener('click', () => this.handleQuickDemoLogin());
    }

    // 2. Mobile Input Enter Key
    const mobileInput = document.getElementById('login-mobile');
    if (mobileInput) {
      mobileInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.handleSendOtp();
        }
      });
    }

    // 3. Back to Mobile Step Button
    const btnBack = document.getElementById('btn-back-to-mobile');
    if (btnBack) {
      btnBack.addEventListener('click', () => this.handleBackToMobile());
    }

    // 4. Verify & Login Button
    const btnVerifyOtp = document.getElementById('btn-verify-otp');
    if (btnVerifyOtp) {
      btnVerifyOtp.addEventListener('click', () => this.submitLogin());
    }

    // 5. OTP Input Enter Key
    const otpInput = document.getElementById('login-otp');
    if (otpInput) {
      otpInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submitLogin();
        }
      });
    }

    // 6. Auto-fill Test OTP helper
    const otpFillBtn = document.getElementById('btn-fill-otp');
    if (otpFillBtn) {
      otpFillBtn.addEventListener('click', () => {
        const inp = document.getElementById('login-otp');
        if (inp) inp.value = '1234';
      });
    }

    // 7. Resend OTP Button
    const btnResend = document.getElementById('btn-resend-otp');
    if (btnResend) {
      btnResend.addEventListener('click', () => {
        const inp = document.getElementById('login-otp');
        if (inp) inp.value = '1234';
        this.showToast('New OTP sent: 1234', 'info');
      });
    }

    // 8. Bottom Navigation Bar Tabs (#nav-home, #nav-rewards, #nav-network, #nav-profile)
    const navItems = [
      { id: 'nav-home', tab: 'home' },
      { id: 'nav-rewards', tab: 'rewards' },
      { id: 'nav-network', tab: 'network' },
      { id: 'nav-profile', tab: 'profile' }
    ];

    navItems.forEach(({ id, tab }) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab(tab);
        });
      }
    });

    // Also support any element with .nav-btn[data-tab]
    document.querySelectorAll('.nav-btn[data-tab]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = btn.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });
  },

  // =========================================================================
  // VIEW & STATE MANAGEMENT
  // =========================================================================

  showAuthView() {
    const authView = document.getElementById('auth-view');
    const mainAppView = document.getElementById('main-app-view');

    if (authView) authView.classList.remove('hidden');
    if (mainAppView) mainAppView.classList.add('hidden');

    this.handleBackToMobile();
  },

  showMainApp() {
    const authView = document.getElementById('auth-view');
    const mainAppView = document.getElementById('main-app-view');

    if (authView) authView.classList.add('hidden');
    if (mainAppView) mainAppView.classList.remove('hidden');

    this.switchTab(this.currentTab || 'home');
  },

  async handleSendOtp() {
    const mobileInput = document.getElementById('login-mobile');
    const mobile = mobileInput ? mobileInput.value.trim() : '';

    if (!mobile || mobile.length < 10) {
      this.showToast('Please enter a valid 10-digit mobile number', 'warning');
      if (mobileInput) mobileInput.focus();
      return;
    }

    const btn = document.getElementById('btn-send-otp');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Sending OTP...';
    }

    try {
      const res = await fetch('/api/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile })
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Failed to send OTP');
      }

      // Update phone display in Step 2
      const displayEl = document.getElementById('otp-phone-display');
      if (displayEl) {
        displayEl.textContent = `+91 ${mobile}`;
      }

      // Transition: Step 1 -> Step 2
      const stepMobile = document.getElementById('auth-step-mobile');
      const stepOtp = document.getElementById('auth-step-otp');

      if (stepMobile) stepMobile.classList.add('hidden');
      if (stepOtp) stepOtp.classList.remove('hidden');

      const otpInput = document.getElementById('login-otp');
      if (otpInput) {
        if (data.debug_otp) otpInput.value = data.debug_otp;
        otpInput.focus();
        otpInput.select();
      }

      this.showToast(`6-digit OTP sent to +91 ${mobile}`, 'success');
    } catch (err) {
      this.showToast(err.message || 'Failed to send OTP code', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Send OTP Code <i class="fa-solid fa-arrow-right ml-1"></i>';
      }
    }
  },

  handleQuickDemoLogin() {
    const mobileInput = document.getElementById('login-mobile');
    if (mobileInput) {
      mobileInput.value = '6374236700';
    }

    const displayEl = document.getElementById('otp-phone-display');
    if (displayEl) {
      displayEl.textContent = '+91 6374236700';
    }

    // Instantly transition to OTP step
    const stepMobile = document.getElementById('auth-step-mobile');
    const stepOtp = document.getElementById('auth-step-otp');

    if (stepMobile) stepMobile.classList.add('hidden');
    if (stepOtp) stepOtp.classList.remove('hidden');

    const otpInput = document.getElementById('login-otp');
    if (otpInput) {
      otpInput.value = '123456';
    }

    // Automatically trigger login verification
    this.submitLogin();
  },

  handleBackToMobile() {
    const stepMobile = document.getElementById('auth-step-mobile');
    const stepOtp = document.getElementById('auth-step-otp');

    if (stepMobile) stepMobile.classList.remove('hidden');
    if (stepOtp) stepOtp.classList.add('hidden');

    const mobileInput = document.getElementById('login-mobile');
    if (mobileInput) mobileInput.focus();
  },

  switchTab(tabName) {
    this.currentTab = tabName;

    // 1. Hide all elements with the class .view-section by adding Tailwind's .hidden class
    document.querySelectorAll('.view-section').forEach(el => {
      el.classList.add('hidden');
    });

    // 2. Remove the .hidden class from the target view
    const targetView = document.getElementById(`view-${tabName}`);
    if (targetView) {
      targetView.classList.remove('hidden');
    }

    // 3. Active State Styling: Update bottom navigation buttons (#nav-home, #nav-rewards, #nav-network, #nav-profile)
    const navButtons = [
      { id: 'nav-home', tab: 'home' },
      { id: 'nav-rewards', tab: 'rewards' },
      { id: 'nav-network', tab: 'network' },
      { id: 'nav-profile', tab: 'profile' }
    ];

    navButtons.forEach(({ id, tab }) => {
      const btn = document.getElementById(id);
      if (btn) {
        if (tab === tabName) {
          btn.classList.add('active', 'text-green-500', 'text-emerald-400');
          btn.classList.remove('text-slate-400');
        } else {
          btn.classList.remove('active', 'text-green-500', 'text-emerald-400');
          btn.classList.add('text-slate-400');
        }
      }
    });

    // Support any elements with data-tab
    document.querySelectorAll('.nav-btn').forEach(btn => {
      if (btn.dataset.tab === tabName) {
        btn.classList.add('active', 'text-green-500', 'text-emerald-400');
        btn.classList.remove('text-slate-400');
      } else if (btn.dataset.tab) {
        btn.classList.remove('active', 'text-green-500', 'text-emerald-400');
        btn.classList.add('text-slate-400');
      }
    });

    // 4. Load tab-specific data
    if (tabName === 'home') {
      this.loadDashboard();
    } else if (tabName === 'rewards') {
      this.loadLedger('all');
    } else if (tabName === 'network') {
      this.loadNetwork();
    } else if (tabName === 'profile') {
      this.loadProfile();
    }
  },

  // =========================================================================
  // API & AUTHENTICATION
  // =========================================================================

  async api(endpoint, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    try {
      const res = await fetch(`/api/v1/portal${endpoint}`, {
        ...options,
        headers
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        if (res.status === 401) {
          this.logout();
        }
        throw new Error(data.message || 'Request failed');
      }
      return data;
    } catch (err) {
      console.error(`[Portal API] Error ${endpoint}:`, err);
      throw err;
    }
  },

  async submitLogin() {
    const mobile = document.getElementById('login-mobile').value.trim();
    const otp = document.getElementById('login-otp').value.trim();
    const btn = document.getElementById('btn-verify-otp');

    if (!mobile || mobile.length < 10) {
      this.showToast('Please enter a valid 10-digit mobile number', 'warning');
      this.handleBackToMobile();
      return;
    }

    if (!otp) {
      this.showToast('Please enter the 6-digit OTP code', 'warning');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Verifying...';
    }

    try {
      const res = await fetch('/api/auth/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobile_number: mobile,
          otp_code: otp
        })
      });

      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Invalid or expired OTP.');
      }

      this.token = data.token;
      this.user = data.customer;
      localStorage.setItem('portal_token', data.token);
      localStorage.setItem('portal_customer', JSON.stringify(data.customer));

      this.showToast(`Welcome back, ${data.customer.name}!`, 'success');

      // Transition to Main App View
      this.showMainApp();
      this.loadDashboard();
    } catch (err) {
      this.showToast(err.message || 'Invalid or expired OTP.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Verify & Login <i class="fa-solid fa-shield-check ml-1"></i>';
      }
    }
  },

  logout() {
    localStorage.removeItem('portal_token');
    this.token = null;
    this.user = null;
    this.stats = null;
    this.showAuthView();
    this.showToast('Signed out successfully', 'info');
  },

  // =========================================================================
  // DATA LOADERS
  // =========================================================================

  async loadDashboard() {
    try {
      const res = await this.api('/me');
      this.user = res.profile;
      this.stats = res.stats;

      // Update Top Header
      const headerName = document.getElementById('header-user-name');
      if (headerName) headerName.textContent = this.user.name.split(' ')[0] || 'Shopper';

      // Update Wallet Card
      const walletAmt = document.getElementById('wallet-balance-amount');
      const walletMob = document.getElementById('wallet-user-mobile');
      if (walletAmt) walletAmt.textContent = `₹${res.profile.wallet_balance.toFixed(2)}`;
      if (walletMob) walletMob.textContent = `+91 ${res.profile.mobile}`;

      // Update 4 Metrics
      const statEarned = document.getElementById('stat-total-earned');
      const statCashback = document.getElementById('stat-self-cashback');
      const statUpline = document.getElementById('stat-upline-bonus');
      const statRedeemed = document.getElementById('stat-total-redeemed');

      if (statEarned) statEarned.textContent = `₹${res.stats.total_earned.toFixed(2)}`;
      if (statCashback) statCashback.textContent = `₹${res.stats.self_cashback.toFixed(2)}`;
      if (statUpline) statUpline.textContent = `₹${res.stats.upline_bonus.toFixed(2)}`;
      if (statRedeemed) statRedeemed.textContent = `₹${res.stats.total_redeemed.toFixed(2)}`;

      // Load Recent Transactions on Home
      this.loadRecentHomeTransactions();
    } catch (err) {
      console.error('Failed to load dashboard:', err);
      this.logout();
    }
  },

  async loadRecentHomeTransactions() {
    try {
      const res = await this.api('/transactions');
      const container = document.getElementById('home-recent-tx-list');
      if (!container) return;

      const recent = (res.transactions || []).slice(0, 3);
      if (recent.length === 0) {
        container.innerHTML = `
          <div class="text-center py-6 text-slate-500 text-xs">
            <i class="fa-solid fa-receipt text-2xl mb-1 text-slate-600 block"></i>
            No dividend activity yet. Shop at POS to earn 30% cashback!
          </div>
        `;
        return;
      }

      container.innerHTML = recent.map(tx => this.renderTransactionItem(tx)).join('');
    } catch (err) {
      console.error(err);
    }
  },

  async loadLedger(filter = 'all') {
    try {
      const res = await this.api('/transactions');
      const container = document.getElementById('ledger-tx-list');
      const balanceEl = document.getElementById('ledger-wallet-balance');
      if (!container) return;

      if (balanceEl) {
        balanceEl.textContent = `₹${res.current_wallet_balance.toFixed(2)}`;
      }

      let list = res.transactions || [];

      if (filter === 'cashback') {
        list = list.filter(t => t.category.includes('Cashback'));
      } else if (filter === 'upline') {
        list = list.filter(t => t.category.includes('Upline'));
      } else if (filter === 'redeemed') {
        list = list.filter(t => t.type === 'debit');
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="text-center py-12 text-slate-500 text-xs">
            <i class="fa-solid fa-wallet text-3xl mb-2 text-slate-600 block"></i>
            <div>No records matching this filter</div>
          </div>
        `;
        return;
      }

      container.innerHTML = list.map(tx => this.renderTransactionItem(tx)).join('');
    } catch (err) {
      this.showToast('Failed to load transaction history', 'error');
    }
  },

  renderTransactionItem(tx) {
    const isCredit = tx.is_credit;
    const iconClass = isCredit ? 'tx-icon-credit' : 'tx-icon-debit';
    const amountColor = isCredit ? 'text-emerald-400' : 'text-rose-400';
    const sign = isCredit ? '+' : '-';
    const dateFormatted = new Date(tx.created_at).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    let iconName = 'fa-coins';
    if (!isCredit) {
      iconName = tx.category.includes('Bank') ? 'fa-building-columns' : 'fa-bag-shopping';
    }

    return `
      <div class="tx-item">
        <div class="flex items-center gap-3">
          <div class="tx-icon ${iconClass}">
            <i class="fa-solid ${iconName}"></i>
          </div>
          <div>
            <div class="text-xs font-bold text-white">${tx.title}</div>
            <div class="text-[10px] text-slate-400">${tx.subtitle}</div>
            <div class="text-[10px] text-slate-500 mt-0.5">${dateFormatted}</div>
          </div>
        </div>
        <div class="text-right">
          <div class="font-mono font-bold text-sm ${amountColor}">${sign}₹${tx.amount.toFixed(2)}</div>
          <div class="text-[9px] uppercase font-bold text-slate-500 tracking-wider">${tx.category}</div>
        </div>
      </div>
    `;
  },

  async loadNetwork() {
    try {
      const res = await this.api('/network');
      const uplineContainer = document.getElementById('network-uplines-list');
      const downlineContainer = document.getElementById('network-downlines-list');
      const teamCountEl = document.getElementById('network-team-count');

      // 1. Render Uplines
      if (uplineContainer) {
        uplineContainer.innerHTML = res.uplines.map(node => {
          const isSelf = node.is_self;
          return `
            <div class="glass-card p-3 flex items-center justify-between ${isSelf ? 'border-emerald-500/40 bg-emerald-950/20' : ''}">
              <div class="flex items-center gap-3">
                <div class="w-8 h-8 rounded-xl ${isSelf ? 'bg-emerald-500/20 text-emerald-400' : 'bg-blue-500/20 text-blue-400'} flex items-center justify-center font-bold text-xs">
                  ${node.level === 0 ? '★' : `G${node.level}`}
                </div>
                <div>
                  <div class="text-xs font-bold text-white flex items-center gap-1.5">
                    ${node.name}
                    ${isSelf ? '<span class="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded font-mono">YOU</span>' : ''}
                  </div>
                  <div class="text-[10px] text-slate-400 font-mono">${node.mobile}</div>
                </div>
              </div>
              <div class="text-right">
                <div class="text-xs font-mono font-bold ${isSelf ? 'text-emerald-400' : 'text-blue-400'}">${node.percentage}% Pool</div>
                <div class="text-[9px] text-slate-500">${node.title}</div>
              </div>
            </div>
          `;
        }).join('');
      }

      // 2. Render Downlines Team
      if (teamCountEl) {
        teamCountEl.textContent = `${res.downline_team.length} Direct Members`;
      }

      if (downlineContainer) {
        if (res.downline_team.length === 0) {
          downlineContainer.innerHTML = `
            <div class="glass-card p-4 text-center text-slate-500 text-xs">
              <i class="fa-solid fa-users text-2xl mb-1 text-slate-600 block"></i>
              No direct referrals yet. Share your mobile number with friends to start earning 20% Gen-1 commissions!
            </div>
          `;
        } else {
          downlineContainer.innerHTML = res.downline_team.map(ref => `
            <div class="glass-card p-3 flex items-center justify-between">
              <div>
                <div class="text-xs font-bold text-white">${ref.name}</div>
                <div class="text-[10px] font-mono text-slate-400">Mobile: ${ref.mobile}</div>
                <div class="text-[10px] text-blue-400 mt-0.5">Sub-Team: ${ref.sub_referrals_count} members</div>
              </div>
              <div class="text-right">
                <div class="text-[10px] text-slate-400">Dividends for you</div>
                <div class="font-mono font-bold text-emerald-400 text-xs">+₹${ref.commission_generated_for_you.toFixed(2)}</div>
              </div>
            </div>
          `).join('');
        }
      }
    } catch (err) {
      this.showToast('Failed to load network tree', 'error');
    }
  },

  loadProfile() {
    if (!this.user) return;
    const nameEl = document.getElementById('profile-name');
    const mobEl = document.getElementById('profile-mobile');
    const sponEl = document.getElementById('profile-sponsor');
    const joinedEl = document.getElementById('profile-joined');

    if (nameEl) nameEl.textContent = this.user.name;
    if (mobEl) mobEl.textContent = `+91 ${this.user.mobile}`;
    if (sponEl) sponEl.textContent = this.user.sponsor_name || 'Root / None';
    if (joinedEl) {
      joinedEl.textContent = new Date(this.user.created_at).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });
    }
  },

  copyReferralMobile() {
    if (this.user && this.user.mobile) {
      navigator.clipboard.writeText(this.user.mobile);
      this.showToast('Sponsor Mobile copied to clipboard!', 'success');
    }
  },

  // =========================================================================
  // WITHDRAWAL MODAL HANDLERS
  // =========================================================================

  openWithdrawModal() {
    const modal = document.getElementById('modal-withdraw');
    if (!modal) return;
    const amtInput = document.getElementById('withdraw-amount');
    const upiInput = document.getElementById('withdraw-upi');
    if (amtInput) amtInput.value = '500';
    if (upiInput) upiInput.value = '';
    this.updateWithdrawalCalculation();
    modal.style.display = 'flex';
  },

  closeWithdrawModal() {
    const modal = document.getElementById('modal-withdraw');
    if (modal) modal.style.display = 'none';
  },

  updateWithdrawalCalculation() {
    const amtInput = document.getElementById('withdraw-amount');
    const netEl = document.getElementById('withdraw-net-amount');
    const noticeEl = document.getElementById('withdraw-notice-net');
    if (!amtInput) return;

    const val = parseFloat(amtInput.value) || 0;
    const fee = 5.00;
    const net = Math.max(0, val - fee);

    if (netEl) netEl.textContent = `₹${net.toFixed(2)}`;
    if (noticeEl) noticeEl.textContent = `₹${net.toFixed(2)}`;
  },

  async submitWithdrawal() {
    const amtInput = document.getElementById('withdraw-amount');
    const upiInput = document.getElementById('withdraw-upi');
    const amount = parseFloat(amtInput ? amtInput.value : 0);
    const upi_id = upiInput ? upiInput.value.trim() : '';
    const btn = document.getElementById('btn-submit-withdraw');

    if (!amount || amount < 500) {
      this.showToast('Minimum withdrawal amount is ₹500.00', 'warning');
      return;
    }

    if (!upi_id) {
      this.showToast('Please enter a valid UPI ID (e.g. mobile@upi)', 'warning');
      return;
    }

    if (this.user && this.user.wallet_balance < amount) {
      this.showToast(`Insufficient balance! Available: ₹${this.user.wallet_balance.toFixed(2)}`, 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Processing...';
    }

    try {
      await this.api('/withdraw', {
        method: 'POST',
        body: JSON.stringify({ amount, upi_id })
      });

      this.showToast('Withdrawal request submitted successfully!', 'success');
      this.closeWithdrawModal();

      // Refresh user dashboard and wallet balance
      await this.loadDashboard();
      if (this.currentTab === 'rewards') {
        this.loadLedger('all');
      }
    } catch (err) {
      this.showToast(err.message || 'Withdrawal failed', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Confirm & Withdraw';
      }
    }
  },

  showToast(message, type = 'info') {
    const toast = document.getElementById('portal-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = `portal-toast show portal-toast-${type}`;
    setTimeout(() => {
      toast.className = 'portal-toast';
    }, 3000);
  }
};

// Expose globally for inline onclick handlers or external scripts
window.Portal = Portal;
window.switchTab = (tab) => Portal.switchTab(tab);

document.addEventListener('DOMContentLoaded', () => {
  Portal.init();
});
