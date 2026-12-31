import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BUSINESS_RULES,
  canEditOrWithdrawClaim,
  computeDealCostAnalytics,
  isCacheValid,
  parseAndValidateLeadsCsv,
  resolveApprovalOutcome,
  validateDealStageTransition,
  validateExpenseSubmission,
} from './business-rules';
import type { Deal, Department, ExpenseCategory, ExpenseClaim, UserProfile } from '../supabase/database.types';

const categories: ExpenseCategory[] = [
  { id: 'cat-travel', name: 'Client Travel & Flights', max_limit_per_claim: 45000, is_active: true, created_at: '' },
  { id: 'cat-meals', name: 'Client Hospitality & Meals', max_limit_per_claim: 12000, is_active: true, created_at: '' },
];

const referenceToday = new Date('2026-11-16T10:00:00Z');

test('validateExpenseSubmission enforces 30-day window and >₹500 receipt threshold', () => {
  const staleResult = validateExpenseSubmission(
    {
      title: 'Old Flight',
      lead_id: null,
      deal_id: null,
      receipt_url: 'receipt.pdf',
      items: [{ category_id: 'cat-travel', expense_date: '2026-10-01', amount: 8500, description: 'BLR-BOM' }],
    },
    'u-rep',
    categories,
    [],
    DEFAULT_BUSINESS_RULES,
    referenceToday
  );
  assert.equal(staleResult.valid, false);
  assert.match(staleResult.errors[0], /30-day submission window/);

  const missingReceipt = validateExpenseSubmission(
    {
      title: 'Client Dinner',
      lead_id: null,
      deal_id: null,
      receipt_url: null,
      items: [{ category_id: 'cat-meals', expense_date: '2026-11-10', amount: 1800, description: 'Dinner' }],
    },
    'u-rep',
    categories,
    [],
    DEFAULT_BUSINESS_RULES,
    referenceToday
  );
  assert.equal(missingReceipt.valid, false);
  assert.match(missingReceipt.errors[0], /Receipt upload/);

  const underThresholdNoReceipt = validateExpenseSubmission(
    {
      title: 'Coffee Meeting',
      lead_id: null,
      deal_id: null,
      receipt_url: null,
      items: [{ category_id: 'cat-meals', expense_date: '2026-11-12', amount: 450, description: 'Coffee' }],
    },
    'u-rep',
    categories,
    [],
    DEFAULT_BUSINESS_RULES,
    referenceToday
  );
  assert.equal(underThresholdNoReceipt.valid, true);
});

test('validateExpenseSubmission blocks duplicate claims except when previous was Withdrawn or Rejected', () => {
  const existing: ExpenseClaim[] = [
    {
      id: 'c-1',
      claim_number: 'CLM-2026-1001',
      employee_id: 'u-rep',
      lead_id: null,
      deal_id: null,
      title: 'Flight',
      total_amount: 8200,
      primary_category_id: 'cat-travel',
      primary_expense_date: '2026-11-10',
      status: 'Submitted',
      receipt_url: 'r.pdf',
      version: 1,
      parent_claim_id: null,
      submitted_at: '2026-11-11T00:00:00Z',
      created_at: '2026-11-11T00:00:00Z',
      updated_at: '2026-11-11T00:00:00Z',
    },
  ];

  const dup = validateExpenseSubmission(
    {
      title: 'Flight again',
      lead_id: null,
      deal_id: null,
      receipt_url: 'r2.pdf',
      items: [{ category_id: 'cat-travel', expense_date: '2026-11-10', amount: 8200, description: 'Same' }],
    },
    'u-rep',
    categories,
    existing,
    DEFAULT_BUSINESS_RULES,
    referenceToday
  );
  assert.equal(dup.valid, false);
  assert.match(dup.errors[0], /Duplicate claim/);

  existing[0].status = 'Rejected';
  const resubmitted = validateExpenseSubmission(
    {
      title: 'Flight resubmitted',
      lead_id: null,
      deal_id: null,
      receipt_url: 'r2.pdf',
      parent_claim_id: 'c-1',
      items: [{ category_id: 'cat-travel', expense_date: '2026-11-10', amount: 8200, description: 'Resubmitted' }],
    },
    'u-rep',
    categories,
    existing,
    DEFAULT_BUSINESS_RULES,
    referenceToday
  );
  assert.equal(resubmitted.valid, true);
});

