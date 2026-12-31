import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { DEAL_STAGES, PipelineStore } from '../../core/stores/pipeline.store';
import { ExpenseStore } from '../../core/stores/expense.store';
import { formatCompactINR, formatINR } from '../../core/domain/business-rules';
import type { Deal, DealStage } from '../../core/supabase/database.types';

@Component({
  selector: 'app-deals-kanban',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule, DragDropModule],
  template: `
    <div class="space-y-5">
      <!-- Summary Strip -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Active Open Pipeline</p>
          <p class="text-xl font-semibold font-code text-primary mt-1">
            {{ formatINR(pipelineStore.activePipelineValue()) }}
          </p>
        </div>
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Closed Won Revenue</p>
          <p class="text-xl font-semibold font-code text-success mt-1">
            {{ formatINR(pipelineStore.wonRevenueTotal()) }}
          </p>
        </div>
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Deal Win Rate</p>
          <p class="text-xl font-semibold font-code text-primary mt-1">{{ pipelineStore.winRatePercent() }}%</p>
        </div>
      </div>

      @if (errorMessage()) {
        <div class="px-4 py-2.5 rounded-md bg-error-muted text-on-error-muted text-sm border border-error" role="alert">
          {{ errorMessage() }}
        </div>
      }

      <!-- Kanban Board -->
      <div class="w-full overflow-x-auto pb-4" cdkDropListGroup>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 min-w-0">
          @for (stage of stages; track stage) {
            <section
              class="bg-surface border border-border rounded-lg flex flex-col min-h-[480px] min-w-0"
              [attr.aria-label]="stage + ' stage column'"
            >
              <header class="px-3 py-2.5 border-b border-border flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <h2 class="text-sm font-semibold text-primary truncate">{{ stage }}</h2>
                  <p class="text-xs font-code text-secondary">
                    {{ stageTotals()[stage].count }} · {{ formatCompactINR(stageTotals()[stage].value) }}
                  </p>
                </div>
              </header>

              <div
                cdkDropList
                [id]="'stage-' + stage"
                [cdkDropListData]="pipelineStore.dealsByStage()[stage]"
                (cdkDropListDropped)="onDrop($event, stage)"
                class="flex-1 p-2.5 space-y-2.5"
              >
                @for (deal of pipelineStore.dealsByStage()[stage]; track deal.id) {
                  <article
                    cdkDrag
                    [cdkDragData]="deal"
                    class="bg-card border border-border rounded-md p-3 cursor-grab active:cursor-grabbing hover:border-border-strong transition-colors space-y-2"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        (click)="selectedDealId.set(deal.id)"
                        class="text-left text-sm font-semibold text-primary hover:text-accent leading-snug"
                      >
                        {{ deal.title }}
                      </button>
                    </div>

                    <div class="flex items-center justify-between text-xs">
                      <span class="font-code font-semibold text-primary">
                        {{ formatINR(deal.final_value ?? deal.expected_value) }}
                      </span>
                      <span class="text-secondary truncate max-w-[100px]">
                        {{ deal.owner?.full_name ?? 'Owner' }}
                      </span>
                    </div>

                    @if (deal.loss_reason) {
                      <p class="text-[11px] text-error line-clamp-2">{{ deal.loss_reason }}</p>
                    }

                    <div class="pt-1.5 border-t border-border flex items-center justify-between gap-1.5 flex-wrap">
                      <label [for]="'stage-select-' + deal.id" class="sr-only">Move {{ deal.title }} stage</label>
                      <select
                        [id]="'stage-select-' + deal.id"
                        [value]="deal.stage"
                        (change)="requestStageMove(deal, $any($event.target).value)"
                        class="h-7 px-1.5 rounded border border-border bg-surface text-[11px] text-secondary max-w-[104px]"
                      >
                        @for (s of stages; track s) {
                          <option [value]="s" [selected]="s === deal.stage">{{ s }}</option>
                        }
                      </select>
                      <button
                        type="button"
                        (click)="selectedDealId.set(deal.id)"
                        class="text-[11px] font-medium text-accent hover:underline whitespace-nowrap"
                      >
                        Cost &amp; ROI
                      </button>
                    </div>
                  </article>
                } @empty {
                  <div class="h-24 border border-dashed border-border rounded-md flex items-center justify-center text-xs text-secondary">
                    Drop deal here
                  </div>
                }
              </div>
            </section>
          }
        </div>
      </div>
    </div>

    <!-- Deal Detail & Cost / ROI Drawer -->
    @if (selectedDeal(); as deal) {
      <div class="fixed inset-0 z-40 flex justify-end bg-black/40" role="dialog" aria-modal="true" aria-labelledby="deal-drawer-title">
        <div class="w-full max-w-xl bg-card border-l border-border h-full flex flex-col overflow-hidden">
          <div class="px-6 py-4 border-b border-border flex items-center justify-between">
            <div>
              <h2 id="deal-drawer-title" class="text-lg font-semibold text-primary">{{ deal.title }}</h2>
              <p class="text-xs text-secondary">
                Stage: {{ deal.stage }} · Owner: {{ deal.owner?.full_name }}
                @if (deal.closing_date) {
                  · Close: {{ deal.closing_date }}
                }
              </p>
            </div>
            <button type="button" aria-label="Close deal drawer" (click)="selectedDealId.set(null)" class="p-1.5 rounded-md hover:bg-overlay-hover text-secondary">
              <span class="material-icons text-[20px]">close</span>
            </button>
          </div>

          <div class="flex-1 overflow-y-auto p-6 space-y-6">
            @if (selectedDealAnalytics(); as roi) {
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div class="p-3 rounded-md bg-surface border border-border">
                  <p class="text-[11px] text-secondary">Effective Value</p>
                  <p class="text-sm font-semibold font-code text-primary mt-0.5">{{ formatCompactINR(roi.effective_deal_value) }}</p>
                </div>
                <div class="p-3 rounded-md bg-surface border border-border">
                  <p class="text-[11px] text-secondary">Approved/Paid Cost</p>
                  <p class="text-sm font-semibold font-code text-primary mt-0.5">{{ formatINR(roi.total_linked_expense) }}</p>
                </div>
                <div class="p-3 rounded-md bg-surface border border-border">
                  <p class="text-[11px] text-secondary">Cost / Value Ratio</p>
                  <p class="text-sm font-semibold font-code text-primary mt-0.5">{{ roi.expense_to_value_ratio }}%</p>
                </div>
                <div class="p-3 rounded-md bg-surface border border-border">
                  <p class="text-[11px] text-secondary">Net ROI</p>
                  <p class="text-sm font-semibold font-code text-success mt-0.5">
                    {{ roi.net_roi !== null ? roi.net_roi + '%' : 'N/A' }}
                  </p>
                </div>
              </div>
            }

            <!-- Linked Expense Claims -->
            <div class="space-y-2.5">
              <h3 class="text-sm font-semibold text-primary">Linked Expense Claims</h3>
              <div class="divide-y divide-border border border-border rounded-md bg-surface">
                @for (claim of selectedDealClaims(); track claim.id) {
                  <div class="px-4 py-3 flex items-center justify-between gap-3">
                    <div class="min-w-0">
                      <p class="text-sm font-medium text-primary truncate">{{ claim.claim_number }} · {{ claim.title }}</p>
                      <p class="text-xs text-secondary">{{ claim.employee?.full_name }} · {{ claim.status }}</p>
                    </div>
                    <span class="font-code text-sm font-semibold text-primary shrink-0">{{ formatINR(claim.total_amount) }}</span>
                  </div>
                } @empty {
                  <div class="px-4 py-6 text-center text-xs text-secondary">No expense claims linked to this deal yet.</div>
                }
              </div>
            </div>

            <!-- Stage History -->
            <div class="space-y-2.5">
              <h3 class="text-sm font-semibold text-primary">Stage Audit Trail</h3>
              <div class="divide-y divide-border border border-border rounded-md bg-surface">
                @for (h of deal.deal_stage_history ?? []; track h.id) {
                  <div class="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span class="text-primary font-medium">{{ h.from_stage ?? 'Created' }} &rarr; {{ h.to_stage }}</span>
                    <span class="font-code text-secondary">{{ h.changed_at | date: 'dd MMM yyyy, HH:mm' }}</span>
                  </div>
                } @empty {
                  <div class="px-4 py-4 text-xs text-secondary">Initial stage recorded.</div>
                }
              </div>
            </div>
          </div>
        </div>
      </div>
    }

    <!-- Won Modal (Mandatory Final Value & Closing Date) -->
    @if (wonPromptDeal(); as deal) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="won-modal-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="won-modal-title" class="text-lg font-semibold text-primary">Close Deal as Won</h2>
          <p class="text-xs text-secondary">{{ deal.title }} — Final contract value is mandatory.</p>
          <form [formGroup]="wonForm" (ngSubmit)="confirmWon()" class="space-y-3">
            <div>
              <label for="won-final-val" class="block text-xs font-medium text-secondary mb-1">Final Deal Value (INR) *</label>
              <input id="won-final-val" type="number" formControlName="final_value" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm font-code text-primary" />
            </div>
            <div>
              <label for="won-close-date" class="block text-xs font-medium text-secondary mb-1">Closing Date *</label>
              <input id="won-close-date" type="date" formControlName="closing_date" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="wonPromptDeal.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">Cancel</button>
              <button type="submit" [disabled]="wonForm.invalid" class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">Confirm Won</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Lost Modal (Mandatory Loss Reason) -->
    @if (lostPromptDeal(); as deal) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="lost-modal-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="lost-modal-title" class="text-lg font-semibold text-primary">Mark Deal as Lost</h2>
          <p class="text-xs text-secondary">{{ deal.title }} — A loss reason is required by database policy.</p>
          <form [formGroup]="lostForm" (ngSubmit)="confirmLost()" class="space-y-3">
            <div>
              <label for="lost-reason" class="block text-xs font-medium text-secondary mb-1">Loss Reason *</label>
              <textarea id="lost-reason" rows="3" formControlName="loss_reason" placeholder="Competitor pricing, timeline mismatch, feature gap..." class="w-full p-3 rounded-md border border-border-strong bg-surface text-sm text-primary"></textarea>
            </div>
            <div>
              <label for="lost-date" class="block text-xs font-medium text-secondary mb-1">Closing Date</label>
              <input id="lost-date" type="date" formControlName="closing_date" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="lostPromptDeal.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">Cancel</button>
              <button type="submit" [disabled]="lostForm.invalid" class="h-9 px-4 rounded-md bg-error text-on-error text-sm font-medium disabled:opacity-50">Confirm Lost</button>
            </div>
          </form>
        </div>
      </div>
    }
  `,
})
export class DealsKanbanComponent {
  private readonly fb = inject(FormBuilder);
  readonly pipelineStore = inject(PipelineStore);
  readonly expenseStore = inject(ExpenseStore);

