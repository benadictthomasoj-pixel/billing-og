/**
 * 5-Generation MLM Commission & Dividend Pool Engine
 * All monetary calculations done in Integer Paise.
 */

const COMMISSION_RULES = [
  { level: 0, title: 'Self (Customer)', percentage: 30 },
  { level: 1, title: 'Gen 1 (Direct Sponsor)', percentage: 20 },
  { level: 2, title: 'Gen 2 Upline', percentage: 20 },
  { level: 3, title: 'Gen 3 Upline', percentage: 10 },
  { level: 4, title: 'Gen 4 Upline', percentage: 10 },
  { level: 5, title: 'Gen 5 Upline', percentage: 10 }
];

/**
 * Resolves the 5-generation upline lineage for a customer, protecting against circular references.
 * @param {import('better-sqlite3').Database} db 
 * @param {number} userId 
 * @returns {Array<{ level: number, user_id: number, name: string, mobile: string }>}
 */
function getSponsorLineage(db, userId) {
  const getUserStmt = db.prepare('SELECT id, name, mobile, sponsor_id FROM users WHERE id = ?');
  const customer = getUserStmt.get(userId);
  if (!customer) {
    throw new Error(`Customer with ID ${userId} not found.`);
  }

  const lineage = [];
  // Level 0: Customer themselves
  lineage.push({
    level: 0,
    user_id: customer.id,
    name: customer.name,
    mobile: customer.mobile
  });

  const visited = new Set([customer.id]);
  let currentSponsorId = customer.sponsor_id;
  let currentLevel = 1;

  while (currentSponsorId && currentLevel <= 5) {
    if (visited.has(currentSponsorId)) {
      throw new Error(`Circular sponsor loop detected at User ID ${currentSponsorId}!`);
    }
    visited.add(currentSponsorId);

    const sponsor = getUserStmt.get(currentSponsorId);
    if (!sponsor) {
      break; // Broken sponsor link
    }

    lineage.push({
      level: currentLevel,
      user_id: sponsor.id,
      name: sponsor.name,
      mobile: sponsor.mobile
    });

    currentSponsorId = sponsor.sponsor_id;
    currentLevel++;
  }

  return lineage;
}

/**
 * Calculates net profit, dividend pool, and distribution for cart items and customer.
 * @param {import('better-sqlite3').Database} db
 * @param {number} userId
 * @param {Array<{ product_id: number, quantity: number, selling_price: number, purchase_price: number }>} items
 * @returns {{
 *   netProfit: number,
 *   dividendPool: number,
 *   totalDistributed: number,
 *   companyRetained: number,
 *   distributions: Array<{ level: number, user_id: number, name: string, mobile: string, percentage: number, amount: number }>
 * }}
 */
function calculateCommissions(db, userId, items) {
  // 1. Calculate Net Profit across items
  let totalNetProfit = 0;
  for (const item of items) {
    const profitPerUnit = item.selling_price - item.purchase_price;
    totalNetProfit += profitPerUnit * item.quantity;
  }

  // If net profit is zero or negative, pool is zero
  const dividendPool = totalNetProfit > 0 ? Math.floor(totalNetProfit * 0.35) : 0;

  // 2. Resolve Lineage (Customer + up to 5 uplines)
  const lineage = getSponsorLineage(db, userId);
  const lineageMap = new Map(lineage.map(l => [l.level, l]));

  const distributions = [];
  let totalDistributed = 0;

  // 3. Distribute according to exact rule percentages
  for (const rule of COMMISSION_RULES) {
    const beneficiary = lineageMap.get(rule.level);
    if (beneficiary && dividendPool > 0) {
      const amount = Math.floor((dividendPool * rule.percentage) / 100);
      if (amount > 0) {
        distributions.push({
          level: rule.level,
          user_id: beneficiary.user_id,
          name: beneficiary.name,
          mobile: beneficiary.mobile,
          percentage: rule.percentage,
          amount: amount
        });
        totalDistributed += amount;
      }
    }
  }

  const companyRetained = dividendPool - totalDistributed;

  return {
    netProfit: totalNetProfit,
    dividendPool,
    totalDistributed,
    companyRetained,
    distributions
  };
}

module.exports = {
  COMMISSION_RULES,
  getSponsorLineage,
  calculateCommissions
};
