/**
 * Real Multi-Process PostgreSQL Concurrency Integration Test Suite
 * 
 * Tests cross-process database concurrency guarantees:
 * 1. Duplicate checkout idempotency (PostgreSQL 23505 unique constraint on client_txn_id)
 * 2. Race-condition-free inventory deduction (prevents overselling via conditional UPDATE)
 * 3. Concurrent Khata payment ledger updates (prevents lost update anomalies)
 * 4. Concurrent payout status transitions (ensures atomic PENDING -> COMPLETED transition)
 * 
 * STRICT SAFETY PROTOCOL:
 * - Requires DISPOSABLE_PG_URL or TEST_DATABASE_URL pointing to localhost or 127.0.0.1.
 * - Live production/remote databases (Supabase, AWS, poolers) are strictly rejected
 *   to prevent data loss, connection pool exhaustion, or lock contention.
 */

const { Client } = require('pg');
const assert = require('assert');

async function runPostgresConcurrencyIntegrationTest() {
  console.log('===============================================================');
  console.log(' Real PostgreSQL Multi-Connection Concurrency Integration Suite');
  console.log(' Scope: Database-level unique constraints, locks, and atomic ops');
  console.log('===============================================================');

  const connectionString = process.env.DISPOSABLE_PG_URL || process.env.TEST_DATABASE_URL;

  if (!connectionString) {
    console.log('\nℹ️ [TEST BLOCKED / SKIPPED] No disposable PostgreSQL instance configured.');
    console.log('  Per Safety Rule 8 & 11: Real database concurrency tests must NEVER run against');
    console.log('  production Supabase or remote cloud poolers.');
    console.log('  To execute against a real isolated local PostgreSQL instance:');
    console.log('    DISPOSABLE_PG_URL="postgresql://postgres:postgres@127.0.0.1:5432/test_db" node test/postgresConcurrencyIntegrationTest.js\n');
    return { skipped: true, reason: 'NO_DISPOSABLE_PG_URL' };
  }

  // Safety Verification: Ensure the database target is local and not remote/production
  const lowerUrl = connectionString.toLowerCase();
  const isLocal = lowerUrl.includes('localhost') || lowerUrl.includes('127.0.0.1') || lowerUrl.includes('::1');
  const isRemote = lowerUrl.includes('supabase') || lowerUrl.includes('pooler') || lowerUrl.includes('aws') || lowerUrl.includes('.com');

  if (!isLocal || isRemote) {
    console.warn('\n⚠️ [SAFETY HALT] Target database is not confirmed to be a local disposable instance.');
    console.warn('  Live concurrency hammer tests are strictly blocked from running against remote databases.\n');
    return { skipped: true, reason: 'REMOTE_DB_REJECTED_BY_SAFETY_GUARD' };
  }

  console.log('\n[Phase 1] Establishing 2 independent PostgreSQL client connections...');
  const client1 = new Client({ connectionString });
  const client2 = new Client({ connectionString });

  await client1.connect();
  await client2.connect();
  console.log('  ✓ Connected Client 1 and Client 2 successfully.');

  let passed = 0;
  let total = 4;

  try {
    // Setup isolated test tables in disposable DB
    await client1.query(`
      DROP TABLE IF EXISTS test_concurrency_invoices, test_concurrency_products, test_concurrency_users, test_concurrency_payouts CASCADE;

      CREATE TABLE test_concurrency_invoices (
        id SERIAL PRIMARY KEY,
        invoice_no VARCHAR(50) NOT NULL,
        client_txn_id VARCHAR(100),
        final_total INTEGER NOT NULL,
        payment_status VARCHAR(20) DEFAULT 'PAID'
      );
      CREATE UNIQUE INDEX test_idx_client_txn_id ON test_concurrency_invoices(client_txn_id) WHERE client_txn_id IS NOT NULL;

      CREATE TABLE test_concurrency_products (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        stock INTEGER NOT NULL
      );
      INSERT INTO test_concurrency_products (id, name, stock) VALUES (1, 'Test Item', 5);

      CREATE TABLE test_concurrency_users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        wallet_balance INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO test_concurrency_users (id, name, wallet_balance) VALUES (37, 'Test Customer', 1000);

      CREATE TABLE test_concurrency_payouts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
      );
      INSERT INTO test_concurrency_payouts (id, user_id, amount, status) VALUES (1, 37, 500, 'PENDING');
    `);

    // ------------------------------------------------------------------------
    // CASE 1: Concurrent Duplicate Checkout with identical client_txn_id
    // ------------------------------------------------------------------------
    console.log('\n[Case 1] Concurrent checkout insertion with duplicate client_txn_id');
    const txnId = 'TXN-CONCURRENT-' + Date.now();
    const query1 = client1.query(
      'INSERT INTO test_concurrency_invoices (invoice_no, client_txn_id, final_total) VALUES ($1, $2, $3) RETURNING id',
      ['INV-001', txnId, 1000]
    );
    const query2 = client2.query(
      'INSERT INTO test_concurrency_invoices (invoice_no, client_txn_id, final_total) VALUES ($1, $2, $3) RETURNING id',
      ['INV-002', txnId, 1000]
    );

    const results = await Promise.allSettled([query1, query2]);
    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected');

    assert.strictEqual(fulfilled.length, 1, 'Exactly one concurrent insertion must succeed');
    assert.strictEqual(rejected.length, 1, 'Exactly one concurrent insertion must be rejected');
    assert.strictEqual(rejected[0].reason.code, '23505', 'Rejection must be PostgreSQL 23505 unique violation');

    console.log('  ✓ PASS: Exactly 1 insert succeeded, second rejected with 23505 unique constraint violation.');
    passed++;

    // ------------------------------------------------------------------------
    // CASE 2: Concurrent Inventory Deduction (Oversell Prevention)
    // ------------------------------------------------------------------------
    console.log('\n[Case 2] Concurrent stock deduction of 5 units (Stock = 5)');
    const deduct1 = client1.query(
      'UPDATE test_concurrency_products SET stock = stock - 5 WHERE id = 1 AND stock >= 5'
    );
    const deduct2 = client2.query(
      'UPDATE test_concurrency_products SET stock = stock - 5 WHERE id = 1 AND stock >= 5'
    );

    const deductResults = await Promise.all([deduct1, deduct2]);
    const successfulDeductions = deductResults.filter(r => r.rowCount === 1);
    const rejectedDeductions = deductResults.filter(r => r.rowCount === 0);

    assert.strictEqual(successfulDeductions.length, 1, 'Only one client can decrement stock');
    assert.strictEqual(rejectedDeductions.length, 1, 'Second client must find stock < 5 and update 0 rows');

    const stockCheck = await client1.query('SELECT stock FROM test_concurrency_products WHERE id = 1');
    assert.strictEqual(stockCheck.rows[0].stock, 0, 'Stock must be exactly 0, never negative');
    console.log('  ✓ PASS: Oversell prevented: 1 transaction updated 5 units, 2nd updated 0 rows; stock = 0.');
    passed++;

    // ------------------------------------------------------------------------
    // CASE 3: Concurrent Khata Payment Ledger Update (No Lost Updates)
    // ------------------------------------------------------------------------
    console.log('\n[Case 3] Concurrent Khata payments (deposit 500 + deposit 500)');
    const pay1 = client1.query('UPDATE test_concurrency_users SET wallet_balance = wallet_balance + 500 WHERE id = 37');
    const pay2 = client2.query('UPDATE test_concurrency_users SET wallet_balance = wallet_balance + 500 WHERE id = 37');

    await Promise.all([pay1, pay2]);
    const balanceCheck = await client1.query('SELECT wallet_balance FROM test_concurrency_users WHERE id = 37');
    assert.strictEqual(balanceCheck.rows[0].wallet_balance, 2000, 'Initial 1000 + 500 + 500 must equal 2000');
    console.log('  ✓ PASS: Atomic arithmetic ledger update: 1000 + 500 + 500 = 2000 (no lost updates).');
    passed++;

    // ------------------------------------------------------------------------
    // CASE 4: Concurrent Payout Completion (Atomic State Transition)
    // ------------------------------------------------------------------------
    console.log('\n[Case 4] Concurrent payout completion attempts for PENDING payout');
    const payout1 = client1.query(
      "UPDATE test_concurrency_payouts SET status = 'COMPLETED' WHERE id = 1 AND status = 'PENDING'"
    );
    const payout2 = client2.query(
      "UPDATE test_concurrency_payouts SET status = 'COMPLETED' WHERE id = 1 AND status = 'PENDING'"
    );

    const payoutResults = await Promise.all([payout1, payout2]);
    const completedPayouts = payoutResults.filter(r => r.rowCount === 1);
    const ignoredPayouts = payoutResults.filter(r => r.rowCount === 0);

    assert.strictEqual(completedPayouts.length, 1, 'Exactly one completion attempt must succeed');
    assert.strictEqual(ignoredPayouts.length, 1, 'Concurrent second attempt must find status != PENDING');
    console.log('  ✓ PASS: Payout atomic transition: exactly 1 process completed the payout; 2nd process updated 0 rows.');
    passed++;

    console.log('\n===============================================================');
    console.log(` ALL ${passed}/${total} POSTGRES CONCURRENCY INTEGRATION TESTS PASSED (100%)`);
    console.log('===============================================================');
    return { passed, total, skipped: false };
  } finally {
    if (client1._connected) {
      await client1.query('DROP TABLE IF EXISTS test_concurrency_invoices, test_concurrency_products, test_concurrency_users, test_concurrency_payouts CASCADE;').catch(() => {});
    }
    await client1.end().catch(() => {});
    await client2.end().catch(() => {});
  }
}

if (require.main === module) {
  runPostgresConcurrencyIntegrationTest()
    .then((result) => {
      if (result && result.skipped) {
        process.exit(0);
      }
    })
    .catch((err) => {
      console.error('Test Suite Failed:', err);
      process.exit(1);
    });
}

module.exports = { runPostgresConcurrencyIntegrationTest };
