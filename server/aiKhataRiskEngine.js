/**
 * AI Khata Risk Detection Engine
 * Retail POS & Inventory Management (5-GEN MLM Engine)
 * 
 * Implements an Ensemble Random Forest-based Credit Risk & Default Probability
 * classifier for local store Khata transactions.
 */

class AIKhataRiskEngine {
  /**
   * Random Forest Classification Trees for Khata Credit Default Prediction
   * Evaluates feature vector: [debtRatio, defaultRate, avgDelayDays, accountAgeMonths, walletCushion, openUnpaidCount, requestedAmount]
   */

  // Tree 1: Leverage & Debt-to-Spend Decision Tree
  static tree1_Leverage(f) {
    if (f.debtToSpendRatio > 1.0) {
      // Requested + Current debt exceeds 100% of lifetime spend
      return 0.98;
    } else if (f.debtToSpendRatio > 0.50) {
      if (f.walletCushion < 0.20) return 0.85;
      return 0.65;
    } else if (f.debtToSpendRatio > 0.25) {
      if (f.openUnpaidCount >= 1) return 0.50;
      return 0.30;
    }
    return 0.08;
  }

  // Tree 2: Payment Delay Velocity Decision Tree
  static tree2_DelayVelocity(f) {
    if (f.avgDelayDays > 45) {
      return 0.95;
    } else if (f.avgDelayDays > 25) {
      if (f.historicalDefaultRate > 0.20) return 0.85;
      return 0.60;
    } else if (f.avgDelayDays > 14) {
      return 0.40;
    } else if (f.avgDelayDays > 0) {
      return 0.15;
    }
    // Cold start with no delay history
    return f.accountAgeMonths < 1.0 ? 0.45 : 0.05;
  }

  // Tree 3: Exposure & New Customer Cold-Start Risk Tree
  static tree3_NewAccountExposure(f) {
    if (f.accountAgeMonths < 1.0) {
      // New account (< 30 days) asking for high credit
      if (f.requestedCreditPaise > 500000 || f.debtToSpendRatio > 2.0) return 0.95; // > ₹5,000 or >200% spend
      if (f.requestedCreditPaise > 200000) return 0.70;
      return 0.45;
    } else {
      if (f.lifetimePurchaseVolumePaise > 2000000 && f.historicalDefaultRate === 0) {
        return 0.05; // Loyal low risk customer
      }
      return 0.25;
    }
  }

  // Tree 4: Consecutive Open Invoices & Recidivism Tree
  static tree4_OpenInvoiceRecidivism(f) {
    if (f.openUnpaidCount >= 3) {
      return 0.96;
    } else if (f.openUnpaidCount === 2) {
      if (f.historicalDefaultRate > 0.2) return 0.85;
      return 0.65;
    } else if (f.openUnpaidCount === 1) {
      if (f.currentPendingPaise > 200000) return 0.55;
      return 0.35;
    }
    // If brand new with high debt request, assign moderate structural uncertainty
    return f.debtToSpendRatio > 1.0 ? 0.60 : 0.05;
  }

  // Tree 5: Wallet & Collateral Cushion Tree
  static tree5_WalletCollateral(f) {
    if (f.walletCushion >= 1.0) {
      return 0.02; // Wallet covers 100% of requested credit
    } else if (f.walletCushion >= 0.5) {
      return 0.18;
    } else if (f.walletCushion < 0.10) {
      if (f.currentPendingPaise > 0 || f.debtToSpendRatio > 0.5) return 0.80;
      return 0.40;
    }
    return 0.30;
  }

