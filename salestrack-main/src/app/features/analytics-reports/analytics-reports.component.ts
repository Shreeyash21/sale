import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { ChartConfiguration } from 'chart.js';
import { ConfigStore } from '../../core/stores/config.store';
import { ExpenseStore } from '../../core/stores/expense.store';
import { DEAL_STAGES } from '../../core/stores/pipeline.store';
import { ExportService } from '../../core/services/export.service';
import { ChartCanvasComponent } from '../../shared/components/chart-canvas';
import { formatCompactINR, formatINR } from '../../core/domain/business-rules';
import type { DealStage } from '../../core/supabase/database.types';

@Component({
  selector: 'app-analytics-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ChartCanvasComponent],
  template: `
    <div class="space-y-6">
      <!-- Filters & Export Toolbar -->
      <div class="bg-card border border-border rounded-lg p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1">
          <div>
            <label for="flt-dept" class="block text-xs font-medium text-secondary mb-1">Team / Department</label>
            <select
              id="flt-dept"
              [value]="selectedDepartment()"
              (change)="selectedDepartment.set($any($event.target).value)"
              class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
            >
              <option value="All">All Departments</option>
              @for (d of configStore.departments(); track d.id) {
                <option [value]="d.id">{{ d.name }}</option>
              }
            </select>
          </div>

          <div>
            <label for="flt-region" class="block text-xs font-medium text-secondary mb-1">Region</label>
            <select
              id="flt-region"
              [value]="selectedRegion()"
              (change)="selectedRegion.set($any($event.target).value)"
              class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
            >
              <option value="All">All Regions</option>
              @for (r of regions(); track r) {
                <option [value]="r">{{ r }}</option>
              }
            </select>
          </div>

          <div>
            <label for="flt-stage" class="block text-xs font-medium text-secondary mb-1">Deal Stage</label>
            <select
              id="flt-stage"
              [value]="selectedStage()"
              (change)="selectedStage.set($any($event.target).value)"
              class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
            >
              <option value="All">All Stages</option>
              @for (s of stages; track s) {
                <option [value]="s">{{ s }}</option>
              }
            </select>
          </div>

          <div>
            <label for="flt-from" class="block text-xs font-medium text-secondary mb-1">Close From</label>
            <input
              id="flt-from"
              type="date"
              [value]="fromDate()"
              (change)="fromDate.set($any($event.target).value)"
              class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
            />
          </div>

          <div>
            <label for="flt-to" class="block text-xs font-medium text-secondary mb-1">Close To</label>
            <input
              id="flt-to"
              type="date"
              [value]="toDate()"
              (change)="toDate.set($any($event.target).value)"
              class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
            />
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            (click)="exportPdf()"
            class="h-9 px-3.5 rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover whitespace-nowrap"
          >
            Export PDF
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

      <!-- Summary KPIs -->
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Filtered Deal Value</p>
          <p class="text-xl font-semibold font-code text-primary mt-1">{{ formatCompactINR(totals().dealValue) }}</p>
        </div>
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Approved / Paid Acquisition Cost</p>
          <p class="text-xl font-semibold font-code text-primary mt-1">{{ formatINR(totals().expense) }}</p>
        </div>
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Cost-to-Value Ratio</p>
          <p class="text-xl font-semibold font-code text-primary mt-1">{{ totals().ratio }}%</p>
        </div>
        <div class="bg-card border border-border rounded-lg p-4">
          <p class="text-xs font-medium text-secondary">Aggregate Net ROI</p>
          <p class="text-xl font-semibold font-code text-success mt-1">
            {{ totals().netRoi !== null ? totals().netRoi + '%' : 'N/A' }}
          </p>
        </div>
      </div>

      <!-- ROI Visualization -->
      <section class="bg-card border border-border rounded-lg p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold text-primary">Deal Revenue vs. Linked Acquisition Cost</h2>
          <span class="text-xs text-secondary">{{ filteredRows().length }} deal(s)</span>
        </div>
        <app-chart-canvas [config]="roiChartConfig()" [height]="250" ariaLabel="Deal value vs acquisition cost bar chart" />
      </section>

      <!-- Deal Cost & ROI Table -->
      <section class="bg-card border border-border rounded-lg overflow-hidden">
        <div class="px-5 py-3.5 border-b border-border flex items-center justify-between">
          <h2 class="text-sm font-semibold text-primary">Deal-Level Cost of Acquisition &amp; Net ROI</h2>
          <span class="text-xs text-secondary">Aggregates Approved &amp; Paid expense claims only</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2.5 px-4">Deal Title</th>
                <th class="py-2.5 px-4">Owner &amp; Team</th>
                <th class="py-2.5 px-4">Stage</th>
                <th class="py-2.5 px-4">Close Date</th>
                <th class="py-2.5 px-4 text-right">Deal Value</th>
                <th class="py-2.5 px-4 text-right">Linked Cost</th>
                <th class="py-2.5 px-4 text-right">Cost / Value</th>
                <th class="py-2.5 px-4 text-right">Net ROI</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border text-sm">
              @for (row of filteredRows(); track row.deal_id) {
                <tr class="hover:bg-overlay-hover">
                  <td class="py-3 px-4 font-medium text-primary">{{ row.deal_title }}</td>
                  <td class="py-3 px-4 text-xs">
                    <span class="text-primary font-medium block">{{ row.owner_name }}</span>
                    <span class="text-secondary">{{ row.department_name }} · {{ row.region }}</span>
                  </td>
                  <td class="py-3 px-4 text-xs font-semibold text-primary">{{ row.stage }}</td>
                  <td class="py-3 px-4 text-xs font-code text-secondary">{{ row.closing_date || '—' }}</td>
                  <td class="py-3 px-4 text-right font-code text-primary">{{ formatINR(row.effective_deal_value) }}</td>
                  <td class="py-3 px-4 text-right font-code text-primary">
                    {{ formatINR(row.total_linked_expense) }}
                    <span class="text-[11px] text-secondary block">{{ row.approved_claim_count }} claim(s)</span>
                  </td>
                  <td class="py-3 px-4 text-right font-code text-secondary">{{ row.expense_to_value_ratio }}%</td>
                  <td class="py-3 px-4 text-right font-code font-semibold text-success">
                    {{ row.net_roi !== null ? row.net_roi + '%' : 'N/A' }}
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="8" class="py-10 text-center text-xs text-secondary">
                    No deals match the selected analytics filters.
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `,
})
export class AnalyticsReportsComponent {
  readonly configStore = inject(ConfigStore);
  readonly expenseStore = inject(ExpenseStore);
  private readonly exportService = inject(ExportService);

