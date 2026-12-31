import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../supabase/supabase.service';
import type { Deal, DealStage, InteractionType, Lead } from '../supabase/database.types';
import { isCacheValid } from '../domain/business-rules';
import { AuthStore } from './auth.store';
import { NotificationStore } from './notification.store';

export const DEAL_STAGES: DealStage[] = ['New', 'Contacted', 'Proposal', 'Negotiation', 'Won', 'Lost'];

@Injectable({ providedIn: 'root' })
export class PipelineStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authStore = inject(AuthStore);
  private readonly notificationStore = inject(NotificationStore);

  private readonly _leads = signal<Lead[]>([]);
  private readonly _deals = signal<Deal[]>([]);
  private readonly _lastFetched = signal<number | null>(null);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly leads = this._leads.asReadonly();
  readonly deals = this._deals.asReadonly();
  readonly lastFetched = this._lastFetched.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  // Role-scoped visible leads & deals derived in memory
  readonly visibleLeads = computed(() => {
    const user = this.authStore.user();
    if (!user) return [];
    if (user.role === 'Sales Representative') {
      return this._leads().filter((l) => l.assigned_to === user.id || l.created_by === user.id);
    }
    return this._leads();
  });

  readonly visibleDeals = computed(() => {
    const user = this.authStore.user();
    if (!user) return [];
    if (user.role === 'Sales Representative') {
      return this._deals().filter((d) => d.owner_id === user.id);
    }
    return this._deals();
  });

  readonly unassignedLeadsCount = computed(
    () => this._leads().filter((l) => !l.assigned_to && l.status !== 'Converted' && l.status !== 'Disqualified').length
  );

  // Kanban columns derived in memory — zero extra queries
  readonly dealsByStage = computed<Record<DealStage, Deal[]>>(() => {
    const grouped: Record<DealStage, Deal[]> = {
      New: [],
      Contacted: [],
      Proposal: [],
      Negotiation: [],
      Won: [],
      Lost: [],
    };
    for (const deal of this.visibleDeals()) {
      grouped[deal.stage].push(deal);
    }
    return grouped;
  });

  readonly activePipelineValue = computed(() =>
    this.visibleDeals()
      .filter((d) => d.stage !== 'Won' && d.stage !== 'Lost')
      .reduce((sum, d) => sum + d.expected_value, 0)
  );

  readonly wonRevenueTotal = computed(() =>
    this.visibleDeals()
      .filter((d) => d.stage === 'Won')
      .reduce((sum, d) => sum + (d.final_value ?? d.expected_value), 0)
  );

  readonly winRatePercent = computed(() => {
    const won = this.visibleDeals().filter((d) => d.stage === 'Won').length;
    const lost = this.visibleDeals().filter((d) => d.stage === 'Lost').length;
    const closed = won + lost;
    return closed === 0 ? 0 : Number(((won / closed) * 100).toFixed(1));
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
        const snap = await this.supabase.fetchPipelineSnapshot();
        this._leads.set(snap.leads);
        this._deals.set(snap.deals);
        this._lastFetched.set(Date.now());
      } catch (err) {
        this._error.set(err instanceof Error ? err.message : 'Failed to load pipeline.');
      } finally {
        this._loading.set(false);
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  async createLead(input: {
    name: string;
    company: string;
    email: string;
    phone: string | null;
    source: string;
    estimated_value: number;
    assigned_to: string | null;
    next_followup_at: string | null;
  }): Promise<Lead | null> {
    this._error.set(null);
    try {
      const created = await this.supabase.createLead(input);
      this._leads.update((list) => [created, ...list]);
      return created;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Failed to create lead.');
      return null;
    }
  }

  async importLeadsBulk(
    rows: {
      name: string;
      company: string;
      email: string;
      phone: string | null;
      source: string;
      estimated_value: number;
    }[]
  ): Promise<number> {
    this._error.set(null);
    try {
      const inserted = await this.supabase.bulkInsertLeads(rows);
      this._leads.update((list) => [...inserted, ...list]);
      return inserted.length;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Bulk CSV import failed.');
      return 0;
    }
  }

  async updateLead(
    leadId: string,
    patch: Partial<Pick<Lead, 'status' | 'assigned_to' | 'next_followup_at' | 'estimated_value'>>
  ): Promise<boolean> {
    const snapshot = this._leads();
    // Optimistic delta patch
    this._leads.update((list) => list.map((l) => (l.id === leadId ? { ...l, ...patch } : l)));
    try {
      const updated = await this.supabase.updateLead(leadId, patch);
      this._leads.update((list) => list.map((l) => (l.id === leadId ? updated : l)));
      void this.notificationStore.load(true);
      return true;
    } catch (err) {
      this._leads.set(snapshot);
      this._error.set(err instanceof Error ? err.message : 'Failed to update lead.');
      return false;
    }
  }

  async addInteraction(leadId: string, type: InteractionType, notes: string): Promise<boolean> {
    try {
      const updated = await this.supabase.addLeadInteraction(leadId, type, notes);
      this._leads.update((list) => list.map((l) => (l.id === leadId ? updated : l)));
      return true;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Failed to log interaction.');
      return false;
    }
  }

  async convertLeadToDeal(
    leadId: string,
    dealTitle: string,
    expectedValue: number,
    closingDate: string | null
  ): Promise<{ ok: boolean; deal?: Deal; error?: string }> {
    const leadsSnapshot = this._leads();
    const dealsSnapshot = this._deals();
    // Optimistic lead status update
    this._leads.update((list) => list.map((l) => (l.id === leadId ? { ...l, status: 'Converted' } : l)));
    try {
      const newDeal = await this.supabase.rpcConvertLeadToDeal(leadId, dealTitle, expectedValue, closingDate);
      this._deals.update((list) => [newDeal, ...list]);
      return { ok: true, deal: newDeal };
    } catch (err) {
      this._leads.set(leadsSnapshot);
      this._deals.set(dealsSnapshot);
      const msg = err instanceof Error ? err.message : 'Lead conversion failed.';
      this._error.set(msg);
      return { ok: false, error: msg };
    }
  }

  async moveDealStage(
    dealId: string,
    toStage: DealStage,
    options?: { final_value?: number | null; loss_reason?: string | null; closing_date?: string | null }
  ): Promise<{ ok: boolean; error?: string }> {
    const snapshot = this._deals();
    // Optimistic Kanban card move
    this._deals.update((list) =>
      list.map((d) =>
        d.id === dealId
          ? {
              ...d,
              stage: toStage,
              final_value: toStage === 'Won' ? (options?.final_value ?? d.final_value) : d.final_value,
              loss_reason: toStage === 'Lost' ? (options?.loss_reason ?? d.loss_reason) : null,
              closing_date: options?.closing_date ?? d.closing_date,
            }
          : d
      )
    );
    try {
      const updated = await this.supabase.updateDealStage(dealId, toStage, options);
      this._deals.update((list) => list.map((d) => (d.id === dealId ? updated : d)));
      return { ok: true };
    } catch (err) {
      // Rollback on failure
      this._deals.set(snapshot);
      const msg = err instanceof Error ? err.message : 'Stage update failed.';
      this._error.set(msg);
      return { ok: false, error: msg };
    }
  }

  invalidate(): void {
    this._lastFetched.set(null);
  }
}
