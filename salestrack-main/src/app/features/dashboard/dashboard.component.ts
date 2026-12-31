import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { ChartConfiguration } from 'chart.js';
import { AuthStore } from '../../core/stores/auth.store';
import { PipelineStore, DEAL_STAGES } from '../../core/stores/pipeline.store';
import { ExpenseStore } from '../../core/stores/expense.store';
import { HasRoleDirective } from '../../core/directives/has-role.directive';
import { ChartCanvasComponent } from '../../shared/components/chart-canvas';
import { formatCompactINR, formatINR } from '../../core/domain/business-rules';

@Component({
  selector: 'app-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, HasRoleDirective, ChartCanvasComponent],
  template: `
    <div class="space-y-6">
      <!-- Welcome Banner -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="text-xl font-semibold text-primary">
            Welcome back, {{ authStore.user()?.full_name }}
          </h2>
          <p class="text-sm text-secondary mt-0.5">
            {{ authStore.user()?.role }} workspace · Real-time pipeline &amp; expense metrics in INR
          </p>
        </div>

        <div class="flex items-center gap-2">
          <ng-container *appHasRole="['Sales Representative', 'Sales Manager', 'Admin']">
            <a
              routerLink="/leads"
              class="h-9 px-3.5 inline-flex items-center rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover whitespace-nowrap"
            >
              Manage Leads
            </a>
          </ng-container>
          <ng-container *appHasRole="['Sales Representative', 'Sales Manager', 'Senior Approver', 'Admin']">
            <a
              routerLink="/expenses"
              class="h-9 px-3.5 inline-flex items-center rounded-md bg-accent-bg text-on-accent text-xs font-medium hover:opacity-90 whitespace-nowrap"
            >
              Submit / Review Claims
            </a>
          </ng-container>
          <ng-container *appHasRole="['Finance Executive']">
            <a
              routerLink="/finance"
              class="h-9 px-3.5 inline-flex items-center rounded-md bg-accent-bg text-on-accent text-xs font-medium hover:opacity-90 whitespace-nowrap"
            >
              Open Disbursement Queue
            </a>
          </ng-container>
        </div>
      </div>

      <!-- 4-Column KPI Strip -->
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div class="bg-card border border-border rounded-lg p-5">
          <p class="text-xs font-medium text-secondary">Active Pipeline Value</p>
          <p class="text-2xl font-semibold font-code text-primary mt-1.5">
            {{ formatCompactINR(pipelineStore.activePipelineValue()) }}
          </p>
          <p class="text-xs text-secondary mt-1">
            {{ openDealsCount() }} active deals in progress
          </p>
        </div>

        <div class="bg-card border border-border rounded-lg p-5">
          <p class="text-xs font-medium text-secondary">Closed Won Revenue</p>
          <p class="text-2xl font-semibold font-code text-success mt-1.5">
            {{ formatCompactINR(pipelineStore.wonRevenueTotal()) }}
          </p>
          <p class="text-xs text-secondary mt-1">
            Win Rate: <span class="font-code font-medium text-primary">{{ pipelineStore.winRatePercent() }}%</span>
          </p>
        </div>

        <div class="bg-card border border-border rounded-lg p-5">
          <p class="text-xs font-medium text-secondary">
            @if (authStore.role() === 'Finance Executive') {
              Pending Reimbursements
            } @else if (authStore.role() === 'Sales Representative') {
              My Submitted Claims
            } @else {
              Pending Approvals
            }
          </p>
          <p class="text-2xl font-semibold font-code text-primary mt-1.5">
            @if (authStore.role() === 'Finance Executive') {
              {{ formatINR(expenseStore.totalPendingReimbursement()) }}
            } @else if (authStore.role() === 'Sales Representative') {
              {{ expenseStore.myClaims().length }} claims
            } @else {
              {{ expenseStore.approvalQueue().length }} claims
            }
          </p>
          <p class="text-xs text-secondary mt-1">
            @if (authStore.role() === 'Finance Executive') {
              {{ expenseStore.financeQueue().length }} approved/on-hold claims
            } @else if (authStore.role() === 'Sales Representative') {
              Awaiting approval: {{ repPendingCount() }}
            } @else {
              My submitted claims: {{ expenseStore.myClaims().length }}
            }
          </p>
        </div>

        <div class="bg-card border border-border rounded-lg p-5">
          <p class="text-xs font-medium text-secondary">Total Reimbursed (Paid)</p>
          <p class="text-2xl font-semibold font-code text-primary mt-1.5">
            {{ formatCompactINR(expenseStore.totalPaidOutAmount()) }}
          </p>
          <p class="text-xs text-secondary mt-1">
            Unassigned leads: <span class="font-code">{{ pipelineStore.unassignedLeadsCount() }}</span>
          </p>
        </div>
      </div>

      <!-- Charts Row -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section class="lg:col-span-7 bg-card border border-border rounded-lg p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-primary">Pipeline Value by Deal Stage</h3>
            <span class="text-xs text-secondary">INR (₹)</span>
          </div>
          <app-chart-canvas [config]="pipelineChartConfig()" [height]="260" ariaLabel="Pipeline value by deal stage bar chart" />
        </section>

        <section class="lg:col-span-5 bg-card border border-border rounded-lg p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-primary">Expense Claims by Category</h3>
            <span class="text-xs text-secondary">Active &amp; Paid</span>
          </div>
          <app-chart-canvas [config]="expenseChartConfig()" [height]="260" ariaLabel="Expense spend by category doughnut chart" />
        </section>
      </div>

      <!-- Role Action Queues -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <!-- Pending Approvals or Finance Queue -->
        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <h3 class="text-sm font-semibold text-primary">
              {{ authStore.role() === 'Finance Executive' ? 'Awaiting Reimbursement' : 'Actionable Claims' }}
            </h3>
            <a
              [routerLink]="authStore.role() === 'Finance Executive' ? '/finance' : '/expenses'"
              class="text-xs font-medium text-accent hover:underline"
            >
              View all
            </a>
          </div>
          <div class="divide-y divide-border">
            @for (claim of actionableClaimsPreview(); track claim.id) {
              <div class="px-5 py-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-sm font-medium text-primary truncate">{{ claim.claim_number }} · {{ claim.title }}</p>
                  <p class="text-xs text-secondary">{{ claim.employee?.full_name }} · {{ claim.status }}</p>
                </div>
                <span class="font-code text-sm font-semibold text-primary shrink-0">{{ formatINR(claim.total_amount) }}</span>
              </div>
            } @empty {
              <div class="px-5 py-8 text-center text-xs text-secondary">
                All actionable claims are up to date.
              </div>
            }
          </div>
        </section>

        <!-- High-Value Deals Watchlist -->
        <section class="bg-card border border-border rounded-lg overflow-hidden">
          <div class="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <h3 class="text-sm font-semibold text-primary">Top Active Deals &amp; Linked Cost</h3>
            <a routerLink="/deals" class="text-xs font-medium text-accent hover:underline">Open Kanban</a>
          </div>
          <div class="divide-y divide-border">
            @for (row of topDealsPreview(); track row.deal_id) {
              <div class="px-5 py-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-sm font-medium text-primary truncate">{{ row.deal_title }}</p>
                  <p class="text-xs text-secondary">
                    {{ row.stage }} · Cost: <span class="font-code">{{ formatINR(row.total_linked_expense) }}</span>
                  </p>
                </div>
                <span class="font-code text-sm font-semibold text-primary shrink-0">
                  {{ formatCompactINR(row.effective_deal_value) }}
                </span>
              </div>
            } @empty {
              <div class="px-5 py-8 text-center text-xs text-secondary">No deals available.</div>
            }
          </div>
        </section>
      </div>
    </div>
  `,
})
export class DashboardComponent {
  readonly authStore = inject(AuthStore);
  readonly pipelineStore = inject(PipelineStore);
  readonly expenseStore = inject(ExpenseStore);