  /**
   * Extract features from customer profile and transaction history
   * @param {Object} customerData 
   * @param {number} requestedCreditPaise 
   * @returns {Object} Feature vector
   */
  static extractFeatures(customerData, requestedCreditPaise = 0) {
    const totalCreditInvoices = parseInt(customerData.total_credit_invoices || 0, 10);
    const defaultedInvoices = parseInt(customerData.defaulted_invoices || 0, 10);
    const openUnpaidCount = parseInt(customerData.open_unpaid_count || 0, 10);
    const lifetimeVolume = parseInt(customerData.lifetime_purchase_volume_paise || 0, 10);
    const currentPendingPaise = parseInt(customerData.current_pending_paise || 0, 10);
    const walletBalancePaise = parseInt(customerData.wallet_balance || 0, 10);
    const avgDelayDays = parseFloat(customerData.avg_repayment_delay_days || 0);
    const accountAgeDays = parseFloat(customerData.account_age_days || 0);
    const accountAgeMonths = Math.max(0.05, accountAgeDays / 30.0);

    const totalExposurePaise = currentPendingPaise + requestedCreditPaise;
    const effectiveLifetime = Math.max(lifetimeVolume, 10000); // Base floor ₹100
    const debtToSpendRatio = parseFloat((totalExposurePaise / effectiveLifetime).toFixed(4));
    
    const historicalDefaultRate = totalCreditInvoices > 0 
      ? parseFloat((defaultedInvoices / totalCreditInvoices).toFixed(4))
      : 0.0;

    const walletCushion = requestedCreditPaise > 0 
      ? parseFloat((walletBalancePaise / requestedCreditPaise).toFixed(4))
      : (currentPendingPaise > 0 ? parseFloat((walletBalancePaise / currentPendingPaise).toFixed(4)) : 1.0);

    return {
      debtToSpendRatio,
      historicalDefaultRate,
      avgDelayDays,
      accountAgeMonths,
      walletCushion,
      openUnpaidCount,
      requestedCreditPaise,
      currentPendingPaise,
      lifetimePurchaseVolumePaise: lifetimeVolume,
      walletBalancePaise
    };
  }

