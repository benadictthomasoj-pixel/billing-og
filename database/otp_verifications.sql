-- ============================================================================
-- Supabase PostgreSQL Schema: otp_verifications Table
-- Retail POS & Inventory Management (5-GEN MLM ENGINE)
-- ============================================================================

-- 1. Create otp_verifications Table
CREATE TABLE IF NOT EXISTS otp_verifications (
  id BIGSERIAL PRIMARY KEY,
  mobile VARCHAR(15) NOT NULL,
  otp_code VARCHAR(10) NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP WITH TIME ZONE
);

-- 2. Add Index on mobile for ultra-fast session lookup during F10 checkout & portal login
CREATE INDEX IF NOT EXISTS idx_otp_verifications_mobile ON otp_verifications (mobile);

-- 3. Add Index on expires_at for efficient TTL cleanup and validation queries
CREATE INDEX IF NOT EXISTS idx_otp_verifications_expires_at ON otp_verifications (expires_at);

-- 4. Enable Row Level Security (RLS) & Define Service Role Access
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow server-side access to otp_verifications" 
ON otp_verifications 
FOR ALL 
USING (true)
WITH CHECK (true);
