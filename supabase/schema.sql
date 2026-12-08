-- ============================================================
-- FinanceTracker — Full Production Schema (v2)
-- Supports:
--   • Live Historical Wallets + Atomic Income / Expense / Transfer Ledger
--   • Custom User Categories + Global Default Categories
--   • Split / Shared Expense Tagging & Reimbursements
--   • Recurring Subscription Rules + Auto-Logging RPC (+ optional pg_cron)
--   • Atomic Savings Goal Transfers
-- Safe to run on a fresh database or re-run idempotently on existing DB.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ============================================================
-- 1. TABLE: user_profiles
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  name TEXT,
  monthly_budget NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monthly_budget >= 0),
  alert_threshold INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold BETWEEN 50 AND 95),
  cash_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cash_balance >= 0),
  upi_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (upi_balance >= 0),
  card_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (card_balance >= 0),
  email_alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  daily_digest_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  dark_mode BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_mode BOOLEAN NOT NULL DEFAULT FALSE,
  pin_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Legacy columns kept for backward compatibility only; savings_goals table is used instead.
  savings_goal_name TEXT,
  savings_target_amount NUMERIC(12,2) DEFAULT 0,
  savings_current_amount NUMERIC(12,2) DEFAULT 0,
  savings_target_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS email_alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS daily_digest_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS dark_mode BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS privacy_mode BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS pin_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profile_non_negative;
ALTER TABLE public.user_profiles ADD CONSTRAINT chk_profile_non_negative
  CHECK (
    monthly_budget >= 0
    AND cash_balance >= 0
    AND upi_balance >= 0
    AND card_balance >= 0
    AND alert_threshold BETWEEN 50 AND 95
  );

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile"   ON public.user_profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.user_profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.user_profiles;

CREATE POLICY "Users can view own profile"
  ON public.user_profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
  ON public.user_profiles FOR INSERT
  WITH CHECK (auth.uid() = id AND COALESCE(pin_enabled, FALSE) = FALSE);

CREATE POLICY "Users can update own profile"
  ON public.user_profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Guard sensitive pin_enabled column against direct client spoofing
CREATE OR REPLACE FUNCTION public.guard_user_profile_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.pin_enabled IS DISTINCT FROM OLD.pin_enabled
     AND COALESCE(current_setting('app.pin_rpc', true), '') <> '1' THEN
    RAISE EXCEPTION 'pin_enabled can only be modified through PIN security RPCs';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_profile_update ON public.user_profiles;
CREATE TRIGGER trg_guard_user_profile_update
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_update();

-- ============================================================
-- 1b. TABLE: user_security (Zero direct client access — bcrypt PIN & lockout)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_security (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  pin_hash TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_security ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_security FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.user_security TO service_role;

-- ============================================================
-- TRIGGER: auto-create user profile on Supabase auth signup
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, email, name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
      NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
      split_part(NEW.email, '@', 1)
    )
  )
  
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- 2. TABLE: categories (global defaults + user custom categories)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  default_type TEXT NOT NULL CHECK (default_type IN ('necessary', 'unnecessary')),
  color TEXT NOT NULL DEFAULT '#6B7280',
  sort_order INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- Migrate single global UNIQUE(name) constraint -> partial unique indexes so users can create custom categories
ALTER TABLE public.categories DROP CONSTRAINT IF EXISTS categories_name_key;
DROP INDEX IF EXISTS idx_categories_global_name;
DROP INDEX IF EXISTS idx_categories_user_name;
CREATE UNIQUE INDEX idx_categories_global_name ON public.categories (name) WHERE user_id IS NULL;
CREATE UNIQUE INDEX idx_categories_user_name   ON public.categories (user_id, LOWER(name)) WHERE user_id IS NOT NULL;

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view categories"          ON public.categories;
DROP POLICY IF EXISTS "Users can view global or own cats"   ON public.categories;
DROP POLICY IF EXISTS "Users can insert own categories"     ON public.categories;
DROP POLICY IF EXISTS "Users can update own categories"     ON public.categories;
DROP POLICY IF EXISTS "Users can delete own categories"     ON public.categories;

CREATE POLICY "Users can view global or own cats"
  ON public.categories FOR SELECT
  USING (user_id IS NULL OR auth.uid() = user_id);

CREATE POLICY "Users can insert own categories"
  ON public.categories FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own categories"
  ON public.categories FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own categories"
  ON public.categories FOR DELETE
  USING (auth.uid() = user_id);

-- Seed/update default global categories safely using partial unique index
INSERT INTO public.categories (user_id, name, icon, default_type, color, sort_order) VALUES
  (NULL, 'Food',          '🍕', 'necessary',   '#F97316', 1),
  (NULL, 'Transport',     '🚗', 'necessary',   '#3B82F6', 2),
  (NULL, 'Shopping',      '🛍️', 'unnecessary', '#A855F7', 3),
  (NULL, 'Rent',          '🏠', 'necessary',   '#22C55E', 4),
  (NULL, 'Health',        '💊', 'necessary',   '#EF4444', 5),
  (NULL, 'Entertainment', '🎬', 'unnecessary', '#F59E0B', 6),
  (NULL, 'Subscriptions', '📱', 'unnecessary', '#EC4899', 7),
  (NULL, 'Other',         '📦', 'necessary',   '#6B7280', 8)
ON CONFLICT (name) WHERE user_id IS NULL DO UPDATE SET
  icon = EXCLUDED.icon,
  default_type = EXCLUDED.default_type,
  color = EXCLUDED.color,
  sort_order = EXCLUDED.sort_order;

-- ============================================================
-- 3. TABLE: transactions (expenses, income credits, wallet transfers, splits)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  type TEXT NOT NULL CHECK (type IN ('necessary', 'unnecessary')),
  entry_kind TEXT NOT NULL DEFAULT 'expense' CHECK (entry_kind IN ('expense', 'income', 'transfer')),
  income_source TEXT CHECK (income_source IS NULL OR char_length(income_source) <= 60),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  payment_method TEXT NOT NULL DEFAULT 'upi' CHECK (payment_method IN ('cash', 'upi', 'card')),
  to_payment_method TEXT CHECK (to_payment_method IS NULL OR to_payment_method IN ('cash', 'upi', 'card')),
  merchant_name TEXT CHECK (merchant_name IS NULL OR char_length(merchant_name) <= 120),
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  wallet_applied BOOLEAN NOT NULL DEFAULT FALSE,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  split_with TEXT CHECK (split_with IS NULL OR char_length(split_with) <= 120),
  reimbursable_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (reimbursable_amount >= 0),
  reimbursed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Upgrade columns idempotently if table already existed
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS entry_kind TEXT NOT NULL DEFAULT 'expense';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS income_source TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS to_payment_method TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS wallet_applied BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS is_shared BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS split_with TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reimbursable_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reimbursed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_tx_entry_kind;
ALTER TABLE public.transactions ADD CONSTRAINT chk_tx_entry_kind
  CHECK (entry_kind IN ('expense', 'income', 'transfer'));

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_tx_to_method;
ALTER TABLE public.transactions ADD CONSTRAINT chk_tx_to_method
  CHECK (to_payment_method IS NULL OR to_payment_method IN ('cash', 'upi', 'card'));

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_tx_reimbursable;
ALTER TABLE public.transactions ADD CONSTRAINT chk_tx_reimbursable
  CHECK (reimbursable_amount >= 0);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own transactions"   ON public.transactions;
DROP POLICY IF EXISTS "Users can insert own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can update own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can delete own transactions" ON public.transactions;

CREATE POLICY "Users can view own transactions"
  ON public.transactions FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own transactions"
  ON public.transactions FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
      )
    )
  );

CREATE POLICY "Users can update own transactions"
  ON public.transactions FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
      )
    )
  );

CREATE POLICY "Users can delete own transactions"
  ON public.transactions FOR DELETE
  USING (auth.uid() = user_id);

-- Server-side row invariant trigger on transactions
CREATE OR REPLACE FUNCTION public.validate_transaction_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
    RAISE EXCEPTION 'Transaction amount must be greater than zero';
  END IF;

  IF NEW.entry_kind = 'expense' THEN
    IF NEW.category_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = NEW.category_id AND (c.user_id IS NULL OR c.user_id = NEW.user_id)
    ) THEN
      RAISE EXCEPTION 'Valid expense category is required';
    END IF;
    IF COALESCE(NEW.is_shared, FALSE) THEN
      IF COALESCE(NEW.reimbursable_amount, 0) <= 0 OR NEW.reimbursable_amount > NEW.amount THEN
        RAISE EXCEPTION 'Reimbursable share must be between 0.01 and total amount';
      END IF;
    ELSE
      NEW.split_with := NULL;
      NEW.reimbursable_amount := 0;
      NEW.reimbursed := FALSE;
    END IF;
    NEW.to_payment_method := NULL;
  ELSIF NEW.entry_kind = 'transfer' THEN
    IF NEW.to_payment_method IS NULL OR NEW.to_payment_method = NEW.payment_method THEN
      RAISE EXCEPTION 'Transfer requires distinct source and destination wallets';
    END IF;
    NEW.is_recurring := FALSE;
    NEW.is_shared := FALSE;
    NEW.split_with := NULL;
    NEW.reimbursable_amount := 0;
    NEW.reimbursed := FALSE;
  ELSE
    NEW.to_payment_method := NULL;
    NEW.is_recurring := FALSE;
    NEW.is_shared := FALSE;
    NEW.split_with := NULL;
    NEW.reimbursable_amount := 0;
    NEW.reimbursed := FALSE;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_transaction_row ON public.transactions;