test('resolveApprovalOutcome enforces self-approval block, mandatory rejection comment, and >₹10,000 Level 2 routing', () => {
  const selfAttempt = resolveApprovalOutcome(
    { employee_id: 'u-mgr', status: 'Submitted', total_amount: 5000 },
    { id: 'u-mgr', role: 'Sales Manager' },
    'Approved',
    null,
    10000
  );
  assert.equal(selfAttempt.allowed, false);
  assert.match(selfAttempt.error ?? '', /Self-approval/);

  const rejectWithoutComment = resolveApprovalOutcome(
    { employee_id: 'u-rep', status: 'Submitted', total_amount: 5000 },
    { id: 'u-mgr', role: 'Sales Manager' },
    'Rejected',
    '   ',
    10000
  );
  assert.equal(rejectWithoutComment.allowed, false);

  const level1UnderLimit = resolveApprovalOutcome(
    { employee_id: 'u-rep', status: 'Submitted', total_amount: 9500 },
    { id: 'u-mgr', role: 'Sales Manager' },
    'Approved',
    'Verified',
    10000
  );
  assert.equal(level1UnderLimit.allowed, true);
  assert.equal(level1UnderLimit.nextStatus, 'Approved');

  const level1OverLimit = resolveApprovalOutcome(
    { employee_id: 'u-rep', status: 'Submitted', total_amount: 14500 },
    { id: 'u-mgr', role: 'Sales Manager' },
    'Approved',
    'Escalating to director',
    10000
  );
  assert.equal(level1OverLimit.allowed, true);
  assert.equal(level1OverLimit.nextStatus, 'Pending Level 2');

  const managerBlockedAtLevel2 = resolveApprovalOutcome(
    { employee_id: 'u-rep', status: 'Pending Level 2', total_amount: 14500 },
    { id: 'u-mgr', role: 'Sales Manager' },
    'Approved',
    null,
    10000
  );
  assert.equal(managerBlockedAtLevel2.allowed, false);

  const directorAtLevel2 = resolveApprovalOutcome(
    { employee_id: 'u-rep', status: 'Pending Level 2', total_amount: 14500 },
    { id: 'u-dir', role: 'Senior Approver' },
    'Approved',
    'Approved for client enterprise pitch',
    10000
  );
  assert.equal(directorAtLevel2.allowed, true);
  assert.equal(directorAtLevel2.nextStatus, 'Approved');
});

test('validateDealStageTransition enforces Won final_value and Lost loss_reason', () => {
  assert.equal(validateDealStageTransition('Won', null, null).valid, false);
  assert.equal(validateDealStageTransition('Won', 1200000, null).valid, true);
  assert.equal(validateDealStageTransition('Lost', null, '').valid, false);
  assert.equal(validateDealStageTransition('Lost', null, 'Pricing mismatch').valid, true);
});

test('computeDealCostAnalytics aggregates only Approved and Paid claims', () => {
  const departments: Department[] = [{ id: 'd-1', name: 'Enterprise West', region: 'West', created_at: '' }];
  const users: UserProfile[] = [
    {
      id: 'u-1',
      full_name: 'Aarav Mehta',
      email: 'aarav@salestrack.in',
      role: 'Sales Representative',
      department_id: 'd-1',
      manager_id: null,
      senior_approver_id: null,
      is_active: true,
      must_change_password: false,
      created_at: '',
      updated_at: '',
    },
  ];
  const deals: Deal[] = [
    {
      id: 'deal-1',
      lead_id: null,
      title: 'Tata Steel Rollout',
      stage: 'Won',
      expected_value: 1000000,
      final_value: 1000000,
      loss_reason: null,
      closing_date: '2026-11-01',
      owner_id: 'u-1',
      created_at: '',
      updated_at: '',
    },
  ];
  const claims: ExpenseClaim[] = [
    {
      id: 'c-paid',
      claim_number: 'CLM-1',
      employee_id: 'u-1',
      lead_id: null,
      deal_id: 'deal-1',
      title: 'Travel',
      total_amount: 50000,
      primary_category_id: 'cat-travel',
      primary_expense_date: '2026-10-20',
      status: 'Paid',
      receipt_url: 'a.pdf',
      version: 1,
      parent_claim_id: null,
      submitted_at: '',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'c-rej',
      claim_number: 'CLM-2',
      employee_id: 'u-1',
      lead_id: null,
      deal_id: 'deal-1',
      title: 'Rejected Claim',
      total_amount: 20000,
      primary_category_id: 'cat-travel',
      primary_expense_date: '2026-10-22',
      status: 'Rejected',
      receipt_url: 'b.pdf',
      version: 1,
      parent_claim_id: null,
      submitted_at: '',
      created_at: '',
      updated_at: '',
    },
  ];

  const [row] = computeDealCostAnalytics(deals, claims, users, departments);
  assert.equal(row.total_linked_expense, 50000);
  assert.equal(row.expense_to_value_ratio, 5);
  assert.equal(row.net_roi, 1900);
});

test('parseAndValidateLeadsCsv separates valid and invalid rows', () => {
  const csv = [
    'name,company,email,phone,source,estimated_value',
    'Ritu Sharma,Zoho Corp,ritu@zoho.com,+91-9820112233,LinkedIn,450000',
    'Invalid Row,Acme,not-an-email,+91-9999,Referral,-100',
  ].join('\n');

  const res = parseAndValidateLeadsCsv(csv);
  assert.equal(res.headerError, null);
  assert.equal(res.validRows.length, 1);
  assert.equal(res.invalidRows.length, 1);
  assert.equal(res.validRows[0].estimated_value, 450000);
});

test('isCacheValid respects 5-minute TTL and canEditOrWithdrawClaim locks after first approval action', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(isCacheValid(null, t0), false);
  assert.equal(isCacheValid(t0, t0 + 299_000), true);
  assert.equal(isCacheValid(t0, t0 + 300_001), false);

  assert.equal(canEditOrWithdrawClaim({ employee_id: 'u1', status: 'Submitted', approvals: [] }, 'u1'), true);
  assert.equal(
    canEditOrWithdrawClaim(
      {
        employee_id: 'u1',
        status: 'Submitted',
        approvals: [{ id: 'a1', claim_id: 'c1', approver_id: 'm1', level: 1, action: 'Approved', comment: null, acted_at: '' }],
      },
      'u1'
    ),
    false
  );
});
