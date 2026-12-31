import type {
  ApprovalAction,
  BusinessRulesConfig,
  ClaimStatus,
  Deal,
  DealCostAnalyticsRow,
  DealStage,
  Department,
  ExpenseCategory,
  ExpenseClaim,
  SubmitClaimPayload,
  UserProfile,
} from '../supabase/database.types';

export const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const DEFAULT_BUSINESS_RULES: BusinessRulesConfig = {
  manager_approval_limit: 10000,
  receipt_mandatory_threshold: 500,
  claim_submission_window_days: 30,
  approval_escalation_working_days: 5,
  currency: 'INR',
};

export function isCacheValid(lastFetched: number | null, now = Date.now(), ttlMs = CACHE_TTL_MS): boolean {
  if (!lastFetched) return false;
  return now - lastFetched < ttlMs;
}

export function formatINR(amount: number | null | undefined): string {
  const safe = Number(amount ?? 0);
  if (!Number.isFinite(safe)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
  }).format(safe);
}

export function formatCompactINR(amount: number | null | undefined): string {
  const val = Number(amount ?? 0);
  if (!Number.isFinite(val)) return '₹0';
  if (Math.abs(val) >= 10_000_000) {
    return `₹${(val / 10_000_000).toFixed(2)} Cr`;
  }
  if (Math.abs(val) >= 100_000) {
    return `₹${(val / 100_000).toFixed(2)} L`;
  }
  return formatINR(val);
}

export interface ExpenseValidationResult {
  valid: boolean;
  errors: string[];
  totalAmount: number;
  primaryCategoryId: string | null;
  primaryExpenseDate: string | null;
}

