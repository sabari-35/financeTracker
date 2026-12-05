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
  -- Legacy columns kept for backward compatibility only; savings_goals table is used instead.
  savings_goal_name TEXT,
  savings_target_amount NUMERIC(12,2) DEFAULT 0,
  savings_current_amount NUMERIC(12,2) DEFAULT 0,
  savings_target_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON public.user_profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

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
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own transactions"
  ON public.transactions FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own transactions"
  ON public.transactions FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON public.transactions(user_id, date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_category  ON public.transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_transactions_kind      ON public.transactions(user_id, entry_kind);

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
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own budgets"
  ON public.budgets FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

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
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own recurring rules"
  ON public.recurring_rules FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own recurring rules"
  ON public.recurring_rules FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_recurring_rules_user ON public.recurring_rules(user_id, is_active);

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
      -- Reversing income may drop below 0 if already spent; cap safely at 0 only if needed or validate:
      SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
      UPDATE public.user_profiles
      SET
        cash_balance = CASE WHEN v_tx.payment_method = 'cash' THEN GREATEST(0, cash_balance - v_tx.amount) ELSE cash_balance END,
        upi_balance  = CASE WHEN v_tx.payment_method = 'upi'  THEN GREATEST(0, upi_balance  - v_tx.amount) ELSE upi_balance  END,
        card_balance = CASE WHEN v_tx.payment_method = 'card' THEN GREATEST(0, card_balance - v_tx.amount) ELSE card_balance END
      WHERE id = v_user_id
      RETURNING * INTO v_profile;
    ELSIF v_tx.entry_kind = 'transfer' AND v_tx.to_payment_method IS NOT NULL THEN
      SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
      UPDATE public.user_profiles
      SET
        cash_balance = CASE
          WHEN v_tx.payment_method = 'cash' THEN cash_balance + v_tx.amount
          WHEN v_tx.to_payment_method = 'cash' THEN GREATEST(0, cash_balance - v_tx.amount)
          ELSE cash_balance END,
        upi_balance = CASE
          WHEN v_tx.payment_method = 'upi' THEN upi_balance + v_tx.amount
          WHEN v_tx.to_payment_method = 'upi' THEN GREATEST(0, upi_balance - v_tx.amount)
          ELSE upi_balance END,
        card_balance = CASE
          WHEN v_tx.payment_method = 'card' THEN card_balance + v_tx.amount
          WHEN v_tx.to_payment_method = 'card' THEN GREATEST(0, card_balance - v_tx.amount)
          ELSE card_balance END
      WHERE id = v_user_id
      RETURNING * INTO v_profile;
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
  p_reimbursable_amount NUMERIC DEFAULT 0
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
  v_any_wallet BOOLEAN;
  v_wallet_applied BOOLEAN;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero';
  END IF;

  SELECT * INTO v_old FROM public.transactions WHERE id = p_tx_id AND user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found or access denied';
  END IF;

  SELECT * INTO v_profile FROM public.user_profiles WHERE id = v_user_id FOR UPDATE;
  v_any_wallet := (COALESCE(v_profile.cash_balance, 0) > 0
                   OR COALESCE(v_profile.upi_balance, 0) > 0
                   OR COALESCE(v_profile.card_balance, 0) > 0);
  v_wallet_applied := v_old.wallet_applied;

  -- Reverse old wallet impact, then apply new impact
  IF v_old.wallet_applied THEN
    IF v_old.entry_kind = 'expense' THEN
      v_profile := public._apply_wallet_delta(v_user_id, v_old.payment_method, v_old.amount);
      v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
    ELSIF v_old.entry_kind = 'income' THEN
      UPDATE public.user_profiles
      SET
        cash_balance = CASE WHEN v_old.payment_method = 'cash' THEN GREATEST(0, cash_balance - v_old.amount) ELSE cash_balance END,
        upi_balance  = CASE WHEN v_old.payment_method = 'upi'  THEN GREATEST(0, upi_balance  - v_old.amount) ELSE upi_balance  END,
        card_balance = CASE WHEN v_old.payment_method = 'card' THEN GREATEST(0, card_balance - v_old.amount) ELSE card_balance END
      WHERE id = v_user_id;
      v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, p_amount);
    END IF;
  ELSIF v_any_wallet AND v_old.entry_kind = 'expense' THEN
    v_profile := public._apply_wallet_delta(v_user_id, p_payment_method, -p_amount);
    v_wallet_applied := TRUE;
  END IF;

  UPDATE public.transactions
  SET
    amount = p_amount,
    payment_method = p_payment_method,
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

REVOKE ALL ON FUNCTION public.update_ledger_entry(UUID, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_ledger_entry(UUID, NUMERIC, TEXT, DATE, UUID, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, NUMERIC) TO authenticated;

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
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.transactions TO authenticated;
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
