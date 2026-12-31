import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthStore } from '../../core/stores/auth.store';
import { ConfigStore } from '../../core/stores/config.store';
import { ExpenseStore } from '../../core/stores/expense.store';
import { PipelineStore } from '../../core/stores/pipeline.store';
import { HasRoleDirective } from '../../core/directives/has-role.directive';
import { canEditOrWithdrawClaim, formatINR } from '../../core/domain/business-rules';
import type { ApprovalAction, ExpenseClaim } from '../../core/supabase/database.types';

@Component({
  selector: 'app-expenses',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule, HasRoleDirective],
  template: `
    <div class="space-y-6">
      <!-- Header / Tabs -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-center gap-1 p-1 bg-muted rounded-md border border-border w-fit">
          <button
            type="button"
            (click)="activeTab.set('mine')"
            class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
            [class.bg-surface]="activeTab() === 'mine'"
            [class.text-primary]="activeTab() === 'mine'"
            [class.shadow-sm]="activeTab() === 'mine'"
            [class.text-secondary]="activeTab() !== 'mine'"
          >
            My Claims ({{ expenseStore.myClaims().length }})
          </button>

          <ng-container *appHasRole="['Sales Manager', 'Senior Approver', 'Admin']">
            <button
              type="button"
              (click)="activeTab.set('approvals')"
              class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
              [class.bg-surface]="activeTab() === 'approvals'"
              [class.text-primary]="activeTab() === 'approvals'"
              [class.shadow-sm]="activeTab() === 'approvals'"
              [class.text-secondary]="activeTab() !== 'approvals'"
            >
              Approval Queue ({{ expenseStore.approvalQueue().length }})
            </button>
          </ng-container>

          <ng-container *appHasRole="['Senior Approver', 'Admin']">
            <button
              type="button"
              (click)="activeTab.set('all')"
              class="px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap"
              [class.bg-surface]="activeTab() === 'all'"
              [class.text-primary]="activeTab() === 'all'"
              [class.shadow-sm]="activeTab() === 'all'"
              [class.text-secondary]="activeTab() !== 'all'"
            >
              All Claims ({{ expenseStore.claims().length }})
            </button>
          </ng-container>
        </div>

        <div class="flex items-center gap-2">
          <ng-container *appHasRole="['Sales Manager', 'Senior Approver', 'Admin']">
            <button
              type="button"
              (click)="triggerEscalationCheck()"
              class="h-9 px-3.5 rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover whitespace-nowrap"
            >
              Check {{ configStore.rules().approval_escalation_working_days }}-Day SLA Escalations
            </button>
          </ng-container>
          <button
            type="button"
            (click)="openNewClaimModal()"
            class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 whitespace-nowrap"
          >
            + New Expense Claim
          </button>
        </div>
      </div>

      @if (feedbackMessage()) {
        <div class="px-4 py-2.5 rounded-md bg-success-muted text-on-success-muted text-sm border border-success flex items-center justify-between">
          <span>{{ feedbackMessage() }}</span>
          <button type="button" (click)="feedbackMessage.set(null)" class="text-xs font-semibold underline">Dismiss</button>
        </div>
      }

      @if (errorBanner()) {
        <div class="px-4 py-2.5 rounded-md bg-error-muted text-on-error-muted text-sm border border-error flex items-center justify-between" role="alert">
          <span>{{ errorBanner() }}</span>
          <button type="button" (click)="errorBanner.set(null)" class="text-xs font-semibold underline">Dismiss</button>
        </div>
      }

      <!-- Claims Table -->
      <div class="bg-card border border-border rounded-lg overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2.5 px-4">Claim # &amp; Title</th>
                <th class="py-2.5 px-4">Employee</th>
                <th class="py-2.5 px-4">Linked Deal / Lead</th>
                <th class="py-2.5 px-4 text-right">Amount</th>
                <th class="py-2.5 px-4">Status</th>
                <th class="py-2.5 px-4">Receipt</th>
                <th class="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border text-sm">
              @for (claim of displayedClaims(); track claim.id) {
                <tr class="hover:bg-overlay-hover transition-colors">
                  <td class="py-3 px-4">
                    <button type="button" (click)="inspectClaim.set(claim)" class="text-left group">
                      <span class="font-semibold text-primary group-hover:text-accent block">
                        {{ claim.claim_number }}
                        @if (claim.version > 1) {
                          <span class="text-xs font-code text-secondary">· v{{ claim.version }}</span>
                        }
                      </span>
                      <span class="text-xs text-secondary">{{ claim.title }}</span>
                    </button>
                  </td>
                  <td class="py-3 px-4 text-xs text-primary">
                    {{ claim.employee?.full_name ?? '—' }}
                  </td>
                  <td class="py-3 px-4 text-xs text-secondary">
                    {{ claim.deals?.title || claim.leads?.company || 'Unlinked' }}
                  </td>
                  <td class="py-3 px-4 text-right font-code font-semibold text-primary">
                    {{ formatINR(claim.total_amount) }}
                  </td>
                  <td class="py-3 px-4">
                    <span
                      class="text-xs font-semibold"
                      [class.text-success]="claim.status === 'Approved' || claim.status === 'Paid'"
                      [class.text-warning]="claim.status === 'Pending Level 2' || claim.status === 'On Hold'"
                      [class.text-error]="claim.status === 'Rejected'"
                      [class.text-info]="claim.status === 'Submitted'"
                      [class.text-secondary]="claim.status === 'Draft' || claim.status === 'Withdrawn'"
                    >
                      {{ claim.status }}
                    </span>
                  </td>
                  <td class="py-3 px-4 text-xs">
                    @if (claim.receipt_url) {
                      <button
                        type="button"
                        (click)="previewReceipt(claim)"
                        class="text-accent hover:underline font-medium"
                      >
                        View Receipt
                      </button>
                    } @else {
                      <span class="text-secondary">None</span>
                    }
                  </td>
                  <td class="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                    @if (activeTab() === 'approvals') {
                      <button
                        type="button"
                        (click)="openApprovalModal(claim, 'Approved')"
                        class="px-2.5 py-1 text-xs font-medium rounded bg-success text-on-success hover:opacity-90"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        (click)="openApprovalModal(claim, 'Clarification Requested')"
                        class="px-2.5 py-1 text-xs font-medium rounded border border-border-strong text-primary hover:bg-overlay-hover"
                      >
                        Clarify
                      </button>
                      <button
                        type="button"
                        (click)="openApprovalModal(claim, 'Rejected')"
                        class="px-2.5 py-1 text-xs font-medium rounded bg-error text-on-error hover:opacity-90"
                      >
                        Reject
                      </button>
                    } @else {
                      @if (canWithdraw(claim)) {
                        <button
                          type="button"
                          (click)="withdrawClaim(claim.id)"
                          class="px-2.5 py-1 text-xs font-medium rounded border border-border-strong text-secondary hover:text-primary"
                        >
                          Withdraw
                        </button>
                      }
                      @if (claim.status === 'Rejected' && claim.employee_id === authStore.user()?.id) {
                        <button
                          type="button"
                          (click)="resubmitClaim(claim)"
                          class="px-2.5 py-1 text-xs font-medium rounded bg-accent-bg text-on-accent hover:opacity-90"
                        >
                          Resubmit v{{ claim.version + 1 }}
                        </button>
                      }
                      <button
                        type="button"
                        (click)="inspectClaim.set(claim)"
                        class="px-2.5 py-1 text-xs font-medium rounded border border-border-strong text-primary hover:bg-overlay-hover"
                      >
                        Details
                      </button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="py-12 px-4 text-center">
                    <p class="text-sm font-medium text-primary">
                      {{ activeTab() === 'approvals' ? 'Approval queue is clear' : 'No expense claims found' }}
                    </p>
                    <p class="text-xs text-secondary mt-1">
                      {{
                        activeTab() === 'approvals'
                          ? 'All pending Level 1 and Level 2 claims have been processed.'
                          : 'Submit a multi-item claim linked to a Deal or Lead to track acquisition costs.'
                      }}
                    </p>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- New / Resubmit Multi-Item Claim Modal -->
    @if (claimModalOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="claim-modal-title">
        <div class="w-full max-w-3xl bg-card border border-border-strong rounded-lg p-6 space-y-4 max-h-[92vh] flex flex-col">
          <div class="flex items-center justify-between">
            <div>
              <h2 id="claim-modal-title" class="text-lg font-semibold text-primary">
                {{ parentClaimId() ? 'Resubmit Expense Claim (New Version)' : 'Submit Expense Claim' }}
              </h2>
              <p class="text-xs text-secondary">
                {{ configStore.rules().claim_submission_window_days }}-day expense window · Receipt mandatory &gt;
                {{ formatINR(configStore.rules().receipt_mandatory_threshold) }} · Senior approval &gt;
                {{ formatINR(configStore.rules().manager_approval_limit) }}
              </p>
            </div>
            <button type="button" aria-label="Close expense claim modal" (click)="claimModalOpen.set(false)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]" aria-hidden="true">close</span>
            </button>
          </div>

          @if (formError()) {
            <div class="px-3.5 py-2.5 rounded-md bg-error-muted text-on-error-muted text-xs border border-error" role="alert">
              {{ formError() }}
            </div>
          }

          <form [formGroup]="claimForm" (ngSubmit)="submitClaimForm()" class="flex-1 overflow-y-auto space-y-4 pr-1">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div class="sm:col-span-3">
                <label for="clm-title" class="block text-xs font-medium text-secondary mb-1">Claim Title *</label>
                <input
                  id="clm-title"
                  type="text"
                  formControlName="title"
                  placeholder="e.g., Mumbai Enterprise Client Pitch Travel"
                  class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary"
                />
              </div>

              <div>
                <label for="clm-deal" class="block text-xs font-medium text-secondary mb-1">Link to Deal (Optional)</label>
                <select id="clm-deal" formControlName="deal_id" class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-sm text-primary">
                  <option value="">None</option>
                  @for (d of pipelineStore.visibleDeals(); track d.id) {
                    <option [value]="d.id">{{ d.title }}</option>
                  }
                </select>
              </div>

              <div>
                <label for="clm-lead" class="block text-xs font-medium text-secondary mb-1">Link to Lead (Optional)</label>
                <select id="clm-lead" formControlName="lead_id" class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-sm text-primary">
                  <option value="">None</option>
                  @for (l of pipelineStore.visibleLeads(); track l.id) {
                    <option [value]="l.id">{{ l.name }} ({{ l.company }})</option>
                  }
                </select>
              </div>

              <div>
                <label for="clm-receipt" class="block text-xs font-medium text-secondary mb-1">
                  Receipt (JPG, PNG, PDF) {{ draftTotal() > configStore.rules().receipt_mandatory_threshold ? '*' : '' }}
                </label>
                <div class="flex items-center gap-2">
                  <label for="clm-receipt" class="h-9 px-3 rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover inline-flex items-center cursor-pointer truncate flex-1">
                    {{ uploadedReceiptName() || 'Attach Receipt...' }}
                    <input id="clm-receipt" type="file" accept=".jpg,.jpeg,.png,.pdf" class="hidden" (change)="onReceiptSelected($event)" />
                  </label>
                </div>
              </div>
            </div>

            <!-- Line Items -->
            <div class="space-y-2.5 pt-2 border-t border-border">
              <div class="flex items-center justify-between">
                <h3 class="text-sm font-semibold text-primary">Expense Line Items</h3>
                <button
                  type="button"
                  (click)="addLineItem()"
                  class="px-3 py-1 rounded-md border border-border-strong text-xs font-medium text-primary hover:bg-overlay-hover"
                >
                  + Add Line Item
                </button>
              </div>

              <div formArrayName="items" class="space-y-2.5">
                @for (ctrl of itemControls.controls; track $index; let i = $index) {
                  <div [formGroupName]="i" class="p-3 rounded-md bg-surface border border-border grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div class="sm:col-span-4">
                      <label [for]="'cat-' + i" class="block text-[11px] font-medium text-secondary mb-1">Category *</label>
                      <select [id]="'cat-' + i" formControlName="category_id" class="w-full h-9 px-2 rounded border border-border-strong bg-card text-xs text-primary">
                        @for (cat of configStore.activeCategories(); track cat.id) {
                          <option [value]="cat.id">{{ cat.name }} (Max {{ formatINR(cat.max_limit_per_claim) }})</option>
                        }
                      </select>
                    </div>
                    <div class="sm:col-span-3">
                      <label [for]="'date-' + i" class="block text-[11px] font-medium text-secondary mb-1">Date *</label>
                      <input [id]="'date-' + i" type="date" formControlName="expense_date" class="w-full h-9 px-2 rounded border border-border-strong bg-card text-xs text-primary" />
                    </div>
                    <div class="sm:col-span-2">
                      <label [for]="'amt-' + i" class="block text-[11px] font-medium text-secondary mb-1">Amount (₹) *</label>
                      <input [id]="'amt-' + i" type="number" formControlName="amount" class="w-full h-9 px-2 rounded border border-border-strong bg-card text-xs font-code text-primary" />
                    </div>
                    <div class="sm:col-span-2">
                      <label [for]="'desc-' + i" class="block text-[11px] font-medium text-secondary mb-1">Description *</label>
                      <input [id]="'desc-' + i" type="text" formControlName="description" placeholder="Details" class="w-full h-9 px-2 rounded border border-border-strong bg-card text-xs text-primary" />
                    </div>
                    <div class="sm:col-span-1 flex justify-end">
                      @if (itemControls.length > 1) {
                        <button
                          type="button"
                          [attr.aria-label]="'Remove line item ' + (i + 1)"
                          (click)="removeLineItem(i)"
                          class="h-9 px-2 rounded border border-border text-error hover:bg-error-muted text-xs"
                        >
                          <span class="material-icons text-[16px]">delete</span>
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>

            <!-- Live Summary -->
            <div class="p-3.5 rounded-md bg-muted border border-border flex flex-wrap items-center justify-between gap-3">
              <div class="text-xs text-secondary">
                @if (draftTotal() > configStore.rules().manager_approval_limit) {
                  <span>Routes to <strong>Level 1 Manager &rarr; Level 2 Senior Approver</strong></span>
                } @else {
                  <span>Routes to <strong>Level 1 Manager</strong></span>
                }
              </div>
              <div class="text-right">
                <span class="text-xs text-secondary mr-2">Total Claim:</span>
                <span class="text-base font-semibold font-code text-primary">{{ formatINR(draftTotal()) }}</span>
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="claimModalOpen.set(false)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">
                Cancel
              </button>
              <button type="submit" [disabled]="submitting()" class="h-9 px-5 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">
                {{ submitting() ? 'Submitting...' : 'Submit Claim' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Approval Action Modal -->
    @if (approvalPrompt(); as ap) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="apr-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="apr-title" class="text-lg font-semibold text-primary">
            {{ ap.action }} · {{ ap.claim.claim_number }}
          </h2>
          <p class="text-xs text-secondary">
            {{ ap.claim.employee?.full_name }} · {{ formatINR(ap.claim.total_amount) }}
            @if (ap.action === 'Approved' && ap.claim.status === 'Submitted' && ap.claim.total_amount > configStore.rules().manager_approval_limit) {
              — Will escalate to <strong>Pending Level 2</strong>.
            }
          </p>

          @if (approvalError()) {
            <div class="p-2.5 rounded bg-error-muted text-on-error-muted text-xs border border-error" role="alert">
              {{ approvalError() }}
            </div>
          }

          <form [formGroup]="approvalForm" (ngSubmit)="confirmApproval()" class="space-y-3">
            <div>
              <label for="apr-comment" class="block text-xs font-medium text-secondary mb-1">
                Comment {{ ap.action === 'Approved' ? '(Optional)' : '(Mandatory) *' }}
              </label>
              <textarea
                id="apr-comment"
                rows="3"
                formControlName="comment"
                placeholder="Add approval notes or rejection reason..."
                class="w-full p-3 rounded-md border border-border-strong bg-surface text-sm text-primary"
              ></textarea>
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="approvalPrompt.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">
                Cancel
              </button>
              <button type="submit" class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium">
                Confirm {{ ap.action }}
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Claim Inspection Drawer / Receipt Preview -->
    @if (inspectClaim(); as claim) {
      <div class="fixed inset-0 z-50 flex justify-end bg-black/45" role="dialog" aria-modal="true" aria-labelledby="insp-title">
        <div class="w-full max-w-lg bg-card border-l border-border h-full flex flex-col overflow-hidden">
          <div class="px-6 py-4 border-b border-border flex items-center justify-between">
            <div>
              <h2 id="insp-title" class="text-lg font-semibold text-primary">
                {{ claim.claim_number }} (v{{ claim.version }})
              </h2>
              <p class="text-xs text-secondary">{{ claim.title }} · {{ claim.status }}</p>
            </div>
            <button type="button" aria-label="Close claim details" (click)="inspectClaim.set(null)" class="p-1.5 rounded hover:bg-overlay-hover text-secondary">
              <span class="material-icons text-[20px]">close</span>
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-6 space-y-5">
            <div class="grid grid-cols-2 gap-3 p-3.5 rounded-md bg-surface border border-border text-xs">
              <div>
                <span class="text-secondary block">Employee</span>
                <span class="font-semibold text-primary">{{ claim.employee?.full_name }}</span>
              </div>
              <div>
                <span class="text-secondary block">Total Amount</span>
                <span class="font-semibold font-code text-primary">{{ formatINR(claim.total_amount) }}</span>
              </div>
              <div>
                <span class="text-secondary block">Linked Deal</span>
                <span class="font-medium text-primary">{{ claim.deals?.title || 'None' }}</span>
              </div>
              <div>
                <span class="text-secondary block">Receipt</span>
                @if (claim.receipt_url) {
                  <button type="button" (click)="previewReceipt(claim)" class="text-accent hover:underline font-medium">
                    {{ claim.receipt_name || 'Open Receipt' }}
                  </button>
                } @else {
                  <span class="text-secondary">Not attached</span>
                }
              </div>
            </div>

            <div class="space-y-2">
              <h3 class="text-sm font-semibold text-primary">Line Items</h3>
              <div class="divide-y divide-border border border-border rounded-md bg-surface">
                @for (item of claim.expense_items ?? []; track item.id) {
                  <div class="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p class="font-medium text-primary">{{ item.category?.name || 'Expense' }} · {{ item.expense_date }}</p>
                      <p class="text-secondary">{{ item.description }}</p>
                    </div>
                    <span class="font-code font-semibold text-primary">{{ formatINR(item.amount) }}</span>
                  </div>
                }
              </div>
            </div>

            <div class="space-y-2">
              <h3 class="text-sm font-semibold text-primary">Approval Trail</h3>
              <div class="divide-y divide-border border border-border rounded-md bg-surface">
                @for (a of claim.approvals ?? []; track a.id) {
                  <div class="px-4 py-2.5 text-xs space-y-1">
                    <div class="flex items-center justify-between">
                      <span class="font-semibold text-primary">Level {{ a.level }} · {{ a.action }}</span>
                      <span class="font-code text-secondary">{{ a.acted_at | date: 'dd MMM, HH:mm' }}</span>
                    </div>
                    <p class="text-secondary">{{ a.approver?.full_name }} ({{ a.approver?.role }})</p>
                    @if (a.comment) {
                      <p class="text-primary">{{ a.comment }}</p>
                    }
                  </div>
                } @empty {
                  <div class="px-4 py-4 text-xs text-secondary">Awaiting initial approval action.</div>
                }
              </div>
            </div>
          </div>
        </div>
      </div>
    }

    <!-- Receipt Preview Modal -->
    @if (receiptPreview(); as preview) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true" aria-labelledby="rcp-title">
        <div class="w-full max-w-xl bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h2 id="rcp-title" class="text-base font-semibold text-primary">Receipt Preview · {{ preview.name }}</h2>
            <button type="button" aria-label="Close receipt preview" (click)="receiptPreview.set(null)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]" aria-hidden="true">close</span>
            </button>
          </div>
          <div class="border border-border rounded-md bg-surface p-4 flex flex-col items-center justify-center min-h-[260px]">
            @if (preview.url.startsWith('data:image/')) {
              <img [src]="preview.url" [alt]="preview.name" class="max-h-96 object-contain rounded" />
            } @else {
              <span class="material-icons text-[40px] text-secondary mb-2">description</span>
              <p class="text-sm font-medium text-primary">{{ preview.name }}</p>
              <p class="text-xs text-secondary mt-1">Verified tax invoice attachment in private storage.</p>
              <a
                [href]="preview.url"
                [download]="preview.name"
                class="mt-4 px-4 py-2 rounded-md bg-accent-bg text-on-accent text-xs font-medium"
              >
                Download Receipt File
              </a>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class ExpensesComponent {
  private readonly fb = inject(FormBuilder);
  readonly authStore = inject(AuthStore);
  readonly configStore = inject(ConfigStore);
  readonly expenseStore = inject(ExpenseStore);
  readonly pipelineStore = inject(PipelineStore);

  readonly formatINR = formatINR;
  readonly activeTab = signal<'mine' | 'approvals' | 'all'>('mine');
  readonly claimModalOpen = signal(false);
  readonly parentClaimId = signal<string | null>(null);
  readonly uploadedReceiptUrl = signal<string | null>(null);
  readonly uploadedReceiptName = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly formError = signal<string | null>(null);
  readonly feedbackMessage = signal<string | null>(null);
  readonly errorBanner = signal<string | null>(null);

  readonly inspectClaim = signal<ExpenseClaim | null>(null);
  readonly receiptPreview = signal<{ name: string; url: string } | null>(null);
  readonly approvalPrompt = signal<{ claim: ExpenseClaim; action: ApprovalAction } | null>(null);
  readonly approvalError = signal<string | null>(null);

  readonly displayedClaims = computed(() => {
    const tab = this.activeTab();
    if (tab === 'approvals') return this.expenseStore.approvalQueue();
    if (tab === 'all') return this.expenseStore.claims();
    return this.expenseStore.myClaims();
  });

  readonly claimForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(3)]],
    deal_id: [''],
    lead_id: [''],
    items: this.fb.array([this.createLineItemGroup()]),
  });

  readonly approvalForm = this.fb.nonNullable.group({
    comment: [''],
  });

  // Track reactive form total cleanly via a signal synced on changes
  readonly draftTotal = signal(0);

  constructor() {
    this.claimForm.valueChanges.subscribe(() => this.recalculateDraftTotal());
  }

  get itemControls(): FormArray {
    return this.claimForm.get('items') as FormArray;
  }

  private createLineItemGroup(preset?: { category_id: string; expense_date: string; amount: number; description: string }) {
    const defaultCat = this.configStore.activeCategories()[0]?.id ?? 'cat-travel';
    const today = new Date().toISOString().slice(0, 10);
    return this.fb.nonNullable.group({
      category_id: [preset?.category_id ?? defaultCat, Validators.required],
      expense_date: [preset?.expense_date ?? today, Validators.required],
      amount: [preset?.amount ?? 1500, [Validators.required, Validators.min(1)]],
      description: [preset?.description ?? '', Validators.required],
    });
  }

  private recalculateDraftTotal(): void {
    const items = this.itemControls.getRawValue() as { amount: number }[];
    const sum = items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
    this.draftTotal.set(sum);
  }

  openNewClaimModal(): void {
    this.parentClaimId.set(null);
    this.uploadedReceiptUrl.set(null);
    this.uploadedReceiptName.set(null);
    this.formError.set(null);
    this.itemControls.clear();
    this.itemControls.push(this.createLineItemGroup());
    this.claimForm.patchValue({ title: '', deal_id: '', lead_id: '' });
    this.recalculateDraftTotal();
    this.claimModalOpen.set(true);
  }

  resubmitClaim(claim: ExpenseClaim): void {
    this.parentClaimId.set(claim.id);
    this.uploadedReceiptUrl.set(claim.receipt_url);
    this.uploadedReceiptName.set(claim.receipt_name ?? 'previous_receipt');
    this.formError.set(null);
    this.itemControls.clear();
    for (const item of claim.expense_items ?? []) {
      this.itemControls.push(
        this.createLineItemGroup({
          category_id: item.category_id,
          expense_date: item.expense_date,
          amount: item.amount,
          description: item.description,
        })
      );
    }
    this.claimForm.patchValue({
      title: claim.title,
      deal_id: claim.deal_id ?? '',
      lead_id: claim.lead_id ?? '',
    });
    this.recalculateDraftTotal();
    this.claimModalOpen.set(true);
  }

  addLineItem(): void {
    this.itemControls.push(this.createLineItemGroup());
    this.recalculateDraftTotal();
  }

  removeLineItem(index: number): void {
    if (this.itemControls.length <= 1) return;
    this.itemControls.removeAt(index);
    this.recalculateDraftTotal();
  }

  async onReceiptSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.formError.set(null);
    try {
      const uploaded = await this.expenseStore.uploadReceipt(file);
      this.uploadedReceiptUrl.set(uploaded.path);
      this.uploadedReceiptName.set(uploaded.name);
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'Receipt upload failed.');
    }
  }

  async submitClaimForm(): Promise<void> {
    this.formError.set(null);
    if (this.claimForm.invalid) {
      this.formError.set('Please complete all required fields and line items.');
      return;
    }
    const raw = this.claimForm.getRawValue();
    this.submitting.set(true);
    const res = await this.expenseStore.submitClaim({
      title: raw.title,
      deal_id: raw.deal_id || null,
      lead_id: raw.lead_id || null,
      receipt_url: this.uploadedReceiptUrl(),
      receipt_name: this.uploadedReceiptName(),
      parent_claim_id: this.parentClaimId(),
      items: raw.items.map((it) => ({
        category_id: it.category_id,
        expense_date: it.expense_date,
        amount: Number(it.amount),
        description: it.description,
      })),
    });
    this.submitting.set(false);
    if (res.ok && res.claim) {
      this.claimModalOpen.set(false);
      this.feedbackMessage.set(`Claim ${res.claim.claim_number} submitted for approval.`);
    } else {
      this.formError.set(res.error ?? 'Submission failed.');
    }
  }

  canWithdraw(claim: ExpenseClaim): boolean {
    const uid = this.authStore.user()?.id;
    return Boolean(uid && canEditOrWithdrawClaim(claim, uid));
  }

  async withdrawClaim(claimId: string): Promise<void> {
    const res = await this.expenseStore.withdrawClaim(claimId);
    if (res.ok) {
      this.feedbackMessage.set('Expense claim withdrawn.');
    } else {
      this.errorBanner.set(res.error ?? 'Withdraw failed.');
    }
  }

  openApprovalModal(claim: ExpenseClaim, action: ApprovalAction): void {
    this.approvalError.set(null);
    this.approvalForm.reset({ comment: '' });
    this.approvalPrompt.set({ claim, action });
  }

  async confirmApproval(): Promise<void> {
    const prompt = this.approvalPrompt();
    if (!prompt) return;
    const comment = this.approvalForm.getRawValue().comment;
    const res = await this.expenseStore.processApproval(prompt.claim.id, prompt.action, comment || null);
    if (res.ok) {
      this.approvalPrompt.set(null);
      this.feedbackMessage.set(`Processed ${prompt.claim.claim_number}: ${prompt.action}.`);
    } else {
      this.approvalError.set(res.error ?? 'Approval failed.');
    }
  }

  async previewReceipt(claim: ExpenseClaim): Promise<void> {
    if (!claim.receipt_url) return;
    try {
      const signed = await this.expenseStore.getSignedReceiptUrl(claim.receipt_url);
      this.receiptPreview.set({ name: claim.receipt_name || `${claim.claim_number}_receipt`, url: signed });
    } catch (err) {
      this.errorBanner.set(err instanceof Error ? err.message : 'Could not load receipt.');
    }
  }

  async triggerEscalationCheck(): Promise<void> {
    const count = await this.expenseStore.runEscalationCron();
    this.feedbackMessage.set(
      count > 0
        ? `Auto-escalated ${count} overdue Level 1 claim(s) to Senior Approver.`
        : 'No overdue Level 1 claims exceeded the working-day SLA.'
    );
  }
}
