const assert = require('assert');
const AIKhataRiskEngine = require('../server/aiKhataRiskEngine');

console.log('================================================================');
console.log('🤖 AI KHATA RISK DETECTION ENGINE (Random Forest Classifier)');
console.log('Testing Input Extraction, Risk Probability Scoring & Hard Stop');
console.log('================================================================\n');

async function runAIRiskTests() {
  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}`);
      console.error(err);
    }
  }

  // 1. Test Low-Risk Loyal Customer Profile
  test('Case 1: Low-Risk Loyal Customer (Prompt Repayments, Low Leverage)', () => {
    const loyalCustomer = {
      id: 101,
      name: 'Ramesh Kumar (Regular)',
      mobile: '9876543210',
      wallet_balance: 50000, // ₹500
      account_age_days: 180, // 6 months active
      total_invoices: 25,
      lifetime_purchase_volume_paise: 5000000, // ₹50,000 lifetime spend
      current_pending_paise: 0,
      open_unpaid_count: 0,
      total_credit_invoices: 8,
      defaulted_invoices: 0,
      avg_repayment_delay_days: 4.5
    };

    const requestedCreditPaise = 150000; // ₹1,500 new credit
    const result = AIKhataRiskEngine.evaluateRisk(loyalCustomer, requestedCreditPaise);

    assert.strictEqual(result.risk_level, 'LOW_RISK');
    assert.strictEqual(result.action, 'APPROVE_CREDIT');
    assert.strictEqual(result.hard_stop, false);
    assert.ok(result.risk_score < 0.35, `Expected risk score < 0.35, got ${result.risk_score}`);
    assert.ok(result.confidence > 0.85);
  });

  // 2. Test Moderate-Risk Customer Profile (Growing Dues, Mild Repayment Delays)
  test('Case 2: Moderate-Risk Customer (Mild Delays, 1 Open Bill)', () => {
    const moderateCustomer = {
      id: 102,
      name: 'Sunil Sharma',
      mobile: '9876543211',
      wallet_balance: 10000, // ₹100
      account_age_days: 60, // 2 months
      total_invoices: 6,
      lifetime_purchase_volume_paise: 800000, // ₹8,000
      current_pending_paise: 250000, // ₹2,500 pending
      open_unpaid_count: 1,
      total_credit_invoices: 3,
      defaulted_invoices: 0,
      avg_repayment_delay_days: 28.0 // 28 days delay
    };

    const requestedCreditPaise = 200000; // ₹2,000 new credit
    const result = AIKhataRiskEngine.evaluateRisk(moderateCustomer, requestedCreditPaise);

    assert.strictEqual(result.risk_level, 'MODERATE_RISK');
    assert.strictEqual(result.action, 'WARN_MANAGER_REVIEW');
    assert.strictEqual(result.hard_stop, false);
    assert.ok(result.risk_score >= 0.35 && result.risk_score < 0.70, `Expected risk score between 0.35 and 0.70, got ${result.risk_score}`);
    assert.ok(result.risk_factors.length > 0);
  });

  // 3. Test High-Risk Default Customer (Hard Stop Triggered)
  test('Case 3: High-Risk Default Customer (Multiple Overdue Bills, High Debt-to-Spend)', () => {
    const highRiskCustomer = {
      id: 103,
      name: 'Vikas Dubey (Overdue)',
      mobile: '9876543212',
      wallet_balance: 0,
      account_age_days: 45,
      total_invoices: 4,
      lifetime_purchase_volume_paise: 500000, // ₹5,000
      current_pending_paise: 450000, // ₹4,500 pending
      open_unpaid_count: 3,
      total_credit_invoices: 3,
      defaulted_invoices: 2,
      avg_repayment_delay_days: 52.0 // > 50 days delay
    };

    const requestedCreditPaise = 300000; // ₹3,000 additional credit
    const result = AIKhataRiskEngine.evaluateRisk(highRiskCustomer, requestedCreditPaise);

    assert.strictEqual(result.risk_level, 'HIGH_RISK');
    assert.strictEqual(result.action, 'BLOCK_CREDIT');
    assert.strictEqual(result.hard_stop, true);
    assert.ok(result.risk_score >= 0.70, `Expected risk score >= 0.70, got ${result.risk_score}`);
    assert.ok(result.risk_factors.length >= 2, 'Expected multiple risk factors identified');
  });

  // 4. Test New Account Cold-Start High Exposure Risk
  test('Case 4: New Account Cold-Start (Day 2 account requesting ₹6,000 credit)', () => {
    const brandNewCustomer = {
      id: 104,
      name: 'New Shopper',
      mobile: '9876543213',
      wallet_balance: 0,
      account_age_days: 2,
      total_invoices: 1,
      lifetime_purchase_volume_paise: 50000,
      current_pending_paise: 0,
      open_unpaid_count: 0,
      total_credit_invoices: 0,
      defaulted_invoices: 0,
      avg_repayment_delay_days: 0
    };

    const requestedCreditPaise = 600000; // ₹6,000 requested credit
    const result = AIKhataRiskEngine.evaluateRisk(brandNewCustomer, requestedCreditPaise);

    assert.strictEqual(result.risk_level, 'HIGH_RISK');
    assert.strictEqual(result.hard_stop, true);
    assert.ok(result.risk_score >= 0.70);
  });

  console.log(`\nAI Khata Risk Test Results: ${passed}/${total} Passed.`);
  if (passed === total) {
    console.log('🎉 ALL AI RISK PIPELINE TESTS PASSED 100%!');
  } else {
    process.exit(1);
  }
}

runAIRiskTests();