export function validateExpenseSubmission(
  payload: SubmitClaimPayload,
  employeeId: string,
  categories: ExpenseCategory[],
  existingClaims: ExpenseClaim[],
  rules: BusinessRulesConfig,
  referenceToday: Date = new Date()
): ExpenseValidationResult {
  const errors: string[] = [];

  if (!payload.title || payload.title.trim().length < 3) {
    errors.push('Claim title must be at least 3 characters.');
  }

  if (!payload.items || payload.items.length === 0) {
    errors.push('At least one expense line item is required.');
    return {
      valid: false,
      errors,
      totalAmount: 0,
      primaryCategoryId: null,
      primaryExpenseDate: null,
    };
  }

  const todayMidnight = new Date(
    Date.UTC(referenceToday.getUTCFullYear(), referenceToday.getUTCMonth(), referenceToday.getUTCDate())
  );

  let totalAmount = 0;
  let maxItemAmount = -1;
  let primaryCategoryId: string | null = null;
  let primaryExpenseDate: string | null = null;

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const categorySums = new Map<string, number>();

  for (let i = 0; i < payload.items.length; i++) {
    const item = payload.items[i];
    const rowLabel = `Item #${i + 1}`;
    const amount = Number(item.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      errors.push(`${rowLabel}: amount must be greater than ₹0.`);
      continue;
    }

    const cat = categoryMap.get(item.category_id);
    if (!cat || !cat.is_active) {
      errors.push(`${rowLabel}: selected category is invalid or inactive.`);
    }

    if (!item.expense_date || !/^\d{4}-\d{2}-\d{2}$/.test(item.expense_date)) {
      errors.push(`${rowLabel}: valid expense date (YYYY-MM-DD) is required.`);
    } else {
      const [y, m, d] = item.expense_date.split('-').map(Number);
      const expMidnight = new Date(Date.UTC(y, m - 1, d));
      const diffDays = Math.floor((todayMidnight.getTime() - expMidnight.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) {
        errors.push(`${rowLabel}: expense date (${item.expense_date}) cannot be in the future.`);
      } else if (diffDays > rules.claim_submission_window_days) {
        errors.push(
          `${rowLabel}: expense date (${item.expense_date}) is ${diffDays} days old, exceeding the ${rules.claim_submission_window_days}-day submission window.`
        );
      }
    }

    totalAmount += amount;
    categorySums.set(item.category_id, (categorySums.get(item.category_id) ?? 0) + amount);

    if (amount > maxItemAmount) {
      maxItemAmount = amount;
      primaryCategoryId = item.category_id;
      primaryExpenseDate = item.expense_date;
    }
  }

  for (const [catId, catSum] of categorySums.entries()) {
    const cat = categoryMap.get(catId);
    if (cat && catSum > cat.max_limit_per_claim) {
      errors.push(
        `Category "${cat.name}" total (${formatINR(catSum)}) exceeds its per-claim limit (${formatINR(cat.max_limit_per_claim)}).`
      );
    }
  }

  if (totalAmount > rules.receipt_mandatory_threshold && (!payload.receipt_url || payload.receipt_url.trim().length === 0)) {
    errors.push(
      `Receipt upload (JPG, PNG, or PDF) is mandatory when total claim exceeds ${formatINR(rules.receipt_mandatory_threshold)}.`
    );
  }

  if (primaryCategoryId && primaryExpenseDate && totalAmount > 0) {
    const duplicate = existingClaims.find(
      (c) =>
        c.employee_id === employeeId &&
        c.primary_expense_date === primaryExpenseDate &&
        Math.abs(c.total_amount - totalAmount) < 0.01 &&
        c.primary_category_id === primaryCategoryId &&
        c.status !== 'Withdrawn' &&
        c.status !== 'Rejected'
    );
    if (duplicate) {
      errors.push(
        `Duplicate claim detected (${duplicate.claim_number}) for ${primaryExpenseDate}, same primary category, and ${formatINR(totalAmount)}.`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    totalAmount,
    primaryCategoryId,
    primaryExpenseDate,
  };
}

export interface ApprovalOutcomeResult {
  allowed: boolean;
  error?: string;
  level?: 1 | 2;
  nextStatus?: ClaimStatus;
}

export function resolveApprovalOutcome(
  claim: Pick<ExpenseClaim, 'employee_id' | 'status' | 'total_amount'>,
  approver: Pick<UserProfile, 'id' | 'role'>,
  action: ApprovalAction,
  comment: string | null | undefined,
  managerApprovalLimit: number
): ApprovalOutcomeResult {
  if (claim.employee_id === approver.id) {
    return {
      allowed: false,
      error: 'Self-approval is strictly blocked: you cannot approve or reject your own expense claim.',
    };
  }

  if (action !== 'Approved' && (!comment || comment.trim().length === 0)) {
    return {
      allowed: false,
      error: 'A comment is mandatory when rejecting or requesting clarification.',
    };
  }

  if (claim.status === 'Submitted') {
    if (approver.role !== 'Sales Manager' && approver.role !== 'Senior Approver' && approver.role !== 'Admin') {
      return { allowed: false, error: 'Insufficient role for Level 1 approval.' };
    }
    if (action === 'Approved') {
      return {
        allowed: true,
        level: 1,
        nextStatus: claim.total_amount > managerApprovalLimit ? 'Pending Level 2' : 'Approved',
      };
    }
    return {
      allowed: true,
      level: 1,
      nextStatus: action === 'Rejected' ? 'Rejected' : 'Draft',
    };
  }

  if (claim.status === 'Pending Level 2') {
    if (approver.role !== 'Senior Approver' && approver.role !== 'Admin') {
      return {
        allowed: false,
        error: `Claims exceeding ${formatINR(managerApprovalLimit)} require Senior Approver / Director approval.`,
      };
    }
    if (action === 'Approved') {
      return { allowed: true, level: 2, nextStatus: 'Approved' };
    }
    return {
      allowed: true,
      level: 2,
      nextStatus: action === 'Rejected' ? 'Rejected' : 'Draft',
    };
  }

  return {
    allowed: false,
    error: `Claim in "${claim.status}" status is not awaiting approval.`,
  };
}

export function validateDealStageTransition(
  toStage: DealStage,
  finalValue: number | null | undefined,
  lossReason: string | null | undefined
): { valid: boolean; error?: string } {
  if (toStage === 'Won') {
    if (finalValue === null || finalValue === undefined || !Number.isFinite(Number(finalValue)) || Number(finalValue) < 0) {
      return { valid: false, error: 'Closing a deal as Won requires a valid Final Deal Value (₹).' };
    }
  }
  if (toStage === 'Lost') {
    if (!lossReason || lossReason.trim().length === 0) {
      return { valid: false, error: 'Marking a deal as Lost requires a mandatory Loss Reason.' };
    }
  }
  return { valid: true };
}

export function computeDealCostAnalytics(
  deals: Deal[],
  claims: ExpenseClaim[],
  users: UserProfile[],
  departments: Department[]
): DealCostAnalyticsRow[] {
  const userMap = new Map(users.map((u) => [u.id, u]));
  const deptMap = new Map(departments.map((d) => [d.id, d]));

  return deals.map((deal) => {
    const owner = userMap.get(deal.owner_id);
    const dept = owner?.department_id ? deptMap.get(owner.department_id) : undefined;
    const approvedClaims = claims.filter(
      (c) => c.deal_id === deal.id && (c.status === 'Approved' || c.status === 'Paid')
    );
    const totalLinkedExpense = approvedClaims.reduce((acc, c) => acc + c.total_amount, 0);
    const effectiveValue = deal.final_value ?? deal.expected_value;

    const expenseToValueRatio =
      effectiveValue > 0 ? Number(((totalLinkedExpense / effectiveValue) * 100).toFixed(2)) : 0;

    const netRoi =
      totalLinkedExpense > 0
        ? Number((((effectiveValue - totalLinkedExpense) / totalLinkedExpense) * 100).toFixed(2))
        : null;

    return {
      deal_id: deal.id,
      deal_title: deal.title,
      stage: deal.stage,
      expected_value: deal.expected_value,
      final_value: deal.final_value,
      effective_deal_value: effectiveValue,
      closing_date: deal.closing_date,
      owner_id: deal.owner_id,
      owner_name: owner?.full_name ?? 'Unassigned',
      department_id: owner?.department_id ?? null,
      department_name: dept?.name ?? 'General',
      region: dept?.region ?? 'Pan-India',
      total_linked_expense: totalLinkedExpense,
      approved_claim_count: approvedClaims.length,
      expense_to_value_ratio: expenseToValueRatio,
      net_roi: netRoi,
    };
  });
}

export interface CsvLeadRow {
  rowNumber: number;
  name: string;
  company: string;
  email: string;
  phone: string;
  source: string;
  estimated_value: number;
  errors: string[];
}

export function parseAndValidateLeadsCsv(csvText: string): {
  validRows: CsvLeadRow[];
  invalidRows: CsvLeadRow[];
  headerError: string | null;
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      validRows: [],
      invalidRows: [],
      headerError: 'CSV must include a header row and at least one lead record.',
    };
  }

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const requiredCols = ['name', 'company', 'email'];
  const missingCols = requiredCols.filter((col) => !headers.includes(col));

  if (missingCols.length > 0) {
    return {
      validRows: [],
      invalidRows: [],
      headerError: `Missing required CSV columns: ${missingCols.join(', ')}. Required: name, company, email.`,
    };
  }

  const idx = {
    name: headers.indexOf('name'),
    company: headers.indexOf('company'),
    email: headers.indexOf('email'),
    phone: headers.indexOf('phone'),
    source: headers.indexOf('source'),
    estimated_value: headers.indexOf('estimated_value'),
  };

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validRows: CsvLeadRow[] = [];
  const invalidRows: CsvLeadRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const name = cols[idx.name] ?? '';
    const company = cols[idx.company] ?? '';
    const email = cols[idx.email] ?? '';
    const phone = idx.phone >= 0 ? cols[idx.phone] ?? '' : '';
    const source = idx.source >= 0 && cols[idx.source] ? cols[idx.source] : 'CSV Import';
    const rawVal = idx.estimated_value >= 0 ? cols[idx.estimated_value] ?? '0' : '0';
    const numericVal = Number(rawVal.replace(/[₹,\s]/g, ''));

    const errors: string[] = [];
    if (!name) errors.push('Name is required');
    if (!company) errors.push('Company is required');
    if (!email || !emailRegex.test(email)) errors.push('Valid email is required');
    if (!Number.isFinite(numericVal) || numericVal < 0) errors.push('Estimated value must be a non-negative number');

    const parsed: CsvLeadRow = {
      rowNumber: i + 1,
      name,
      company,
      email,
      phone,
      source,
      estimated_value: Number.isFinite(numericVal) && numericVal >= 0 ? numericVal : 0,
      errors,
    };

    if (errors.length === 0) {
      validRows.push(parsed);
    } else {
      invalidRows.push(parsed);
    }
  }

  return { validRows, invalidRows, headerError: null };
}

export function canEditOrWithdrawClaim(claim: Pick<ExpenseClaim, 'employee_id' | 'status' | 'approvals'>, currentUserId: string): boolean {
  if (claim.employee_id !== currentUserId) return false;
  if (claim.status !== 'Draft' && claim.status !== 'Submitted') return false;
  return !claim.approvals || claim.approvals.length === 0;
}
