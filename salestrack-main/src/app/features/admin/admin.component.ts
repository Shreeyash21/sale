import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ConfigStore } from '../../core/stores/config.store';
import { formatINR } from '../../core/domain/business-rules';
import type { UserRole } from '../../core/supabase/database.types';

const ROLES: UserRole[] = [
  'Admin',
  'Sales Representative',
  'Sales Manager',
  'Senior Approver',
  'Finance Executive',
];

@Component({
  selector: 'app-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule],
  template: `
    <div class="space-y-6">
      <!-- Tabs -->
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-1 p-1 bg-muted rounded-md border border-border">
          <button
            type="button"
            (click)="activeTab.set('users')"
            class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
            [class.bg-surface]="activeTab() === 'users'"
            [class.text-primary]="activeTab() === 'users'"
            [class.shadow-sm]="activeTab() === 'users'"
            [class.text-secondary]="activeTab() !== 'users'"
          >
            Users &amp; RBAC ({{ configStore.users().length }})
          </button>
          <button
            type="button"
            (click)="activeTab.set('rules')"
            class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
            [class.bg-surface]="activeTab() === 'rules'"
            [class.text-primary]="activeTab() === 'rules'"
            [class.shadow-sm]="activeTab() === 'rules'"
            [class.text-secondary]="activeTab() !== 'rules'"
          >
            Rules &amp; Categories
          </button>
          <button
            type="button"
            (click)="switchToAuditTab()"
            class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
            [class.bg-surface]="activeTab() === 'audit'"
            [class.text-primary]="activeTab() === 'audit'"
            [class.shadow-sm]="activeTab() === 'audit'"
            [class.text-secondary]="activeTab() !== 'audit'"
          >
            Immutable Audit Logs
          </button>
        </div>

        @if (activeTab() === 'users') {
          <button
            type="button"
            (click)="createUserOpen.set(true)"
            class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-xs font-medium hover:opacity-90 whitespace-nowrap"
          >
            + Provision User
          </button>
        }
      </div>

      @if (feedback()) {
        <div class="px-4 py-2.5 rounded-md bg-success-muted text-on-success-muted text-sm border border-success flex items-center justify-between">
          <span>{{ feedback() }}</span>
          <button type="button" (click)="feedback.set(null)" class="text-xs font-semibold underline">Dismiss</button>
        </div>
      }

      <!-- TAB 1: USERS -->
      @if (activeTab() === 'users') {
        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                  <th class="py-2.5 px-4">User</th>
                  <th class="py-2.5 px-4">Role</th>
                  <th class="py-2.5 px-4">Department</th>
                  <th class="py-2.5 px-4">First-Login Reset</th>
                  <th class="py-2.5 px-4 text-right">Account Status</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border text-sm">
                @for (u of configStore.users(); track u.id) {
                  <tr class="hover:bg-overlay-hover">
                    <td class="py-3 px-4">
                      <span class="font-semibold text-primary block">{{ u.full_name }}</span>
                      <span class="text-xs text-secondary">{{ u.email }}</span>
                    </td>
                    <td class="py-3 px-4">
                      <label [for]="'u-role-' + u.id" class="sr-only">Role for {{ u.full_name }}</label>
                      <select
                        [id]="'u-role-' + u.id"
                        [value]="u.role"
                        (change)="updateUserRole(u.id, $any($event.target).value)"
                        class="h-8 px-2 rounded border border-border-strong bg-surface text-xs text-primary"
                      >
                        @for (r of roles; track r) {
                          <option [value]="r" [selected]="r === u.role">{{ r }}</option>
                        }
                      </select>
                    </td>
                    <td class="py-3 px-4">
                      <label [for]="'u-dept-' + u.id" class="sr-only">Department for {{ u.full_name }}</label>
                      <select
                        [id]="'u-dept-' + u.id"
                        [value]="u.department_id ?? ''"
                        (change)="updateUserDepartment(u.id, $any($event.target).value)"
                        class="h-8 px-2 rounded border border-border-strong bg-surface text-xs text-primary"
                      >
                        <option value="" [selected]="!u.department_id">None</option>
                        @for (d of configStore.departments(); track d.id) {
                          <option [value]="d.id" [selected]="d.id === u.department_id">{{ d.name }}</option>
                        }
                      </select>
                    </td>
                    <td class="py-3 px-4 text-xs text-secondary">
                      {{ u.must_change_password ? 'Pending Reset' : 'Completed' }}
                    </td>
                    <td class="py-3 px-4 text-right">
                      <button
                        type="button"
                        (click)="toggleUserActive(u.id, !u.is_active)"
                        class="px-3 py-1 rounded text-xs font-medium border border-border-strong"
                        [class.text-success]="u.is_active"
                        [class.text-error]="!u.is_active"
                      >
                        {{ u.is_active ? 'Active' : 'Deactivated' }}
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <!-- TAB 2: RULES & CATEGORIES -->
      @if (activeTab() === 'rules') {
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section class="bg-card border border-border rounded-lg overflow-hidden">
            <div class="px-5 py-3.5 border-b border-border">
              <h2 class="text-sm font-semibold text-primary">Configurable Business Rules (system_settings)</h2>
            </div>
            <div class="divide-y divide-border">
              @for (s of configStore.settings(); track s.key) {
                <div class="p-4 flex items-center justify-between gap-4">
                  <div class="min-w-0">
                    <p class="text-xs font-code font-semibold text-primary">{{ s.key }}</p>
                    <p class="text-xs text-secondary mt-0.5">{{ s.description }}</p>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <label [for]="'set-' + s.key" class="sr-only">{{ s.key }}</label>
                    <input
                      [id]="'set-' + s.key"
                      #settingInput
                      type="text"
                      [value]="s.value"
                      class="w-24 h-8 px-2.5 rounded border border-border-strong bg-surface text-xs font-code text-primary text-right"
                    />
                    <button
                      type="button"
                      (click)="saveSetting(s.key, settingInput.value)"
                      class="h-8 px-3 rounded bg-accent-bg text-on-accent text-xs font-medium"
                    >
                      Save
                    </button>
                  </div>
                </div>
              }
            </div>
          </section>

          <section class="bg-card border border-border rounded-lg overflow-hidden">
            <div class="px-5 py-3.5 border-b border-border flex items-center justify-between">
              <h2 class="text-sm font-semibold text-primary">Expense Categories &amp; Claim Caps</h2>
            </div>
            <div class="divide-y divide-border">
              @for (cat of configStore.categories(); track cat.id) {
                <div class="px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <p class="text-sm font-medium text-primary">{{ cat.name }}</p>
                    <p class="text-xs font-code text-secondary">Cap: {{ formatINR(cat.max_limit_per_claim) }}</p>
                  </div>
                  <button
                    type="button"
                    (click)="toggleCategory(cat)"
                    class="px-3 py-1 rounded text-xs font-medium border border-border-strong"
                    [class.text-success]="cat.is_active"
                    [class.text-secondary]="!cat.is_active"
                  >
                    {{ cat.is_active ? 'Active' : 'Disabled' }}
                  </button>
                </div>
              }
            </div>

            <form [formGroup]="categoryForm" (ngSubmit)="addCategory()" class="p-4 border-t border-border bg-surface flex items-end gap-2">
              <div class="flex-1">
                <label for="cat-name" class="block text-[11px] font-medium text-secondary mb-1">New Category</label>
                <input id="cat-name" type="text" formControlName="name" placeholder="Category name" class="w-full h-8 px-2.5 rounded border border-border-strong bg-card text-xs text-primary" />
              </div>
              <div class="w-28">
                <label for="cat-cap" class="block text-[11px] font-medium text-secondary mb-1">Max Cap (₹)</label>
                <input id="cat-cap" type="number" formControlName="max_limit_per_claim" class="w-full h-8 px-2.5 rounded border border-border-strong bg-card text-xs font-code text-primary" />
              </div>
              <button type="submit" [disabled]="categoryForm.invalid" class="h-8 px-3 rounded bg-accent-bg text-on-accent text-xs font-medium disabled:opacity-50">
                Add
              </button>
            </form>
          </section>
        </div>
      }

      <!-- TAB 3: IMMUTABLE AUDIT LOGS -->
      @if (activeTab() === 'audit') {
        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="px-5 py-3.5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-primary">Read-Only Immutable Audit Trail</h2>
              <p class="text-xs text-secondary">Protected by PostgreSQL trigger prevent_audit_modification().</p>
            </div>
            <label for="audit-search" class="sr-only">Search audit logs</label>
            <input
              id="audit-search"
              type="search"
              [value]="auditSearch()"
              (input)="auditSearch.set($any($event.target).value)"
              placeholder="Filter action, entity, or actor..."
              class="w-64 h-8 px-3 rounded-md border border-border-strong bg-surface text-xs text-primary"
            />
          </div>

          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                  <th class="py-2.5 px-4">Timestamp</th>
                  <th class="py-2.5 px-4">Actor</th>
                  <th class="py-2.5 px-4">Action</th>
                  <th class="py-2.5 px-4">Entity</th>
                  <th class="py-2.5 px-4">Payload Snapshot</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border text-xs">
                @for (log of filteredAuditLogs(); track log.id) {
                  <tr class="hover:bg-overlay-hover">
                    <td class="py-2.5 px-4 font-code text-secondary whitespace-nowrap">
                      {{ log.created_at | date: 'dd MMM yyyy, HH:mm:ss' }}
                    </td>
                    <td class="py-2.5 px-4 text-primary font-medium">
                      {{ log.actor?.full_name ?? 'System / Cron' }}
                    </td>
                    <td class="py-2.5 px-4 font-code font-semibold text-primary">{{ log.action }}</td>
                    <td class="py-2.5 px-4 text-secondary">{{ log.entity_type }}</td>
                    <td class="py-2.5 px-4 font-code text-[11px] text-secondary max-w-md truncate">
                      {{ log.new_values | json }}
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="5" class="py-10 text-center text-xs text-secondary">No audit entries match your search.</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }
    </div>

    <!-- Provision User Modal -->
    @if (createUserOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="cu-title">
        <div class="w-full max-w-lg bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h2 id="cu-title" class="text-lg font-semibold text-primary">Provision User (Edge Function)</h2>
            <button type="button" (click)="createUserOpen.set(false)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]">close</span>
            </button>
          </div>
          @if (createUserError()) {
            <div class="p-2.5 rounded bg-error-muted text-on-error-muted text-xs border border-error">{{ createUserError() }}</div>
          }
          <form [formGroup]="userForm" (ngSubmit)="submitCreateUser()" class="space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label for="cu-name" class="block text-xs font-medium text-secondary mb-1">Full Name *</label>
                <input id="cu-name" type="text" formControlName="full_name" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="cu-email" class="block text-xs font-medium text-secondary mb-1">Corporate Email *</label>
                <input id="cu-email" type="email" formControlName="email" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="cu-pw" class="block text-xs font-medium text-secondary mb-1">Temporary Password *</label>
                <input id="cu-pw" type="password" formControlName="temporary_password" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="cu-role" class="block text-xs font-medium text-secondary mb-1">RBAC Role *</label>
                <select id="cu-role" formControlName="role" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary">
                  @for (r of roles; track r) {
                    <option [value]="r">{{ r }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="cu-dept" class="block text-xs font-medium text-secondary mb-1">Department</label>
                <select id="cu-dept" formControlName="department_id" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary">
                  <option value="">None</option>
                  @for (d of configStore.departments(); track d.id) {
                    <option [value]="d.id">{{ d.name }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="cu-mgr" class="block text-xs font-medium text-secondary mb-1">Reporting Manager</label>
                <select id="cu-mgr" formControlName="manager_id" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary">
                  <option value="">None</option>
                  @for (m of configStore.managers(); track m.id) {
                    <option [value]="m.id">{{ m.full_name }}</option>
                  }
                </select>
              </div>
              <div class="sm:col-span-2">
                <label for="cu-senior" class="block text-xs font-medium text-secondary mb-1">Senior Approver (Level 2 &gt; ₹10,000)</label>
                <select id="cu-senior" formControlName="senior_approver_id" class="w-full h-9 px-3 rounded border border-border-strong bg-surface text-sm text-primary">
                  <option value="">None</option>
                  @for (s of seniorApprovers(); track s.id) {
                    <option [value]="s.id">{{ s.full_name }} ({{ s.role }})</option>
                  }
                </select>
              </div>
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="createUserOpen.set(false)" class="h-9 px-4 rounded border border-border-strong text-sm text-secondary">Cancel</button>
              <button type="submit" [disabled]="userForm.invalid" class="h-9 px-4 rounded bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">
                Create Account
              </button>
            </div>
          </form>
        </div>
      </div>
    }
  `,
})
export class AdminComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  readonly configStore = inject(ConfigStore);

  readonly roles = ROLES;
  readonly formatINR = formatINR;
  readonly activeTab = signal<'users' | 'rules' | 'audit'>('users');
  readonly createUserOpen = signal(false);
  readonly createUserError = signal<string | null>(null);
  readonly feedback = signal<string | null>(null);
  readonly auditSearch = signal('');

  readonly filteredAuditLogs = computed(() => {
    const q = this.auditSearch().trim().toLowerCase();
    return this.configStore.auditLogs().filter((log) => {
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.entity_type.toLowerCase().includes(q) ||
        (log.actor?.full_name ?? '').toLowerCase().includes(q)
      );
    });
  });

  readonly seniorApprovers = computed(() =>
    this.configStore
      .users()
      .filter((u) => (u.role === 'Senior Approver' || u.role === 'Admin') && u.is_active)
  );

  readonly userForm = this.fb.nonNullable.group({
    full_name: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    temporary_password: ['TempPass@2026', [Validators.required, Validators.minLength(8)]],
    role: ['Sales Representative' as UserRole, Validators.required],
    department_id: [''],
    manager_id: [''],
    senior_approver_id: [''],
  });

  readonly categoryForm = this.fb.nonNullable.group({
    name: ['', Validators.required],
    max_limit_per_claim: [15000, [Validators.required, Validators.min(100)]],
  });

  async ngOnInit(): Promise<void> {
    await this.configStore.load();
  }

  async switchToAuditTab(): Promise<void> {
    this.activeTab.set('audit');
    await this.configStore.loadAuditLogs();
  }

  async updateUserRole(userId: string, role: UserRole): Promise<void> {
    const ok = await this.configStore.updateUser(userId, { role });
    if (ok) this.feedback.set('User role updated.');
  }

  async updateUserDepartment(userId: string, departmentId: string): Promise<void> {
    const ok = await this.configStore.updateUser(userId, { department_id: departmentId || null });
    if (ok) this.feedback.set('User department updated.');
  }

  async toggleUserActive(userId: string, isActive: boolean): Promise<void> {
    const ok = await this.configStore.updateUser(userId, { is_active: isActive });
    if (ok) this.feedback.set(`User account ${isActive ? 'activated' : 'deactivated'}.`);
  }

  async submitCreateUser(): Promise<void> {
    if (this.userForm.invalid) return;
    this.createUserError.set(null);
    const val = this.userForm.getRawValue();
    const res = await this.configStore.createUser({
      full_name: val.full_name,
      email: val.email,
      temporary_password: val.temporary_password,
      role: val.role,
      department_id: val.department_id || null,
      manager_id: val.manager_id || null,
      senior_approver_id: val.senior_approver_id || null,
    });
    if (res.ok) {
      this.createUserOpen.set(false);
      this.feedback.set(`Provisioned user "${val.full_name}" (password change enforced on first login).`);
      this.userForm.reset({
        full_name: '',
        email: '',
        temporary_password: 'TempPass@2026',
        role: 'Sales Representative',
        department_id: '',
        manager_id: '',
        senior_approver_id: '',
      });
    } else {
      this.createUserError.set(res.error ?? 'Failed to provision user.');
    }
  }

  async saveSetting(key: string, value: string): Promise<void> {
    const ok = await this.configStore.updateSetting(key, value);
    if (ok) this.feedback.set(`Updated setting "${key}" to ${value}.`);
  }

  async toggleCategory(cat: { id: string; name: string; max_limit_per_claim: number; is_active: boolean }): Promise<void> {
    const ok = await this.configStore.upsertCategory({
      id: cat.id,
      name: cat.name,
      max_limit_per_claim: cat.max_limit_per_claim,
      is_active: !cat.is_active,
    });
    if (ok) this.feedback.set(`Category "${cat.name}" updated.`);
  }

  async addCategory(): Promise<void> {
    if (this.categoryForm.invalid) return;
    const val = this.categoryForm.getRawValue();
    const ok = await this.configStore.upsertCategory({
      name: val.name,
      max_limit_per_claim: Number(val.max_limit_per_claim),
      is_active: true,
    });
    if (ok) {
      this.categoryForm.reset({ name: '', max_limit_per_claim: 15000 });
      this.feedback.set(`Category "${val.name}" added.`);
    }
  }
}