  readonly stages = DEAL_STAGES;
  readonly formatINR = formatINR;
  readonly formatCompactINR = formatCompactINR;

  readonly selectedDepartment = signal('All');
  readonly selectedRegion = signal('All');
  readonly selectedStage = signal<'All' | DealStage>('All');
  readonly fromDate = signal('');
  readonly toDate = signal('');

  readonly regions = computed(() => {
    const set = new Set(this.configStore.departments().map((d) => d.region));
    return Array.from(set).sort();
  });

  readonly filteredRows = computed(() => {
    const dept = this.selectedDepartment();
    const region = this.selectedRegion();
    const stage = this.selectedStage();
    const from = this.fromDate();
    const to = this.toDate();

    return this.expenseStore.dealCostAnalytics().filter((r) => {
      if (dept !== 'All' && r.department_id !== dept) return false;
      if (region !== 'All' && r.region !== region) return false;
      if (stage !== 'All' && r.stage !== stage) return false;
      if (from && r.closing_date && r.closing_date < from) return false;
      if (to && r.closing_date && r.closing_date > to) return false;
      return true;
    });
  });

  readonly totals = computed(() => {
    const rows = this.filteredRows();
    const dealValue = rows.reduce((s, r) => s + r.effective_deal_value, 0);
    const expense = rows.reduce((s, r) => s + r.total_linked_expense, 0);
    const ratio = dealValue > 0 ? Number(((expense / dealValue) * 100).toFixed(2)) : 0;
    const netRoi = expense > 0 ? Number((((dealValue - expense) / expense) * 100).toFixed(1)) : null;
    return { dealValue, expense, ratio, netRoi };
  });

  readonly roiChartConfig = computed<ChartConfiguration>(() => {
    const top = this.filteredRows().slice(0, 8);
    return {
      type: 'bar',
      data: {
        labels: top.map((r) => r.deal_title.split('—')[0].trim()),
        datasets: [
          {
            label: 'Effective Deal Value (₹)',
            data: top.map((r) => r.effective_deal_value),
            backgroundColor: '#0171E3',
            borderRadius: 4,
            yAxisID: 'y',
          },
          {
            label: 'Linked Expense (₹)',
            data: top.map((r) => r.total_linked_expense),
            backgroundColor: '#EB6E00',
            borderRadius: 4,
            yAxisID: 'y1',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            type: 'linear',
            position: 'left',
            beginAtZero: true,
            ticks: { callback: (v) => formatCompactINR(Number(v)) },
          },
          y1: {
            type: 'linear',
            position: 'right',
            beginAtZero: true,
            grid: { drawOnChartArea: false },
            ticks: { callback: (v) => formatINR(Number(v)) },
          },
        },
      },
    };
  });

  exportPdf(): void {
    const summary = `Dept: ${this.selectedDepartment()}, Region: ${this.selectedRegion()}, Stage: ${this.selectedStage()}`;
    this.exportService.exportDealAnalyticsPdf(this.filteredRows(), summary);
  }

  exportExcel(): void {
    this.exportService.exportDealAnalyticsExcel(this.filteredRows());
  }
}
