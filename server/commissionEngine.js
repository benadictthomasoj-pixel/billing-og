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
 * @param {object} db - PostgreSQL Pool or Client
 * @param {number} userId 
 * @returns {Promise<Array<{ level: number, user_id: number, name: string, mobile: string }>>}
 */
async function getSponsorLineage(db, userId, initialCustomer = null) {
  let customer = initialCustomer;
  if (!customer || customer.id !== userId) {
    const customerRes = await db.query('SELECT id, name, mobile, sponsor_id FROM users WHERE id = $1', [userId]);
    customer = customerRes.rows ? customerRes.rows[0] : null;
  }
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

  if (!customer.sponsor_id) {
    return lineage;
  }

  const visited = new Set([customer.id]);
  let currentSponsorId = customer.sponsor_id;
  let currentLevel = 1;

  while (currentSponsorId && currentLevel <= 5) {
    if (visited.has(currentSponsorId)) {
      throw new Error(`Circular sponsor loop detected at User ID ${currentSponsorId}!`);
    }
    visited.add(currentSponsorId);

    const sponsorRes = await db.query('SELECT id, name, mobile, sponsor_id FROM users WHERE id = $1', [currentSponsorId]);
    const sponsor = sponsorRes.rows ? sponsorRes.rows[0] : null;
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
 * Discount directly reduces company's net profit:
 * Adjusted Net Profit = max(0, sum((Selling Price - Purchase Price) * Qty) - Discount)
 * Dividend Pool = Adjusted Net Profit * 0.35
 * 
 * @param {object} db - PostgreSQL Pool or Client
 * @param {number} userId
 * @param {Array<{ product_id: number, quantity: number, selling_price: number, purchase_price: number }>} items
 * @param {number} [discountAmount=0] Invoice-level discount in paise
 * @param {object} [initialCustomer=null] Optional pre-loaded customer object
 * @param {string} [paymentStatus='PAID'] Invoice payment status ('PAID', 'PARTIAL', 'UNPAID')
 * @returns {Promise<{
 *   grossProfit: number,
 *   netProfit: number,
 *   discountAmount: number,
 *   dividendPool: number,
 *   totalDistributed: number,
 *   companyRetained: number,
 *   isLocked: boolean,
 *   commissionPaid: number,
 *   distributions: Array<{ level: number, user_id: number, name: string, mobile: string, percentage: number, amount: number }>
 * }>}
 */
async function calculateCommissions(db, userId, items, discountAmount = 0, initialCustomer = null, paymentStatus = 'PAID') {
  // 1. Calculate Gross Profit across items
  let totalGrossProfit = 0;
  for (const item of items) {
    const profitPerUnit = item.selling_price - item.purchase_price;
    totalGrossProfit += profitPerUnit * item.quantity;
  }

  // 2. Discount directly reduces company's net profit (cannot drop below zero)
  const discountPaise = Math.max(0, Math.round(Number(discountAmount) || 0));
  const netProfit = Math.max(0, totalGrossProfit - discountPaise);

  // 3. Dividend Pool: 35% of Adjusted Net Profit
  const dividendPool = netProfit > 0 ? Math.floor(netProfit * 0.35) : 0;

  // 4. Resolve Lineage (Customer + up to 5 uplines)
  const lineage = await getSponsorLineage(db, userId, initialCustomer);
  const lineageMap = new Map(lineage.map(l => [l.level, l]));

  const distributions = [];
  let totalDistributed = 0;

  // 5. Distribute according to exact rule percentages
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

  // 6. If a generation is missing, company retains that percentage
  const companyRetained = dividendPool - totalDistributed;

  // 7. Khata Guard: Lock commissions if invoice is unpaid or partially paid
  const isLocked = paymentStatus !== 'PAID';
  const commissionPaid = isLocked ? 0 : 1;

  return {
    grossProfit: totalGrossProfit,
    netProfit,
    discountAmount: discountPaise,
    dividendPool,
    totalDistributed,
    companyRetained,
    isLocked,
    commissionPaid,
    distributions
  };
}

module.exports = {
  COMMISSION_RULES,
  getSponsorLineage,
  calculateCommissions
};
