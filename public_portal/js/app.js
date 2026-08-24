/**
 * Mobile-First Customer Web Portal Application Logic
 */

const Portal = {
  token: localStorage.getItem('portal_token') || null,
  user: null,
  stats: null,
  currentTab: 'home',

  init() {
    this.bindEvents();
    if (this.token) {
      this.loadDashboard();
    } else {
      this.showScreen('login');
    }
  },

  bindEvents() {
    // Bottom navigation buttons
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });

    // Login Form Submit
    const loginForm = document.getElementById('portal-login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitLogin();
      });
    }

    // Auto-fill test OTP button
    const otpFillBtn = document.getElementById('btn-fill-otp');
    if (otpFillBtn) {
      otpFillBtn.addEventListener('click', () => {
        const otpInput = document.getElementById('login-otp');
        if (otpInput) otpInput.value = '1234';
      });
    }
  },

  // API Request Wrapper with Auth Token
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

  // Switch views
  showScreen(screenName) {
    document.querySelectorAll('.portal-content').forEach(s => s.classList.remove('active'));
    const target = document.getElementById(`screen-${screenName}`);
    if (target) target.classList.add('active');

    // Hide/Show bottom nav and header
    const nav = document.getElementById('portal-bottom-nav');
    const header = document.getElementById('portal-header');

    if (screenName === 'login') {
      if (nav) nav.style.display = 'none';
      if (header) header.style.display = 'none';
    } else {
      if (nav) nav.style.display = 'flex';
      if (header) header.style.display = 'flex';
    }
  },

  switchTab(tabName) {
    this.currentTab = tabName;
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    this.showScreen(tabName);

    if (tabName === 'home') {
      this.loadDashboard();
    } else if (tabName === 'rewards') {
      this.loadLedger();
    } else if (tabName === 'network') {
      this.loadNetwork();
    } else if (tabName === 'profile') {
      this.loadProfile();
    }
  },

  // Login handler
  async submitLogin() {
    const mobile = document.getElementById('login-mobile').value.trim();
    const otp = document.getElementById('login-otp').value.trim();
    const btn = document.getElementById('btn-login-submit');

    if (!mobile) {
      this.showToast('Please enter your mobile number', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying...';
    }

    try {
      const res = await this.api('/login', {
        method: 'POST',
        body: JSON.stringify({ mobile, otp: otp || '1234' })
      });

      this.token = res.token;
      this.user = res.user;
      localStorage.setItem('portal_token', this.token);
      this.showToast(`Welcome back, ${res.user.name}!`, 'success');
      this.switchTab('home');
    } catch (err) {
      this.showToast(err.message || 'Login failed', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Sign In to Portal <i class="fa-solid fa-arrow-right"></i>';
      }
    }
  },

  logout() {
    this.token = null;
    this.user = null;
    localStorage.removeItem('portal_token');
    this.showScreen('login');
    this.showToast('You have been logged out', 'info');
  },

  // 1. Dashboard Data Loader
  async loadDashboard() {
    try {
      const res = await this.api('/me');
      this.user = res.profile;
      this.stats = res.stats;

      // Update Header
      const userNameEl = document.getElementById('header-user-name');
      if (userNameEl) userNameEl.textContent = this.user.name;

      // Update Wallet Card
      const walletEl = document.getElementById('wallet-balance-amount');
      if (walletEl) walletEl.textContent = `₹${this.user.wallet_balance.toFixed(2)}`;

      const walletMobileEl = document.getElementById('wallet-user-mobile');
      if (walletMobileEl) walletMobileEl.textContent = this.user.mobile;

      // Update Metric Badges
      document.getElementById('stat-total-earned').textContent = `₹${this.stats.total_earned.toFixed(2)}`;
      document.getElementById('stat-self-cashback').textContent = `₹${this.stats.self_cashback.toFixed(2)}`;
      document.getElementById('stat-upline-bonus').textContent = `₹${this.stats.upline_bonus.toFixed(2)}`;
      document.getElementById('stat-total-redeemed').textContent = `₹${this.stats.total_redeemed.toFixed(2)}`;

      // Load Recent 3 Transactions on Home Screen
      this.loadRecentHomeTransactions();
    } catch (err) {
      console.error(err);
    }
  },

  async loadRecentHomeTransactions() {
    try {
      const res = await this.api('/transactions');
      const listEl = document.getElementById('home-recent-tx-list');
      if (!listEl) return;

      const recent = (res.transactions || []).slice(0, 3);
      if (recent.length === 0) {
        listEl.innerHTML = `
          <div class="text-center py-6 text-slate-500 text-xs">
            <i class="fa-solid fa-receipt text-2xl mb-2 text-slate-600"></i>
            <div>No dividend transactions yet</div>
          </div>
        `;
        return;
      }

      listEl.innerHTML = recent.map(tx => this.renderTransactionItem(tx)).join('');
    } catch (err) {
      console.error(err);
    }
  },

  // 2. Rewards Ledger Loader
  async loadLedger(filter = 'all') {
    try {
      const res = await this.api('/transactions');
      const container = document.getElementById('ledger-tx-list');
      if (!container) return;

      let list = res.transactions || [];

      if (filter === 'cashback') {
        list = list.filter(t => t.category.includes('Cashback'));
      } else if (filter === 'upline') {
        list = list.filter(t => t.category.includes('Upline'));
      } else if (filter === 'redeemed') {
        list = list.filter(t => t.type === 'debit');
      }

      document.getElementById('ledger-wallet-balance').textContent = `₹${res.current_wallet_balance.toFixed(2)}`;

      if (list.length === 0) {
        container.innerHTML = `
          <div class="text-center py-12 text-slate-500 text-xs">
            <i class="fa-solid fa-wallet text-3xl mb-2 text-slate-600"></i>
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
    const iconClass = isCredit ? 'fa-arrow-down-left tx-icon-credit' : 'fa-arrow-up-right tx-icon-debit';
    const amountColor = isCredit ? 'text-emerald-400' : 'text-rose-400';
    const sign = isCredit ? '+' : '-';
    const dateFormatted = new Date(tx.created_at).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    return `
      <div class="tx-item">
        <div class="flex items-center gap-3">
          <div class="tx-icon ${iconClass}">
            <i class="fa-solid ${isCredit ? 'fa-coins' : 'fa-bag-shopping'}"></i>
          </div>
          <div>
            <div class="text-xs font-bold text-white">${tx.title}</div>
            <div class="text-[10px] text-slate-400">${tx.subtitle}</div>
            <div class="text-[10px] text-slate-500 mt-0.5">${dateFormatted}</div>
          </div>
        </div>
        <div class="text-right">
          <div class="mono font-bold text-sm ${amountColor}">${sign}₹${tx.amount.toFixed(2)}</div>
          <span class="text-[9px] px-1.5 py-0.5 rounded font-semibold ${isCredit ? 'bg-emerald-950 text-emerald-300 border border-emerald-800/40' : 'bg-rose-950 text-rose-300 border border-rose-800/40'}">
            ${tx.category}
          </span>
        </div>
      </div>
    `;
  },

  // 3. Network Hierarchy Loader
  async loadNetwork() {
    try {
      const res = await this.api('/network');
      
      // Uplines Tree
      const uplinesEl = document.getElementById('network-uplines-list');
      if (uplinesEl) {
        uplinesEl.innerHTML = res.uplines.map(node => {
          const isSelf = node.is_self;
          return `
            <div class="p-3 rounded-xl flex items-center justify-between border ${isSelf ? 'bg-emerald-950/30 border-emerald-500/40' : 'bg-slate-800/40 border-slate-700/40'}">
              <div class="flex items-center gap-3">
                <div class="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs ${isSelf ? 'bg-emerald-500/20 text-emerald-300' : 'bg-blue-500/20 text-blue-300'}">
                  ${isSelf ? 'YOU' : `G${node.level}`}
                </div>
                <div>
                  <div class="text-xs font-bold text-white">${node.name}</div>
                  <div class="text-[10px] font-mono text-slate-400">Mobile: ${node.mobile}</div>
                </div>
              </div>
              <div class="text-right">
                <span class="text-[10px] px-2 py-0.5 rounded-full font-bold ${isSelf ? 'bg-emerald-500/20 text-emerald-300' : 'bg-blue-500/20 text-blue-300'}">
                  ${node.title} (${node.percentage}%)
                </span>
              </div>
            </div>
          `;
        }).join('');
      }

      // Direct Downlines Team
      const downlinesEl = document.getElementById('network-downlines-list');
      const teamCountEl = document.getElementById('network-team-count');
      if (teamCountEl) teamCountEl.textContent = `${res.downline_team.length} Members`;

      if (downlinesEl) {
        if (res.downline_team.length === 0) {
          downlinesEl.innerHTML = `
            <div class="text-center py-8 text-slate-500 text-xs">
              <i class="fa-solid fa-users text-3xl mb-2 text-slate-600"></i>
              <div>No direct team members yet.</div>
              <div class="text-[11px] text-slate-600 mt-1">Share your mobile number as sponsor to earn 20% Gen-1 bonuses!</div>
            </div>
          `;
        } else {
          downlinesEl.innerHTML = res.downline_team.map(ref => `
            <div class="p-3 bg-slate-800/40 border border-slate-700/40 rounded-xl flex items-center justify-between">
              <div>
                <div class="text-xs font-bold text-white">${ref.name}</div>
                <div class="text-[10px] font-mono text-slate-400">Mobile: ${ref.mobile}</div>
                <div class="text-[10px] text-blue-400 mt-0.5">Sub-Team: ${ref.sub_referrals_count} members</div>
              </div>
              <div class="text-right">
                <div class="text-[10px] text-slate-400">Dividends for you</div>
                <div class="mono font-bold text-emerald-400 text-xs">+₹${ref.commission_generated_for_you.toFixed(2)}</div>
              </div>
            </div>
          `).join('');
        }
      }
    } catch (err) {
      this.showToast('Failed to load network tree', 'error');
    }
  },

  // 4. Profile Screen Loader
  loadProfile() {
    if (!this.user) return;
    document.getElementById('profile-name').textContent = this.user.name;
    document.getElementById('profile-mobile').textContent = this.user.mobile;
    document.getElementById('profile-sponsor').textContent = this.user.sponsor_name || 'Root / None';
    document.getElementById('profile-joined').textContent = new Date(this.user.created_at).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  },

  // Copy Referral Code / Mobile
  copyReferralMobile() {
    if (this.user && this.user.mobile) {
      navigator.clipboard.writeText(this.user.mobile);
      this.showToast('Sponsor Mobile copied to clipboard!', 'success');
    }
  },

  // 5. Withdrawal Modal Handlers
  openWithdrawModal() {
    const modal = document.getElementById('modal-withdraw');
    if (!modal) return;
    document.getElementById('withdraw-amount').value = '500';
    document.getElementById('withdraw-upi').value = '';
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
    const amount = parseFloat(document.getElementById('withdraw-amount').value);
    const upi_id = document.getElementById('withdraw-upi').value.trim();
    const btn = document.getElementById('btn-submit-withdraw');

    if (!amount || amount < 500) {
      this.showToast('Minimum withdrawal amount is ₹500.00', 'warning');
      return;
    }

    if (!upi_id) {
      this.showToast('Please enter a valid UPI ID (e.g. name@upi)', 'warning');
      return;
    }

    if (this.user && this.user.wallet_balance < amount) {
      this.showToast(`Insufficient balance! Available: ₹${this.user.wallet_balance.toFixed(2)}`, 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing...';
    }

    try {
      const res = await this.api('/withdraw', {
        method: 'POST',
        body: JSON.stringify({ amount, upi_id })
      });

      this.showToast('Withdrawal request submitted successfully!', 'success');
      this.closeWithdrawModal();

      // Refresh user dashboard and wallet balance
      await this.loadDashboard();
      if (this.currentTab === 'rewards') {
        this.loadLedger();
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

document.addEventListener('DOMContentLoaded', () => {
  Portal.init();
});