CREATE TRIGGER trg_validate_transaction_row
  BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.validate_transaction_row();

CREATE INDEX IF NOT EXISTS idx_categories_user_sort         ON public.categories(user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_transactions_user_date         ON public.transactions(user_id, date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_user_kind_date    ON public.transactions(user_id, entry_kind, date DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_user_exp_date     ON public.transactions(user_id, date) INCLUDE (amount) WHERE entry_kind IS NULL OR entry_kind = 'expense';
CREATE INDEX IF NOT EXISTS idx_transactions_user_cat_exp_date ON public.transactions(user_id, category_id, date) INCLUDE (amount) WHERE entry_kind IS NULL OR entry_kind = 'expense';
CREATE INDEX IF NOT EXISTS idx_transactions_pending_splits    ON public.transactions(user_id) WHERE is_shared = TRUE AND reimbursed = FALSE;
CREATE INDEX IF NOT EXISTS idx_transactions_category          ON public.transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_transactions_kind              ON public.transactions(user_id, entry_kind);

-- ============================================================
-- 4. TABLE: budgets
-- ============================================================
CREATE TABLE IF NOT EXISTS public.budgets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  limit_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (limit_amount >= 0),
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, category_id, month, year)
);

ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own budgets"   ON public.budgets;
DROP POLICY IF EXISTS "Users can insert own budgets" ON public.budgets;
DROP POLICY IF EXISTS "Users can update own budgets" ON public.budgets;
DROP POLICY IF EXISTS "Users can delete own budgets" ON public.budgets;

CREATE POLICY "Users can view own budgets"
  ON public.budgets FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own budgets"
  ON public.budgets FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
    )
  );

CREATE POLICY "Users can update own budgets"
  ON public.budgets FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
    )
  );

CREATE POLICY "Users can delete own budgets"
  ON public.budgets FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_budgets_user_month_year ON public.budgets(user_id, month, year);
CREATE INDEX IF NOT EXISTS idx_budgets_category_id     ON public.budgets(category_id);

-- ============================================================
-- 5. TABLE: savings_goals
-- ============================================================
CREATE TABLE IF NOT EXISTS public.savings_goals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0 AND char_length(name) <= 100),
  target_amount NUMERIC(12,2) NOT NULL CHECK (target_amount > 0),
  current_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  target_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.savings_goals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own savings goals"   ON public.savings_goals;
DROP POLICY IF EXISTS "Users can insert own savings goals" ON public.savings_goals;
DROP POLICY IF EXISTS "Users can update own savings goals" ON public.savings_goals;
DROP POLICY IF EXISTS "Users can delete own savings goals" ON public.savings_goals;

CREATE POLICY "Users can view own savings goals"
  ON public.savings_goals FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own savings goals"
  ON public.savings_goals FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own savings goals"
  ON public.savings_goals FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own savings goals"
  ON public.savings_goals FOR DELETE
  USING (auth.uid() = user_id);

-- Guard savings_goals.current_amount against direct client spoofing
CREATE OR REPLACE FUNCTION public.guard_savings_goal_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.current_amount IS DISTINCT FROM OLD.current_amount
     AND COALESCE(current_setting('app.savings_rpc', true), '') <> '1' THEN
    RAISE EXCEPTION 'Goal balance can only be modified via deposit/withdraw transfers';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_savings_goal_update ON public.savings_goals;
CREATE TRIGGER trg_guard_savings_goal_update
  BEFORE UPDATE ON public.savings_goals
  FOR EACH ROW EXECUTE FUNCTION public.guard_savings_goal_update();

CREATE INDEX IF NOT EXISTS idx_savings_goals_user ON public.savings_goals(user_id);

-- ============================================================
-- 6. TABLE: recurring_rules (auto-logged monthly subscriptions)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.recurring_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  type TEXT NOT NULL DEFAULT 'unnecessary' CHECK (type IN ('necessary', 'unnecessary')),
  payment_method TEXT NOT NULL DEFAULT 'upi' CHECK (payment_method IN ('cash', 'upi', 'card')),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  merchant_name TEXT CHECK (merchant_name IS NULL OR char_length(merchant_name) <= 120),
  billing_day INTEGER NOT NULL CHECK (billing_day BETWEEN 1 AND 31),
  last_logged_month TEXT, -- 'YYYY-MM'
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own recurring rules"   ON public.recurring_rules;
DROP POLICY IF EXISTS "Users can insert own recurring rules" ON public.recurring_rules;
DROP POLICY IF EXISTS "Users can update own recurring rules" ON public.recurring_rules;
DROP POLICY IF EXISTS "Users can delete own recurring rules" ON public.recurring_rules;

CREATE POLICY "Users can view own recurring rules"
  ON public.recurring_rules FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own recurring rules"
  ON public.recurring_rules FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
      )
    )
  );

CREATE POLICY "Users can update own recurring rules"
  ON public.recurring_rules FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.id = category_id AND (c.user_id IS NULL OR c.user_id = auth.uid())
      )
    )
  );

CREATE POLICY "Users can delete own recurring rules"
  ON public.recurring_rules FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_recurring_rules_user ON public.recurring_rules(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_recurring_due_scan   ON public.recurring_rules(user_id, billing_day, last_logged_month) WHERE is_active = TRUE;

-- ============================================================
-- 7. TABLE: debts (Lend & Borrow / IOU Tracker)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.debts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  person_name TEXT NOT NULL CHECK (char_length(trim(person_name)) > 0 AND char_length(person_name) <= 100),
  direction TEXT NOT NULL CHECK (direction IN ('lent', 'borrowed')),
  total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount > 0),
  paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  due_date DATE,
  payment_method TEXT NOT NULL DEFAULT 'upi' CHECK (payment_method IN ('cash', 'upi', 'card')),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  settled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.debts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own debts"   ON public.debts;
DROP POLICY IF EXISTS "Users can insert own debts" ON public.debts;
DROP POLICY IF EXISTS "Users can update own debts" ON public.debts;
DROP POLICY IF EXISTS "Users can delete own debts" ON public.debts;

CREATE POLICY "Users can view own debts"
  ON public.debts FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own debts"
  ON public.debts FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own debts"
  ON public.debts FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own debts"
  ON public.debts FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_debts_user ON public.debts(user_id, settled, created_at DESC);

-- ============================================================
-- 8. TABLE: email_logs (Deduplicates Brevo limit & daily report emails)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alert_key TEXT NOT NULL,
  email_type TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, alert_key)
);

ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own email logs"   ON public.email_logs;
DROP POLICY IF EXISTS "Users can insert own email logs" ON public.email_logs;

CREATE POLICY "Users can view own email logs"
  ON public.email_logs FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own email logs"
  ON public.email_logs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_email_logs_user_key ON public.email_logs(user_id, alert_key);

-- ============================================================
-- HELPER INTERNAL FUNCTION: Apply/Reverse wallet delta atomically
-- ============================================================
CREATE OR REPLACE FUNCTION public._apply_wallet_delta(
  p_user_id UUID,
  p_method TEXT,
  p_delta NUMERIC
)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.user_profiles%ROWTYPE;
  v_cur NUMERIC(12,2);
  v_next NUMERIC(12,2);
BEGIN
  SELECT * INTO v_profile FROM public.user_profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  v_cur := CASE p_method
    WHEN 'cash' THEN COALESCE(v_profile.cash_balance, 0)
    WHEN 'upi'  THEN COALESCE(v_profile.upi_balance, 0)
    WHEN 'card' THEN COALESCE(v_profile.card_balance, 0)
    ELSE NULL
  END;

  IF v_cur IS NULL THEN
    RAISE EXCEPTION 'Invalid payment method: %', p_method;
  END IF;

  v_next := v_cur + p_delta;
  IF v_next < 0 THEN
    RAISE EXCEPTION 'Insufficient % balance (available: %, needed: %)', UPPER(p_method), v_cur, ABS(p_delta);
  END IF;

  UPDATE public.user_profiles
  SET
    cash_balance = CASE WHEN p_method = 'cash' THEN v_next ELSE cash_balance END,
    upi_balance  = CASE WHEN p_method = 'upi'  THEN v_next ELSE upi_balance  END,
    card_balance = CASE WHEN p_method = 'card' THEN v_next ELSE card_balance END
  WHERE id = p_user_id
  RETURNING * INTO v_profile;

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public._apply_wallet_delta(UUID, TEXT, NUMERIC) FROM PUBLIC;

