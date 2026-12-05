-- ============================================================
-- FinanceTracker — Secure Production Schema for Supabase
-- Safe to run on a fresh database or re-run idempotently.
-- ============================================================

-- 1. Enable UUID extension & ensure public schema is accessible
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ============================================================
-- TABLE: user_profiles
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

-- Ensure constraints exist if table was created earlier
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
-- TABLE: categories (read-only reference data for clients)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL UNIQUE,
  icon TEXT NOT NULL,
  default_type TEXT NOT NULL CHECK (default_type IN ('necessary', 'unnecessary')),
  color TEXT NOT NULL DEFAULT '#6B7280',
  sort_order INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view categories" ON public.categories;
CREATE POLICY "Anyone can view categories"
  ON public.categories FOR SELECT
  USING (true);

-- Seed default categories
INSERT INTO public.categories (name, icon, default_type, color, sort_order) VALUES
  ('Food',          '🍕', 'necessary',   '#F97316', 1),
  ('Transport',     '🚗', 'necessary',   '#3B82F6', 2),
  ('Shopping',      '🛍️', 'unnecessary', '#A855F7', 3),
  ('Rent',          '🏠', 'necessary',   '#22C55E', 4),
  ('Health',        '💊', 'necessary',   '#EF4444', 5),
  ('Entertainment', '🎬', 'unnecessary', '#F59E0B', 6),
  ('Subscriptions', '📱', 'unnecessary', '#EC4899', 7),
  ('Other',         '📦', 'necessary',   '#6B7280', 8)
ON CONFLICT (name) DO UPDATE SET
  icon = EXCLUDED.icon,
  default_type = EXCLUDED.default_type,
  color = EXCLUDED.color,
  sort_order = EXCLUDED.sort_order;

-- ============================================================
-- TABLE: transactions
-- ============================================================
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  type TEXT NOT NULL CHECK (type IN ('necessary', 'unnecessary')),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  payment_method TEXT NOT NULL DEFAULT 'upi' CHECK (payment_method IN ('cash', 'upi', 'card')),
  merchant_name TEXT CHECK (merchant_name IS NULL OR char_length(merchant_name) <= 120),
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- ============================================================
-- TABLE: budgets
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
-- TABLE: savings_goals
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
-- RPC: Atomic & Server-Validated Savings Goal Transfer
-- Prevents race conditions, negative balances, and split-brain writes.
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
  v_method TEXT;
  v_wallet_balance NUMERIC(12,2);
  v_method_spent NUMERIC(12,2);
  v_total_spent NUMERIC(12,2);
  v_total_available NUMERIC(12,2);
  v_budget_left NUMERIC(12,2);
  v_actual_savings NUMERIC(12,2);
  v_wallet_available NUMERIC(12,2);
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

  v_method := split_part(p_wallet, '_', 1);

  -- Row-level locks to prevent concurrent double-spend / race conditions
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
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = v_method THEN amount ELSE 0 END), 0),
      COALESCE(SUM(amount), 0)
    INTO v_method_spent, v_total_spent
    FROM public.transactions
    WHERE user_id = v_user_id
      AND EXTRACT(MONTH FROM date)::INTEGER = p_month
      AND EXTRACT(YEAR FROM date)::INTEGER = p_year;

    v_wallet_available := v_wallet_balance - v_method_spent;
    IF p_amount > v_wallet_available THEN
      RAISE EXCEPTION 'Insufficient funds in % wallet (available: %)', UPPER(v_method), v_wallet_available;
    END IF;

    v_total_available := (COALESCE(v_profile.cash_balance, 0) + COALESCE(v_profile.upi_balance, 0) + COALESCE(v_profile.card_balance, 0)) - v_total_spent;
    v_budget_left := GREATEST(0, COALESCE(v_profile.monthly_budget, 0) - v_total_spent);
    v_actual_savings := GREATEST(0, v_total_available - v_budget_left);

    IF p_amount > v_actual_savings THEN
      RAISE EXCEPTION 'Deposit exceeds actual carry-over savings (available: %)', v_actual_savings;
    END IF;

    v_new_wallet_bal := v_wallet_balance - p_amount;
    IF v_new_wallet_bal < 0 THEN
      RAISE EXCEPTION 'Wallet balance cannot go negative';
    END IF;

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
-- TABLE & SCHEMA GRANTS (Required by PostgreSQL/PostgREST before RLS runs)
-- Without these GRANTs, Postgres rejects queries with 42501 "permission denied for table ..."
-- ============================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

REVOKE ALL ON TABLE public.user_profiles FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_profiles TO authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;

REVOKE ALL ON TABLE public.categories FROM PUBLIC;
GRANT SELECT ON TABLE public.categories TO anon, authenticated;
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

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- ============================================================
-- BACKFILL: Create user_profiles for any users who signed up before schema ran
-- ============================================================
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
