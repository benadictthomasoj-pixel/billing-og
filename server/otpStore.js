const memoryOtpCache = new Map();

const OtpStore = {
  set(mobile, data) {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    memoryOtpCache.set(clean, {
      ...data,
      mobile: clean
    });
  },

  get(mobile) {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    return memoryOtpCache.get(clean) || null;
  },

  markVerified(mobile) {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    const item = memoryOtpCache.get(clean);
    if (item) {
      item.is_verified = true;
      item.verified_at = new Date().toISOString();
    }
  },

  delete(mobile) {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    memoryOtpCache.delete(clean);
  }
};

module.exports = OtpStore;