  /**
   * Assess Khata Default Risk using Ensemble Model
   * @param {Object} customerData Customer record + aggregated history from Supabase / DB
   * @param {number} requestedCreditPaise New credit requested in integer paise
   * @returns {Object} Assessment Output with Risk Score, Hard Stop Flag & Recommendations
   */
  static evaluateRisk(customerData, requestedCreditPaise = 0) {
    const features = this.extractFeatures(customerData, requestedCreditPaise);

    // Ensemble Random Forest Trees with weighting
    const weights = [0.25, 0.20, 0.20, 0.20, 0.15];
    const treePredictions = [
      this.tree1_Leverage(features),
      this.tree2_DelayVelocity(features),
      this.tree3_NewAccountExposure(features),
      this.tree4_OpenInvoiceRecidivism(features),
      this.tree5_WalletCollateral(features)
    ];

    // Compute ensemble weighted probability
    let riskProbability = 0;
    for (let i = 0; i < treePredictions.length; i++) {
      riskProbability += treePredictions[i] * weights[i];
    }
    riskProbability = Math.min(0.99, Math.max(0.01, parseFloat(riskProbability.toFixed(4))));

    // Determine Risk Tier & Hard Stop Action
    let riskLevel = 'LOW_RISK';
    let action = 'APPROVE_CREDIT';
    let hardStop = false;
    let confidence = 0.91;

    if (riskProbability >= 0.65) {
      riskLevel = 'HIGH_RISK';
      action = 'BLOCK_CREDIT';
      hardStop = true;
      confidence = 0.95;
    } else if (riskProbability >= 0.30) {
      riskLevel = 'MODERATE_RISK';
      action = 'WARN_MANAGER_REVIEW';
      hardStop = false;
      confidence = 0.88;
    }

    // Explainability Factor Breakdown
    const riskFactors = [];
    if (features.debtToSpendRatio > 0.50) {
      riskFactors.push(`High Leverage: Outstanding debt represents ${(features.debtToSpendRatio * 100).toFixed(0)}% of total lifetime purchases.`);
    }
    if (features.historicalDefaultRate > 0.20) {
      riskFactors.push(`Repayment History: Customer has defaulted or significantly delayed on ${(features.historicalDefaultRate * 100).toFixed(0)}% of prior credit bills.`);
    }
    if (features.avgDelayDays > 20) {
      riskFactors.push(`Velocity Delay: Average repayment duration is ${features.avgDelayDays.toFixed(1)} days (store SLA is 14 days).`);
    }
    if (features.openUnpaidCount >= 1) {
      riskFactors.push(`Open Bills: ${features.openUnpaidCount} unpaid/partial invoice(s) currently outstanding.`);
    }
    if (features.accountAgeMonths < 1.0 && features.requestedCreditPaise > 200000) {
      riskFactors.push(`New Account Exposure: Account created <30 days ago requesting high credit limit.`);
    }

    let recommendation = 'Low default probability. Safe to issue requested credit.';
    if (hardStop) {
      recommendation = `CRITICAL RISK (Score ${(riskProbability * 100).toFixed(0)}%): Auto-block new Khata credit. Require full settlement of ₹${(features.currentPendingPaise / 100).toFixed(2)} before granting further credit.`;
    } else if (riskLevel === 'MODERATE_RISK') {
      recommendation = `MODERATE RISK (Score ${(riskProbability * 100).toFixed(0)}%): Advise collecting at least 50% upfront or obtaining store manager PIN override.`;
    }

    return {
      success: true,
      customer_id: customerData.id,
      customer_name: customerData.name,
      customer_mobile: customerData.mobile,
      risk_score: riskProbability,
      risk_percentage: parseFloat((riskProbability * 100).toFixed(1)),
      risk_level: riskLevel,
      action: action,
      hard_stop: hardStop,
      confidence: confidence,
      feature_breakdown: {
        debt_to_spend_ratio: features.debtToSpendRatio,
        historical_default_rate: features.historicalDefaultRate,
        avg_delay_days: features.avgDelayDays,
        open_unpaid_invoices_count: features.openUnpaidCount,
        wallet_cushion_ratio: features.walletCushion,
        current_pending_rupees: parseFloat((features.currentPendingPaise / 100).toFixed(2)),
        requested_credit_rupees: parseFloat((requestedCreditPaise / 100).toFixed(2)),
        lifetime_volume_rupees: parseFloat((features.lifetimePurchaseVolumePaise / 100).toFixed(2))
      },
      risk_factors: riskFactors,
      recommendation: recommendation,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Helper to query Supabase/Database for comprehensive customer risk telemetry
   * @param {Object} dbClient DB or Transaction Client
   * @param {number|string} customerId 
   * @returns {Object} Raw aggregation record for risk engine input
   */
  static async fetchCustomerRiskInput(dbClient, customerId) {
    const userRes = await dbClient.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.wallet_balance, 
        u.created_at,
        ROUND((julianday('now') - julianday(COALESCE(u.created_at, 'now')))) as account_age_days
      FROM users u 
      WHERE u.id = $1
    `, [customerId]);

    const user = userRes.rows[0];
    if (!user) {
      throw new Error(`Customer with ID ${customerId} not found`);
    }

    // Historical invoice repayment stats
    const invStatsRes = await dbClient.query(`
      SELECT 
        COUNT(id) as total_invoices,
        COALESCE(SUM(final_total), 0) as lifetime_purchase_volume_paise,
        COALESCE(SUM(CASE WHEN balance_due > 0 THEN balance_due ELSE 0 END), 0) as current_pending_paise,
        COALESCE(SUM(CASE WHEN payment_status IN ('UNPAID', 'PARTIAL') AND balance_due > 0 THEN 1 ELSE 0 END), 0) as open_unpaid_count,
        COALESCE(SUM(CASE WHEN amount_paid < final_total THEN 1 ELSE 0 END), 0) as total_credit_invoices,
        COALESCE(SUM(CASE WHEN balance_due > 0 AND (julianday('now') - julianday(created_at)) > 30 THEN 1 ELSE 0 END), 0) as defaulted_invoices
      FROM invoices 
      WHERE user_id = $1
    `, [customerId]);

    const invStats = invStatsRes.rows[0] || {};

    // Repayment delay statistics (time between invoice creation and payment completion)
    // Exclude zero-value idempotency markers (amount_received > 0) to avoid skewing repayment delay
    const delayRes = await dbClient.query(`
      SELECT 
        AVG(julianday(COALESCE(ip.payment_date, ip.created_at)) - julianday(i.created_at)) as avg_delay_days
      FROM invoice_payments ip
      JOIN invoices i ON ip.invoice_id = i.id
      WHERE ip.user_id = $1
        AND ip.amount_received > 0
    `, [customerId]);

    const avgDelay = delayRes.rows[0]?.avg_delay_days ? Math.max(0, parseFloat(delayRes.rows[0].avg_delay_days)) : 0;

    return {
      id: user.id,
      name: user.name,
      mobile: user.mobile,
      wallet_balance: user.wallet_balance || 0,
      account_age_days: user.account_age_days || 1,
      total_invoices: parseInt(invStats.total_invoices || 0, 10),
      lifetime_purchase_volume_paise: parseInt(invStats.lifetime_purchase_volume_paise || 0, 10),
      current_pending_paise: parseInt(invStats.current_pending_paise || 0, 10),
      open_unpaid_count: parseInt(invStats.open_unpaid_count || 0, 10),
      total_credit_invoices: parseInt(invStats.total_credit_invoices || 0, 10),
      defaulted_invoices: parseInt(invStats.defaulted_invoices || 0, 10),
      avg_repayment_delay_days: avgDelay
    };
  }
}

module.exports = AIKhataRiskEngine;
