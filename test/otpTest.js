const assert = require('assert');
const express = require('express');
const otpRouter = require('../server/routes/otp');

async function runOtpTests() {
  console.log('--- Starting SMS OTP Verification & Session Locking Route Tests ---');

  // Test 1: Send OTP
  const sendReq = {
    body: {
      mobile: '9876543210',
      name: 'Rohan Verma'
    }
  };

  let sendResponse = null;
  const sendRes = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      sendResponse = payload;
      return this;
    }
  };

  // Execute /send handler
  const sendLayer = otpRouter.stack.find(s => s.route && s.route.path === '/send');
  await sendLayer.route.stack[0].handle(sendReq, sendRes);

  assert(sendResponse, 'Response received from /send');
  assert.strictEqual(sendResponse.success, true, 'OTP send succeeded');
  assert.strictEqual(sendResponse.expires_in_seconds, 300, '5-minute expiry');
  assert(sendResponse.debug_otp, '6-digit OTP code returned in debug');
  console.log(`✓ 6-Digit OTP generated & dispatched via mock SMS gateway: [${sendResponse.debug_otp}]`);

  // Test 2: Verify OTP
  const verifyReq = {
    body: {
      mobile: '9876543210',
      otp_code: sendResponse.debug_otp,
      name: 'Rohan Verma'
    }
  };

  let verifyResponse = null;
  const verifyRes = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      verifyResponse = payload;
      return this;
    }
  };

  const verifyLayer = otpRouter.stack.find(s => s.route && s.route.path === '/verify');
  await verifyLayer.route.stack[0].handle(verifyReq, verifyRes);

  assert(verifyResponse, 'Response received from /verify');
  assert.strictEqual(verifyResponse.success, true, 'OTP verification succeeded');
  assert.strictEqual(verifyResponse.verified, true, 'Verified flag true');
  assert(verifyResponse.customer, 'Customer object returned to lock session');
  assert.strictEqual(verifyResponse.customer.mobile, '9876543210', 'Customer mobile matches');

  console.log(`✓ Customer verified and prepared for POS active session lock: ID ${verifyResponse.customer.id || 'Active'}`);
  console.log('--- ALL SMS OTP ROUTE TESTS PASSED 100% ---');
}

runOtpTests().catch(err => {
  console.error('OTP Route Test Error:', err);
  process.exit(1);
});
