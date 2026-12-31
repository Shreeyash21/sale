-- ============================================================================
-- SalesTrack Enterprise Sales Pipeline & Expense Management System
-- Complete PostgreSQL / Supabase Migration
-- Includes: Enums, Tables, Constraints, Indexes, Views, Security Definer RPCs,
--           Immutable Audit Triggers, Row-Level Security (RLS), and Storage RLS
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ENUMS
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM (
    'Admin',
    'Sales Representative',
    'Sales Manager',
    'Senior Approver',
    'Finance Executive'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE lead_status AS ENUM (
    'New',
    'Contacted',
    'Qualified',
    'Converted',
    'Disqualified'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE interaction_type AS ENUM ('Call', 'Meeting', 'Email');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE deal_stage AS ENUM (
    'New',
    'Contacted',
    'Proposal',
    'Negotiation',
    'Won',
    'Lost'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE claim_status AS ENUM (
    'Draft',
    'Submitted',
    'Pending Level 2',
    'Approved',
    'Rejected',
    'On Hold',
    'Withdrawn',
    'Paid'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE approval_action AS ENUM (
    'Approved',
    'Rejected',
    'Clarification Requested'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. TABLES & CONSTRAINTS
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  region TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users_profile (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role user_role NOT NULL DEFAULT 'Sales Representative',
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  manager_id UUID REFERENCES public.users_profile(id) ON DELETE SET NULL,
  senior_approver_id UUID REFERENCES public.users_profile(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_by UUID REFERENCES public.users_profile(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.system_settings (key, value, description) VALUES
  ('manager_approval_limit', '10000', 'INR threshold above which claims route to Senior Approver (Level 2)'),
  ('receipt_mandatory_threshold', '500', 'INR threshold above which a receipt attachment (JPG/PNG/PDF) is mandatory'),
  ('claim_submission_window_days', '30', 'Maximum days allowed from expense date to claim submission'),
  ('approval_escalation_working_days', '5', 'Working days before overdue Level 1 claims auto-escalate to Level 2'),
  ('currency', 'INR', 'System currency code')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  source TEXT NOT NULL DEFAULT 'Inbound',
  estimated_value NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (estimated_value >= 0),
  status lead_status NOT NULL DEFAULT 'New',
  assigned_to UUID REFERENCES public.users_profile(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  next_followup_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lead_interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  type interaction_type NOT NULL,
  notes TEXT NOT NULL,
  interaction_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  stage deal_stage NOT NULL DEFAULT 'New',
  expected_value NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (expected_value >= 0),
  final_value NUMERIC(14, 2) CHECK (final_value IS NULL OR final_value >= 0),
  loss_reason TEXT,
  closing_date DATE,
  owner_id UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_deal_lost_reason CHECK (
    stage <> 'Lost' OR (loss_reason IS NOT NULL AND length(trim(loss_reason)) > 0)
  ),
  CONSTRAINT chk_deal_won_final_value CHECK (
    stage <> 'Won' OR final_value IS NOT NULL
  )
);

CREATE TABLE IF NOT EXISTS public.deal_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  from_stage deal_stage,
  to_stage deal_stage NOT NULL,
  changed_by UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  max_limit_per_claim NUMERIC(14, 2) NOT NULL CHECK (max_limit_per_claim > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.expense_categories (name, max_limit_per_claim, is_active) VALUES
  ('Client Travel & Flights', 45000, true),
  ('Hotel & Lodging', 25000, true),
  ('Client Hospitality & Meals', 12000, true),
  ('Local Conveyance & Fuel', 8000, true),
  ('Trade Show & Event Booth', 75000, true),
  ('Demo Hardware & Courier', 15000, true)
ON CONFLICT (name) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS public.claim_number_seq START 1001;

CREATE TABLE IF NOT EXISTS public.expense_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_number TEXT NOT NULL UNIQUE DEFAULT ('CLM-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.claim_number_seq')::TEXT, 4, '0')),
  employee_id UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  total_amount NUMERIC(14, 2) NOT NULL CHECK (total_amount > 0),
  primary_category_id UUID REFERENCES public.expense_categories(id) ON DELETE RESTRICT,
  primary_expense_date DATE,
  status claim_status NOT NULL DEFAULT 'Draft',
  receipt_url TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  parent_claim_id UUID REFERENCES public.expense_claims(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.expense_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES public.expense_claims(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.expense_categories(id) ON DELETE RESTRICT,
  expense_date DATE NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES public.expense_claims(id) ON DELETE CASCADE,
  approver_id UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  level INTEGER NOT NULL CHECK (level IN (1, 2)),
  action approval_action NOT NULL,
  comment TEXT,
  acted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_rejection_requires_comment CHECK (
    action = 'Approved' OR (comment IS NOT NULL AND length(trim(comment)) > 0)
  )
);

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL UNIQUE REFERENCES public.expense_claims(id) ON DELETE RESTRICT,
  paid_by UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE RESTRICT,
  payment_date DATE,
  payment_mode TEXT CHECK (payment_mode IN ('NEFT', 'RTGS', 'IMPS', 'UPI', 'Corporate Card Settlement', 'Cheque')),
  reference_number TEXT,
  hold_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users_profile(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users_profile(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  old_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for single-payload joins and high-frequency filters
CREATE INDEX IF NOT EXISTS idx_users_profile_manager ON public.users_profile(manager_id);
CREATE INDEX IF NOT EXISTS idx_leads_assigned ON public.leads(assigned_to, status);
CREATE INDEX IF NOT EXISTS idx_deals_owner_stage ON public.deals(owner_id, stage);
CREATE INDEX IF NOT EXISTS idx_claims_employee_status ON public.expense_claims(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_claims_deal ON public.expense_claims(deal_id);
CREATE INDEX IF NOT EXISTS idx_claims_dup_check ON public.expense_claims(employee_id, primary_expense_date, total_amount, primary_category_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. IMMUTABLE AUDIT TRIGGER
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_audit_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are strictly immutable: % operations are forbidden on audit_logs.', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_modification();

-- Updated-at maintenance trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_profile_touch ON public.users_profile;
CREATE TRIGGER trg_users_profile_touch BEFORE UPDATE ON public.users_profile FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_leads_touch ON public.leads;
CREATE TRIGGER trg_leads_touch BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_deals_touch ON public.deals;
CREATE TRIGGER trg_deals_touch BEFORE UPDATE ON public.deals FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_claims_touch ON public.expense_claims;
CREATE TRIGGER trg_claims_touch BEFORE UPDATE ON public.expense_claims FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 4. DATABASE VIEWS (Zero-N+1 Analytics & Deal ROI)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.deal_cost_analytics_view AS
SELECT
  d.id AS deal_id,
  d.title AS deal_title,
  d.stage,
  d.expected_value,
  d.final_value,
  COALESCE(d.final_value, d.expected_value) AS effective_deal_value,
  d.closing_date,
  d.owner_id,
  u.full_name AS owner_name,
  u.department_id,
  dept.name AS department_name,
  dept.region,
  COALESCE(SUM(ec.total_amount) FILTER (WHERE ec.status IN ('Approved', 'Paid')), 0)::NUMERIC(14, 2) AS total_linked_expense,
  COUNT(ec.id) FILTER (WHERE ec.status IN ('Approved', 'Paid'))::INTEGER AS approved_claim_count,
  CASE
    WHEN COALESCE(d.final_value, d.expected_value) > 0 THEN
      ROUND(
        (COALESCE(SUM(ec.total_amount) FILTER (WHERE ec.status IN ('Approved', 'Paid')), 0)
        / COALESCE(d.final_value, d.expected_value)) * 100,
        2
      )
    ELSE 0
  END AS expense_to_value_ratio,
  CASE
    WHEN COALESCE(SUM(ec.total_amount) FILTER (WHERE ec.status IN ('Approved', 'Paid')), 0) > 0 THEN
      ROUND(
        ((COALESCE(d.final_value, d.expected_value) - COALESCE(SUM(ec.total_amount) FILTER (WHERE ec.status IN ('Approved', 'Paid')), 0))
        / COALESCE(SUM(ec.total_amount) FILTER (WHERE ec.status IN ('Approved', 'Paid')), 0)) * 100,
        2
      )
    ELSE NULL
  END AS net_roi
FROM public.deals d
JOIN public.users_profile u ON u.id = d.owner_id
LEFT JOIN public.departments dept ON dept.id = u.department_id
LEFT JOIN public.expense_claims ec ON ec.deal_id = d.id
GROUP BY d.id, u.full_name, u.department_id, dept.name, dept.region;

-- ----------------------------------------------------------------------------
-- 5. SECURITY DEFINER HELPER & ATOMIC RPC FUNCTIONS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_setting_numeric(p_key TEXT, p_default NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT value::NUMERIC FROM public.system_settings WHERE key = p_key), p_default);
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.users_profile WHERE id = auth.uid();
$$;

-- RPC 1: Atomically Convert Lead to Deal
CREATE OR REPLACE FUNCTION public.rpc_convert_lead_to_deal(
  p_lead_id UUID,
  p_deal_title TEXT,
  p_expected_value NUMERIC,
  p_closing_date DATE DEFAULT NULL
)
RETURNS public.deals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_lead public.leads%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_owner UUID;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found: %', p_lead_id;
  END IF;

  IF v_lead.status = 'Converted' THEN
    RAISE EXCEPTION 'Lead has already been converted to a deal.';
  END IF;

  v_owner := COALESCE(v_lead.assigned_to, v_actor);

  UPDATE public.leads
  SET status = 'Converted', updated_at = now()
  WHERE id = p_lead_id;

  INSERT INTO public.deals (lead_id, title, stage, expected_value, closing_date, owner_id)
  VALUES (p_lead_id, p_deal_title, 'New', COALESCE(p_expected_value, v_lead.estimated_value), p_closing_date, v_owner)
  RETURNING * INTO v_deal;

  INSERT INTO public.deal_stage_history (deal_id, from_stage, to_stage, changed_by)
  VALUES (v_deal.id, NULL, 'New', v_actor);

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, old_values, new_values)
  VALUES (
    v_actor,
    'LEAD_CONVERTED_TO_DEAL',
    'deal',
    v_deal.id,
    jsonb_build_object('lead_id', v_lead.id, 'old_lead_status', v_lead.status),
    to_jsonb(v_deal)
  );

  RETURN v_deal;
END;
$$;

-- RPC 2: Atomically Submit Multi-Item Expense Claim with Full Rule Validation
CREATE OR REPLACE FUNCTION public.rpc_submit_expense_claim(
  p_title TEXT,
  p_lead_id UUID DEFAULT NULL,
  p_deal_id UUID DEFAULT NULL,
  p_receipt_url TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::JSONB,
  p_parent_claim_id UUID DEFAULT NULL
)
RETURNS public.expense_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_profile public.users_profile%ROWTYPE;
  v_window_days INTEGER := public.get_setting_numeric('claim_submission_window_days', 30)::INTEGER;
  v_receipt_threshold NUMERIC := public.get_setting_numeric('receipt_mandatory_threshold', 500);
  v_item JSONB;
  v_cat public.expense_categories%ROWTYPE;
  v_total NUMERIC := 0;
  v_primary_cat UUID;
  v_primary_date DATE;
  v_max_item_amt NUMERIC := -1;
  v_version INTEGER := 1;
  v_dup_count INTEGER := 0;
  v_claim public.expense_claims%ROWTYPE;
  v_exp_date DATE;
  v_item_amt NUMERIC;
  v_cat_id UUID;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.users_profile WHERE id = v_actor;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Active user profile required to submit expense claims.';
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one expense line item is required.';
  END IF;

  -- Validate each item against 30-day window & category limits
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cat_id := (v_item->>'category_id')::UUID;
    v_exp_date := (v_item->>'expense_date')::DATE;
    v_item_amt := (v_item->>'amount')::NUMERIC;

    IF v_item_amt IS NULL OR v_item_amt <= 0 THEN
      RAISE EXCEPTION 'Expense item amount must be greater than zero.';
    END IF;

    IF v_exp_date > CURRENT_DATE THEN
      RAISE EXCEPTION 'Expense date (%) cannot be in the future.', v_exp_date;
    END IF;

    IF (CURRENT_DATE - v_exp_date) > v_window_days THEN
      RAISE EXCEPTION 'Expense date (%) exceeds the %-day claim submission window.', v_exp_date, v_window_days;
    END IF;

    SELECT * INTO v_cat FROM public.expense_categories WHERE id = v_cat_id;
    IF NOT FOUND OR NOT v_cat.is_active THEN
      RAISE EXCEPTION 'Invalid or inactive expense category: %', v_cat_id;
    END IF;

    v_total := v_total + v_item_amt;
    IF v_item_amt > v_max_item_amt THEN
      v_max_item_amt := v_item_amt;
      v_primary_cat := v_cat_id;
      v_primary_date := v_exp_date;
    END IF;
  END LOOP;

  -- Category limit check on primary/per-category totals
  FOR v_cat IN
    SELECT ec.*
    FROM public.expense_categories ec
    JOIN (
      SELECT (elem->>'category_id')::UUID AS cat_id, SUM((elem->>'amount')::NUMERIC) AS cat_sum
      FROM jsonb_array_elements(p_items) elem
      GROUP BY 1
    ) s ON s.cat_id = ec.id
    WHERE s.cat_sum > ec.max_limit_per_claim
  LOOP
    RAISE EXCEPTION 'Category "%" exceeds maximum limit per claim (₹%).', v_cat.name, v_cat.max_limit_per_claim;
  END LOOP;

  -- Receipt mandatory threshold (> ₹500)
  IF v_total > v_receipt_threshold AND (p_receipt_url IS NULL OR length(trim(p_receipt_url)) = 0) THEN
    RAISE EXCEPTION 'A JPG, PNG, or PDF receipt is mandatory for claims exceeding ₹%.', v_receipt_threshold;
  END IF;

  -- Resubmission versioning check
  IF p_parent_claim_id IS NOT NULL THEN
    SELECT COALESCE(version, 1) + 1 INTO v_version
    FROM public.expense_claims
    WHERE id = p_parent_claim_id AND employee_id = v_actor AND status = 'Rejected';
    IF v_version IS NULL THEN
      RAISE EXCEPTION 'Parent claim must belong to you and be in Rejected status to resubmit.';
    END IF;
  END IF;

  -- Duplicate detection (employee_id, expense_date, total_amount, primary_category_id)
  SELECT COUNT(*) INTO v_dup_count
  FROM public.expense_claims
  WHERE employee_id = v_actor
    AND primary_expense_date = v_primary_date
    AND total_amount = v_total
    AND primary_category_id = v_primary_cat
    AND status NOT IN ('Withdrawn', 'Rejected');

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Duplicate claim detected for date %, category, and amount ₹%.', v_primary_date, v_total;
  END IF;

  INSERT INTO public.expense_claims (
    employee_id, lead_id, deal_id, title, total_amount,
    primary_category_id, primary_expense_date, status,
    receipt_url, version, parent_claim_id, submitted_at
  ) VALUES (
    v_actor, p_lead_id, p_deal_id, p_title, v_total,
    v_primary_cat, v_primary_date, 'Submitted',
    p_receipt_url, v_version, p_parent_claim_id, now()
  )
  RETURNING * INTO v_claim;

  INSERT INTO public.expense_items (claim_id, category_id, expense_date, amount, description)
  SELECT
    v_claim.id,
    (elem->>'category_id')::UUID,
    (elem->>'expense_date')::DATE,
    (elem->>'amount')::NUMERIC,
    COALESCE(elem->>'description', '')
  FROM jsonb_array_elements(p_items) elem;

  -- Notify reporting manager
  IF v_profile.manager_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, message, entity_type, entity_id)
    VALUES (
      v_profile.manager_id,
      'New Expense Claim Submitted',
      format('%s submitted %s (₹%s) for Level 1 approval.', v_profile.full_name, v_claim.claim_number, v_total),
      'expense_claim',
      v_claim.id
    );
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, new_values)
  VALUES (v_actor, 'EXPENSE_CLAIM_SUBMITTED', 'expense_claim', v_claim.id, to_jsonb(v_claim));

  RETURN v_claim;
END;
$$;

-- RPC 3: Process 2-Level Approval (Enforces Self-Approval Block & Escalation Routing)
CREATE OR REPLACE FUNCTION public.rpc_process_approval(
  p_claim_id UUID,
  p_action approval_action,
  p_comment TEXT DEFAULT NULL
)
RETURNS public.expense_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_actor_profile public.users_profile%ROWTYPE;
  v_claim public.expense_claims%ROWTYPE;
  v_emp public.users_profile%ROWTYPE;
  v_limit NUMERIC := public.get_setting_numeric('manager_approval_limit', 10000);
  v_level INTEGER;
  v_next_status claim_status;
  v_updated public.expense_claims%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_actor_profile FROM public.users_profile WHERE id = v_actor;
  SELECT * INTO v_claim FROM public.expense_claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense claim not found.';
  END IF;

  -- Self-approval block
  IF v_claim.employee_id = v_actor THEN
    RAISE EXCEPTION 'Self-approval is strictly prohibited: employees cannot approve or reject their own claims.';
  END IF;

  IF p_action <> 'Approved' AND (p_comment IS NULL OR length(trim(p_comment)) = 0) THEN
    RAISE EXCEPTION 'A comment is mandatory when rejecting or requesting clarification on a claim.';
  END IF;

  SELECT * INTO v_emp FROM public.users_profile WHERE id = v_claim.employee_id;

  IF v_claim.status = 'Submitted' THEN
    IF v_actor_profile.role NOT IN ('Sales Manager', 'Senior Approver', 'Admin') THEN
      RAISE EXCEPTION 'Only Sales Managers or Senior Approvers can act on Level 1 claims.';
    END IF;
    v_level := 1;
    IF p_action = 'Approved' THEN
      IF v_claim.total_amount > v_limit THEN
        v_next_status := 'Pending Level 2';
      ELSE
        v_next_status := 'Approved';
      END IF;
    ELSIF p_action = 'Rejected' THEN
      v_next_status := 'Rejected';
    ELSE
      v_next_status := 'Draft';
    END IF;
  ELSIF v_claim.status = 'Pending Level 2' THEN
    IF v_actor_profile.role NOT IN ('Senior Approver', 'Admin') THEN
      RAISE EXCEPTION 'Only Senior Approvers / Directors can process Level 2 claims (> ₹%).', v_limit;
    END IF;
    v_level := 2;
    IF p_action = 'Approved' THEN
      v_next_status := 'Approved';
    ELSIF p_action = 'Rejected' THEN
      v_next_status := 'Rejected';
    ELSE
      v_next_status := 'Draft';
    END IF;
  ELSE
    RAISE EXCEPTION 'Claim in status "%" cannot be processed for approval.', v_claim.status;
  END IF;

  INSERT INTO public.approvals (claim_id, approver_id, level, action, comment)
  VALUES (p_claim_id, v_actor, v_level, p_action, p_comment);

  UPDATE public.expense_claims
  SET status = v_next_status, updated_at = now()
  WHERE id = p_claim_id
  RETURNING * INTO v_updated;

  -- Notify employee
  INSERT INTO public.notifications (user_id, title, message, entity_type, entity_id)
  VALUES (
    v_claim.employee_id,
    format('Claim %s: %s', v_claim.claim_number, v_next_status),
    format('%s (%s) marked claim %s as %s.%s',
      v_actor_profile.full_name,
      v_actor_profile.role,
      v_claim.claim_number,
      v_next_status,
      CASE WHEN p_comment IS NOT NULL THEN ' Note: ' || p_comment ELSE '' END
    ),
    'expense_claim',
    v_claim.id
  );

  -- Notify senior approver if routed to Level 2
  IF v_next_status = 'Pending Level 2' AND v_emp.senior_approver_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, message, entity_type, entity_id)
    VALUES (
      v_emp.senior_approver_id,
      'Level 2 Approval Required',
      format('Claim %s (₹%s) exceeds manager limit and awaits Senior Approval.', v_claim.claim_number, v_claim.total_amount),
      'expense_claim',
      v_claim.id
    );
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, old_values, new_values)
  VALUES (
    v_actor,
    'CLAIM_APPROVAL_' || upper(replace(p_action::TEXT, ' ', '_')),
    'expense_claim',
    v_claim.id,
    jsonb_build_object('status', v_claim.status),
    jsonb_build_object('status', v_next_status, 'level', v_level, 'comment', p_comment)
  );

  RETURN v_updated;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Departments & Settings & Categories: readable by all authenticated users, writable by Admin
CREATE POLICY departments_read ON public.departments FOR SELECT TO authenticated USING (true);
CREATE POLICY departments_admin ON public.departments FOR ALL TO authenticated
  USING (public.current_user_role() = 'Admin') WITH CHECK (public.current_user_role() = 'Admin');

CREATE POLICY settings_read ON public.system_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY settings_admin ON public.system_settings FOR ALL TO authenticated
  USING (public.current_user_role() = 'Admin') WITH CHECK (public.current_user_role() = 'Admin');

CREATE POLICY categories_read ON public.expense_categories FOR SELECT TO authenticated USING (true);
CREATE POLICY categories_admin ON public.expense_categories FOR ALL TO authenticated
  USING (public.current_user_role() = 'Admin') WITH CHECK (public.current_user_role() = 'Admin');

-- Users Profile
CREATE POLICY users_read_all ON public.users_profile FOR SELECT TO authenticated USING (true);
CREATE POLICY users_self_password_flag ON public.users_profile FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.current_user_role() = 'Admin')
  WITH CHECK (id = auth.uid() OR public.current_user_role() = 'Admin');

-- Leads
CREATE POLICY leads_select ON public.leads FOR SELECT TO authenticated USING (
  public.current_user_role() IN ('Admin', 'Sales Manager', 'Senior Approver', 'Finance Executive')
  OR assigned_to = auth.uid()
  OR created_by = auth.uid()
);
CREATE POLICY leads_insert ON public.leads FOR INSERT TO authenticated WITH CHECK (
  public.current_user_role() IN ('Admin', 'Sales Manager', 'Sales Representative')
);
CREATE POLICY leads_update ON public.leads FOR UPDATE TO authenticated USING (
  public.current_user_role() IN ('Admin', 'Sales Manager')
  OR assigned_to = auth.uid()
);

-- Lead Interactions
CREATE POLICY interactions_select ON public.lead_interactions FOR SELECT TO authenticated USING (true);
CREATE POLICY interactions_insert ON public.lead_interactions FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());

-- Deals & Stage History
CREATE POLICY deals_select ON public.deals FOR SELECT TO authenticated USING (
  public.current_user_role() IN ('Admin', 'Sales Manager', 'Senior Approver', 'Finance Executive')
  OR owner_id = auth.uid()
);
CREATE POLICY deals_insert ON public.deals FOR INSERT TO authenticated WITH CHECK (
  public.current_user_role() IN ('Admin', 'Sales Manager', 'Sales Representative')
);
CREATE POLICY deals_update ON public.deals FOR UPDATE TO authenticated USING (
  public.current_user_role() IN ('Admin', 'Sales Manager')
  OR owner_id = auth.uid()
);

CREATE POLICY deal_history_select ON public.deal_stage_history FOR SELECT TO authenticated USING (true);
CREATE POLICY deal_history_insert ON public.deal_stage_history FOR INSERT TO authenticated WITH CHECK (changed_by = auth.uid());

-- Expense Claims & Items
CREATE POLICY claims_select ON public.expense_claims FOR SELECT TO authenticated USING (
  employee_id = auth.uid()
  OR public.current_user_role() IN ('Admin', 'Senior Approver', 'Finance Executive')
  OR EXISTS (
    SELECT 1 FROM public.users_profile u
    WHERE u.id = expense_claims.employee_id AND u.manager_id = auth.uid()
  )
);
CREATE POLICY claims_update_owner ON public.expense_claims FOR UPDATE TO authenticated USING (
  employee_id = auth.uid()
  AND status IN ('Draft', 'Submitted')
  AND NOT EXISTS (SELECT 1 FROM public.approvals a WHERE a.claim_id = expense_claims.id)
);

CREATE POLICY items_select ON public.expense_items FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.expense_claims c WHERE c.id = expense_items.claim_id)
);

-- Approvals & Payments
CREATE POLICY approvals_select ON public.approvals FOR SELECT TO authenticated USING (true);
CREATE POLICY payments_select ON public.payments FOR SELECT TO authenticated USING (
  public.current_user_role() IN ('Admin', 'Finance Executive', 'Senior Approver')
  OR EXISTS (SELECT 1 FROM public.expense_claims c WHERE c.id = payments.claim_id AND c.employee_id = auth.uid())
);
CREATE POLICY payments_finance ON public.payments FOR ALL TO authenticated
  USING (public.current_user_role() IN ('Admin', 'Finance Executive'))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Finance Executive'));

-- Notifications (owner only)
CREATE POLICY notifications_owner ON public.notifications FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Audit Logs (read-only for Admin & Senior Approver; insert via SECURITY DEFINER RPCs)
CREATE POLICY audit_read_admin ON public.audit_logs FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('Admin', 'Senior Approver'));

-- ----------------------------------------------------------------------------
-- 7. PRIVATE STORAGE BUCKET & RECEIPT RLS (`expense-receipts`)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'expense-receipts',
  'expense-receipts',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY receipts_upload_owner ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'expense-receipts'
  AND (storage.foldername(name))[1] = auth.uid()::TEXT
);

CREATE POLICY receipts_read_authorized ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'expense-receipts'
  AND (
    (storage.foldername(name))[1] = auth.uid()::TEXT
    OR public.current_user_role() IN ('Admin', 'Senior Approver', 'Finance Executive')
    OR EXISTS (
      SELECT 1 FROM public.users_profile u
      WHERE u.id::TEXT = (storage.foldername(name))[1]
        AND u.manager_id = auth.uid()
    )
  )
);
