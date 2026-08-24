/**
 * Hardware Barcode Scanner Keyboard Wedge Listener
 * Intercepts high-speed barcode gun keystrokes and auto-adds items to POS cart.
 */

const BarcodeScanner = {
  buffer: '',
  lastKeyTime: 0,
  scannerThresholdMs: 60, // Scanners type very quickly (<50ms per char)
  minBarcodeLength: 3,

  init(onScanCallback) {
    this.onScan = onScanCallback;
    this.bindEvents();
    this.updateIndicator(true);
  },

  bindEvents() {
    window.addEventListener('keydown', (e) => {
      const now = Date.now();
      const timeDiff = now - this.lastKeyTime;
      this.lastKeyTime = now;

      // If key is Enter, evaluate buffer
      if (e.key === 'Enter') {
        if (this.buffer.length >= this.minBarcodeLength) {
          const scannedCode = this.buffer.trim();
          this.buffer = '';
          
          // Trigger scan handler
          if (this.onScan) {
            e.preventDefault();
            this.triggerBeep();
            this.flashScannerIndicator();
            this.onScan(scannedCode);
            return;
          }
        }
        this.buffer = '';
        return;
      }

      // Ignore special non-character keys (Shift, Ctrl, Alt, F1-F12, etc.)
      if (e.key.length !== 1) {
        return;
      }

      // If delay between keys was too long (human typing outside input), reset buffer
      if (timeDiff > 250 && this.buffer.length > 0) {
        this.buffer = '';
      }

      // Append printable character
      this.buffer += e.key;
    });
  },

  triggerBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch (err) {
      // Audio context might be restricted before user gesture
    }
  },

  flashScannerIndicator() {
    const el = document.getElementById('scanner-indicator');
    if (el) {
      el.style.backgroundColor = 'rgba(16, 185, 129, 0.4)';
      el.style.borderColor = '#10b981';
      setTimeout(() => {
        el.style.backgroundColor = '';
        el.style.borderColor = '';
      }, 300);
    }
  },

  updateIndicator(active) {
    const el = document.getElementById('scanner-indicator');
    if (el) {
      el.innerHTML = active 
        ? `<i class="fa-solid fa-barcode text-emerald"></i> Scanner Active`
        : `<i class="fa-solid fa-barcode text-muted"></i> Scanner Idle`;
    }
  }
};
