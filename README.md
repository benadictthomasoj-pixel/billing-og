# Retail POS & Inventory Management (5-GEN MLM Engine)

This system modernizes small retail shops by transforming their customer base into an active marketing network via a 35% dividend pool. Engineered specifically for the **C29 Design Thinking for AI-Powered Problem Solving** assessment, it targets the critical revenue leaks small shopkeepers face from manual Khata (credit) ledgers and an inability to compete with large supermarket advertising.

---

## Core Architecture & AI Integration

* **AI Khata Risk Detection:** A Random Forest classification model that analyzes historical customer repayment data.
  * **Input:** Fetches unpaid balances, repayment duration timelines, and spending history from Supabase / database.
  * **Processing:** Evaluates a 5-tree decision ensemble calculating default risk probability $P(\text{Default}) \in [0.0, 1.0]$.
  * **Output:** Triggers an instant UI alert / hard-stop modal (`BLOCK_CREDIT`) preventing the cashier from issuing new partial credit to high-risk customers.

* **5-Generation MLM Engine:** Distributes a 35% profit cap across a dynamic generation split (Self: 30%, Gen 1: 20%, Gen 2: 20%, Gen 3: 10%, Gen 4: 10%, Gen 5: 10%) to incentivize organic customer referrals.

* **Khata Commission Freezing:** Acts as a strict financial guard by locking all MLM commissions until a customer's Khata invoice is 100% settled, eliminating profit leaks from premature payouts on unpaid credit.

* **Strict Integer Pre-processing:** Converts all financial data into integer paise (1 INR = 100 paise) to prevent IEEE-754 floating-point rounding errors during atomic database transactions.

* **Reverse GST & Fast Checkout:** Features an automated inclusive-tax math engine and an `F10` "Save Without Print" keyboard bypass to accelerate checkout queues and eliminate wasted thermal receipt paper.

* **Building-Wide Offline-First Auto-Sync Engine:** Employs an IndexedDB local queue (`pending_bills`) and automated background sync engine. Handles internet drops and power cuts without interrupting billing; generates offline receipts instantly, buffers transactions, and auto-syncs sequentially to Supabase upon reconnection with strict HTTP 201 verification.

* **Privacy-Masked Search:** Automatically masks customer mobile numbers (e.g., `+91 ******3215`) on the POS dashboard to ensure data privacy at the physical billing counter.

---

## Tech Stack

* **Backend:** Node.js (Express)
* **Database:** Supabase (PostgreSQL) Cloud Sync / Local Cache with Dual-Mode Pooler & REST Gateway
* **Frontend:** HTML5, Vanilla CSS, Tailwind CSS (Glassmorphism & SaaS Themes)
* **AI/ML:** Random Forest / Ensemble Decision Tree Classification Engine (`server/aiKhataRiskEngine.js`)

---

## Installation & Setup

1. **Clone the repository and navigate to the project directory:**
   ```bash
   git clone <repository_url>
   cd "billing logic"
   ```

2. **Install required dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Create a `.env` file at the root and inject your Supabase PostgreSQL cloud credentials:
   ```env
   PORT=3000
   DATABASE_URL=postgresql://postgres.xxx:yyy@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
   SUPABASE_URL=https://xxx.supabase.co
   SUPABASE_KEY=eyJhbGciOi...
   ```

4. **Run the Full Test Suite:**
   ```bash
   npm test
   ```
   *(Executes Commission, Payout, Discount, Inventory, Khata Dues, and AI Khata Risk unit tests)*

5. **Start the Backend Server:**
   ```bash
   npm start
   ```

6. **Access the Interfaces:**
   * **POS Terminal:** `http://localhost:3000`
   * **Customer & Referral Portal:** `http://localhost:3000/portal`

*(Note: For offline field deployment, ensure a 4G USB cellular dongle is available as a backup pipeline to maintain cloud sync if local internet drops).*

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `F2` | Focus Customer Search / Mobile Lookup |
| `F10` | Fast Checkout (Save Without Print) |
| `F9` | Checkout & Print Thermal / A4 Bill |
| `Enter` | Barcode Scan / Add Product to Cart |

---

## C29 Assessment Deliverables

This repository serves as the working prototype supporting the mandated C29 deliverables:
* **The A3 Awareness Poster**
* **The 6–10 Slide Presentation Deck**
* **The 8–12 Minute OBS Studio Field Observation Video**

The complete AI feedback loop, stakeholder persona validation, and root-cause analyses are fully documented within the project architecture and presentation deck.
