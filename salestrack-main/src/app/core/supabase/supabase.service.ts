import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppNotification,
  ApprovalAction,
  AuditLog,
  BusinessRulesConfig,
  Deal,
  DealCostAnalyticsRow,
  DealStage,
  Department,
  ExpenseCategory,
  ExpenseClaim,
  InteractionType,
  Lead,
  PaymentMode,
  SubmitClaimPayload,
  SystemSetting,
  UserProfile,
  UserRole,
} from './database.types';
import {
  DEFAULT_BUSINESS_RULES,
  computeDealCostAnalytics,
  resolveApprovalOutcome,
  validateDealStageTransition,
  validateExpenseSubmission,
} from '../domain/business-rules';
import { createSeedDatabaseState, type SeedDatabaseState } from './seed-data';

const STORAGE_DB_KEY = 'salestrack_local_db_v1';
const STORAGE_SESSION_KEY = 'salestrack_local_session_v1';
const LOCAL_DEMO_PASSWORD = 'SalesTrack@2026';

declare global {
  interface Window {
    __SALESTRACK_CONFIG__?: {
      supabaseUrl?: string;
      supabaseAnonKey?: string;
    };
  }
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).slice(2, 11) + '-' + Date.now().toString(36);
}

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private readonly platformId = inject(PLATFORM_ID);
  private client: SupabaseClient | null = null;
  private localDb: SeedDatabaseState | null = null;
  private currentUserId: string | null = null;

  readonly isLiveSupabase: boolean;

  constructor() {
    let url = '';
    let key = '';
    if (isPlatformBrowser(this.platformId)) {
      url = window.__SALESTRACK_CONFIG__?.supabaseUrl ?? '';
      key = window.__SALESTRACK_CONFIG__?.supabaseAnonKey ?? '';
    }
    this.isLiveSupabase = Boolean(url && key);
    if (this.isLiveSupabase) {
      this.client = createClient(url, key, {
        auth: { persistSession: true, autoRefreshToken: true },
      });
    } else {
      this.initLocalEngine();
    }
  }

  get rawClient(): SupabaseClient | null {
    return this.client;
  }

  private initLocalEngine(): void {
    if (isPlatformBrowser(this.platformId)) {
      try {
        const savedDb = localStorage.getItem(STORAGE_DB_KEY);
        if (savedDb) {
          this.localDb = JSON.parse(savedDb) as SeedDatabaseState;
        } else {
          this.localDb = createSeedDatabaseState();
          this.persistLocalDb();
        }
        this.currentUserId = localStorage.getItem(STORAGE_SESSION_KEY);
        return;
      } catch {
        // fallback cleanly to in-memory seed
      }
    }
    this.localDb = createSeedDatabaseState();
  }

  private persistLocalDb(): void {
    if (!isPlatformBrowser(this.platformId) || !this.localDb) return;
    try {
      localStorage.setItem(STORAGE_DB_KEY, JSON.stringify(this.localDb));
    } catch {
      // ignore quota errors
    }
  }

  private get db(): SeedDatabaseState {
    if (!this.localDb) {
      this.localDb = createSeedDatabaseState();
    }
    return this.localDb;
  }

  private getActorOrThrow(): UserProfile {
    const user = this.db.users.find((u) => u.id === this.currentUserId);
    if (!user || !user.is_active) {
      throw new Error('Active authenticated session required.');
    }
    return user;
  }

  private getBusinessRules(): BusinessRulesConfig {
    const map = new Map(this.db.settings.map((s) => [s.key, s.value]));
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
      currency: map.get('currency') ?? 'INR',
    };
  }

  private writeAudit(
    userId: string | null,
    action: string,
    entityType: string,
    entityId: string | null,
    oldValues: Record<string, unknown> | null,
    newValues: Record<string, unknown> | null
  ): void {
    this.db.auditLogs.unshift({
      id: generateUuid(),
      user_id: userId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      old_values: oldValues,
      new_values: newValues,
      created_at: new Date().toISOString(),
    });
  }

  private createNotification(
    userId: string,
    title: string,
    message: string,
    entityType: string,
    entityId: string | null
  ): void {
    this.db.notifications.unshift({
      id: generateUuid(),
      user_id: userId,
      title,
      message,
      entity_type: entityType,
      entity_id: entityId,
      is_read: false,
      created_at: new Date().toISOString(),
    });
  }

  // ============================================================================
  // AUTHENTICATION
  // ============================================================================
  async restoreSession(): Promise<UserProfile | null> {
    if (this.client) {
      const { data } = await this.client.auth.getUser();
      if (!data.user) return null;
      const { data: profile } = await this.client
        .from('users_profile')
        .select('*, department:departments(*)')
        .eq('id', data.user.id)
        .maybeSingle();
      if (!profile || !profile.is_active) return null;
      return profile as UserProfile;
    }
    if (!this.currentUserId) return null;
    const found = this.db.users.find((u) => u.id === this.currentUserId && u.is_active);
    return found ? this.hydrateUser(found) : null;
  }

  async signInWithEmail(email: string, password: string): Promise<UserProfile> {
    const cleanEmail = email.trim().toLowerCase();
    if (this.client) {
      const { data, error } = await this.client.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error || !data.user) {
        throw new Error(error?.message ?? 'Invalid Supabase email or password.');
      }
      const { data: profile, error: profErr } = await this.client
        .from('users_profile')
        .select('*, department:departments(*)')
        .eq('id', data.user.id)
        .maybeSingle();
      if (profErr) {
        throw new Error(`Profile query failed: ${profErr.message}`);
      }
      if (!profile) {
        throw new Error(
          `Supabase Auth succeeded, but no row exists in public.users_profile for UID ${data.user.id}.`
        );
      }
      if (!profile.is_active) {
        await this.client.auth.signOut();
        throw new Error('Account is deactivated. Contact your Administrator.');
      }
      return profile as UserProfile;
    }

    const user = this.db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user) throw new Error('No account found for that email address.');
    if (!user.is_active) throw new Error('Account is deactivated. Contact your Administrator.');
    if (password !== LOCAL_DEMO_PASSWORD) throw new Error('Invalid email or password.');

    this.currentUserId = user.id;
    if (isPlatformBrowser(this.platformId)) {
      localStorage.setItem(STORAGE_SESSION_KEY, user.id);
    }
    return this.hydrateUser(user);
  }

  async signInAsDemoUser(userId: string): Promise<UserProfile> {
    const user = this.db.users.find((u) => u.id === userId && u.is_active);
    if (!user) throw new Error('Demo user not found or inactive.');
    this.currentUserId = user.id;
    if (isPlatformBrowser(this.platformId)) {
      localStorage.setItem(STORAGE_SESSION_KEY, user.id);
    }
    return this.hydrateUser(user);
  }

  async signOut(): Promise<void> {
    if (this.client) {
      await this.client.auth.signOut();
      return;
    }
    this.currentUserId = null;
    if (isPlatformBrowser(this.platformId)) {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    }
  }

  async completeFirstLoginPasswordChange(newPassword: string): Promise<UserProfile> {
    if (newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters.');
    }
    if (this.client) {
      const { data: userRes, error: authErr } = await this.client.auth.updateUser({ password: newPassword });
      if (authErr || !userRes.user) throw new Error(authErr?.message ?? 'Password update failed');
      const { data: updated, error: profErr } = await this.client
        .from('users_profile')
        .update({ must_change_password: false })
        .eq('id', userRes.user.id)
        .select('*, department:departments(*)')
        .single();
      if (profErr || !updated) throw new Error(profErr?.message ?? 'Profile update failed');
      return updated as UserProfile;
    }

    const actor = this.getActorOrThrow();
    actor.must_change_password = false;
    actor.updated_at = new Date().toISOString();
    this.writeAudit(actor.id, 'USER_PASSWORD_CHANGED', 'users_profile', actor.id, null, {
      must_change_password: false,
    });
    this.persistLocalDb();
    return this.hydrateUser(actor);
  }

  async sendPasswordReset(email: string): Promise<void> {
    if (this.client) {
      const { error } = await this.client.auth.resetPasswordForEmail(email);
      if (error) throw new Error(error.message);
      return;
    }
    const found = this.db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!found) throw new Error('No registered user matches that email.');
  }

  async sendLoginOtp(email: string): Promise<number> {
    if (!this.client) {
      throw new Error('Email code sign-in requires a live Supabase connection.');
    }
    const { data, error } = await this.client.functions.invoke<{ retry_after_seconds: number }>(
      'send-otp',
      { body: { email: email.trim().toLowerCase() } }
    );
    if (error) throw new Error('Unable to send a sign-in code right now.');
    if (!data || !Number.isInteger(data.retry_after_seconds) || data.retry_after_seconds < 0) {
      throw new Error('The sign-in service returned an invalid response.');
    }
    return data.retry_after_seconds;
  }

  async verifyLoginOtp(email: string, code: string): Promise<UserProfile> {
    if (!this.client) {
      throw new Error('Email code sign-in requires a live Supabase connection.');
    }
    const { data, error } = await this.client.functions.invoke<{
      session?: { access_token?: unknown; refresh_token?: unknown };
    }>('verify-otp', {
      body: { email: email.trim().toLowerCase(), code },
    });
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const messages: Record<number, string> = {
          400: 'Incorrect or invalid sign-in code.',
          409: 'This sign-in code has already been used. Request a new code.',
          410: 'Sign-in code expired. Request a new code.',
          429: 'Too many attempts. Request a new code.',
        };
        throw new Error(messages[error.context?.status] ?? 'Unable to verify the sign-in code.');
      }
      throw new Error('Unable to verify the sign-in code.');
    }

    const session = data?.session;
    if (
      !session ||
      typeof session.access_token !== 'string' ||
      typeof session.refresh_token !== 'string'
    ) {
      throw new Error('The sign-in service did not return a valid session.');
    }
    const { data: sessionData, error: sessionError } = await this.client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (sessionError || !sessionData.user) {
      throw new Error(sessionError?.message ?? 'Unable to establish the Supabase session.');
    }

    const { data: profile, error: profileError } = await this.client
      .from('users_profile')
      .select('*, department:departments(*)')
      .eq('id', sessionData.user.id)
      .maybeSingle();
    if (profileError || !profile) {
      await this.client.auth.signOut();
      throw new Error(profileError?.message ?? 'No user profile is associated with this account.');
    }
    if (!profile.is_active) {
      await this.client.auth.signOut();
      throw new Error('Account is deactivated. Contact your Administrator.');
    }
    return profile as UserProfile;
  }

  resetDemoSandbox(): void {
    this.localDb = createSeedDatabaseState();
    this.persistLocalDb();
  }

  // ============================================================================
  // SINGLE-PAYLOAD JOINS & CONFIG FETCHERS (Called by Signal Stores Only)
  // ============================================================================
  private hydrateUser(u: UserProfile): UserProfile {
    const dept = this.db.departments.find((d) => d.id === u.department_id) ?? null;
    return { ...u, department: dept };
  }

  async fetchUsersAndDepartments(): Promise<{
    departments: Department[];
    users: UserProfile[];
    settings: SystemSetting[];
    categories: ExpenseCategory[];
  }> {
    if (this.client) {
      const [deptRes, usersRes, settingsRes, catRes] = await Promise.all([
        this.client.from('departments').select('*').order('name'),
        this.client.from('users_profile').select('*, department:departments(*)').order('full_name'),
        this.client.from('system_settings').select('*').order('key'),
        this.client.from('expense_categories').select('*').order('name'),
      ]);
      if (deptRes.error) throw deptRes.error;
      if (usersRes.error) throw usersRes.error;
      if (settingsRes.error) throw settingsRes.error;
      if (catRes.error) throw catRes.error;
      return {
        departments: (deptRes.data ?? []) as Department[],
        users: (usersRes.data ?? []) as UserProfile[],
        settings: (settingsRes.data ?? []) as SystemSetting[],
        categories: (catRes.data ?? []) as ExpenseCategory[],
      };
    }

    return {
      departments: [...this.db.departments],
      users: this.db.users.map((u) => this.hydrateUser(u)),
      settings: [...this.db.settings],
      categories: [...this.db.categories],
    };
  }

  async fetchPipelineSnapshot(): Promise<{ leads: Lead[]; deals: Deal[] }> {
    if (this.client) {
      const [leadsRes, dealsRes] = await Promise.all([
        this.client
          .from('leads')
          .select('*, assignee:users_profile!leads_assigned_to_fkey(id, full_name, email), lead_interactions(*)')
          .order('created_at', { ascending: false }),
        this.client
          .from('deals')
          .select('*, owner:users_profile!deals_owner_id_fkey(id, full_name, email, department_id, department:departments(*)), deal_stage_history(*)')
          .order('updated_at', { ascending: false }),
      ]);
      if (leadsRes.error) throw leadsRes.error;
      if (dealsRes.error) throw dealsRes.error;
      return {
        leads: (leadsRes.data ?? []) as Lead[],
        deals: (dealsRes.data ?? []) as Deal[],
      };
    }

    const userMap = new Map(this.db.users.map((u) => [u.id, this.hydrateUser(u)]));
    const leads: Lead[] = this.db.leads.map((l) => {
      const assignee = l.assigned_to ? userMap.get(l.assigned_to) : undefined;
      return {
        ...l,
        assignee: assignee ? { id: assignee.id, full_name: assignee.full_name, email: assignee.email } : null,
        lead_interactions: (l.lead_interactions ?? []).map((li) => {
          const author = userMap.get(li.created_by);
          return {
            ...li,
            author: author ? { id: author.id, full_name: author.full_name, role: author.role } : null,
          };
        }),
      };
    });

    const deals: Deal[] = this.db.deals.map((d) => {
      const owner = userMap.get(d.owner_id);
      return {
        ...d,
        owner: owner
          ? {
              id: owner.id,
              full_name: owner.full_name,
              email: owner.email,
              department_id: owner.department_id,
              department: owner.department ?? null,
            }
          : undefined,
        deal_stage_history: this.db.dealStageHistory.filter((h) => h.deal_id === d.id),
      };
    });

    return { leads, deals };
  }

  async fetchExpenseSnapshot(): Promise<ExpenseClaim[]> {
    if (this.client) {
      const { data, error } = await this.client
        .from('expense_claims')
        .select(
          '*, employee:users_profile!expense_claims_employee_id_fkey(id, full_name, email, department_id, manager_id, senior_approver_id, department:departments(*)), deals(id, title, final_value, expected_value, stage), leads(id, name, company), expense_items(*, category:expense_categories(id, name)), approvals(*, approver:users_profile!approvals_approver_id_fkey(id, full_name, role)), payments(*)'
        )
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as ExpenseClaim[];
    }

    const userMap = new Map(this.db.users.map((u) => [u.id, this.hydrateUser(u)]));
    const catMap = new Map(this.db.categories.map((c) => [c.id, c]));
    const dealMap = new Map(this.db.deals.map((d) => [d.id, d]));
    const leadMap = new Map(this.db.leads.map((l) => [l.id, l]));

    return this.db.claims.map((c) => {
      const emp = userMap.get(c.employee_id);
      const deal = c.deal_id ? dealMap.get(c.deal_id) : undefined;
      const lead = c.lead_id ? leadMap.get(c.lead_id) : undefined;
      return {
        ...c,
        employee: emp
          ? {
              id: emp.id,
              full_name: emp.full_name,
              email: emp.email,
              department_id: emp.department_id,
              manager_id: emp.manager_id,
              senior_approver_id: emp.senior_approver_id,
              department: emp.department ?? null,
            }
          : undefined,
        deals: deal
          ? {
              id: deal.id,
              title: deal.title,
              final_value: deal.final_value,
              expected_value: deal.expected_value,
              stage: deal.stage,
            }
          : null,
        leads: lead ? { id: lead.id, name: lead.name, company: lead.company } : null,
        expense_items: (c.expense_items ?? []).map((item) => {
          const cat = catMap.get(item.category_id);
          return { ...item, category: cat ? { id: cat.id, name: cat.name } : null };
        }),
        approvals: (c.approvals ?? []).map((a) => {
          const apr = userMap.get(a.approver_id);
          return {
            ...a,
            approver: apr ? { id: apr.id, full_name: apr.full_name, role: apr.role } : null,
          };
        }),
      };
    });
  }

  async fetchDealCostAnalyticsView(): Promise<DealCostAnalyticsRow[]> {
    if (this.client) {
      const { data, error } = await this.client.from('deal_cost_analytics_view').select('*');
      if (error) throw error;
      return (data ?? []) as DealCostAnalyticsRow[];
    }
    return computeDealCostAnalytics(this.db.deals, this.db.claims, this.db.users, this.db.departments);
  }

  async fetchNotifications(userId: string): Promise<AppNotification[]> {
    if (this.client) {
      const { data, error } = await this.client
        .from('notifications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as AppNotification[];
    }
    return this.db.notifications.filter((n) => n.user_id === userId);
  }

  async fetchAuditLogs(): Promise<AuditLog[]> {
    if (this.client) {
      const { data, error } = await this.client
        .from('audit_logs')
        .select('*, actor:users_profile!audit_logs_user_id_fkey(id, full_name, email, role)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as AuditLog[];
    }
    const userMap = new Map(this.db.users.map((u) => [u.id, u]));
    return this.db.auditLogs.map((a) => {
      const actor = a.user_id ? userMap.get(a.user_id) : undefined;
      return {
        ...a,
        actor: actor ? { id: actor.id, full_name: actor.full_name, email: actor.email, role: actor.role } : null,
      };
    });
  }

  // ============================================================================
  // LEADS & DEALS MUTATIONS / RPCs
  // ============================================================================
  async createLead(input: {
    name: string;
    company: string;
    email: string;
    phone: string | null;
    source: string;
    estimated_value: number;
    assigned_to: string | null;
    next_followup_at: string | null;
  }): Promise<Lead> {
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const { data, error } = await this.client
        .from('leads')
        .insert({ ...input, created_by: auth.user?.id })
        .select('*, assignee:users_profile!leads_assigned_to_fkey(id, full_name, email), lead_interactions(*)')
        .single();
      if (error) throw error;
      return data as Lead;
    }

    const actor = this.getActorOrThrow();
    const now = new Date().toISOString();
    const lead: Lead = {
      id: generateUuid(),
      name: input.name.trim(),
      company: input.company.trim(),
      email: input.email.trim(),
      phone: input.phone,
      source: input.source || 'Inbound',
      estimated_value: Number(input.estimated_value) || 0,
      status: 'New',
      assigned_to: input.assigned_to ?? (actor.role === 'Sales Representative' ? actor.id : null),
      created_by: actor.id,
      next_followup_at: input.next_followup_at,
      created_at: now,
      updated_at: now,
      lead_interactions: [],
    };
    this.db.leads.unshift(lead);
    this.writeAudit(actor.id, 'LEAD_CREATED', 'lead', lead.id, null, { name: lead.name, company: lead.company });
    this.persistLocalDb();
    return (await this.fetchPipelineSnapshot()).leads.find((l) => l.id === lead.id)!;
  }

  async bulkInsertLeads(
    rows: {
      name: string;
      company: string;
      email: string;
      phone: string | null;
      source: string;
      estimated_value: number;
    }[]
  ): Promise<Lead[]> {
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const payload = rows.map((r) => ({ ...r, status: 'New', created_by: auth.user?.id }));
      const { data, error } = await this.client
        .from('leads')
        .insert(payload)
        .select('*, assignee:users_profile!leads_assigned_to_fkey(id, full_name, email), lead_interactions(*)');
      if (error) throw error;
      return (data ?? []) as Lead[];
    }

    const actor = this.getActorOrThrow();
    const now = new Date().toISOString();
    const createdIds: string[] = [];
    for (const row of rows) {
      const id = generateUuid();
      createdIds.push(id);
      this.db.leads.unshift({
        id,
        name: row.name,
        company: row.company,
        email: row.email,
        phone: row.phone,
        source: row.source,
        estimated_value: row.estimated_value,
        status: 'New',
        assigned_to: actor.role === 'Sales Representative' ? actor.id : null,
        created_by: actor.id,
        next_followup_at: null,
        created_at: now,
        updated_at: now,
        lead_interactions: [],
      });
    }
    this.writeAudit(actor.id, 'LEADS_BULK_CSV_IMPORT', 'lead', null, null, { count: rows.length });
    this.persistLocalDb();
    const snap = await this.fetchPipelineSnapshot();
    return snap.leads.filter((l) => createdIds.includes(l.id));
  }

  async updateLead(
    leadId: string,
    patch: Partial<Pick<Lead, 'status' | 'assigned_to' | 'next_followup_at' | 'estimated_value'>>
  ): Promise<Lead> {
    if (this.client) {
      const { data, error } = await this.client
        .from('leads')
        .update(patch)
        .eq('id', leadId)
        .select('*, assignee:users_profile!leads_assigned_to_fkey(id, full_name, email), lead_interactions(*)')
        .single();
      if (error) throw error;
      return data as Lead;
    }

    const actor = this.getActorOrThrow();
    const lead = this.db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found');
    const oldSnap = { status: lead.status, assigned_to: lead.assigned_to };
    Object.assign(lead, patch, { updated_at: new Date().toISOString() });
    this.writeAudit(actor.id, 'LEAD_UPDATED', 'lead', leadId, oldSnap, patch as Record<string, unknown>);
    if (patch.assigned_to && patch.assigned_to !== oldSnap.assigned_to) {
      this.createNotification(
        patch.assigned_to,
        'Lead Assigned',
        `${lead.name} (${lead.company}) was assigned to you by ${actor.full_name}.`,
        'lead',
        leadId
      );
    }
    this.persistLocalDb();
    return (await this.fetchPipelineSnapshot()).leads.find((l) => l.id === leadId)!;
  }

  async addLeadInteraction(leadId: string, type: InteractionType, notes: string): Promise<Lead> {
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const { error } = await this.client.from('lead_interactions').insert({
        lead_id: leadId,
        type,
        notes,
        created_by: auth.user?.id,
      });
      if (error) throw error;
      const snap = await this.fetchPipelineSnapshot();
      return snap.leads.find((l) => l.id === leadId)!;
    }

    const actor = this.getActorOrThrow();
    const lead = this.db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found');
    const now = new Date().toISOString();
    lead.lead_interactions = [
      {
        id: generateUuid(),
        lead_id: leadId,
        type,
        notes: notes.trim(),
        interaction_date: now,
        created_by: actor.id,
        created_at: now,
      },
      ...(lead.lead_interactions ?? []),
    ];
    if (lead.status === 'New') {
      lead.status = 'Contacted';
    }
    lead.updated_at = now;
    this.persistLocalDb();
    return (await this.fetchPipelineSnapshot()).leads.find((l) => l.id === leadId)!;
  }

  async rpcConvertLeadToDeal(
    leadId: string,
    dealTitle: string,
    expectedValue: number,
    closingDate: string | null
  ): Promise<Deal> {
    if (this.client) {
      const { data, error } = await this.client.rpc('rpc_convert_lead_to_deal', {
        p_lead_id: leadId,
        p_deal_title: dealTitle,
        p_expected_value: expectedValue,
        p_closing_date: closingDate,
      });
      if (error) throw error;
      const snap = await this.fetchPipelineSnapshot();
      return snap.deals.find((d) => d.id === (data as Deal).id) ?? (data as Deal);
    }

    const actor = this.getActorOrThrow();
    const lead = this.db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found.');
    if (lead.status === 'Converted') throw new Error('Lead has already been converted to a deal.');

    const oldStatus = lead.status;
    lead.status = 'Converted';
    lead.updated_at = new Date().toISOString();

    const now = new Date().toISOString();
    const deal: Deal = {
      id: generateUuid(),
      lead_id: leadId,
      title: dealTitle.trim(),
      stage: 'New',
      expected_value: Number(expectedValue) || lead.estimated_value,
      final_value: null,
      loss_reason: null,
      closing_date: closingDate,
      owner_id: lead.assigned_to ?? actor.id,
      created_at: now,
      updated_at: now,
    };
    this.db.deals.unshift(deal);
    this.db.dealStageHistory.push({
      id: generateUuid(),
      deal_id: deal.id,
      from_stage: null,
      to_stage: 'New',
      changed_by: actor.id,
      changed_at: now,
    });
    this.writeAudit(
      actor.id,
      'LEAD_CONVERTED_TO_DEAL',
      'deal',
      deal.id,
      { lead_id: leadId, old_lead_status: oldStatus },
      { title: deal.title, expected_value: deal.expected_value }
    );
    this.persistLocalDb();
    return (await this.fetchPipelineSnapshot()).deals.find((d) => d.id === deal.id)!;
  }

  async updateDealStage(
    dealId: string,
    toStage: DealStage,
    options?: { final_value?: number | null; loss_reason?: string | null; closing_date?: string | null }
  ): Promise<Deal> {
    const check = validateDealStageTransition(toStage, options?.final_value, options?.loss_reason);
    if (!check.valid) throw new Error(check.error);

    if (this.client) {
      const { data: existing } = await this.client.from('deals').select('stage').eq('id', dealId).single();
      const { data: auth } = await this.client.auth.getUser();
      const { error } = await this.client
        .from('deals')
        .update({
          stage: toStage,
          final_value: toStage === 'Won' ? options?.final_value : null,
          loss_reason: toStage === 'Lost' ? options?.loss_reason : null,
          closing_date: options?.closing_date ?? null,
        })
        .eq('id', dealId);
      if (error) throw error;
      await this.client.from('deal_stage_history').insert({
        deal_id: dealId,
        from_stage: existing?.stage ?? null,
        to_stage: toStage,
        changed_by: auth.user?.id,
      });
      const snap = await this.fetchPipelineSnapshot();
      return snap.deals.find((d) => d.id === dealId)!;
    }

    const actor = this.getActorOrThrow();
    const deal = this.db.deals.find((d) => d.id === dealId);
    if (!deal) throw new Error('Deal not found.');

    const fromStage = deal.stage;
    deal.stage = toStage;
    if (toStage === 'Won') {
      deal.final_value = Number(options?.final_value);
      deal.loss_reason = null;
      if (options?.closing_date) deal.closing_date = options.closing_date;
    } else if (toStage === 'Lost') {
      deal.loss_reason = options?.loss_reason?.trim() ?? null;
      deal.final_value = null;
      if (options?.closing_date) deal.closing_date = options.closing_date;
    } else {
      deal.loss_reason = null;
    }
    const now = new Date().toISOString();
    deal.updated_at = now;
    this.db.dealStageHistory.push({
      id: generateUuid(),
      deal_id: deal.id,
      from_stage: fromStage,
      to_stage: toStage,
      changed_by: actor.id,
      changed_at: now,
    });
    this.writeAudit(
      actor.id,
      `DEAL_STAGE_${toStage.toUpperCase()}`,
      'deal',
      deal.id,
      { stage: fromStage },
      { stage: toStage, final_value: deal.final_value, loss_reason: deal.loss_reason }
    );
    this.persistLocalDb();
    return (await this.fetchPipelineSnapshot()).deals.find((d) => d.id === deal.id)!;
  }

  // ============================================================================
  // EXPENSE CLAIMS, RECEIPT STORAGE, APPROVALS & FINANCE PAYMENTS
  // ============================================================================
  async uploadReceiptFile(file: File, userId: string): Promise<{ path: string; name: string }> {
    const allowed = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      throw new Error('Only JPG, PNG, or PDF receipt files are permitted.');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('Receipt file size must not exceed 10 MB.');
    }

    if (this.client) {
      const filePath = `${userId}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error } = await this.client.storage.from('expense-receipts').upload(filePath, file, { upsert: false });
      if (error) throw error;
      return { path: filePath, name: file.name };
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read receipt file.'));
      reader.readAsDataURL(file);
    });
    return { path: dataUrl, name: file.name };
  }

  async getSignedReceiptUrl(receiptPath: string): Promise<string> {
    if (!this.client || receiptPath.startsWith('data:')) {
      return receiptPath;
    }
    const { data, error } = await this.client.storage.from('expense-receipts').createSignedUrl(receiptPath, 300);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Could not generate signed URL.');
    return data.signedUrl;
  }

  async rpcSubmitExpenseClaim(payload: SubmitClaimPayload): Promise<ExpenseClaim> {
    if (this.client) {
      const { data, error } = await this.client.rpc('rpc_submit_expense_claim', {
        p_title: payload.title,
        p_lead_id: payload.lead_id,
        p_deal_id: payload.deal_id,
        p_receipt_url: payload.receipt_url,
        p_items: payload.items,
        p_parent_claim_id: payload.parent_claim_id ?? null,
      });
      if (error) throw error;
      const snap = await this.fetchExpenseSnapshot();
      return snap.find((c) => c.id === (data as ExpenseClaim).id)!;
    }

    const actor = this.getActorOrThrow();
    const rules = this.getBusinessRules();
    const validation = validateExpenseSubmission(payload, actor.id, this.db.categories, this.db.claims, rules);
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }

    let version = 1;
    if (payload.parent_claim_id) {
      const parent = this.db.claims.find(
        (c) => c.id === payload.parent_claim_id && c.employee_id === actor.id && c.status === 'Rejected'
      );
      if (!parent) throw new Error('Only your own Rejected claims can be resubmitted as a new version.');
      version = parent.version + 1;
    }

    const now = new Date().toISOString();
    const claimId = generateUuid();
    const nextNum = 1001 + this.db.claims.length;
    const newClaim: ExpenseClaim = {
      id: claimId,
      claim_number: `CLM-2026-${nextNum}`,
      employee_id: actor.id,
      lead_id: payload.lead_id,
      deal_id: payload.deal_id,
      title: payload.title.trim(),
      total_amount: validation.totalAmount,
      primary_category_id: validation.primaryCategoryId,
      primary_expense_date: validation.primaryExpenseDate,
      status: 'Submitted',
      receipt_url: payload.receipt_url,
      receipt_name: payload.receipt_name ?? 'uploaded_receipt',
      version,
      parent_claim_id: payload.parent_claim_id ?? null,
      submitted_at: now,
      created_at: now,
      updated_at: now,
      expense_items: payload.items.map((it) => ({
        id: generateUuid(),
        claim_id: claimId,
        category_id: it.category_id,
        expense_date: it.expense_date,
        amount: Number(it.amount),
        description: it.description.trim(),
      })),
      approvals: [],
      payments: null,
    };

    this.db.claims.unshift(newClaim);
    if (actor.manager_id) {
      this.createNotification(
        actor.manager_id,
        'New Expense Claim Submitted',
        `${actor.full_name} submitted ${newClaim.claim_number} (₹${newClaim.total_amount.toLocaleString('en-IN')}) for Level 1 approval.`,
        'expense_claim',
        newClaim.id
      );
    }
    this.writeAudit(actor.id, 'EXPENSE_CLAIM_SUBMITTED', 'expense_claim', newClaim.id, null, {
      claim_number: newClaim.claim_number,
      total_amount: newClaim.total_amount,
      version: newClaim.version,
    });
    this.persistLocalDb();
    return (await this.fetchExpenseSnapshot()).find((c) => c.id === claimId)!;
  }

  async withdrawClaim(claimId: string): Promise<ExpenseClaim> {
    if (this.client) {
      const { error } = await this.client.from('expense_claims').update({ status: 'Withdrawn' }).eq('id', claimId);
      if (error) throw error;
      const snap = await this.fetchExpenseSnapshot();
      return snap.find((c) => c.id === claimId)!;
    }

    const actor = this.getActorOrThrow();
    const claim = this.db.claims.find((c) => c.id === claimId);
    if (!claim) throw new Error('Claim not found.');
    if (claim.employee_id !== actor.id) throw new Error('You can only withdraw your own claims.');
    if ((claim.approvals ?? []).length > 0 || (claim.status !== 'Submitted' && claim.status !== 'Draft')) {
      throw new Error('Claims can only be withdrawn before the first approval action.');
    }
    const prev = claim.status;
    claim.status = 'Withdrawn';
    claim.updated_at = new Date().toISOString();
    this.writeAudit(actor.id, 'EXPENSE_CLAIM_WITHDRAWN', 'expense_claim', claim.id, { status: prev }, { status: 'Withdrawn' });
    this.persistLocalDb();
    return (await this.fetchExpenseSnapshot()).find((c) => c.id === claimId)!;
  }

  async rpcProcessApproval(claimId: string, action: ApprovalAction, comment: string | null): Promise<ExpenseClaim> {
    if (this.client) {
      const { error } = await this.client.rpc('rpc_process_approval', {
        p_claim_id: claimId,
        p_action: action,
        p_comment: comment,
      });
      if (error) throw error;
      const snap = await this.fetchExpenseSnapshot();
      return snap.find((c) => c.id === claimId)!;
    }

    const actor = this.getActorOrThrow();
    const claim = this.db.claims.find((c) => c.id === claimId);
    if (!claim) throw new Error('Expense claim not found.');

    const rules = this.getBusinessRules();
    const outcome = resolveApprovalOutcome(claim, actor, action, comment, rules.manager_approval_limit);
    if (!outcome.allowed || !outcome.level || !outcome.nextStatus) {
      throw new Error(outcome.error ?? 'Approval action rejected.');
    }

    const prevStatus = claim.status;
    claim.status = outcome.nextStatus;
    claim.updated_at = new Date().toISOString();
    claim.approvals = [
      ...(claim.approvals ?? []),
      {
        id: generateUuid(),
        claim_id: claim.id,
        approver_id: actor.id,
        level: outcome.level,
        action,
        comment: comment?.trim() || null,
        acted_at: new Date().toISOString(),
      },
    ];

    this.createNotification(
      claim.employee_id,
      `Claim ${claim.claim_number}: ${outcome.nextStatus}`,
      `${actor.full_name} (${actor.role}) marked ${claim.claim_number} as ${outcome.nextStatus}.`,
      'expense_claim',
      claim.id
    );

    const emp = this.db.users.find((u) => u.id === claim.employee_id);
    if (outcome.nextStatus === 'Pending Level 2' && emp?.senior_approver_id) {
      this.createNotification(
        emp.senior_approver_id,
        'Level 2 Approval Required',
        `Claim ${claim.claim_number} (₹${claim.total_amount.toLocaleString('en-IN')}) exceeds manager limit and awaits Senior Approval.`,
        'expense_claim',
        claim.id
      );
    }

    this.writeAudit(
      actor.id,
      `CLAIM_APPROVAL_${action.toUpperCase().replace(/\s+/g, '_')}`,
      'expense_claim',
      claim.id,
      { status: prevStatus },
      { status: outcome.nextStatus, level: outcome.level, comment }
    );
    this.persistLocalDb();
    return (await this.fetchExpenseSnapshot()).find((c) => c.id === claimId)!;
  }

  async markClaimPaid(
    claimId: string,
    payload: { payment_date: string; payment_mode: PaymentMode; reference_number: string }
  ): Promise<ExpenseClaim> {
    if (!payload.payment_date || !payload.reference_number.trim()) {
      throw new Error('Payment date and reference number are required.');
    }
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const { error: payErr } = await this.client.from('payments').upsert({
        claim_id: claimId,
        paid_by: auth.user?.id,
        payment_date: payload.payment_date,
        payment_mode: payload.payment_mode,
        reference_number: payload.reference_number.trim(),
        hold_reason: null,
      });
      if (payErr) throw payErr;
      const { error: updErr } = await this.client.from('expense_claims').update({ status: 'Paid' }).eq('id', claimId);
      if (updErr) throw updErr;
      const snap = await this.fetchExpenseSnapshot();
      return snap.find((c) => c.id === claimId)!;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Finance Executive' && actor.role !== 'Admin') {
      throw new Error('Only Finance Executives can disburse payments.');
    }
    const claim = this.db.claims.find((c) => c.id === claimId);
    if (!claim) throw new Error('Claim not found.');
    if (claim.status !== 'Approved' && claim.status !== 'On Hold') {
      throw new Error('Only Approved or On Hold claims can be marked Paid.');
    }

    const prevStatus = claim.status;
    claim.status = 'Paid';
    claim.updated_at = new Date().toISOString();
    claim.payments = {
      id: claim.payments?.id ?? generateUuid(),
      claim_id: claim.id,
      paid_by: actor.id,
      payment_date: payload.payment_date,
      payment_mode: payload.payment_mode,
      reference_number: payload.reference_number.trim(),
      hold_reason: null,
      updated_at: new Date().toISOString(),
    };
    this.createNotification(
      claim.employee_id,
      `Reimbursement Paid: ${claim.claim_number}`,
      `₹${claim.total_amount.toLocaleString('en-IN')} paid via ${payload.payment_mode} (Ref: ${payload.reference_number}).`,
      'expense_claim',
      claim.id
    );
    this.writeAudit(
      actor.id,
      'CLAIM_MARKED_PAID',
      'expense_claim',
      claim.id,
      { status: prevStatus },
      { status: 'Paid', ...payload }
    );
    this.persistLocalDb();
    return (await this.fetchExpenseSnapshot()).find((c) => c.id === claimId)!;
  }

  async putClaimOnHold(claimId: string, holdReason: string): Promise<ExpenseClaim> {
    if (!holdReason || !holdReason.trim()) {
      throw new Error('A mandatory hold reason is required.');
    }
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const { error: payErr } = await this.client.from('payments').upsert({
        claim_id: claimId,
        paid_by: auth.user?.id,
        hold_reason: holdReason.trim(),
      });
      if (payErr) throw payErr;
      const { error: updErr } = await this.client.from('expense_claims').update({ status: 'On Hold' }).eq('id', claimId);
      if (updErr) throw updErr;
      const snap = await this.fetchExpenseSnapshot();
      return snap.find((c) => c.id === claimId)!;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Finance Executive' && actor.role !== 'Admin') {
      throw new Error('Only Finance Executives can place claims On Hold.');
    }
    const claim = this.db.claims.find((c) => c.id === claimId);
    if (!claim) throw new Error('Claim not found.');

    const prevStatus = claim.status;
    claim.status = 'On Hold';
    claim.updated_at = new Date().toISOString();
    claim.payments = {
      id: claim.payments?.id ?? generateUuid(),
      claim_id: claim.id,
      paid_by: actor.id,
      payment_date: null,
      payment_mode: null,
      reference_number: null,
      hold_reason: holdReason.trim(),
      updated_at: new Date().toISOString(),
    };
    this.createNotification(
      claim.employee_id,
      `Claim Placed On Hold: ${claim.claim_number}`,
      `Finance placed ${claim.claim_number} On Hold: ${holdReason.trim()}`,
      'expense_claim',
      claim.id
    );
    this.writeAudit(
      actor.id,
      'CLAIM_PUT_ON_HOLD',
      'expense_claim',
      claim.id,
      { status: prevStatus },
      { status: 'On Hold', hold_reason: holdReason.trim() }
    );
    this.persistLocalDb();
    return (await this.fetchExpenseSnapshot()).find((c) => c.id === claimId)!;
  }

  // ============================================================================
  // NOTIFICATIONS & ADMIN OPERATIONS
  // ============================================================================
  async markNotificationRead(notificationId: string): Promise<void> {
    if (this.client) {
      await this.client.from('notifications').update({ is_read: true }).eq('id', notificationId);
      return;
    }
    const n = this.db.notifications.find((item) => item.id === notificationId);
    if (n) n.is_read = true;
    this.persistLocalDb();
  }

  async markAllNotificationsRead(userId: string): Promise<void> {
    if (this.client) {
      await this.client.from('notifications').update({ is_read: true }).eq('user_id', userId);
      return;
    }
    for (const n of this.db.notifications) {
      if (n.user_id === userId) n.is_read = true;
    }
    this.persistLocalDb();
  }

  async adminCreateUser(payload: {
    full_name: string;
    email: string;
    temporary_password: string;
    role: UserRole;
    department_id: string | null;
    manager_id: string | null;
    senior_approver_id: string | null;
  }): Promise<UserProfile> {
    if (this.client) {
      const { data, error } = await this.client.functions.invoke('admin-create-user', { body: payload });
      if (error) throw error;
      return (data as { user: UserProfile }).user;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Admin') throw new Error('Only Administrators can provision new users.');
    const normalizedEmail = payload.email.trim().toLowerCase();
    if (this.db.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('A user with this email already exists.');
    }

    const now = new Date().toISOString();
    const newUser: UserProfile = {
      id: generateUuid(),
      full_name: payload.full_name.trim(),
      email: normalizedEmail,
      role: payload.role,
      department_id: payload.department_id,
      manager_id: payload.manager_id,
      senior_approver_id: payload.senior_approver_id,
      is_active: true,
      must_change_password: true,
      created_at: now,
      updated_at: now,
    };
    this.db.users.push(newUser);
    this.writeAudit(actor.id, 'ADMIN_CREATE_USER', 'users_profile', newUser.id, null, {
      email: newUser.email,
      role: newUser.role,
      must_change_password: true,
    });
    this.persistLocalDb();
    return this.hydrateUser(newUser);
  }

  async adminUpdateUser(
    userId: string,
    patch: Partial<Pick<UserProfile, 'role' | 'department_id' | 'manager_id' | 'senior_approver_id' | 'is_active'>>
  ): Promise<UserProfile> {
    if (this.client) {
      const { data, error } = await this.client
        .from('users_profile')
        .update(patch)
        .eq('id', userId)
        .select('*, department:departments(*)')
        .single();
      if (error) throw error;
      return data as UserProfile;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Admin') throw new Error('Only Administrators can modify user accounts.');
    const target = this.db.users.find((u) => u.id === userId);
    if (!target) throw new Error('User not found.');
    const oldSnap = { role: target.role, is_active: target.is_active, department_id: target.department_id };
    Object.assign(target, patch, { updated_at: new Date().toISOString() });
    this.writeAudit(actor.id, 'ADMIN_UPDATE_USER', 'users_profile', target.id, oldSnap, patch as Record<string, unknown>);
    this.persistLocalDb();
    return this.hydrateUser(target);
  }

  async adminUpdateSystemSetting(key: string, value: string): Promise<SystemSetting> {
    if (this.client) {
      const { data: auth } = await this.client.auth.getUser();
      const { data, error } = await this.client
        .from('system_settings')
        .update({ value, updated_by: auth.user?.id, updated_at: new Date().toISOString() })
        .eq('key', key)
        .select('*')
        .single();
      if (error) throw error;
      return data as SystemSetting;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Admin') throw new Error('Only Administrators can edit system settings.');
    const setting = this.db.settings.find((s) => s.key === key);
    if (!setting) throw new Error('Setting key not found.');
    const oldVal = setting.value;
    setting.value = value;
    setting.updated_by = actor.id;
    setting.updated_at = new Date().toISOString();
    this.writeAudit(actor.id, 'SETTING_UPDATED', 'system_settings', null, { key, value: oldVal }, { key, value });
    this.persistLocalDb();
    return { ...setting };
  }

  async adminUpsertCategory(input: {
    id?: string;
    name: string;
    max_limit_per_claim: number;
    is_active: boolean;
  }): Promise<ExpenseCategory> {
    if (this.client) {
      if (input.id) {
        const { data, error } = await this.client
          .from('expense_categories')
          .update({ name: input.name, max_limit_per_claim: input.max_limit_per_claim, is_active: input.is_active })
          .eq('id', input.id)
          .select('*')
          .single();
        if (error) throw error;
        return data as ExpenseCategory;
      }
      const { data, error } = await this.client
        .from('expense_categories')
        .insert({ name: input.name, max_limit_per_claim: input.max_limit_per_claim, is_active: input.is_active })
        .select('*')
        .single();
      if (error) throw error;
      return data as ExpenseCategory;
    }

    const actor = this.getActorOrThrow();
    if (actor.role !== 'Admin') throw new Error('Only Administrators can manage expense categories.');
    if (input.id) {
      const existing = this.db.categories.find((c) => c.id === input.id);
      if (!existing) throw new Error('Category not found.');
      const oldSnap = { name: existing.name, max_limit_per_claim: existing.max_limit_per_claim, is_active: existing.is_active };
      existing.name = input.name.trim();
      existing.max_limit_per_claim = Number(input.max_limit_per_claim);
      existing.is_active = input.is_active;
      this.writeAudit(actor.id, 'CATEGORY_UPDATED', 'expense_categories', existing.id, oldSnap, { ...input });
      this.persistLocalDb();
      return { ...existing };
    }

    const created: ExpenseCategory = {
      id: generateUuid(),
      name: input.name.trim(),
      max_limit_per_claim: Number(input.max_limit_per_claim),
      is_active: input.is_active,
      created_at: new Date().toISOString(),
    };
    this.db.categories.push(created);
    this.writeAudit(actor.id, 'CATEGORY_CREATED', 'expense_categories', created.id, null, { ...created });
    this.persistLocalDb();
    return { ...created };
  }

  async runOverdueEscalationCheck(): Promise<number> {
    if (this.client) {
      const { data, error } = await this.client.functions.invoke('escalation-cron');
      if (error) throw error;
      return (data as { escalated_count: number }).escalated_count ?? 0;
    }

    const actor = this.getActorOrThrow();
    const rules = this.getBusinessRules();
    const cutoff = new Date();
    let remaining = rules.approval_escalation_working_days;
    while (remaining > 0) {
      cutoff.setUTCDate(cutoff.getUTCDate() - 1);
      const day = cutoff.getUTCDay();
      if (day !== 0 && day !== 6) remaining--;
    }

    let count = 0;
    for (const claim of this.db.claims) {
      if (claim.status === 'Submitted' && claim.submitted_at && new Date(claim.submitted_at) < cutoff) {
        claim.status = 'Pending Level 2';
        claim.updated_at = new Date().toISOString();
        count++;
        const emp = this.db.users.find((u) => u.id === claim.employee_id);
        if (emp?.senior_approver_id) {
          this.createNotification(
            emp.senior_approver_id,
            'Auto-Escalated Overdue Claim',
            `Claim ${claim.claim_number} exceeded ${rules.approval_escalation_working_days} working days and escalated to Level 2.`,
            'expense_claim',
            claim.id
          );
        }
        this.writeAudit(
          actor.id,
          'CLAIM_AUTO_ESCALATED_SLA',
          'expense_claim',
          claim.id,
          { status: 'Submitted' },
          { status: 'Pending Level 2', working_days: rules.approval_escalation_working_days }
        );
      }
    }
    this.persistLocalDb();
    return count;
  }
}