  readonly stages = DEAL_STAGES;
  readonly formatINR = formatINR;
  readonly formatCompactINR = formatCompactINR;

  readonly selectedDealId = signal<string | null>(null);
  readonly wonPromptDeal = signal<Deal | null>(null);
  readonly lostPromptDeal = signal<Deal | null>(null);
  readonly errorMessage = signal<string | null>(null);

  readonly stageTotals = computed(() => {
    const map = this.pipelineStore.dealsByStage();
    const result = {} as Record<DealStage, { count: number; value: number }>;
    for (const st of DEAL_STAGES) {
      const list = map[st];
      result[st] = {
        count: list.length,
        value: list.reduce((sum, d) => sum + (d.final_value ?? d.expected_value), 0),
      };
    }
    return result;
  });

  readonly selectedDeal = computed(() => {
    const id = this.selectedDealId();
    return id ? this.pipelineStore.deals().find((d) => d.id === id) ?? null : null;
  });

  readonly selectedDealClaims = computed(() => {
    const id = this.selectedDealId();
    return id ? this.expenseStore.claims().filter((c) => c.deal_id === id) : [];
  });

  readonly selectedDealAnalytics = computed(() => {
    const id = this.selectedDealId();
    return id ? this.expenseStore.dealCostAnalytics().find((r) => r.deal_id === id) ?? null : null;
  });