  readonly formatINR = formatINR;
  readonly formatCompactINR = formatCompactINR;

  readonly openDealsCount = computed(
    () => this.pipelineStore.visibleDeals().filter((d) => d.stage !== 'Won' && d.stage !== 'Lost').length
  );

  readonly actionableClaimsPreview = computed(() => {
    const role = this.authStore.role();
    if (role === 'Finance Executive') {
      return this.expenseStore.financeQueue().slice(0, 5);
    }
    if (role === 'Sales Manager' || role === 'Senior Approver' || role === 'Admin') {
      return this.expenseStore.approvalQueue().slice(0, 5);
    }
    return this.expenseStore.myClaims().slice(0, 5);
  });

  readonly repPendingCount = computed(
    () =>
      this.expenseStore
        .myClaims()
        .filter((c) => c.status === 'Submitted' || c.status === 'Pending Level 2').length
  );

  readonly topDealsPreview = computed(() => {
    const visibleIds = new Set(this.pipelineStore.visibleDeals().map((d) => d.id));
    return [...this.expenseStore.dealCostAnalytics()]
      .filter((d) => visibleIds.has(d.deal_id))
      .sort((a, b) => b.effective_deal_value - a.effective_deal_value)
      .slice(0, 5);
  });

  readonly pipelineChartConfig = computed<ChartConfiguration>(() => {
    const byStage = this.pipelineStore.dealsByStage();
    const values = DEAL_STAGES.map((s) =>
      byStage[s].reduce((sum, d) => sum + (d.final_value ?? d.expected_value), 0)
    );
    return {
      type: 'bar',
      data: {
        labels: DEAL_STAGES,
        datasets: [
          {
            label: 'Pipeline Value (INR)',
            data: values,
            backgroundColor: ['#0171E3', '#08A3A3', '#6B1EFD', '#EB6E00', '#0B991F', '#8494A3'],
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              callback: (v) => formatCompactINR(Number(v)),
            },
          },
        },
      },
    };
  });

  readonly expenseChartConfig = computed<ChartConfiguration>(() => {
    const rows = this.expenseStore.expenseByCategory();
    return {
      type: 'doughnut',
      data: {
        labels: rows.map((r) => r.category),
        datasets: [
          {
            data: rows.map((r) => r.amount),
            backgroundColor: ['#0171E3', '#EB6E00', '#0B991F', '#6B1EFD', '#08A3A3', '#F5394F'],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { boxWidth: 12, padding: 12 },
          },
        },
      },
    };
  });
}
