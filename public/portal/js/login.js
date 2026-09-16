/**
 * Mobile Portal Login Handler
 * Captures mobile_number & otp_code, calls POST /api/auth/login-verify,
 * saves session to localStorage, and redirects to dashboard.
 */

document.addEventListener('DOMContentLoaded', () => {
  const loginForm = document.getElementById('portal-login-form') || document.getElementById('login-form');
  const btnVerifyOtp = document.getElementById('btn-verify-otp');
  const mobileInput = document.getElementById('login-mobile');
  const otpInput = document.getElementById('login-otp');

  async function handleLoginVerify(e) {
    if (e) e.preventDefault();

    const mobile_number = mobileInput ? mobileInput.value.trim() : '';
    const otp_code = otpInput ? otpInput.value.trim() : '';

    if (!mobile_number || mobile_number.length < 10) {
      showPortalToast('Please enter a valid 10-digit mobile number', 'warning');
      return;
    }

    if (!otp_code) {
      showPortalToast('Please enter the 6-digit OTP code', 'warning');
      return;
    }

    if (btnVerifyOtp) {
      btnVerifyOtp.disabled = true;
      btnVerifyOtp.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Verifying...';
    }

    try {
      // POST /api/auth/login-verify
      const response = await fetch('/api/auth/login-verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          mobile_number,
          otp_code
        })
      });

      const data = await response.json();

      if (!response.ok || data.success === false) {
        // Red error toast on UI for invalid / expired OTP (400 error)
        showPortalToast(data.message || 'Invalid or expired OTP.', 'error');
        return;
      }

      // Save token and customer object to localStorage
      localStorage.setItem('portal_token', data.token);
      localStorage.setItem('portal_customer', JSON.stringify(data.customer));

      showPortalToast(`Welcome, ${data.customer.name || 'Shopper'}!`, 'success');

      // Auto redirect to dashboard
      setTimeout(() => {
        if (window.location.pathname.includes('/portal')) {
          if (window.Portal && typeof window.Portal.showMainApp === 'function') {
            window.Portal.token = data.token;
            window.Portal.user = data.customer;
            window.Portal.showMainApp();
            window.Portal.loadDashboard();
          } else {
            window.location.href = '/portal/dashboard.html';
          }
        } else {
          window.location.href = '/portal/dashboard.html';
        }
      }, 300);

    } catch (err) {
      showPortalToast(err.message || 'Network error during login verification', 'error');
    } finally {
      if (btnVerifyOtp) {
        btnVerifyOtp.disabled = false;
        btnVerifyOtp.innerHTML = 'Verify & Login <i class="fa-solid fa-shield-check ml-1"></i>';
      }
    }
  }

  if (loginForm) {
    loginForm.addEventListener('submit', handleLoginVerify);
  }
  if (btnVerifyOtp) {
    btnVerifyOtp.addEventListener('click', handleLoginVerify);
  }
});

function showPortalToast(message, type = 'info') {
  const toast = document.getElementById('portal-toast');
  if (toast) {
    toast.textContent = message;
    toast.className = `portal-toast show portal-toast-${type}`;
    setTimeout(() => {
      toast.className = 'portal-toast';
    }, 3500);
  } else {
    console.log(`[Toast ${type}]: ${message}`);
  }
}