  readonly wonForm = this.fb.nonNullable.group({
    final_value: [0, [Validators.required, Validators.min(0)]],
    closing_date: [new Date().toISOString().slice(0, 10), Validators.required],
  });

  readonly lostForm = this.fb.nonNullable.group({
    loss_reason: ['', [Validators.required, Validators.minLength(3)]],
    closing_date: [new Date().toISOString().slice(0, 10)],
  });

  async onDrop(event: CdkDragDrop<Deal[]>, targetStage: DealStage): Promise<void> {
    if (event.previousContainer === event.container) return;
    const deal = event.item.data as Deal;
    await this.requestStageMove(deal, targetStage);
  }

  async requestStageMove(deal: Deal, targetStage: DealStage): Promise<void> {
    if (deal.stage === targetStage) return;
    this.errorMessage.set(null);

    if (targetStage === 'Won') {
      this.wonPromptDeal.set(deal);
      this.wonForm.patchValue({
        final_value: deal.final_value ?? deal.expected_value,
        closing_date: new Date().toISOString().slice(0, 10),
      });
      return;
    }

    if (targetStage === 'Lost') {
      this.lostPromptDeal.set(deal);
      this.lostForm.patchValue({
        loss_reason: deal.loss_reason ?? '',
        closing_date: new Date().toISOString().slice(0, 10),
      });
      return;
    }

    const res = await this.pipelineStore.moveDealStage(deal.id, targetStage);
    if (!res.ok) {
      this.errorMessage.set(res.error ?? 'Failed to move deal.');
    }
  }

  async confirmWon(): Promise<void> {
    const deal = this.wonPromptDeal();
    if (!deal || this.wonForm.invalid) return;
    const { final_value, closing_date } = this.wonForm.getRawValue();
    const res = await this.pipelineStore.moveDealStage(deal.id, 'Won', {
      final_value: Number(final_value),
      closing_date,
    });
    if (res.ok) {
      this.wonPromptDeal.set(null);
    } else {
      this.errorMessage.set(res.error ?? 'Unable to close deal as Won.');
    }
  }

  async confirmLost(): Promise<void> {
    const deal = this.lostPromptDeal();
    if (!deal || this.lostForm.invalid) return;
    const { loss_reason, closing_date } = this.lostForm.getRawValue();
    const res = await this.pipelineStore.moveDealStage(deal.id, 'Lost', {
      loss_reason,
      closing_date,
    });
    if (res.ok) {
      this.lostPromptDeal.set(null);
    } else {
      this.errorMessage.set(res.error ?? 'Unable to mark deal as Lost.');
    }
  }
}
