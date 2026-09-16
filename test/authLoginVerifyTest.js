const assert = require('assert');
const otpRouter = require('../server/routes/otp');
const authRouter = require('../server/routes/auth');

async function runAuthLoginVerifyTests() {
  console.log('--- Starting Real OTP Login & Customer Details Fetch Tests ---');

  const testMobile = '9811223344';

  // 1. Generate & Send OTP
  const sendReq = { body: { mobile: testMobile, name: 'Vikram Singh' } };
  let sendResult = null;
  const sendRes = {
    status(code) { this.statusCode = code; return this; },
    json(payload) { sendResult = payload; return this; }
  };
  const sendLayer = otpRouter.stack.find(s => s.route && s.route.path === '/send');
  await sendLayer.route.stack[0].handle(sendReq, sendRes);

  assert.strictEqual(sendResult.success, true, 'OTP generated successfully');
  const otpCode = sendResult.debug_otp;
  assert(otpCode, 'OTP code present');
  console.log(`✓ Step 1: 6-Digit OTP generated: [${otpCode}] for +91 ${testMobile}`);

  // 2. Test Invalid OTP
  const invalidReq = { body: { mobile_number: testMobile, otp_code: '000000' } };
  let invalidResult = null;
  const invalidRes = {
    status(code) { this.statusCode = code; return this; },
    json(payload) { invalidResult = payload; return this; }
  };
  const authLayer = authRouter.stack.find(s => s.route && s.route.path === '/login-verify');
  await authLayer.route.stack[0].handle(invalidReq, invalidRes);

  assert.strictEqual(invalidRes.statusCode, 400, 'Invalid OTP returns 400 status');
  assert.strictEqual(invalidResult.message, 'Invalid or expired OTP.', 'Invalid message verified');
  console.log('✓ Step 2: Invalid OTP correctly rejected with 400 "Invalid or expired OTP."');

  // 3. Test Valid OTP Verification & Customer Profile Fetch
  const validReq = { body: { mobile_number: testMobile, otp_code: otpCode, name: 'Vikram Singh' } };
  let validResult = null;
  const validRes = {
    status(code) { this.statusCode = code; return this; },
    json(payload) { validResult = payload; return this; }
  };
  await authLayer.route.stack[0].handle(validReq, validRes);

  assert.strictEqual(validRes.statusCode, 200, 'Valid OTP returns 200 status');
  assert.strictEqual(validResult.success, true, 'Success flag true');
  assert(validResult.customer, 'Customer profile payload exists');
  assert.strictEqual(validResult.customer.mobile_number, testMobile, 'Mobile number matches');
  assert(validResult.customer.wallet_balance !== undefined, 'Wallet balance exists');
  assert(validResult.customer.pending_dues !== undefined, 'Pending dues exists');
  console.log(`✓ Step 3: Customer profile fetched successfully:`, validResult.customer);

  console.log('--- ALL AUTH LOGIN-VERIFY TESTS PASSED 100% ---');
}

runAuthLoginVerifyTests().catch(err => {
  console.error('Auth Login Verify Test Error:', err);
  process.exit(1);
});
