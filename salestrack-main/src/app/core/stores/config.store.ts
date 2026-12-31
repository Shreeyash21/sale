import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../supabase/supabase.service';
import type {
  AuditLog,
  BusinessRulesConfig,
  Department,
  ExpenseCategory,
  SystemSetting,
  UserProfile,
  UserRole,
} from '../supabase/database.types';
import { DEFAULT_BUSINESS_RULES, isCacheValid } from '../domain/business-rules';

@Injectable({ providedIn: 'root' })
export class ConfigStore {
  private readonly supabase = inject(SupabaseService);

  private readonly _departments = signal<Department[]>([]);
  private readonly _users = signal<UserProfile[]>([]);
  private readonly _settings = signal<SystemSetting[]>([]);
  private readonly _categories = signal<ExpenseCategory[]>([]);
  private readonly _auditLogs = signal<AuditLog[]>([]);
  private readonly _lastFetched = signal<number | null>(null);
  private readonly _auditLastFetched = signal<number | null>(null);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly departments = this._departments.asReadonly();
  readonly users = this._users.asReadonly();
  readonly settings = this._settings.asReadonly();
  readonly categories = this._categories.asReadonly();
  readonly auditLogs = this._auditLogs.asReadonly();
  readonly lastFetched = this._lastFetched.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  readonly activeCategories = computed(() => this._categories().filter((c) => c.is_active));
  readonly salesReps = computed(() =>
    this._users().filter((u) => u.is_active && (u.role === 'Sales Representative' || u.role === 'Sales Manager'))
  );
  readonly managers = computed(() =>
    this._users().filter((u) => u.is_active && (u.role === 'Sales Manager' || u.role === 'Senior Approver'))
  );
  readonly seniorApprovers = computed(() =>
    this._users().filter((u) => u.is_active && u.role === 'Senior Approver')
  );

  readonly rules = computed<BusinessRulesConfig>(() => {
    const map = new Map(this._settings().map((s) => [s.key, s.value]));
    return {
      manager_approval_limit: Number(map.get('manager_approval_limit') ?? DEFAULT_BUSINESS_RULES.manager_approval_limit),
      receipt_mandatory_threshold: Number(
        map.get('receipt_mandatory_threshold') ?? DEFAULT_BUSINESS_RULES.receipt_mandatory_threshold
      ),
      claim_submission_window_days: Number(
        map.get('claim_submission_window_days') ?? DEFAULT_BUSINESS_RULES.claim_submission_window_days
      ),
      approval_escalation_working_days: Number(
        map.get('approval_escalation_working_days') ?? DEFAULT_BUSINESS_RULES.approval_escalation_working_days
      ),
      currency: map.get('currency') ?? DEFAULT_BUSINESS_RULES.currency,
    };
  });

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
        const res = await this.supabase.fetchUsersAndDepartments();
        this._departments.set(res.departments);
        this._users.set(res.users);
        this._settings.set(res.settings);
        this._categories.set(res.categories);
        this._lastFetched.set(Date.now());
      } catch (err) {
        this._error.set(err instanceof Error ? err.message : 'Failed to load configuration.');
      } finally {
        this._loading.set(false);
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  async loadAuditLogs(forceRefresh = false): Promise<void> {
    if (!forceRefresh && isCacheValid(this._auditLastFetched())) {
      return;
    }
    try {
      const logs = await this.supabase.fetchAuditLogs();
      this._auditLogs.set(logs);
      this._auditLastFetched.set(Date.now());
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Failed to load audit logs.');
    }
  }

  async updateSetting(key: string, value: string): Promise<boolean> {
    const snapshot = this._settings();
    this._settings.update((list) =>
      list.map((s) => (s.key === key ? { ...s, value, updated_at: new Date().toISOString() } : s))
    );
    try {
      const updated = await this.supabase.adminUpdateSystemSetting(key, value);
      this._settings.update((list) => list.map((s) => (s.key === key ? updated : s)));
      this._auditLastFetched.set(null);
      return true;
    } catch (err) {
      this._settings.set(snapshot);
      this._error.set(err instanceof Error ? err.message : 'Failed to update setting.');
      return false;
    }
  }

  async upsertCategory(input: { id?: string; name: string; max_limit_per_claim: number; is_active: boolean }): Promise<boolean> {
    const snapshot = this._categories();
    try {
      const saved = await this.supabase.adminUpsertCategory(input);
      if (input.id) {
        this._categories.update((list) => list.map((c) => (c.id === saved.id ? saved : c)));
      } else {
        this._categories.update((list) => [...list, saved]);
      }
      this._auditLastFetched.set(null);
      return true;
    } catch (err) {
      this._categories.set(snapshot);
      this._error.set(err instanceof Error ? err.message : 'Failed to save category.');
      return false;
    }
  }

  async createUser(payload: {
    full_name: string;
    email: string;
    temporary_password: string;
    role: UserRole;
    department_id: string | null;
    manager_id: string | null;
    senior_approver_id: string | null;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const created = await this.supabase.adminCreateUser(payload);
      this._users.update((list) => [...list, created]);
      this._auditLastFetched.set(null);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create user.';
      this._error.set(msg);
      return { ok: false, error: msg };
    }
  }

  async updateUser(
    userId: string,
    patch: Partial<Pick<UserProfile, 'role' | 'department_id' | 'manager_id' | 'senior_approver_id' | 'is_active'>>
  ): Promise<boolean> {
    const snapshot = this._users();
    this._users.update((list) => list.map((u) => (u.id === userId ? { ...u, ...patch } : u)));
    try {
      const updated = await this.supabase.adminUpdateUser(userId, patch);
      this._users.update((list) => list.map((u) => (u.id === userId ? updated : u)));
      this._auditLastFetched.set(null);
      return true;
    } catch (err) {
      this._users.set(snapshot);
      this._error.set(err instanceof Error ? err.message : 'Failed to update user.');
      return false;
    }
  }

  invalidate(): void {
    this._lastFetched.set(null);
    this._auditLastFetched.set(null);
  }
}
