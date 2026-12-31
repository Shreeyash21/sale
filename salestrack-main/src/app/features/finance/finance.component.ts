import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ExpenseStore } from '../../core/stores/expense.store';
import { ExportService } from '../../core/services/export.service';
import { formatINR } from '../../core/domain/business-rules';
import type { ExpenseClaim, PaymentMode } from '../../core/supabase/database.types';

const PAYMENT_MODES: PaymentMode[] = [
  'NEFT',
  'RTGS',
  'IMPS',
  'UPI',
  'Corporate Card Settlement',
  'Cheque',
];

@Component({
  selector: 'app-finance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule],
  template: `
    <div class="space-y-6">
      <!-- KPI Strip & Actions -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1">
          <div class="bg-card border border-border rounded-lg p-4">
            <p class="text-xs font-medium text-secondary">Approved / Awaiting Payout</p>
            <p class="text-xl font-semibold font-code text-primary mt-1">
              {{ formatINR(expenseStore.totalPendingReimbursement()) }}
            </p>
          </div>
          <div class="bg-card border border-border rounded-lg p-4">
            <p class="text-xs font-medium text-secondary">Total Disbursed (Paid)</p>
            <p class="text-xl font-semibold font-code text-success mt-1">
              {{ formatINR(expenseStore.totalPaidOutAmount()) }}
            </p>
          </div>
          <div class="bg-card border border-border rounded-lg p-4">
            <p class="text-xs font-medium text-secondary">Queue Count</p>
            <p class="text-xl font-semibold font-code text-primary mt-1">
              {{ expenseStore.financeQueue().length }} claims
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            (click)="exportPdf()"
            class="h-9 px-3.5 rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover whitespace-nowrap"
          >
            Export Monthly PDF
          </button>
          <button
            type="button"
            (click)="exportExcel()"
            class="h-9 px-3.5 rounded-md bg-accent-bg text-on-accent text-xs font-medium hover:opacity-90 whitespace-nowrap"
          >
            Export Excel
          </button>
        </div>
      </div>

      @if (feedbackMessage()) {
        <div class="px-4 py-2.5 rounded-md bg-success-muted text-on-success-muted text-sm border border-success flex items-center justify-between">
          <span>{{ feedbackMessage() }}</span>
          <button type="button" (click)="feedbackMessage.set(null)" class="text-xs font-semibold underline">Dismiss</button>
        </div>
      }

      <!-- Approved & On Hold Queue -->
      <section class="bg-card border border-border rounded-lg overflow-hidden">
        <div class="px-5 py-3.5 border-b border-border flex items-center justify-between">
          <h2 class="text-sm font-semibold text-primary">Approved Reimbursement Queue</h2>
          <span class="text-xs text-secondary">Verify receipts &amp; record settlement UTR</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2.5 px-4">Claim #</th>
                <th class="py-2.5 px-4">Employee &amp; Dept</th>
                <th class="py-2.5 px-4">Linked Deal</th>
                <th class="py-2.5 px-4 text-right">Amount</th>
                <th class="py-2.5 px-4">Status</th>
                <th class="py-2.5 px-4">Receipt</th>
                <th class="py-2.5 px-4 text-right">Disbursement Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border text-sm">
              @for (claim of expenseStore.financeQueue(); track claim.id) {
                <tr class="hover:bg-overlay-hover">
                  <td class="py-3 px-4">
                    <span class="font-semibold text-primary block">{{ claim.claim_number }}</span>
                    <span class="text-xs text-secondary">{{ claim.title }}</span>
                  </td>
                  <td class="py-3 px-4 text-xs">
                    <span class="font-medium text-primary block">{{ claim.employee?.full_name }}</span>
                    <span class="text-secondary">{{ claim.employee?.department?.name ?? 'General' }}</span>
                  </td>
                  <td class="py-3 px-4 text-xs text-secondary">{{ claim.deals?.title ?? 'Unlinked' }}</td>
                  <td class="py-3 px-4 text-right font-code font-semibold text-primary">{{ formatINR(claim.total_amount) }}</td>
                  <td class="py-3 px-4">
                    <span
                      class="text-xs font-semibold"
                      [class.text-success]="claim.status === 'Approved'"
                      [class.text-warning]="claim.status === 'On Hold'"
                    >
                      {{ claim.status }}
                    </span>
                    @if (claim.payments?.hold_reason) {
                      <p class="text-[11px] text-secondary mt-0.5">{{ claim.payments?.hold_reason }}</p>
                    }
                  </td>
                  <td class="py-3 px-4 text-xs">
                    @if (claim.receipt_url) {
                      <button type="button" (click)="openReceipt(claim)" class="text-accent hover:underline font-medium">
                        Verify Receipt
                      </button>
                    } @else {
                      <span class="text-secondary">None</span>
                    }
                  </td>
                  <td class="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      (click)="openPayModal(claim)"
                      class="px-3 py-1.5 text-xs font-medium rounded bg-accent-bg text-on-accent hover:opacity-90"
                    >
                      Mark Paid
                    </button>
                    @if (claim.status === 'Approved') {
                      <button
                        type="button"
                        (click)="openHoldModal(claim)"
                        class="px-3 py-1.5 text-xs font-medium rounded border border-border-strong text-primary hover:bg-overlay-hover"
                      >
                        Put On Hold
                      </button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="py-10 text-center text-xs text-secondary">
                    No approved claims awaiting payout.
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>

      <!-- Monthly Department & Employee Summary Tables -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="px-5 py-3.5 border-b border-border">
            <h2 class="text-sm font-semibold text-primary">Department Expense Summary</h2>
          </div>
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2 px-4">Department</th>
                <th class="py-2 px-4 text-right">Approved/Paid Claims</th>
                <th class="py-2 px-4 text-right">Total Spend</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              @for (row of departmentSummary(); track row.department) {
                <tr>
                  <td class="py-2.5 px-4 font-medium text-primary">{{ row.department }}</td>
                  <td class="py-2.5 px-4 text-right font-code text-secondary">{{ row.count }}</td>
                  <td class="py-2.5 px-4 text-right font-code font-semibold text-primary">{{ formatINR(row.total) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>

        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="px-5 py-3.5 border-b border-border">
            <h2 class="text-sm font-semibold text-primary">Employee Reimbursement Ledger</h2>
          </div>
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2 px-4">Employee</th>
                <th class="py-2 px-4 text-right">Paid</th>
                <th class="py-2 px-4 text-right">Pending Payout</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              @for (row of employeeSummary(); track row.employee) {
                <tr>
                  <td class="py-2.5 px-4 font-medium text-primary">{{ row.employee }}</td>
                  <td class="py-2.5 px-4 text-right font-code text-success">{{ formatINR(row.paid) }}</td>
                  <td class="py-2.5 px-4 text-right font-code text-primary">{{ formatINR(row.pending) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      </div>
    </div>

    <!-- Mark Paid Modal -->
    @if (payingClaim(); as claim) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="pay-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="pay-title" class="text-lg font-semibold text-primary">Record Reimbursement Payment</h2>
          <p class="text-xs text-secondary">
            {{ claim.claim_number }} · {{ claim.employee?.full_name }} · <strong class="font-code text-primary">{{ formatINR(claim.total_amount) }}</strong>
          </p>
          <form [formGroup]="payForm" (ngSubmit)="confirmPaid()" class="space-y-3">
            <div>
              <label for="pay-date" class="block text-xs font-medium text-secondary mb-1">Payment Date *</label>
              <input id="pay-date" type="date" formControlName="payment_date" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
            </div>
            <div>
              <label for="pay-mode" class="block text-xs font-medium text-secondary mb-1">Payment Mode *</label>
              <select id="pay-mode" formControlName="payment_mode" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary">
                @for (m of paymentModes; track m) {
                  <option [value]="m">{{ m }}</option>
                }
              </select>
            </div>
            <div>
              <label for="pay-ref" class="block text-xs font-medium text-secondary mb-1">UTR / Reference Number *</label>
              <input id="pay-ref" type="text" formControlName="reference_number" placeholder="e.g. HDFCN2632091844" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm font-code text-primary" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="payingClaim.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">Cancel</button>
              <button type="submit" [disabled]="payForm.invalid" class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">Confirm Paid</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Put On Hold Modal -->
    @if (holdingClaim(); as claim) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="hold-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="hold-title" class="text-lg font-semibold text-primary">Place Claim On Hold</h2>
          <p class="text-xs text-secondary">{{ claim.claim_number }} — Provide a compliance or GST verification reason.</p>
          <form [formGroup]="holdForm" (ngSubmit)="confirmHold()" class="space-y-3">
            <div>
              <label for="hold-reason" class="block text-xs font-medium text-secondary mb-1">Mandatory Hold Reason *</label>
              <textarea id="hold-reason" rows="3" formControlName="hold_reason" placeholder="Missing GSTIN on hotel folio..." class="w-full p-3 rounded-md border border-border-strong bg-surface text-sm text-primary"></textarea>
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="holdingClaim.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">Cancel</button>
              <button type="submit" [disabled]="holdForm.invalid" class="h-9 px-4 rounded-md bg-warning text-on-warning text-sm font-medium disabled:opacity-50">Put On Hold</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Receipt Modal -->
    @if (receiptModal(); as rcp) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true" aria-labelledby="fin-rcp-title">
        <div class="w-full max-w-lg bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h2 id="fin-rcp-title" class="text-base font-semibold text-primary">Receipt Verification · {{ rcp.name }}</h2>
            <button type="button" aria-label="Close receipt verification" (click)="receiptModal.set(null)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]" aria-hidden="true">close</span>
            </button>
          </div>
          <div class="p-4 border border-border rounded-md bg-surface text-center">
            @if (rcp.url.startsWith('data:image/')) {
              <img [src]="rcp.url" [alt]="rcp.name" class="max-h-80 mx-auto object-contain rounded" />
            } @else {
              <p class="text-sm font-medium text-primary">{{ rcp.name }}</p>
              <a [href]="rcp.url" [download]="rcp.name" class="inline-block mt-3 px-4 py-2 rounded bg-accent-bg text-on-accent text-xs font-medium">
                Download Tax Invoice
              </a>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class FinanceComponent {
  private readonly fb = inject(FormBuilder);
  readonly expenseStore = inject(ExpenseStore);
  private readonly exportService = inject(ExportService);

  readonly formatINR = formatINR;
  readonly paymentModes = PAYMENT_MODES;

  readonly payingClaim = signal<ExpenseClaim | null>(null);
  readonly holdingClaim = signal<ExpenseClaim | null>(null);
  readonly receiptModal = signal<{ name: string; url: string } | null>(null);
  readonly feedbackMessage = signal<string | null>(null);

  readonly payForm = this.fb.nonNullable.group({
    payment_date: [new Date().toISOString().slice(0, 10), Validators.required],
    payment_mode: ['NEFT' as PaymentMode, Validators.required],
    reference_number: ['', [Validators.required, Validators.minLength(4)]],
  });

  readonly holdForm = this.fb.nonNullable.group({
    hold_reason: ['', [Validators.required, Validators.minLength(4)]],
  });

  readonly departmentSummary = computed(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const c of this.expenseStore.claims()) {
      if (c.status !== 'Approved' && c.status !== 'Paid' && c.status !== 'On Hold') continue;
      const dept = c.employee?.department?.name ?? 'General';
      const entry = map.get(dept) ?? { count: 0, total: 0 };
      entry.count += 1;
      entry.total += c.total_amount;
      map.set(dept, entry);
    }
    return Array.from(map.entries()).map(([department, v]) => ({ department, ...v }));
  });

  readonly employeeSummary = computed(() => {
    const map = new Map<string, { paid: number; pending: number }>();
    for (const c of this.expenseStore.claims()) {
      if (c.status !== 'Approved' && c.status !== 'Paid' && c.status !== 'On Hold') continue;
      const emp = c.employee?.full_name ?? 'Unknown';
      const entry = map.get(emp) ?? { paid: 0, pending: 0 };
      if (c.status === 'Paid') entry.paid += c.total_amount;
      else entry.pending += c.total_amount;
      map.set(emp, entry);
    }
    return Array.from(map.entries()).map(([employee, v]) => ({ employee, ...v }));
  });

  openPayModal(claim: ExpenseClaim): void {
    this.payingClaim.set(claim);
    this.payForm.reset({
      payment_date: new Date().toISOString().slice(0, 10),
      payment_mode: 'NEFT',
      reference_number: '',
    });
  }

  openHoldModal(claim: ExpenseClaim): void {
    this.holdingClaim.set(claim);
    this.holdForm.reset({ hold_reason: '' });
  }

  async confirmPaid(): Promise<void> {
    const claim = this.payingClaim();
    if (!claim || this.payForm.invalid) return;
    const val = this.payForm.getRawValue();
    const res = await this.expenseStore.markPaid(claim.id, val);
    if (res.ok) {
      this.payingClaim.set(null);
      this.feedbackMessage.set(`${claim.claim_number} marked Paid (${val.payment_mode} · ${val.reference_number}).`);
    }
  }

  async confirmHold(): Promise<void> {
    const claim = this.holdingClaim();
    if (!claim || this.holdForm.invalid) return;
    const { hold_reason } = this.holdForm.getRawValue();
    const res = await this.expenseStore.putOnHold(claim.id, hold_reason);
    if (res.ok) {
      this.holdingClaim.set(null);
      this.feedbackMessage.set(`${claim.claim_number} placed On Hold.`);
    }
  }

  async openReceipt(claim: ExpenseClaim): Promise<void> {
    if (!claim.receipt_url) return;
    const url = await this.expenseStore.getSignedReceiptUrl(claim.receipt_url);
    this.receiptModal.set({ name: claim.receipt_name ?? claim.claim_number, url });
  }

  exportPdf(): void {
    const list = this.expenseStore.claims().filter((c) => c.status === 'Approved' || c.status === 'Paid' || c.status === 'On Hold');
    this.exportService.exportFinanceReimbursementPdf(list);
  }

  exportExcel(): void {
    const list = this.expenseStore.claims().filter((c) => c.status === 'Approved' || c.status === 'Paid' || c.status === 'On Hold');
    this.exportService.exportFinanceReimbursementExcel(list);
  }
}
