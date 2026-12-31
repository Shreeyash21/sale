import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../supabase/supabase.service';
import type {
  ApprovalAction,
  DealCostAnalyticsRow,
  ExpenseClaim,
  PaymentMode,
  SubmitClaimPayload,
} from '../supabase/database.types';
import { computeDealCostAnalytics, isCacheValid, resolveApprovalOutcome } from '../domain/business-rules';
import { AuthStore } from './auth.store';
import { ConfigStore } from './config.store';
import { PipelineStore } from './pipeline.store';
import { NotificationStore } from './notification.store';

@Injectable({ providedIn: 'root' })
export class ExpenseStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authStore = inject(AuthStore);
  private readonly configStore = inject(ConfigStore);
  private readonly pipelineStore = inject(PipelineStore);
  private readonly notificationStore = inject(NotificationStore);

  private readonly _claims = signal<ExpenseClaim[]>([]);
  private readonly _lastFetched = signal<number | null>(null);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly claims = this._claims.asReadonly();
  readonly lastFetched = this._lastFetched.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  readonly myClaims = computed(() => {
    const uid = this.authStore.user()?.id;
    if (!uid) return [];
    return this._claims().filter((c) => c.employee_id === uid);
  });

  // Manager L1 queue (Submitted claims of direct reports, excluding self)
  // Senior Approver L2 queue (Pending Level 2 claims, excluding self)
  readonly approvalQueue = computed(() => {
    const user = this.authStore.user();
    if (!user) return [];
    if (user.role === 'Sales Manager') {
      return this._claims().filter(
        (c) =>
          c.status === 'Submitted' &&
          c.employee_id !== user.id &&
          (c.employee?.manager_id === user.id || !c.employee?.manager_id)
      );
    }
    if (user.role === 'Senior Approver') {
      return this._claims().filter(
        (c) =>
          c.employee_id !== user.id &&
          (c.status === 'Pending Level 2' || (c.status === 'Submitted' && c.employee?.manager_id === user.id))
      );
    }
    if (user.role === 'Admin') {
      return this._claims().filter(
        (c) => c.employee_id !== user.id && (c.status === 'Submitted' || c.status === 'Pending Level 2')
      );
    }
    return [];
  });

  readonly financeQueue = computed(() =>
    this._claims().filter((c) => c.status === 'Approved' || c.status === 'On Hold')
  );

  readonly paidClaims = computed(() => this._claims().filter((c) => c.status === 'Paid'));

  readonly totalPendingReimbursement = computed(() =>
    this._claims()
      .filter((c) => c.status === 'Approved' || c.status === 'On Hold')
      .reduce((sum, c) => sum + c.total_amount, 0)
  );

  readonly totalPaidOutAmount = computed(() =>
    this._claims()
      .filter((c) => c.status === 'Paid')
      .reduce((sum, c) => sum + c.total_amount, 0)
  );

  readonly expenseByCategory = computed(() => {
    const totals = new Map<string, number>();
    for (const claim of this._claims()) {
      if (claim.status === 'Rejected' || claim.status === 'Withdrawn') continue;
      for (const item of claim.expense_items ?? []) {
        const name = item.category?.name ?? 'Other';
        totals.set(name, (totals.get(name) ?? 0) + item.amount);
      }
    }
    return Array.from(totals.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);
  });

  // Derived in-memory Deal Cost & ROI view mirroring PostgreSQL `deal_cost_analytics_view`
  readonly dealCostAnalytics = computed<DealCostAnalyticsRow[]>(() =>
    computeDealCostAnalytics(
      this.pipelineStore.deals(),
      this._claims(),
      this.configStore.users(),
      this.configStore.departments()
    )
  );

  private inflight: Promise<void> | null = null;

  async load(forceRefresh = false): Promise<void> {
    if (!forceRefresh && isCacheValid(this._lastFetched())) {
      return;
    }
    if (this.inflight) return this.inflight;

    this._loading.set(true);
    this._error.set(null);
    this.inflight = (async () => {
      try {
        const claims = await this.supabase.fetchExpenseSnapshot();
        this._claims.set(claims);
        this._lastFetched.set(Date.now());
      } catch (err) {
        this._error.set(err instanceof Error ? err.message : 'Failed to load expenses.');
      } finally {
        this._loading.set(false);
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  async uploadReceipt(file: File): Promise<{ path: string; name: string }> {
    const uid = this.authStore.user()?.id;
    if (!uid) throw new Error('Authenticated session required.');
    return this.supabase.uploadReceiptFile(file, uid);
  }

  async getSignedReceiptUrl(path: string): Promise<string> {
    return this.supabase.getSignedReceiptUrl(path);
  }

  async submitClaim(payload: SubmitClaimPayload): Promise<{ ok: boolean; claim?: ExpenseClaim; error?: string }> {
    this._error.set(null);
    try {
      const created = await this.supabase.rpcSubmitExpenseClaim(payload);
      this._claims.update((list) => [created, ...list]);
      void this.notificationStore.load(true);
      return { ok: true, claim: created };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Expense submission failed.';
      this._error.set(msg);
      return { ok: false, error: msg };
    }
  }

  async withdrawClaim(claimId: string): Promise<{ ok: boolean; error?: string }> {
    const snapshot = this._claims();
    this._claims.update((list) => list.map((c) => (c.id === claimId ? { ...c, status: 'Withdrawn' } : c)));
    try {
      const updated = await this.supabase.withdrawClaim(claimId);
      this._claims.update((list) => list.map((c) => (c.id === claimId ? updated : c)));
      return { ok: true };
    } catch (err) {
      this._claims.set(snapshot);
      const msg = err instanceof Error ? err.message : 'Could not withdraw claim.';
      return { ok: false, error: msg };
    }
  }

  async processApproval(
    claimId: string,
    action: ApprovalAction,
    comment: string | null
  ): Promise<{ ok: boolean; error?: string }> {
    const user = this.authStore.user();
    const claim = this._claims().find((c) => c.id === claimId);
    if (!user || !claim) return { ok: false, error: 'Claim or user session unavailable.' };

    const check = resolveApprovalOutcome(
      claim,
      user,
      action,
      comment,
      this.configStore.rules().manager_approval_limit
    );
    if (!check.allowed || !check.nextStatus) {
      return { ok: false, error: check.error };
    }

    const snapshot = this._claims();
    // Optimistic state update
    this._claims.update((list) =>
      list.map((c) => (c.id === claimId ? { ...c, status: check.nextStatus! } : c))
    );

    try {
      const updated = await this.supabase.rpcProcessApproval(claimId, action, comment);
      this._claims.update((list) => list.map((c) => (c.id === claimId ? updated : c)));
      void this.notificationStore.load(true);
      return { ok: true };
    } catch (err) {
      this._claims.set(snapshot);
      const msg = err instanceof Error ? err.message : 'Approval action failed.';
      this._error.set(msg);
      return { ok: false, error: msg };
    }
  }

  async markPaid(
    claimId: string,
    payload: { payment_date: string; payment_mode: PaymentMode; reference_number: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const snapshot = this._claims();
    this._claims.update((list) => list.map((c) => (c.id === claimId ? { ...c, status: 'Paid' } : c)));
    try {
      const updated = await this.supabase.markClaimPaid(claimId, payload);
      this._claims.update((list) => list.map((c) => (c.id === claimId ? updated : c)));
      void this.notificationStore.load(true);
      return { ok: true };
    } catch (err) {
      this._claims.set(snapshot);
      const msg = err instanceof Error ? err.message : 'Payment update failed.';
      return { ok: false, error: msg };
    }
  }

  async putOnHold(claimId: string, holdReason: string): Promise<{ ok: boolean; error?: string }> {
    const snapshot = this._claims();
    this._claims.update((list) => list.map((c) => (c.id === claimId ? { ...c, status: 'On Hold' } : c)));
    try {
      const updated = await this.supabase.putClaimOnHold(claimId, holdReason);
      this._claims.update((list) => list.map((c) => (c.id === claimId ? updated : c)));
      void this.notificationStore.load(true);
      return { ok: true };
    } catch (err) {
      this._claims.set(snapshot);
      const msg = err instanceof Error ? err.message : 'Hold action failed.';
      return { ok: false, error: msg };
    }
  }

  async runEscalationCron(): Promise<number> {
    const escalated = await this.supabase.runOverdueEscalationCheck();
    if (escalated > 0) {
      await this.load(true);
      await this.notificationStore.load(true);
    }
    return escalated;
  }

  invalidate(): void {
    this._lastFetched.set(null);
  }
}