-- ============================================================
-- RPC 1: record_ledger_entry (Expense, Income Credit, or Wallet-to-Wallet Transfer)
-- Updates wallet balances atomically & registers recurring rules if flagged.
-- ============================================================
CREATE OR REPLACE FUNCTION public.record_ledger_entry(
  p_entry_kind TEXT,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_date DATE DEFAULT CURRENT_DATE,
  p_category_id UUID DEFAULT NULL,
  p_type TEXT DEFAULT 'necessary',
  p_note TEXT DEFAULT NULL,
  p_merchant_name TEXT DEFAULT NULL,
  p_income_source TEXT DEFAULT NULL,
  p_to_payment_method TEXT DEFAULT NULL,
  p_is_recurring BOOLEAN DEFAULT FALSE,
  p_is_shared BOOLEAN DEFAULT FALSE,
  p_split_with TEXT DEFAULT NULL,
  p_reimbursable_amount NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
  v_rule public.recurring_rules%ROWTYPE;
  v_cat JSONB;
  v_any_wallet BOOLEAN;
  v_wallet_applied BOOLEAN := FALSE;
  v_billing_day INTEGER;
  v_month_key TEXT;
  v_tx_date DATE := COALESCE(p_date, CURRENT_DATE);
  v_tx_month INTEGER := EXTRACT(MONTH FROM COALESCE(p_date, CURRENT_DATE))::INTEGER;
  v_tx_year INTEGER := EXTRACT(YEAR FROM COALESCE(p_date, CURRENT_DATE))::INTEGER;
  v_month_spent NUMERIC(12,2);
  v_cat_limit NUMERIC(12,2);
  v_cat_spent NUMERIC(12,2);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_entry_kind NOT IN ('expense', 'income', 'transfer') THEN
    RAISE EXCEPTION 'Invalid entry kind';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero';
  END IF;

  IF p_payment_method NOT IN ('cash', 'upi', 'card') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  IF p_entry_kind = 'expense' THEN
    IF p_category_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = p_category_id AND (c.user_id IS NULL OR c.user_id = v_user_id)
    ) THEN
      RAISE EXCEPTION 'Valid expense category is required';
    END IF;
    IF COALESCE(p_is_shared, FALSE) THEN
      IF COALESCE(p_reimbursable_amount, 0) <= 0 OR p_reimbursable_amount > p_amount THEN
        RAISE EXCEPTION 'Reimbursable share must be between 0.01 and total amount';
      END IF;
    END IF;
  END IF;

  IF p_entry_kind = 'transfer' THEN
    IF p_to_payment_method IS NULL OR p_to_payment_method NOT IN ('cash', 'upi', 'card') THEN
      RAISE EXCEPTION 'Destination wallet is required for transfers';
    END IF;
    IF p_to_payment_method = p_payment_method THEN
      RAISE EXCEPTION 'Source and destination wallets must be different';
    END IF;
  END IF;

  IF p_type NOT IN ('necessary', 'unnecessary') THEN
    RAISE EXCEPTION 'Invalid transaction type';
  END IF;

  -- Lock profile (auto-create if missing)
  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;

  -- Server-side budget limits enforcement for expenses
  IF p_entry_kind = 'expense' THEN
    IF COALESCE(v_profile.monthly_budget, 0) > 0 THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_month_spent
      FROM public.transactions
      WHERE user_id = v_user_id
        AND (entry_kind IS NULL OR entry_kind = 'expense')
        AND date >= make_date(v_tx_year, v_tx_month, 1)
        AND date < (make_date(v_tx_year, v_tx_month, 1) + interval '1 month')::DATE;

      IF (v_month_spent + p_amount) > v_profile.monthly_budget THEN
        RAISE EXCEPTION 'Exceeds monthly budget limit (remaining: %)',
          GREATEST(0, v_profile.monthly_budget - v_month_spent);
      END IF;
    END IF;

    SELECT b.limit_amount INTO v_cat_limit
    FROM public.budgets b
    WHERE b.user_id = v_user_id
      AND b.category_id = p_category_id
      AND b.month = v_tx_month
      AND b.year = v_tx_year
      AND b.limit_amount > 0;

    IF FOUND THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_cat_spent
      FROM public.transactions
      WHERE user_id = v_user_id
        AND category_id = p_category_id
        AND (entry_kind IS NULL OR entry_kind = 'expense')
        AND date >= make_date(v_tx_year, v_tx_month, 1)
        AND date < (make_date(v_tx_year, v_tx_month, 1) + interval '1 month')::DATE;

      IF (v_cat_spent + p_amount) > v_cat_limit THEN
        RAISE EXCEPTION 'Exceeds category budget limit (remaining: %)',
          GREATEST(0, v_cat_limit - v_cat_spent);
      END IF;
    END IF;
  END IF;

  v_any_wallet := (COALESCE(v_profile.cash_balance, 0) > 0
                   OR COALESCE(v_profile.upi_balance, 0) > 0
                   OR COALESCE(v_profile.card_balance, 0) > 0);

  IF p_entry_kind = 'expense' THEN
    IF v_any_wallet THEN
      v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
      v_wallet_applied := TRUE;
    END IF;
  ELSIF p_entry_kind = 'income' THEN
    v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, p_amount);
    v_wallet_applied := TRUE;
  ELSIF p_entry_kind = 'transfer' THEN
    v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
    v_profile := public._apply_wallet_delta(v_user_id, p_to_payment_method, p_amount);
    v_wallet_applied := TRUE;
  END IF;

  INSERT INTO public.transactions (
    user_id, category_id, amount, type, entry_kind, income_source,
    note, payment_method, to_payment_method, merchant_name, date,
    is_recurring, wallet_applied, is_shared, split_with, reimbursable_amount, reimbursed
  )
  VALUES (
    v_user_id,
    p_category_id,
    p_amount,
    p_type,
    p_entry_kind,
    NULLIF(TRIM(p_income_source), ''),
    NULLIF(TRIM(p_note), ''),
    p_payment_method,
    CASE WHEN p_entry_kind = 'transfer' THEN p_to_payment_method ELSE NULL END,
    NULLIF(TRIM(p_merchant_name), ''),
    COALESCE(p_date, CURRENT_DATE),
    CASE WHEN p_entry_kind = 'expense' THEN COALESCE(p_is_recurring, FALSE) ELSE FALSE END,
    v_wallet_applied,
    CASE WHEN p_entry_kind = 'expense' THEN COALESCE(p_is_shared, FALSE) ELSE FALSE END,
    CASE WHEN p_entry_kind = 'expense' AND COALESCE(p_is_shared, FALSE) THEN NULLIF(TRIM(p_split_with), '') ELSE NULL END,
    CASE WHEN p_entry_kind = 'expense' AND COALESCE(p_is_shared, FALSE) THEN GREATEST(0, COALESCE(p_reimbursable_amount, 0)) ELSE 0 END,
    FALSE
  )
  RETURNING * INTO v_tx;

  -- Register recurring rule for auto-logging in future months
  IF p_entry_kind = 'expense' AND COALESCE(p_is_recurring, FALSE) THEN
    v_billing_day := EXTRACT(DAY FROM COALESCE(p_date, CURRENT_DATE))::INTEGER;
    v_month_key := to_char(COALESCE(p_date, CURRENT_DATE), 'YYYY-MM');

    INSERT INTO public.recurring_rules (
      user_id, category_id, amount, type, payment_method, note, merchant_name, billing_day, last_logged_month, is_active
    )
    VALUES (
      v_user_id, p_category_id, p_amount, p_type, p_payment_method,
      NULLIF(TRIM(p_note), ''), NULLIF(TRIM(p_merchant_name), ''), v_billing_day, v_month_key, TRUE
    )
    RETURNING * INTO v_rule;
  END IF;

  IF v_tx.category_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO v_cat FROM public.categories c WHERE c.id = v_tx.category_id;
  END IF;

  RETURN jsonb_build_object(
    'transaction', to_jsonb(v_tx) || jsonb_build_object('categories', v_cat),
    'profile', to_jsonb(v_profile),
    'recurring_rule', CASE WHEN v_rule.id IS NOT NULL THEN to_jsonb(v_rule) ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_ledger_entry(TEXT, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ledger_entry(TEXT, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC) TO authenticated;

-- ============================================================
-- RPC 2: delete_ledger_entry (atomically reverses wallet balance if applied)
-- ============================================================
CREATE OR REPLACE FUNCTION public.delete_ledger_entry(p_tx_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_tx public.transactions%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_tx_id AND user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found or access denied';
  END IF;

  IF v_tx.wallet_applied THEN
    IF v_tx.entry_kind = 'expense' THEN
      v_profile := public._apply_wallet_delta(v_user_id, v_tx.payment_method, v_tx.amount);
    ELSIF v_tx.entry_kind = 'income' THEN
      v_profile := public._apply_wallet_delta(v_user_id, v_tx.payment_method, -v_tx.amount);
    ELSIF v_tx.entry_kind = 'transfer' AND v_tx.to_payment_method IS NOT NULL THEN
      -- Debit destination first (validates balance >= 0), then credit source atomically
      v_profile := public._apply_wallet_delta(v_user_id, v_tx.to_payment_method, -v_tx.amount);
      v_profile := public._apply_wallet_delta(v_user_id, v_tx.payment_method, v_tx.amount);
    ELSE
      SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id;
    END IF;
  ELSE
    SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id;
  END IF;

  DELETE FROM public.transactions WHERE id = p_tx_id AND user_id = v_user_id;

  RETURN jsonb_build_object(
    'deleted_id', p_tx_id,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_ledger_entry(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_ledger_entry(UUID) TO authenticated;

-- ============================================================
-- RPC 3: update_ledger_entry (atomically adjusts wallet diffs on edits)
-- ============================================================
DROP FUNCTION IF EXISTS public.update_ledger_entry(UUID, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC);

CREATE OR REPLACE FUNCTION public.update_ledger_entry(
  p_tx_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_date DATE,
  p_category_id UUID,
  p_type TEXT,
  p_note TEXT DEFAULT NULL,
  p_merchant_name TEXT DEFAULT NULL,
  p_is_recurring BOOLEAN DEFAULT FALSE,
  p_is_shared BOOLEAN DEFAULT FALSE,
  p_split_with TEXT DEFAULT NULL,
  p_reimbursable_amount NUMERIC DEFAULT 0,
  p_income_source TEXT DEFAULT NULL,
  p_to_payment_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_old public.transactions%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_cat JSONB;
  v_wallet_applied BOOLEAN;
  v_next_to TEXT;
  v_next_date DATE;
  v_tx_month INTEGER;
  v_tx_year INTEGER;
  v_old_month INTEGER;
  v_old_year INTEGER;
  v_month_spent NUMERIC(12,2);
  v_cat_limit NUMERIC(12,2);
  v_cat_spent NUMERIC(12,2);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero';
  END IF;

  IF p_payment_method NOT IN ('cash', 'upi', 'card') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_old FROM public.transactions WHERE id = p_tx_id AND user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found or access denied';
  END IF;

  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
  v_wallet_applied := v_old.wallet_applied;
  v_next_date := COALESCE(p_date, v_old.date);
  v_next_to := CASE
    WHEN v_old.entry_kind = 'transfer' THEN COALESCE(p_to_payment_method, v_old.to_payment_method)
    ELSE NULL
  END;

  IF v_old.entry_kind = 'expense' THEN
    IF p_category_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = p_category_id AND (c.user_id IS NULL OR c.user_id = v_user_id)
    ) THEN
      RAISE EXCEPTION 'Valid expense category is required';
    END IF;
    IF COALESCE(p_is_shared, FALSE) THEN
      IF COALESCE(p_reimbursable_amount, 0) <= 0 OR p_reimbursable_amount > p_amount THEN
        RAISE EXCEPTION 'Reimbursable share must be between 0.01 and total amount';
      END IF;
    END IF;

    v_tx_month := EXTRACT(MONTH FROM v_next_date)::INTEGER;
    v_tx_year := EXTRACT(YEAR FROM v_next_date)::INTEGER;
    v_old_month := EXTRACT(MONTH FROM v_old.date)::INTEGER;
    v_old_year := EXTRACT(YEAR FROM v_old.date)::INTEGER;

    IF COALESCE(v_profile.monthly_budget, 0) > 0
       AND (p_amount > v_old.amount OR v_tx_month <> v_old_month OR v_tx_year <> v_old_year) THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_month_spent
      FROM public.transactions
      WHERE user_id = v_user_id
        AND id <> v_old.id
        AND (entry_kind IS NULL OR entry_kind = 'expense')
        AND date >= make_date(v_tx_year, v_tx_month, 1)
        AND date < (make_date(v_tx_year, v_tx_month, 1) + interval '1 month')::DATE;

      IF (v_month_spent + p_amount) > v_profile.monthly_budget THEN
        RAISE EXCEPTION 'Exceeds monthly budget limit (remaining: %)',
          GREATEST(0, v_profile.monthly_budget - v_month_spent);
      END IF;
    END IF;

    IF p_amount > v_old.amount
       OR p_category_id IS DISTINCT FROM v_old.category_id
       OR v_tx_month <> v_old_month
       OR v_tx_year <> v_old_year THEN
      SELECT b.limit_amount INTO v_cat_limit
      FROM public.budgets b
      WHERE b.user_id = v_user_id
        AND b.category_id = p_category_id
        AND b.month = v_tx_month
        AND b.year = v_tx_year
        AND b.limit_amount > 0;

      IF FOUND THEN
        SELECT COALESCE(SUM(amount), 0) INTO v_cat_spent
        FROM public.transactions
        WHERE user_id = v_user_id
          AND id <> v_old.id
          AND category_id = p_category_id
          AND (entry_kind IS NULL OR entry_kind = 'expense')
          AND date >= make_date(v_tx_year, v_tx_month, 1)
          AND date < (make_date(v_tx_year, v_tx_month, 1) + interval '1 month')::DATE;

        IF (v_cat_spent + p_amount) > v_cat_limit THEN
          RAISE EXCEPTION 'Exceeds category budget limit (remaining: %)',
            GREATEST(0, v_cat_limit - v_cat_spent);
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_old.entry_kind = 'transfer' THEN
    IF v_next_to IS NULL OR v_next_to NOT IN ('cash', 'upi', 'card') THEN
      RAISE EXCEPTION 'Destination wallet is required for transfers';
    END IF;
    IF v_next_to = p_payment_method THEN
      RAISE EXCEPTION 'Source and destination wallets must be different';
    END IF;
  END IF;

  -- Reverse old wallet impact and apply new impact cleanly using net deltas where possible
  IF v_old.wallet_applied THEN
    IF v_old.entry_kind = 'expense' THEN
      IF p_payment_method = v_old.payment_method THEN
        IF v_old.amount <> p_amount THEN
          v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, v_old.amount - p_amount);
        END IF;
      ELSE
        v_profile := public._apply_wallet_delta(v_user_id, v_old.payment_method, v_old.amount);
        v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
      END IF;
    ELSIF v_old.entry_kind = 'income' THEN
      IF p_payment_method = v_old.payment_method THEN
        IF v_old.amount <> p_amount THEN
          v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, p_amount - v_old.amount);
        END IF;
      ELSE
        v_profile := public._apply_wallet_delta(v_user_id, v_old.payment_method, -v_old.amount);
        v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, p_amount);
      END IF;
    ELSIF v_old.entry_kind = 'transfer' AND v_old.to_payment_method IS NOT NULL THEN
      -- Reverse old transfer (debit old dest, credit old source), then apply new transfer (debit new source, credit new dest)
      v_profile := public._apply_wallet_delta(v_user_id, v_old.to_payment_method, -v_old.amount);
      v_profile := public._apply_wallet_delta(v_user_id, v_old.payment_method, v_old.amount);
      v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
      v_profile := public._apply_wallet_delta(v_user_id, v_next_to, p_amount);
    END IF;
  END IF;

  UPDATE public.transactions
  SET
    amount = p_amount,
    payment_method = p_payment_method,
    to_payment_method = v_next_to,
    income_source = CASE WHEN v_old.entry_kind = 'income' THEN COALESCE(NULLIF(TRIM(p_income_source), ''), income_source) ELSE income_source END,
    date = COALESCE(p_date, date),
    category_id = p_category_id,
    type = p_type,
    note = NULLIF(TRIM(p_note), ''),
    merchant_name = NULLIF(TRIM(p_merchant_name), ''),
    is_recurring = COALESCE(p_is_recurring, FALSE),
    wallet_applied = v_wallet_applied,
    is_shared = COALESCE(p_is_shared, FALSE),
    split_with = CASE WHEN COALESCE(p_is_shared, FALSE) THEN NULLIF(TRIM(p_split_with), '') ELSE NULL END,
    reimbursable_amount = CASE WHEN COALESCE(p_is_shared, FALSE) THEN GREATEST(0, COALESCE(p_reimbursable_amount, 0)) ELSE 0 END
  WHERE id = p_tx_id AND user_id = v_user_id
  RETURNING * INTO v_tx;

  IF v_tx.category_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO v_cat FROM public.categories c WHERE c.id = v_tx.category_id;
  END IF;

  RETURN jsonb_build_object(
    'transaction', to_jsonb(v_tx) || jsonb_build_object('categories', v_cat),
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_ledger_entry(UUID, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_ledger_entry(UUID, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC, TEXT, TEXT) TO authenticated;

-- ============================================================
-- RPC 4: settle_reimbursement (marks split expense reimbursed + optionally credits wallet)
-- ============================================================
CREATE OR REPLACE FUNCTION public.settle_reimbursement(
  p_tx_id UUID,
  p_credit_wallet TEXT DEFAULT 'upi'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_tx public.transactions%ROWTYPE;
  v_income_tx public.transactions%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_cat JSONB;
  v_income_cat JSONB;
  v_other_cat_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_tx_id AND user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  IF v_tx.reimbursed THEN
    RAISE EXCEPTION 'Already marked as settled';
  END IF;

  UPDATE public.transactions
  SET reimbursed = TRUE
  WHERE id = p_tx_id AND user_id = v_user_id
  RETURNING * INTO v_tx;

  IF COALESCE(v_tx.reimbursable_amount, 0) > 0 AND p_credit_wallet IN ('cash', 'upi', 'card') THEN
    v_profile := public._apply_wallet_delta(v_user_id, p_credit_wallet, v_tx.reimbursable_amount);

    SELECT id INTO v_other_cat_id FROM public.categories WHERE user_id IS NULL AND name = 'Other' LIMIT 1;

    INSERT INTO public.transactions (
      user_id, category_id, amount, type, entry_kind, income_source,
      note, payment_method, date, wallet_applied
    )
    VALUES (
      v_user_id,
      COALESCE(v_tx.category_id, v_other_cat_id),
      v_tx.reimbursable_amount,
      'necessary',
      'income',
      'Reimbursement',
      COALESCE('Reimbursed by ' || v_tx.split_with, 'Split expense settled'),
      p_credit_wallet,
      CURRENT_DATE,
      TRUE
    )
    RETURNING * INTO v_income_tx;
  ELSE
    SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id;
  END IF;

  IF v_tx.category_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO v_cat FROM public.categories c WHERE c.id = v_tx.category_id;
  END IF;
  IF v_income_tx.id IS NOT NULL AND v_income_tx.category_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO v_income_cat FROM public.categories c WHERE c.id = v_income_tx.category_id;
  END IF;

  RETURN jsonb_build_object(
    'transaction', to_jsonb(v_tx) || jsonb_build_object('categories', v_cat),
    'income_transaction', CASE WHEN v_income_tx.id IS NOT NULL THEN to_jsonb(v_income_tx) || jsonb_build_object('categories', v_income_cat) ELSE NULL END,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_reimbursement(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_reimbursement(UUID, TEXT) TO authenticated;

-- ============================================================
-- RPC 5: process_due_subscriptions (auto-logs active recurring rules on/after billing day)
-- Can be called automatically on app load AND scheduled via pg_cron!
-- ============================================================
CREATE OR REPLACE FUNCTION public.process_due_subscriptions(
  p_today DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_month_key TEXT := to_char(p_today, 'YYYY-MM');
  v_day INTEGER := EXTRACT(DAY FROM p_today)::INTEGER;
  v_rule RECORD;
  v_tx public.transactions%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_any_wallet BOOLEAN;
  v_wallet_cur NUMERIC(12,2);
  v_wallet_applied BOOLEAN;
  v_cat JSONB;
  v_logged JSONB := '[]'::jsonb;
  v_tx_date DATE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('logged', '[]'::jsonb, 'profile', NULL);
  END IF;

  FOR v_rule IN
    SELECT * FROM public.recurring_rules
    WHERE user_id = v_user_id
      AND is_active = TRUE
      AND (last_logged_month IS NULL OR last_logged_month < v_month_key)
      AND billing_day <= v_day
    FOR UPDATE
  LOOP
    v_any_wallet := (COALESCE(v_profile.cash_balance, 0) > 0
                     OR COALESCE(v_profile.upi_balance, 0) > 0
                     OR COALESCE(v_profile.card_balance, 0) > 0);
    v_wallet_applied := FALSE;

    IF v_any_wallet THEN
      v_wallet_cur := CASE v_rule.payment_method
        WHEN 'cash' THEN COALESCE(v_profile.cash_balance, 0)
        WHEN 'upi'  THEN COALESCE(v_profile.upi_balance, 0)
        WHEN 'card' THEN COALESCE(v_profile.card_balance, 0)
      END;
      IF v_wallet_cur >= v_rule.amount THEN
        v_profile := public._apply_wallet_delta(v_user_id, v_rule.payment_method, -v_rule.amount);
        v_wallet_applied := TRUE;
      END IF;
    END IF;

    v_tx_date := make_date(
      EXTRACT(YEAR FROM p_today)::INTEGER,
      EXTRACT(MONTH FROM p_today)::INTEGER,
      LEAST(v_rule.billing_day, EXTRACT(DAY FROM (date_trunc('month', p_today) + interval '1 month - 1 day'))::INTEGER)
    );

    INSERT INTO public.transactions (
      user_id, category_id, amount, type, entry_kind,
      note, payment_method, merchant_name, date, is_recurring, wallet_applied
    )
    VALUES (
      v_user_id, v_rule.category_id, v_rule.amount, v_rule.type, 'expense',
      v_rule.note, v_rule.payment_method, v_rule.merchant_name, v_tx_date, TRUE, v_wallet_applied
    )
    RETURNING * INTO v_tx;

    UPDATE public.recurring_rules
    SET last_logged_month = v_month_key
    WHERE id = v_rule.id;

    v_cat := NULL;
    IF v_tx.category_id IS NOT NULL THEN
      SELECT to_jsonb(c) INTO v_cat FROM public.categories c WHERE c.id = v_tx.category_id;
    END IF;

    v_logged := v_logged || jsonb_build_array(to_jsonb(v_tx) || jsonb_build_object('categories', v_cat));
  END LOOP;

  RETURN jsonb_build_object(
    'logged', v_logged,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_due_subscriptions(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_due_subscriptions(DATE) TO authenticated;

-- ============================================================
-- RPC 6: transfer_savings_goal (Atomic transfer using live historical wallet balance)
-- ============================================================
CREATE OR REPLACE FUNCTION public.transfer_savings_goal(
  p_goal_id UUID,
  p_amount NUMERIC,
  p_direction TEXT,
  p_wallet TEXT,
  p_month INTEGER DEFAULT EXTRACT(MONTH FROM CURRENT_DATE)::INTEGER,
  p_year INTEGER DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
  v_goal public.savings_goals%ROWTYPE;
  v_wallet_balance NUMERIC(12,2);
  v_total_spent NUMERIC(12,2);
  v_total_wallets NUMERIC(12,2);
  v_budget_left NUMERIC(12,2);
  v_actual_savings NUMERIC(12,2);
  v_new_wallet_bal NUMERIC(12,2);
  v_new_goal_amt NUMERIC(12,2);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Transfer amount must be greater than zero';
  END IF;

  IF p_direction NOT IN ('deposit', 'withdraw') THEN
    RAISE EXCEPTION 'Invalid transfer direction';
  END IF;

  IF p_wallet NOT IN ('cash_balance', 'upi_balance', 'card_balance') THEN
    RAISE EXCEPTION 'Invalid wallet selected';
  END IF;

  IF p_month NOT BETWEEN 1 AND 12 OR p_year NOT BETWEEN 2000 AND 2100 THEN
    RAISE EXCEPTION 'Invalid month or year';
  END IF;

  SELECT * INTO v_profile
  FROM public.user_profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  SELECT * INTO v_goal
  FROM public.savings_goals
  WHERE id = p_goal_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Savings goal not found or access denied';
  END IF;

  v_wallet_balance := CASE p_wallet
    WHEN 'cash_balance' THEN COALESCE(v_profile.cash_balance, 0)
    WHEN 'upi_balance'  THEN COALESCE(v_profile.upi_balance, 0)
    WHEN 'card_balance' THEN COALESCE(v_profile.card_balance, 0)
  END;

  IF p_direction = 'deposit' THEN
    IF p_amount > v_wallet_balance THEN
      RAISE EXCEPTION 'Insufficient funds in wallet (available: %)', v_wallet_balance;
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_total_spent
    FROM public.transactions
    WHERE user_id = v_user_id
      AND entry_kind = 'expense'
      AND EXTRACT(MONTH FROM date)::INTEGER = p_month
      AND EXTRACT(YEAR FROM date)::INTEGER = p_year;

    v_total_wallets := COALESCE(v_profile.cash_balance, 0) + COALESCE(v_profile.upi_balance, 0) + COALESCE(v_profile.card_balance, 0);
    v_budget_left := GREATEST(0, COALESCE(v_profile.monthly_budget, 0) - v_total_spent);
    v_actual_savings := GREATEST(0, v_total_wallets - v_budget_left);

    IF p_amount > v_actual_savings THEN
      RAISE EXCEPTION 'Deposit exceeds actual carry-over savings (available: %)', v_actual_savings;
    END IF;

    v_new_wallet_bal := v_wallet_balance - p_amount;
    v_new_goal_amt := COALESCE(v_goal.current_amount, 0) + p_amount;
  ELSE
    IF p_amount > COALESCE(v_goal.current_amount, 0) THEN
      RAISE EXCEPTION 'Cannot withdraw more than goal balance (%)', COALESCE(v_goal.current_amount, 0);
    END IF;

    v_new_goal_amt := COALESCE(v_goal.current_amount, 0) - p_amount;
    v_new_wallet_bal := v_wallet_balance + p_amount;
  END IF;

  PERFORM set_config('app.savings_rpc', '1', true);

  UPDATE public.savings_goals
  SET current_amount = v_new_goal_amt
  WHERE id = p_goal_id AND user_id = v_user_id
  RETURNING * INTO v_goal;

  UPDATE public.user_profiles
  SET
    cash_balance = CASE WHEN p_wallet = 'cash_balance' THEN v_new_wallet_bal ELSE cash_balance END,
    upi_balance  = CASE WHEN p_wallet = 'upi_balance'  THEN v_new_wallet_bal ELSE upi_balance  END,
    card_balance = CASE WHEN p_wallet = 'card_balance' THEN v_new_wallet_bal ELSE card_balance END
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  RETURN jsonb_build_object(
    'goal', to_jsonb(v_goal),
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_savings_goal(UUID, NUMERIC, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_savings_goal(UUID, NUMERIC, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

-- ============================================================
-- OPTIONAL SERVER-SIDE PG_CRON SCHEDULE (Runs safely if pg_cron is enabled)
-- ============================================================
CREATE OR REPLACE FUNCTION public.cron_process_all_due_subscriptions()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := CURRENT_DATE;
  v_month_key TEXT := to_char(v_today, 'YYYY-MM');
  v_day INTEGER := EXTRACT(DAY FROM v_today)::INTEGER;
  v_rule RECORD;
  v_profile public.user_profiles%ROWTYPE;
  v_any_wallet BOOLEAN;
  v_wallet_cur NUMERIC(12,2);
  v_wallet_applied BOOLEAN;
BEGIN
  FOR v_rule IN
    SELECT * FROM public.recurring_rules
    WHERE is_active = TRUE
      AND (last_logged_month IS NULL OR last_logged_month < v_month_key)
      AND billing_day <= v_day
    FOR UPDATE
  LOOP
    SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_rule.user_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;

    v_any_wallet := (COALESCE(v_profile.cash_balance, 0) > 0
                     OR COALESCE(v_profile.upi_balance, 0) > 0
                     OR COALESCE(v_profile.card_balance, 0) > 0);
    v_wallet_applied := FALSE;

    IF v_any_wallet THEN
      v_wallet_cur := CASE v_rule.payment_method
        WHEN 'cash' THEN COALESCE(v_profile.cash_balance, 0)
        WHEN 'upi'  THEN COALESCE(v_profile.upi_balance, 0)
        WHEN 'card' THEN COALESCE(v_profile.card_balance, 0)
      END;
      IF v_wallet_cur >= v_rule.amount THEN
        PERFORM public._apply_wallet_delta(v_rule.user_id, v_rule.payment_method, -v_rule.amount);
        v_wallet_applied := TRUE;
      END IF;
    END IF;

    INSERT INTO public.transactions (
      user_id, category_id, amount, type, entry_kind,
      note, payment_method, merchant_name, date, is_recurring, wallet_applied
    )
    VALUES (
      v_rule.user_id, v_rule.category_id, v_rule.amount, v_rule.type, 'expense',
      v_rule.note, v_rule.payment_method, v_rule.merchant_name, v_today, TRUE, v_wallet_applied
    );

    UPDATE public.recurring_rules SET last_logged_month = v_month_key WHERE id = v_rule.id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.cron_process_all_due_subscriptions() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('ft_auto_recurring_subs')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ft_auto_recurring_subs');
    PERFORM cron.schedule('ft_auto_recurring_subs', '5 0 * * *', 'SELECT public.cron_process_all_due_subscriptions();');
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

-- ============================================================
-- TABLE & SCHEMA GRANTS (Required by PostgreSQL/PostgREST before RLS runs)
-- ============================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

REVOKE ALL ON TABLE public.user_profiles FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_profiles TO authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;

REVOKE ALL ON TABLE public.categories FROM PUBLIC;
GRANT SELECT ON TABLE public.categories TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.categories TO authenticated;
GRANT ALL ON TABLE public.categories TO service_role;

REVOKE ALL ON TABLE public.transactions FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.transactions TO authenticated;
GRANT ALL ON TABLE public.transactions TO service_role;

REVOKE ALL ON TABLE public.budgets FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.budgets TO authenticated;
GRANT ALL ON TABLE public.budgets TO service_role;

REVOKE ALL ON TABLE public.savings_goals FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.savings_goals TO authenticated;
GRANT ALL ON TABLE public.savings_goals TO service_role;

REVOKE ALL ON TABLE public.recurring_rules FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.recurring_rules TO authenticated;
GRANT ALL ON TABLE public.recurring_rules TO service_role;

REVOKE ALL ON TABLE public.debts FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.debts TO authenticated;
GRANT ALL ON TABLE public.debts TO service_role;

REVOKE ALL ON TABLE public.email_logs FROM anon, PUBLIC;
GRANT SELECT, INSERT ON TABLE public.email_logs TO authenticated;
GRANT ALL ON TABLE public.email_logs TO service_role;

-- ============================================================
-- RPC 7: record_debt & repay_debt (Atomic Lend/Borrow Wallet Integration)
-- ============================================================
CREATE OR REPLACE FUNCTION public.record_debt(
  p_person_name TEXT,
  p_direction TEXT,
  p_amount NUMERIC,
  p_wallet TEXT DEFAULT 'upi',
  p_due_date DATE DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_adjust_wallet BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_debt public.debts%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NULLIF(TRIM(p_person_name), '') IS NULL THEN
    RAISE EXCEPTION 'Person name is required';
  END IF;
  IF p_direction NOT IN ('lent', 'borrowed') THEN
    RAISE EXCEPTION 'Direction must be lent or borrowed';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero';
  END IF;
  IF p_wallet NOT IN ('cash', 'upi', 'card') THEN
    RAISE EXCEPTION 'Invalid wallet';
  END IF;

  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;

  IF p_adjust_wallet THEN
    IF p_direction = 'lent' THEN
      v_profile := public._apply_wallet_delta(v_user_id, p_wallet, -p_amount);
    ELSE
      v_profile := public._apply_wallet_delta(v_user_id, p_wallet, p_amount);
    END IF;
  ELSE
    SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id;
  END IF;

  INSERT INTO public.debts (
    user_id, person_name, direction, total_amount, paid_amount, due_date, payment_method, note, settled
  )
  VALUES (
    v_user_id, TRIM(p_person_name), p_direction, p_amount, 0, p_due_date, p_wallet, NULLIF(TRIM(p_note), ''), FALSE
  )
  RETURNING * INTO v_debt;

  RETURN jsonb_build_object(
    'debt', to_jsonb(v_debt),
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_debt(TEXT, TEXT, NUMERIC, TEXT, DATE, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_debt(TEXT, TEXT, NUMERIC, TEXT, DATE, TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.repay_debt(
  p_debt_id UUID,
  p_amount NUMERIC,
  p_wallet TEXT DEFAULT 'upi',
  p_adjust_wallet BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_debt public.debts%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_remaining NUMERIC(12,2);
  v_new_paid NUMERIC(12,2);
  v_is_settled BOOLEAN;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Repayment amount must be greater than zero';
  END IF;
  IF p_wallet NOT IN ('cash', 'upi', 'card') THEN
    RAISE EXCEPTION 'Invalid wallet';
  END IF;

  SELECT * INTO v_debt FROM public.debts WHERE id = p_debt_id AND user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Debt record not found';
  END IF;
  IF v_debt.settled THEN
    RAISE EXCEPTION 'Debt is already settled';
  END IF;

  v_remaining := v_debt.total_amount - v_debt.paid_amount;
  IF p_amount > v_remaining THEN
    RAISE EXCEPTION 'Repayment exceeds remaining balance (%)', v_remaining;
  END IF;

  IF p_adjust_wallet THEN
    IF v_debt.direction = 'lent' THEN
      -- Friend repays you -> credit your wallet
      v_profile := public._apply_wallet_delta(v_user_id, p_wallet, p_amount);
    ELSE
      -- You repay friend -> debit your wallet
      v_profile := public._apply_wallet_delta(v_user_id, p_wallet, -p_amount);
    END IF;
  ELSE
    SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id;
  END IF;

  v_new_paid := v_debt.paid_amount + p_amount;
  v_is_settled := v_new_paid >= v_debt.total_amount;

  UPDATE public.debts
  SET paid_amount = v_new_paid, settled = v_is_settled
  WHERE id = p_debt_id AND user_id = v_user_id
  RETURNING * INTO v_debt;

  RETURN jsonb_build_object(
    'debt', to_jsonb(v_debt),
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.repay_debt(UUID, NUMERIC, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.repay_debt(UUID, NUMERIC, TEXT, BOOLEAN) TO authenticated;

-- ============================================================
-- RPC 8: bulk_import_transactions (Safe CSV statement import)
-- ============================================================
CREATE OR REPLACE FUNCTION public.bulk_import_transactions(
  p_rows JSONB,
  p_apply_wallets BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_row JSONB;
  v_tx public.transactions%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_cat JSONB;
  v_inserted JSONB := '[]'::jsonb;
  v_amt NUMERIC(12,2);
  v_kind TEXT;
  v_method TEXT;
  v_to_method TEXT;
  v_type TEXT;
  v_cat_id UUID;
  v_other_cat_id UUID;
  v_date DATE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'No rows to import';
  END IF;
  IF jsonb_array_length(p_rows) > 200 THEN
    RAISE EXCEPTION 'Maximum 200 rows per CSV import';
  END IF;

  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
  SELECT id INTO v_other_cat_id FROM public.categories WHERE user_id IS NULL AND name = 'Other' LIMIT 1;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_amt := ROUND(COALESCE((v_row->>'amount')::NUMERIC, 0), 2);
    IF v_amt <= 0 THEN CONTINUE; END IF;

    v_kind := COALESCE(v_row->>'entry_kind', 'expense');
    IF v_kind NOT IN ('expense', 'income', 'transfer') THEN v_kind := 'expense'; END IF;

    v_method := COALESCE(v_row->>'payment_method', 'upi');
    IF v_method NOT IN ('cash', 'upi', 'card') THEN v_method := 'upi'; END IF;

    v_to_method := NULLIF(v_row->>'to_payment_method', '');
    IF v_kind = 'transfer' THEN
      IF v_to_method IS NULL OR v_to_method NOT IN ('cash', 'upi', 'card') OR v_to_method = v_method THEN
        v_to_method := CASE WHEN v_method = 'upi' THEN 'cash' ELSE 'upi' END;
      END IF;
    ELSE
      v_to_method := NULL;
    END IF;

    v_type := COALESCE(v_row->>'type', 'necessary');
    IF v_type NOT IN ('necessary', 'unnecessary') THEN v_type := 'necessary'; END IF;

    v_cat_id := COALESCE(NULLIF(v_row->>'category_id', '')::UUID, v_other_cat_id);
    v_date := COALESCE(NULLIF(v_row->>'date', '')::DATE, CURRENT_DATE);

    IF p_apply_wallets THEN
      IF v_kind = 'expense' THEN
        v_profile := public._apply_wallet_delta(v_user_id, v_method, -v_amt);
      ELSIF v_kind = 'income' THEN
        v_profile := public._apply_wallet_delta(v_user_id, v_method, v_amt);
      ELSIF v_kind = 'transfer' THEN
        v_profile := public._apply_wallet_delta(v_user_id, v_method, -v_amt);
        v_profile := public._apply_wallet_delta(v_user_id, v_to_method, v_amt);
      END IF;
    END IF;

    INSERT INTO public.transactions (
      user_id, category_id, amount, type, entry_kind, income_source,
      note, payment_method, to_payment_method, merchant_name, date, wallet_applied
    )
    VALUES (
      v_user_id, v_cat_id, v_amt, v_type, v_kind,
      CASE WHEN v_kind = 'income' THEN COALESCE(NULLIF(TRIM(v_row->>'income_source'), ''), 'CSV Import') ELSE NULL END,
      LEFT(NULLIF(TRIM(v_row->>'note'), ''), 200),
      v_method,
      v_to_method,
      LEFT(NULLIF(TRIM(v_row->>'merchant_name'), ''), 120),
      v_date,
      p_apply_wallets
    )
    RETURNING * INTO v_tx;

    v_cat := NULL;
    IF v_tx.category_id IS NOT NULL THEN
      SELECT to_jsonb(c) INTO v_cat FROM public.categories c WHERE c.id = v_tx.category_id;
    END IF;

    v_inserted := v_inserted || jsonb_build_array(to_jsonb(v_tx) || jsonb_build_object('categories', v_cat));
  END LOOP;

  RETURN jsonb_build_object(
    'inserted', v_inserted,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_import_transactions(JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_import_transactions(JSONB, BOOLEAN) TO authenticated;

-- ============================================================
-- RPC 9: reconcile_wallets_from_ledger (Recalculates wallet balances from all transactions)
-- ============================================================
CREATE OR REPLACE FUNCTION public.reconcile_wallets_from_ledger()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
  v_cash NUMERIC(12,2) := 0;
  v_upi  NUMERIC(12,2) := 0;
  v_card NUMERIC(12,2) := 0;
  v_updated INTEGER := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;

  SELECT
    COALESCE(SUM(CASE
      WHEN entry_kind = 'income'   AND payment_method = 'cash' THEN amount
      WHEN entry_kind = 'transfer' AND to_payment_method = 'cash' THEN amount
      WHEN entry_kind = 'transfer' AND payment_method = 'cash' THEN -amount
      WHEN (entry_kind IS NULL OR entry_kind = 'expense') AND payment_method = 'cash' THEN -amount
      ELSE 0 END), 0),
    COALESCE(SUM(CASE
      WHEN entry_kind = 'income'   AND payment_method = 'upi' THEN amount
      WHEN entry_kind = 'transfer' AND to_payment_method = 'upi' THEN amount
      WHEN entry_kind = 'transfer' AND payment_method = 'upi' THEN -amount
      WHEN (entry_kind IS NULL OR entry_kind = 'expense') AND payment_method = 'upi' THEN -amount
      ELSE 0 END), 0),
    COALESCE(SUM(CASE
      WHEN entry_kind = 'income'   AND payment_method = 'card' THEN amount
      WHEN entry_kind = 'transfer' AND to_payment_method = 'card' THEN amount
      WHEN entry_kind = 'transfer' AND payment_method = 'card' THEN -amount
      WHEN (entry_kind IS NULL OR entry_kind = 'expense') AND payment_method = 'card' THEN -amount
      ELSE 0 END), 0)
  INTO v_cash, v_upi, v_card
  FROM public.transactions
  WHERE user_id = v_user_id;

  UPDATE public.user_profiles
  SET
    cash_balance = GREATEST(0, ROUND(v_cash, 2)),
    upi_balance  = GREATEST(0, ROUND(v_upi, 2)),
    card_balance = GREATEST(0, ROUND(v_card, 2))
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  UPDATE public.transactions
  SET wallet_applied = TRUE
  WHERE user_id = v_user_id AND wallet_applied = FALSE;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'transactions_updated', v_updated,
    'raw_nets', jsonb_build_object('cash', v_cash, 'upi', v_upi, 'card', v_card)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_wallets_from_ledger() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_wallets_from_ledger() TO authenticated;

-- ============================================================
-- RPC 10: delete_debt (Secure server-verified IOU deletion)
-- ============================================================
CREATE OR REPLACE FUNCTION public.delete_debt(p_debt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_deleted UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  DELETE FROM public.debts
  WHERE id = p_debt_id AND user_id = v_user_id
  RETURNING id INTO v_deleted;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Debt record not found or access denied';
  END IF;

  RETURN jsonb_build_object('deleted_id', v_deleted);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_debt(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_debt(UUID) TO authenticated;

-- ============================================================
-- RPC 11: Server-side PIN Security (set_app_pin, verify_app_pin, clear_app_pin)
-- Zero browser/localStorage secret storage; bcrypt-hashed in private user_security table
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_app_pin(p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'PIN must be exactly 4 digits';
  END IF;

  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_security (user_id, pin_hash, failed_attempts, locked_until, updated_at)
  VALUES (v_user_id, crypt(p_pin, gen_salt('bf', 10)), 0, NULL, NOW())
  ON CONFLICT (user_id) DO UPDATE SET
    pin_hash = EXCLUDED.pin_hash,
    failed_attempts = 0,
    locked_until = NULL,
    updated_at = NOW();

  PERFORM set_config('app.pin_rpc', '1', true);
  UPDATE public.user_profiles
  SET pin_enabled = TRUE
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  RETURN jsonb_build_object('profile', to_jsonb(v_profile));
END;
$$;

REVOKE ALL ON FUNCTION public.set_app_pin(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_app_pin(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.verify_app_pin(p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_sec public.user_security%ROWTYPE;
  v_attempts INTEGER;
  v_locked_until TIMESTAMPTZ;
  v_remaining_secs INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('unlocked', FALSE, 'attempts_left', 5, 'locked_seconds', 0);
  END IF;

  SELECT * INTO v_sec FROM public.user_security WHERE user_id = v_user_id FOR UPDATE;
  IF NOT FOUND OR v_sec.pin_hash IS NULL THEN
    RETURN jsonb_build_object('unlocked', TRUE, 'attempts_left', 5, 'locked_seconds', 0);
  END IF;

  IF v_sec.locked_until IS NOT NULL AND v_sec.locked_until > NOW() THEN
    v_remaining_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_sec.locked_until - NOW())))::INTEGER);
    RETURN jsonb_build_object('unlocked', FALSE, 'attempts_left', 0, 'locked_seconds', v_remaining_secs);
  END IF;

  IF crypt(p_pin, v_sec.pin_hash) = v_sec.pin_hash THEN
    UPDATE public.user_security
    SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
    WHERE user_id = v_user_id;
    RETURN jsonb_build_object('unlocked', TRUE, 'attempts_left', 5, 'locked_seconds', 0);
  END IF;

  v_attempts := COALESCE(v_sec.failed_attempts, 0) + 1;
  IF v_attempts >= 5 THEN
    v_locked_until := NOW() + interval '5 minutes';
    UPDATE public.user_security
    SET failed_attempts = 0, locked_until = v_locked_until, updated_at = NOW()
    WHERE user_id = v_user_id;
    RETURN jsonb_build_object('unlocked', FALSE, 'attempts_left', 0, 'locked_seconds', 300);
  ELSE
    UPDATE public.user_security
    SET failed_attempts = v_attempts, updated_at = NOW()
    WHERE user_id = v_user_id;
    RETURN jsonb_build_object('unlocked', FALSE, 'attempts_left', 5 - v_attempts, 'locked_seconds', 0);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_app_pin(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_app_pin(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_app_pin()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  DELETE FROM public.user_security WHERE user_id = v_user_id;

  PERFORM set_config('app.pin_rpc', '1', true);
  UPDATE public.user_profiles
  SET pin_enabled = FALSE
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  RETURN jsonb_build_object('profile', to_jsonb(v_profile));
END;
$$;

REVOKE ALL ON FUNCTION public.clear_app_pin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clear_app_pin() TO authenticated;

-- ============================================================
-- RPC 12: get_workspace_snapshot (Fast single-roundtrip app bootstrap)
-- Processes due recurring rules only when due, then returns profile,
-- categories, transactions, budgets, savings_goals, recurring_rules & debts.
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_workspace_snapshot(
  p_today DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_month_key TEXT := to_char(COALESCE(p_today, CURRENT_DATE), 'YYYY-MM');
  v_day INTEGER := EXTRACT(DAY FROM COALESCE(p_today, CURRENT_DATE))::INTEGER;
  v_rec_res JSONB := '{"logged": []}'::jsonb;
  v_has_due BOOLEAN := FALSE;
  v_profile JSONB;
  v_categories JSONB;
  v_transactions JSONB;
  v_budgets JSONB;
  v_goals JSONB;
  v_rules JSONB;
  v_debts JSONB;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;

  SELECT EXISTS (
    SELECT 1 FROM public.recurring_rules
    WHERE user_id = v_user_id
      AND is_active = TRUE
      AND (last_logged_month IS NULL OR last_logged_month < v_month_key)
      AND billing_day <= v_day
  ) INTO v_has_due;

  IF v_has_due THEN
    v_rec_res := public.process_due_subscriptions(COALESCE(p_today, CURRENT_DATE));
  END IF;

  SELECT to_jsonb(p) INTO v_profile
  FROM public.user_profiles p
  WHERE p.id = v_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.sort_order, c.name), '[]'::jsonb)
  INTO v_categories
  FROM public.categories c
  WHERE c.user_id IS NULL OR c.user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(
    to_jsonb(t) || jsonb_build_object('categories', CASE WHEN c.id IS NOT NULL THEN to_jsonb(c) ELSE NULL END)
    ORDER BY t.date DESC, t.created_at DESC
  ), '[]'::jsonb)
  INTO v_transactions
  FROM public.transactions t
  LEFT JOIN public.categories c ON c.id = t.category_id
  WHERE t.user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(
    to_jsonb(b) || jsonb_build_object('categories', CASE WHEN c.id IS NOT NULL THEN to_jsonb(c) ELSE NULL END)
  ), '[]'::jsonb)
  INTO v_budgets
  FROM public.budgets b
  LEFT JOIN public.categories c ON c.id = b.category_id
  WHERE b.user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY g.created_at ASC), '[]'::jsonb)
  INTO v_goals
  FROM public.savings_goals g
  WHERE g.user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(
    to_jsonb(r) || jsonb_build_object('categories', CASE WHEN c.id IS NOT NULL THEN to_jsonb(c) ELSE NULL END)
    ORDER BY r.billing_day ASC
  ), '[]'::jsonb)
  INTO v_rules
  FROM public.recurring_rules r
  LEFT JOIN public.categories c ON c.id = r.category_id
  WHERE r.user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.settled ASC, d.created_at DESC), '[]'::jsonb)
  INTO v_debts
  FROM public.debts d
  WHERE d.user_id = v_user_id;

  RETURN jsonb_build_object(
    'profile', v_profile,
    'categories', v_categories,
    'transactions', v_transactions,
    'budgets', v_budgets,
    'savings_goals', v_goals,
    'recurring_rules', v_rules,
    'debts', v_debts,
    'due_logged', COALESCE(v_rec_res->'logged', '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_workspace_snapshot(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_workspace_snapshot(DATE) TO authenticated;

-- ============================================================
-- RPC 13: delete_entire_account_data (Single-action full wipe / optional account deletion)
-- ============================================================
CREATE OR REPLACE FUNCTION public.delete_entire_account_data(
  p_delete_auth_user BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile public.user_profiles%ROWTYPE;
  v_categories JSONB;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  DELETE FROM public.transactions    WHERE user_id = v_user_id;
  DELETE FROM public.budgets         WHERE user_id = v_user_id;
  DELETE FROM public.savings_goals   WHERE user_id = v_user_id;
  DELETE FROM public.recurring_rules WHERE user_id = v_user_id;
  DELETE FROM public.debts           WHERE user_id = v_user_id;
  DELETE FROM public.categories      WHERE user_id = v_user_id;
  DELETE FROM public.email_logs      WHERE user_id = v_user_id;
  DELETE FROM public.user_security   WHERE user_id = v_user_id;

  IF COALESCE(p_delete_auth_user, FALSE) THEN
    DELETE FROM public.user_profiles WHERE id = v_user_id;
    DELETE FROM auth.users WHERE id = v_user_id;
    RETURN jsonb_build_object(
      'wiped', TRUE,
      'account_deleted', TRUE,
      'profile', NULL,
      'categories', '[]'::jsonb
    );
  END IF;

  PERFORM set_config('app.pin_rpc', '1', true);
  INSERT INTO public.user_profiles (id) VALUES (v_user_id) ON CONFLICT (id) DO NOTHING;

  UPDATE public.user_profiles
  SET
    monthly_budget = 0,
    alert_threshold = 80,
    cash_balance = 0,
    upi_balance = 0,
    card_balance = 0,
    email_alerts_enabled = TRUE,
    daily_digest_enabled = TRUE,
    dark_mode = FALSE,
    privacy_mode = FALSE,
    pin_enabled = FALSE
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.sort_order, c.name), '[]'::jsonb)
  INTO v_categories
  FROM public.categories c
  WHERE c.user_id IS NULL;

  RETURN jsonb_build_object(
    'wiped', TRUE,
    'account_deleted', FALSE,
    'profile', to_jsonb(v_profile),
    'categories', v_categories
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_entire_account_data(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_entire_account_data(BOOLEAN) TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- Backfill user_profiles for existing auth users
INSERT INTO public.user_profiles (id, email, name)
SELECT
  id,
  email,
  COALESCE(
    NULLIF(TRIM(raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(raw_user_meta_data->>'name'), ''),
    split_part(email, '@', 1)
  )
FROM auth.users
ON CONFLICT (id) DO NOTHING;
