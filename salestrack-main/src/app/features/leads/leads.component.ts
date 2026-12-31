import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PipelineStore } from '../../core/stores/pipeline.store';
import { ConfigStore } from '../../core/stores/config.store';
import { AuthStore } from '../../core/stores/auth.store';
import { HasRoleDirective } from '../../core/directives/has-role.directive';
import * as XLSX from 'xlsx';
import { formatINR, parseAndValidateLeadsCsv, type CsvLeadRow } from '../../core/domain/business-rules';
import type { InteractionType, Lead, LeadStatus } from '../../core/supabase/database.types';

const LEAD_STATUSES: LeadStatus[] = ['New', 'Contacted', 'Qualified', 'Converted', 'Disqualified'];

@Component({
  selector: 'app-leads',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, ReactiveFormsModule, HasRoleDirective],
  template: `
    <div class="space-y-6">
      <!-- Toolbar -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex flex-wrap items-center gap-3">
          <div class="relative">
            <label for="lead-search" class="sr-only">Search leads</label>
            <input
              id="lead-search"
              type="search"
              [value]="searchQuery()"
              (input)="searchQuery.set($any($event.target).value)"
              placeholder="Search name, company, or email..."
              class="w-64 h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div class="flex items-center gap-1 p-1 bg-muted rounded-md border border-border">
            <button
              type="button"
              (click)="statusFilter.set('All')"
              class="px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap"
              [class.bg-surface]="statusFilter() === 'All'"
              [class.text-primary]="statusFilter() === 'All'"
              [class.shadow-sm]="statusFilter() === 'All'"
              [class.text-secondary]="statusFilter() !== 'All'"
            >
              All ({{ pipelineStore.visibleLeads().length }})
            </button>
            @for (st of statuses; track st) {
              <button
                type="button"
                (click)="statusFilter.set(st)"
                class="px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap"
                [class.bg-surface]="statusFilter() === st"
                [class.text-primary]="statusFilter() === st"
                [class.shadow-sm]="statusFilter() === st"
                [class.text-secondary]="statusFilter() !== st"
              >
                {{ st }}
              </button>
            }
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            (click)="openCsvWizard()"
            class="h-9 px-3.5 rounded-md border border-border-strong bg-surface text-sm font-medium text-primary hover:bg-overlay-hover whitespace-nowrap"
          >
            Excel / CSV Import
          </button>
          <button
            type="button"
            (click)="newLeadOpen.set(true)"
            class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 whitespace-nowrap"
          >
            + New Lead
          </button>
        </div>
      </div>

      @if (feedbackMessage()) {
        <div class="px-4 py-2.5 rounded-md bg-success-muted text-on-success-muted text-sm border border-success flex items-center justify-between">
          <span>{{ feedbackMessage() }}</span>
          <button type="button" (click)="feedbackMessage.set(null)" class="text-xs font-semibold underline">Dismiss</button>
        </div>
      }

      <!-- Leads Data Table -->
      <div class="bg-card border border-border rounded-lg overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-border bg-muted text-xs font-semibold text-secondary">
                <th class="py-2.5 px-4">Lead &amp; Company</th>
                <th class="py-2.5 px-4">Source</th>
                <th class="py-2.5 px-4 text-right">Est. Value</th>
                <th class="py-2.5 px-4">Status</th>
                <th class="py-2.5 px-4">Owner</th>
                <th class="py-2.5 px-4">Next Follow-Up</th>
                <th class="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border text-sm">
              @for (lead of filteredLeads(); track lead.id) {
                <tr class="hover:bg-overlay-hover transition-colors">
                  <td class="py-3 px-4">
                    <button
                      type="button"
                      (click)="selectLead(lead)"
                      class="text-left group"
                    >
                      <span class="font-semibold text-primary group-hover:text-accent block">{{ lead.name }}</span>
                      <span class="text-xs text-secondary">{{ lead.company }} · {{ lead.email }}</span>
                    </button>
                  </td>
                  <td class="py-3 px-4 text-xs text-secondary">{{ lead.source }}</td>
                  <td class="py-3 px-4 text-right font-code font-medium text-primary">
                    {{ formatINR(lead.estimated_value) }}
                  </td>
                  <td class="py-3 px-4">
                    <span
                      class="text-xs font-semibold"
                      [class.text-info]="lead.status === 'New' || lead.status === 'Contacted'"
                      [class.text-success]="lead.status === 'Qualified' || lead.status === 'Converted'"
                      [class.text-error]="lead.status === 'Disqualified'"
                    >
                      {{ lead.status }}
                    </span>
                  </td>
                  <td class="py-3 px-4">
                    <ng-container *appHasRole="['Admin', 'Sales Manager']">
                      <label [for]="'assign-' + lead.id" class="sr-only">Assign owner for {{ lead.name }}</label>
                      <select
                        [id]="'assign-' + lead.id"
                        [value]="lead.assigned_to ?? ''"
                        (change)="assignLead(lead.id, $any($event.target).value)"
                        class="h-8 px-2 rounded border border-border-strong bg-surface text-xs text-primary"
                      >
                        <option value="" [selected]="!lead.assigned_to">Unassigned</option>
                        @for (rep of configStore.salesReps(); track rep.id) {
                          <option [value]="rep.id" [selected]="rep.id === lead.assigned_to">{{ rep.full_name }}</option>
                        }
                      </select>
                    </ng-container>
                    <ng-container *appHasRole="['Sales Representative', 'Senior Approver']">
                      <span class="text-xs text-secondary">{{ lead.assignee?.full_name ?? 'Unassigned' }}</span>
                    </ng-container>
                  </td>
                  <td class="py-3 px-4 text-xs font-code text-secondary">
                    {{ lead.next_followup_at ? (lead.next_followup_at | date: 'dd MMM yyyy, HH:mm') : 'Not scheduled' }}
                  </td>
                  <td class="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      (click)="selectLead(lead)"
                      class="px-2.5 py-1 text-xs font-medium rounded border border-border-strong text-primary hover:bg-overlay-hover mr-1.5"
                    >
                      Inspect
                    </button>
                    @if (lead.status !== 'Converted' && lead.status !== 'Disqualified') {
                      <button
                        type="button"
                        (click)="openConvertModal(lead)"
                        class="px-2.5 py-1 text-xs font-medium rounded bg-accent-bg text-on-accent hover:opacity-90"
                      >
                        Convert
                      </button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="py-12 px-4 text-center">
                    <p class="text-sm font-medium text-primary">No leads match your filters</p>
                    <p class="text-xs text-secondary mt-1">Create a new lead or import a CSV batch to populate your pipeline.</p>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Lead Detail Drawer -->
    @if (selectedLead(); as lead) {
      <div class="fixed inset-0 z-40 flex justify-end bg-black/40" role="dialog" aria-modal="true" aria-labelledby="drawer-lead-title">
        <div class="w-full max-w-lg bg-card border-l border-border h-full flex flex-col overflow-hidden">
          <div class="px-6 py-4 border-b border-border flex items-center justify-between">
            <div>
              <h2 id="drawer-lead-title" class="text-lg font-semibold text-primary">{{ lead.name }}</h2>
              <p class="text-xs text-secondary">{{ lead.company }} · {{ lead.email }} · {{ lead.phone || 'No phone' }}</p>
            </div>
            <button
              type="button"
              aria-label="Close lead details"
              (click)="selectedLeadId.set(null)"
              class="p-1.5 rounded-md hover:bg-overlay-hover text-secondary"
            >
              <span class="material-icons text-[20px]">close</span>
            </button>
          </div>

          <div class="flex-1 overflow-y-auto p-6 space-y-6">
            <!-- Status & Follow-up scheduler -->
            <div class="grid grid-cols-2 gap-4 pb-5 border-b border-border">
              <div>
                <label for="drawer-status" class="block text-xs font-medium text-secondary mb-1">Lead Status</label>
                <select
                  id="drawer-status"
                  [value]="lead.status"
                  [disabled]="lead.status === 'Converted'"
                  (change)="updateLeadStatus(lead.id, $any($event.target).value)"
                  class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-sm text-primary disabled:opacity-60"
                >
                  @for (st of statuses; track st) {
                    <option [value]="st" [selected]="st === lead.status">{{ st }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="drawer-followup" class="block text-xs font-medium text-secondary mb-1">Next Follow-Up</label>
                <input
                  id="drawer-followup"
                  type="datetime-local"
                  [value]="toLocalDatetimeInput(lead.next_followup_at)"
                  (change)="updateFollowup(lead.id, $any($event.target).value)"
                  class="w-full h-9 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-primary"
                />
              </div>
            </div>

            <!-- Log Interaction -->
            <form [formGroup]="interactionForm" (ngSubmit)="submitInteraction(lead.id)" class="space-y-3 pb-5 border-b border-border">
              <h3 class="text-sm font-semibold text-primary">Log Interaction</h3>
              <div class="flex items-center gap-2">
                <label for="int-type" class="sr-only">Interaction Type</label>
                <select
                  id="int-type"
                  formControlName="type"
                  class="h-9 px-2.5 rounded-md border border-border-strong bg-surface text-sm text-primary"
                >
                  <option value="Call">Call</option>
                  <option value="Meeting">Meeting</option>
                  <option value="Email">Email</option>
                </select>
                <label for="int-notes" class="sr-only">Interaction Notes</label>
                <input
                  id="int-notes"
                  type="text"
                  formControlName="notes"
                  placeholder="Summary of call, meeting, or email..."
                  class="flex-1 h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary"
                />
                <button
                  type="submit"
                  [disabled]="interactionForm.invalid"
                  class="h-9 px-3.5 rounded-md bg-accent-bg text-on-accent text-xs font-medium hover:opacity-90 disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </form>

            <!-- Interaction Timeline -->
            <div class="space-y-3">
              <h3 class="text-sm font-semibold text-primary">Interaction Timeline</h3>
              @for (item of lead.lead_interactions ?? []; track item.id) {
                <div class="p-3 rounded-md bg-surface border border-border space-y-1">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-semibold text-primary">{{ item.type }}</span>
                    <span class="font-code text-secondary">{{ item.interaction_date | date: 'dd MMM, HH:mm' }}</span>
                  </div>
                  <p class="text-sm text-primary">{{ item.notes }}</p>
                  @if (item.author?.full_name) {
                    <p class="text-xs text-secondary">Logged by {{ item.author?.full_name }}</p>
                  }
                </div>
              } @empty {
                <p class="text-xs text-secondary">No interactions logged yet.</p>
              }
            </div>
          </div>

          @if (lead.status !== 'Converted' && lead.status !== 'Disqualified') {
            <div class="px-6 py-4 border-t border-border bg-surface flex items-center justify-between">
              <span class="text-xs text-secondary font-code">Est. {{ formatINR(lead.estimated_value) }}</span>
              <button
                type="button"
                (click)="openConvertModal(lead)"
                class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90"
              >
                Convert to Deal
              </button>
            </div>
          }
        </div>
      </div>
    }

    <!-- New Lead Modal -->
    @if (newLeadOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="new-lead-title">
        <div class="w-full max-w-lg bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h2 id="new-lead-title" class="text-lg font-semibold text-primary">Create New Lead</h2>
            <button type="button" aria-label="Close new lead modal" (click)="newLeadOpen.set(false)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]" aria-hidden="true">close</span>
            </button>
          </div>
          <form [formGroup]="newLeadForm" (ngSubmit)="submitNewLead()" class="space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label for="nl-name" class="block text-xs font-medium text-secondary mb-1">Contact Name *</label>
                <input id="nl-name" type="text" formControlName="name" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="nl-company" class="block text-xs font-medium text-secondary mb-1">Company *</label>
                <input id="nl-company" type="text" formControlName="company" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="nl-email" class="block text-xs font-medium text-secondary mb-1">Email *</label>
                <input id="nl-email" type="email" formControlName="email" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="nl-phone" class="block text-xs font-medium text-secondary mb-1">Phone</label>
                <input id="nl-phone" type="text" formControlName="phone" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
              </div>
              <div>
                <label for="nl-source" class="block text-xs font-medium text-secondary mb-1">Source</label>
                <select id="nl-source" formControlName="source" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary">
                  <option value="Inbound Web">Inbound Web</option>
                  <option value="Enterprise Referral">Enterprise Referral</option>
                  <option value="Trade Show">Trade Show</option>
                  <option value="Outbound">Outbound</option>
                  <option value="LinkedIn">LinkedIn</option>
                </select>
              </div>
              <div>
                <label for="nl-val" class="block text-xs font-medium text-secondary mb-1">Estimated Value (INR) *</label>
                <input id="nl-val" type="number" formControlName="estimated_value" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm font-code text-primary" />
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-3">
              <button type="button" (click)="newLeadOpen.set(false)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary hover:bg-overlay-hover">
                Cancel
              </button>
              <button type="submit" [disabled]="newLeadForm.invalid" class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">
                Save Lead
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Convert to Deal Modal -->
    @if (convertingLead(); as lead) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="convert-title">
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 space-y-4">
          <h2 id="convert-title" class="text-lg font-semibold text-primary">Convert Lead to Deal</h2>
          <p class="text-xs text-secondary">
            Atomically converts <span class="font-semibold text-primary">{{ lead.name }} ({{ lead.company }})</span> into an active Pipeline Deal.
          </p>
          <form [formGroup]="convertForm" (ngSubmit)="submitConvert()" class="space-y-3">
            <div>
              <label for="cv-title" class="block text-xs font-medium text-secondary mb-1">Deal Title *</label>
              <input id="cv-title" type="text" formControlName="title" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
            </div>
            <div>
              <label for="cv-val" class="block text-xs font-medium text-secondary mb-1">Expected Value (INR) *</label>
              <input id="cv-val" type="number" formControlName="expected_value" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm font-code text-primary" />
            </div>
            <div>
              <label for="cv-date" class="block text-xs font-medium text-secondary mb-1">Target Closing Date</label>
              <input id="cv-date" type="date" formControlName="closing_date" class="w-full h-9 px-3 rounded-md border border-border-strong bg-surface text-sm text-primary" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="convertingLead.set(null)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">
                Cancel
              </button>
              <button type="submit" [disabled]="convertForm.invalid" class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50">
                Create Deal
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- CSV Bulk Import Wizard Modal -->
    @if (csvWizardOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="csv-title">
        <div class="w-full max-w-2xl bg-card border border-border-strong rounded-lg p-6 space-y-4 max-h-[90vh] flex flex-col">
          <div class="flex items-center justify-between">
            <div>
              <h2 id="csv-title" class="text-lg font-semibold text-primary">Excel &amp; CSV Lead Bulk Import Wizard</h2>
              <p class="text-xs text-secondary">Upload .xlsx, .xls, or .csv. Required columns: name, company, email. Optional: phone, source, estimated_value.</p>
            </div>
            <button type="button" aria-label="Close CSV import wizard" (click)="csvWizardOpen.set(false)" class="text-secondary hover:text-primary">
              <span class="material-icons text-[20px]" aria-hidden="true">close</span>
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <label class="h-9 px-3.5 rounded-md border border-border-strong bg-surface text-xs font-medium text-primary hover:bg-overlay-hover inline-flex items-center cursor-pointer">
              Upload Excel (.xlsx) or CSV
              <input
                type="file"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                class="hidden"
                (change)="onCsvFileSelected($event)"
              />
            </label>
            <button
              type="button"
              (click)="downloadSampleExcel()"
              class="h-9 px-3.5 rounded-md border border-border-strong text-xs font-medium text-primary hover:bg-overlay-hover"
            >
              Download Sample Excel (.xlsx)
            </button>
            <button
              type="button"
              (click)="loadSampleCsv()"
              class="h-9 px-3.5 rounded-md border border-border-strong text-xs font-medium text-accent hover:bg-overlay-hover"
            >
              Load Sample Data
            </button>
          </div>

          <div>
            <label for="csv-raw" class="block text-xs font-medium text-secondary mb-1">CSV Content</label>
            <textarea
              id="csv-raw"
              rows="5"
              [value]="csvText()"
              (input)="parseCsv($any($event.target).value)"
              placeholder="name,company,email,phone,source,estimated_value"
              class="w-full p-3 rounded-md border border-border-strong bg-surface text-xs font-code text-primary"
            ></textarea>
          </div>

          @if (csvHeaderError()) {
            <div class="p-3 rounded-md bg-error-muted text-on-error-muted text-xs border border-error">
              {{ csvHeaderError() }}
            </div>
          }

          @if (csvValidRows().length > 0 || csvInvalidRows().length > 0) {
            <div class="flex-1 overflow-y-auto border border-border rounded-md divide-y divide-border text-xs">
              <div class="px-3 py-2 bg-muted font-semibold flex items-center justify-between">
                <span>Preview: {{ csvValidRows().length }} valid · {{ csvInvalidRows().length }} invalid</span>
              </div>
              @for (row of csvInvalidRows(); track row.rowNumber) {
                <div class="px-3 py-2 bg-error-muted/40 text-error">
                  Row {{ row.rowNumber }} ({{ row.name || 'Unnamed' }}): {{ row.errors.join('; ') }}
                </div>
              }
              @for (row of csvValidRows(); track row.rowNumber) {
                <div class="px-3 py-2 flex items-center justify-between">
                  <span class="font-medium text-primary">{{ row.name }} · {{ row.company }} ({{ row.email }})</span>
                  <span class="font-code text-secondary">{{ formatINR(row.estimated_value) }}</span>
                </div>
              }
            </div>
          }

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" (click)="csvWizardOpen.set(false)" class="h-9 px-4 rounded-md border border-border-strong text-sm text-secondary">
              Cancel
            </button>
            <button
              type="button"
              [disabled]="csvValidRows().length === 0"
              (click)="confirmCsvImport()"
              class="h-9 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium disabled:opacity-50"
            >
              Import {{ csvValidRows().length }} Valid Leads
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class LeadsComponent {
  private readonly fb = inject(FormBuilder);
  readonly pipelineStore = inject(PipelineStore);
  readonly configStore = inject(ConfigStore);
  readonly authStore = inject(AuthStore);

  readonly statuses = LEAD_STATUSES;
  readonly formatINR = formatINR;
  readonly searchQuery = signal('');
  readonly statusFilter = signal<'All' | LeadStatus>('All');
  readonly selectedLeadId = signal<string | null>(null);
  readonly newLeadOpen = signal(false);
  readonly convertingLead = signal<Lead | null>(null);
  readonly csvWizardOpen = signal(false);
  readonly feedbackMessage = signal<string | null>(null);

  readonly csvText = signal('');
  readonly csvHeaderError = signal<string | null>(null);
  readonly csvValidRows = signal<CsvLeadRow[]>([]);
  readonly csvInvalidRows = signal<CsvLeadRow[]>([]);

  readonly filteredLeads = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const status = this.statusFilter();
    return this.pipelineStore.visibleLeads().filter((l) => {
      if (status !== 'All' && l.status !== status) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.company.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q)
      );
    });
  });

  readonly selectedLead = computed(() => {
    const id = this.selectedLeadId();
    return id ? this.pipelineStore.leads().find((l) => l.id === id) ?? null : null;
  });

  readonly newLeadForm = this.fb.nonNullable.group({
    name: ['', Validators.required],
    company: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    phone: [''],
    source: ['Inbound Web'],
    estimated_value: [500000, [Validators.required, Validators.min(0)]],
  });

  readonly interactionForm = this.fb.nonNullable.group({
    type: ['Call' as InteractionType, Validators.required],
    notes: ['', [Validators.required, Validators.minLength(3)]],
  });

  readonly convertForm = this.fb.nonNullable.group({
    title: ['', Validators.required],
    expected_value: [0, [Validators.required, Validators.min(0)]],
    closing_date: ['2026-12-15'],
  });

  selectLead(lead: Lead): void {
    this.selectedLeadId.set(lead.id);
  }

  async assignLead(leadId: string, userId: string): Promise<void> {
    await this.pipelineStore.updateLead(leadId, { assigned_to: userId || null });
    this.feedbackMessage.set('Lead ownership updated.');
  }

  async updateLeadStatus(leadId: string, status: LeadStatus): Promise<void> {
    await this.pipelineStore.updateLead(leadId, { status });
  }

  async updateFollowup(leadId: string, localDt: string): Promise<void> {
    const iso = localDt ? new Date(localDt).toISOString() : null;
    await this.pipelineStore.updateLead(leadId, { next_followup_at: iso });
  }

  toLocalDatetimeInput(iso: string | null): string {
    if (!iso) return '';
    return iso.slice(0, 16);
  }

  async submitInteraction(leadId: string): Promise<void> {
    if (this.interactionForm.invalid) return;
    const { type, notes } = this.interactionForm.getRawValue();
    const ok = await this.pipelineStore.addInteraction(leadId, type, notes);
    if (ok) {
      this.interactionForm.reset({ type: 'Call', notes: '' });
    }
  }

  async submitNewLead(): Promise<void> {
    if (this.newLeadForm.invalid) return;
    const val = this.newLeadForm.getRawValue();
    const created = await this.pipelineStore.createLead({
      name: val.name,
      company: val.company,
      email: val.email,
      phone: val.phone || null,
      source: val.source,
      estimated_value: Number(val.estimated_value),
      assigned_to: this.authStore.role() === 'Sales Representative' ? this.authStore.user()?.id ?? null : null,
      next_followup_at: null,
    });
    if (created) {
      this.newLeadOpen.set(false);
      this.newLeadForm.reset({ name: '', company: '', email: '', phone: '', source: 'Inbound Web', estimated_value: 500000 });
      this.feedbackMessage.set(`Lead "${created.name}" created.`);
    }
  }

  openConvertModal(lead: Lead): void {
    this.convertingLead.set(lead);
    this.convertForm.patchValue({
      title: `${lead.company} — Enterprise Suite`,
      expected_value: lead.estimated_value,
      closing_date: '2026-12-15',
    });
  }

  async submitConvert(): Promise<void> {
    const lead = this.convertingLead();
    if (!lead || this.convertForm.invalid) return;
    const { title, expected_value, closing_date } = this.convertForm.getRawValue();
    const res = await this.pipelineStore.convertLeadToDeal(lead.id, title, Number(expected_value), closing_date || null);
    if (res.ok) {
      this.convertingLead.set(null);
      this.selectedLeadId.set(null);
      this.feedbackMessage.set(`Converted "${lead.company}" into Deal "${title}".`);
    }
  }

  openCsvWizard(): void {
    this.csvWizardOpen.set(true);
    this.csvText.set('');
    this.csvHeaderError.set(null);
    this.csvValidRows.set([]);
    this.csvInvalidRows.set([]);
  }

  loadSampleCsv(): void {
    const sample = [
      'name,company,email,phone,source,estimated_value',
      'Karan Singhania,Kirloskar Oil Engines,karan.s@kirloskar.com,+91 98220 44100,Inbound Web,1850000',
      'Shreya Menon,Titan Precision,shreya.m@titan.co.in,+91 98451 22901,Enterprise Referral,1250000',
      'Siddharth Nair,Blue Star HVAC,siddharth.n@bluestarindia.com,+91 98192 55310,Partner Channel,1640000',
      'Meera Krishnan,Sundram Fasteners,meera.k@sundram.com,+91 98401 77420,Trade Expo Mumbai,980000',
      'Aditya Deshpande,Persistent Systems,aditya.d@persistent.com,+91 98230 66210,LinkedIn Outreach,2200000',
      'Nandini Joshi,Thermax Energy,nandini.j@thermaxglobal.com,+91 98224 11890,Inbound Web,1420000',
    ].join('\n');
    this.parseCsv(sample);
  }

  downloadSampleExcel(): void {
    const rows = [
      {
        name: 'Karan Singhania',
        company: 'Kirloskar Oil Engines',
        email: 'karan.s@kirloskar.com',
        phone: '+91 98220 44100',
        source: 'Inbound Web',
        estimated_value: 1850000,
      },
      {
        name: 'Shreya Menon',
        company: 'Titan Precision',
        email: 'shreya.m@titan.co.in',
        phone: '+91 98451 22901',
        source: 'Enterprise Referral',
        estimated_value: 1250000,
      },
      {
        name: 'Siddharth Nair',
        company: 'Blue Star HVAC',
        email: 'siddharth.n@bluestarindia.com',
        phone: '+91 98192 55310',
        source: 'Partner Channel',
        estimated_value: 1640000,
      },
      {
        name: 'Meera Krishnan',
        company: 'Sundram Fasteners',
        email: 'meera.k@sundram.com',
        phone: '+91 98401 77420',
        source: 'Trade Expo Mumbai',
        estimated_value: 980000,
      },
      {
        name: 'Aditya Deshpande',
        company: 'Persistent Systems',
        email: 'aditya.d@persistent.com',
        phone: '+91 98230 66210',
        source: 'LinkedIn Outreach',
        estimated_value: 2200000,
      },
      {
        name: 'Nandini Joshi',
        company: 'Thermax Energy',
        email: 'nandini.j@thermaxglobal.com',
        phone: '+91 98224 11890',
        source: 'Inbound Web',
        estimated_value: 1420000,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');
    XLSX.writeFile(wb, 'salestrack_leads_sample.xlsx');
  }

  onCsvFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const reader = new FileReader();
    if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
      reader.onload = () => {
        const buf = reader.result as ArrayBuffer;
        const workbook = XLSX.read(buf, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          this.csvHeaderError.set('Uploaded Excel workbook contains no sheets.');
          return;
        }
        const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName]);
        this.parseCsv(csv);
      };
      reader.readAsArrayBuffer(file);
      return;
    }
    reader.onload = () => this.parseCsv(String(reader.result ?? ''));
    reader.readAsText(file);
  }

  parseCsv(text: string): void {
    this.csvText.set(text);
    if (!text.trim()) {
      this.csvHeaderError.set(null);
      this.csvValidRows.set([]);
      this.csvInvalidRows.set([]);
      return;
    }
    const res = parseAndValidateLeadsCsv(text);
    this.csvHeaderError.set(res.headerError);
    this.csvValidRows.set(res.validRows);
    this.csvInvalidRows.set(res.invalidRows);
  }

  async confirmCsvImport(): Promise<void> {
    const rows = this.csvValidRows();
    if (rows.length === 0) return;
    const count = await this.pipelineStore.importLeadsBulk(
      rows.map((r) => ({
        name: r.name,
        company: r.company,
        email: r.email,
        phone: r.phone || null,
        source: r.source,
        estimated_value: r.estimated_value,
      }))
    );
    if (count > 0) {
      this.csvWizardOpen.set(false);
      this.feedbackMessage.set(`Imported ${count} validated leads into the pipeline.`);
    }
  }
}
