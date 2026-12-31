export type UserRole =
  | 'Admin'
  | 'Sales Representative'
  | 'Sales Manager'
  | 'Senior Approver'
  | 'Finance Executive';

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Qualified'
  | 'Converted'
  | 'Disqualified';

export type InteractionType = 'Call' | 'Meeting' | 'Email';

export type DealStage =
  | 'New'
  | 'Contacted'
  | 'Proposal'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export type ClaimStatus =
  | 'Draft'
  | 'Submitted'
  | 'Pending Level 2'
  | 'Approved'
  | 'Rejected'
  | 'On Hold'
  | 'Withdrawn'
  | 'Paid';

export type ApprovalAction =
  | 'Approved'
  | 'Rejected'
  | 'Clarification Requested';

export type PaymentMode =
  | 'NEFT'
  | 'RTGS'
  | 'IMPS'
  | 'UPI'
  | 'Corporate Card Settlement'
  | 'Cheque';

export interface Department {
  id: string;
  name: string;
  region: string;
  created_at: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  department_id: string | null;
  manager_id: string | null;
  senior_approver_id: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  updated_at: string;
  department?: Department | null;
}

export interface SystemSetting {
  key: string;
  value: string;
  description: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface LeadInteraction {
  id: string;
  lead_id: string;
  type: InteractionType;
  notes: string;
  interaction_date: string;
  created_by: string;
  created_at: string;
  author?: Pick<UserProfile, 'id' | 'full_name' | 'role'> | null;
}

export interface Lead {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string | null;
  source: string;
  estimated_value: number;
  status: LeadStatus;
  assigned_to: string | null;
  created_by: string;
  next_followup_at: string | null;
  created_at: string;
  updated_at: string;
  assignee?: Pick<UserProfile, 'id' | 'full_name' | 'email'> | null;
  lead_interactions?: LeadInteraction[];
}

export interface DealStageHistory {
  id: string;
  deal_id: string;
  from_stage: DealStage | null;
  to_stage: DealStage;
  changed_by: string;
  changed_at: string;
}

export interface Deal {
  id: string;
  lead_id: string | null;
  title: string;
  stage: DealStage;
  expected_value: number;
  final_value: number | null;
  loss_reason: string | null;
  closing_date: string | null;
  owner_id: string;
  created_at: string;
  updated_at: string;
  owner?: Pick<UserProfile, 'id' | 'full_name' | 'email' | 'department_id'> & {
    department?: Department | null;
  };
  deal_stage_history?: DealStageHistory[];
}

export interface ExpenseCategory {
  id: string;
  name: string;
  max_limit_per_claim: number;
  is_active: boolean;
  created_at: string;
}

export interface ExpenseItem {
  id: string;
  claim_id: string;
  category_id: string;
  expense_date: string;
  amount: number;
  description: string;
  category?: Pick<ExpenseCategory, 'id' | 'name'> | null;
}

export interface Approval {
  id: string;
  claim_id: string;
  approver_id: string;
  level: 1 | 2;
  action: ApprovalAction;
  comment: string | null;
  acted_at: string;
  approver?: Pick<UserProfile, 'id' | 'full_name' | 'role'> | null;
}

export interface Payment {
  id: string;
  claim_id: string;
  paid_by: string;
  payment_date: string | null;
  payment_mode: PaymentMode | null;
  reference_number: string | null;
  hold_reason: string | null;
  updated_at: string;
}

export interface ExpenseClaim {
  id: string;
  claim_number: string;
  employee_id: string;
  lead_id: string | null;
  deal_id: string | null;
  title: string;
  total_amount: number;
  primary_category_id: string | null;
  primary_expense_date: string | null;
  status: ClaimStatus;
  receipt_url: string | null;
  receipt_name?: string | null;
  version: number;
  parent_claim_id: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  employee?: Pick<UserProfile, 'id' | 'full_name' | 'email' | 'department_id' | 'manager_id' | 'senior_approver_id'> & {
    department?: Department | null;
  };
  deals?: Pick<Deal, 'id' | 'title' | 'final_value' | 'expected_value' | 'stage'> | null;
  leads?: Pick<Lead, 'id' | 'name' | 'company'> | null;
  expense_items?: ExpenseItem[];
  approvals?: Approval[];
  payments?: Payment | null;
}

export interface AppNotification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  entity_type: string;
  entity_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
  actor?: Pick<UserProfile, 'id' | 'full_name' | 'email' | 'role'> | null;
}

export interface DealCostAnalyticsRow {
  deal_id: string;
  deal_title: string;
  stage: DealStage;
  expected_value: number;
  final_value: number | null;
  effective_deal_value: number;
  closing_date: string | null;
  owner_id: string;
  owner_name: string;
  department_id: string | null;
  department_name: string;
  region: string;
  total_linked_expense: number;
  approved_claim_count: number;
  expense_to_value_ratio: number;
  net_roi: number | null;
}

export interface SubmitClaimPayload {
  title: string;
  lead_id: string | null;
  deal_id: string | null;
  receipt_url: string | null;
  receipt_name?: string | null;
  parent_claim_id?: string | null;
  items: {
    category_id: string;
    expense_date: string;
    amount: number;
    description: string;
  }[];
}

export interface BusinessRulesConfig {
  manager_approval_limit: number;
  receipt_mandatory_threshold: number;
  claim_submission_window_days: number;
  approval_escalation_working_days: number;
  currency: string;
}
