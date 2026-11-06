/**
 * Mobile Portal Dashboard Hydration & Profile Management
 * Validates authentication token from localStorage, extracts customer data,
 * and dynamically hydrates customer name, MLM dividend wallet, and Khata pending dues.
 */

document.addEventListener('DOMContentLoaded', () => {
  hydrateDashboard();
});

function formatINR(paise) {
  const rupees = (Number(paise || 0) / 100).toFixed(2);
  return `₹${Number(rupees).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function hydrateDashboard() {
  const token = localStorage.getItem('portal_token');

  // 1. Verify token exists. If missing, boot user back to login screen
  if (!token) {
    window.location.href = '/portal/login.html';
    return;
  }

  // 2. Extract cached customer object from localStorage
  let customer = null;
  try {
    const rawCustomer = localStorage.getItem('portal_customer');
    if (rawCustomer) {
      customer = JSON.parse(rawCustomer);
    }
  } catch (e) {
    console.warn('Failed to parse portal_customer from localStorage:', e);
  }

  // 3. Hydrate UI elements dynamically
  if (customer) {
    // Customer Name
    const nameEls = document.querySelectorAll('.portal-customer-name, #customer-name-display, #dash-user-name, #header-user-name, #profile-name');
    nameEls.forEach(el => {
      el.textContent = customer.name || 'Shopper';
    });

    // Customer Mobile
    const mobileEls = document.querySelectorAll('.portal-customer-mobile, #customer-mobile-display, #wallet-user-mobile, #profile-mobile');
    mobileEls.forEach(el => {
      el.textContent = customer.mobile_number || customer.mobile || '';
    });

    // 35% MLM Dividend Wallet Balance
    const walletEls = document.querySelectorAll('.portal-wallet-balance, #customer-wallet-display, #wallet-balance-amount');
    walletEls.forEach(el => {
      el.textContent = formatINR(customer.wallet_balance || 0);
    });

    // Unpaid Khata Credit Balances (Pending Dues)
    const duesEls = document.querySelectorAll('.portal-pending-dues, #customer-dues-display, #pending-dues-amount');
    duesEls.forEach(el => {
      el.textContent = formatINR(customer.pending_dues || 0);
    });

    // Status / Badge
    const duesBadge = document.getElementById('pending-dues-badge');
    if (duesBadge) {
      if ((customer.pending_dues || 0) > 0) {
        duesBadge.textContent = 'Active Credit Due';
        duesBadge.className = 'badge-dues-warning';
      } else {
        duesBadge.textContent = 'Clear / No Dues';
        duesBadge.className = 'badge-dues-clear';
      }
    }
  }

  // 4. Fetch live fresh data from API
  fetchFreshPortalData(token);
}

async function fetchFreshPortalData(token) {
  try {
    const res = await fetch('/api/v1/portal/dashboard', {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });

    if (res.status === 401) {
      localStorage.removeItem('portal_token');
      localStorage.removeItem('portal_customer');
      window.location.href = '/portal/login.html';
      return;
    }

    const data = await res.json();
    if (data && data.success && data.user) {
      localStorage.setItem('portal_customer', JSON.stringify({
        ...data.user,
        wallet_balance: data.user.wallet_balance,
        pending_dues: data.user.pending_dues || data.stats?.pending_dues || 0
      }));

      // Re-hydrate with fresh numbers
      const walletEls = document.querySelectorAll('.portal-wallet-balance, #customer-wallet-display, #wallet-balance-amount');
      walletEls.forEach(el => {
        el.textContent = formatINR(data.user.wallet_balance || 0);
      });
    }
  } catch (err) {
    console.warn('Background portal refresh notice:', err);
  }
}
