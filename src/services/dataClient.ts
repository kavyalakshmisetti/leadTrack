import type {
  Lead,
  LeadFollowup,
  LeadNote,
  LeadSource,
  LeadStage,
  LeadVisit,
  Meeting,
  MeetingStatus,
  MonthlyTarget,
  Product,
  Profile,
  StageCategory,
  UserRole,
} from '../types/database';
import type {
  AppSnapshot,
  DuplicateCheckResult,
  OfflineLeadPayload,
  TargetActuals,
} from '../types/domain';
import { createDemoSeed } from '../data/demoSeed';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { isTimestampInISTMonth } from '../lib/ist';
import { clearPrivateCacheOnLogout, loadPrivateSnapshotCache, savePrivateSnapshotCache } from '../lib/offlineDb';

const SANDBOX_DB_KEY = 'leadtrack_sandbox_db_v1';
const SANDBOX_SESSION_KEY = 'leadtrack_sandbox_session_v1';

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function loadSandboxDb(): AppSnapshot {
  try {
    const raw = localStorage.getItem(SANDBOX_DB_KEY);
    if (raw) {
      return JSON.parse(raw) as AppSnapshot;
    }
  } catch {
    // Fallback to clean seed
  }
  const seed = createDemoSeed();
  localStorage.setItem(SANDBOX_DB_KEY, JSON.stringify(seed));
  return seed;
}

function saveSandboxDb(db: AppSnapshot): void {
  localStorage.setItem(SANDBOX_DB_KEY, JSON.stringify(db));
}

export function resetSandboxDemoData(): void {
  const seed = createDemoSeed();
  saveSandboxDb(seed);
}

/** Filters an AppSnapshot strictly according to the exact same RLS policies as 0002_rls_policies.sql. */
function applyRLSToSnapshot(db: AppSnapshot, viewer: Profile): AppSnapshot {
  if (!viewer.is_active) {
    return {
      profiles: [], products: [], sources: [], stages: [], leads: [],
      stageHistory: [], notes: [], visits: [], followups: [], meetings: [], targets: [], reassignments: [],
    };
  }

  const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id : viewer.id;

  const visibleProfiles = db.profiles.filter((p) => {
    if (viewer.role === 'master_admin') return true;
    if (p.id === viewer.id) return true;
    if (viewer.role === 'do' && p.manager_do_id === viewer.id) return true;
    if (viewer.role === 'agent' && p.id === teamOwnerId) return true;
    if (viewer.role === 'agent' && p.role === 'master_admin' && p.is_active) return true;
    return false;
  });

  const visibleLeads = db.leads.filter((l) => {
    if (viewer.role === 'master_admin') return true;
    if (viewer.role === 'do') return l.team_owner_id === viewer.id;
    return l.assigned_agent_id === viewer.id;
  });
  const leadIds = new Set(visibleLeads.map((l) => l.id));

  const visibleMeetings = db.meetings.filter((m) => {
    if (viewer.role === 'master_admin') return true;
    return m.requested_by === viewer.id || m.requested_with === viewer.id;
  });

  const visibleTargets = db.targets.filter((t) => {
    if (viewer.role === 'master_admin') return true;
    if (viewer.role === 'do') {
      const ag = db.profiles.find((p) => p.id === t.agent_id);
      return ag?.manager_do_id === viewer.id;
    }
    return t.agent_id === viewer.id;
  });

  return {
    profiles: visibleProfiles,
    products: db.products,
    sources: db.sources,
    stages: [...db.stages].sort((a, b) => a.sort_order - b.sort_order),
    leads: visibleLeads,
    stageHistory: db.stageHistory.filter((h) => leadIds.has(h.lead_id)),
    notes: db.notes.filter((n) => leadIds.has(n.lead_id)),
    visits: db.visits.filter((v) => leadIds.has(v.lead_id)),
    followups: db.followups.filter((f) => leadIds.has(f.lead_id)),
    meetings: visibleMeetings,
    targets: visibleTargets,
    reassignments: db.reassignments.filter((r) => leadIds.has(r.lead_id)),
  };
}

export function computeTargetActualsIST(snapshot: AppSnapshot, monthKey: string): Map<string, TargetActuals> {
  const map = new Map<string, TargetActuals>();
  const stageMap = new Map(snapshot.stages.map((s) => [s.id, s]));

  for (const p of snapshot.profiles) {
    if (p.role === 'agent') {
      map.set(p.id, { agent_id: p.id, leads_added: 0, meetings_held: 0, policies_issued: 0, actual_premium: 0 });
    }
  }

  for (const l of snapshot.leads) {
    if (isTimestampInISTMonth(l.created_at, monthKey)) {
      const rec = map.get(l.created_by);
      if (rec) rec.leads_added += 1;
    }
    const stage = stageMap.get(l.current_stage_id);
    if (stage?.category === 'won' && l.issued_by_agent_id && isTimestampInISTMonth(l.policy_issued_at, monthKey)) {
      const rec = map.get(l.issued_by_agent_id);
      if (rec) {
        rec.policies_issued += 1;
        rec.actual_premium += Number(l.actual_annual_premium || 0);
      }
    }
  }

  for (const v of snapshot.visits) {
    if (isTimestampInISTMonth(v.visited_at, monthKey)) {
      const rec = map.get(v.agent_id);
      if (rec) rec.meetings_held += 1;
    }
  }

  for (const m of snapshot.meetings) {
    if (m.status === 'completed' && isTimestampInISTMonth(m.completed_at, monthKey)) {
      const rec = map.get(m.requested_by);
      if (rec) rec.meetings_held += 1;
    }
  }

  return map;
}

export const dataClient = {
  async getCurrentSessionProfile(): Promise<Profile | null> {
    if (isSupabaseConfigured && supabase) {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (!userId) return null;
      const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
      if (error || !data || !data.is_active) {
        await supabase.auth.signOut();
        return null;
      }
      return data as Profile;
    }

    const savedId = localStorage.getItem(SANDBOX_SESSION_KEY);
    if (!savedId) return null;
    const db = loadSandboxDb();
    const prof = db.profiles.find((p) => p.id === savedId);
    if (!prof || !prof.is_active) {
      localStorage.removeItem(SANDBOX_SESSION_KEY);
      return null;
    }
    return prof;
  },

  async signIn(email: string, password: string): Promise<Profile> {
    const cleanEmail = email.trim().toLowerCase();
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (error || !data.user) {
        throw new Error(error?.message || 'Invalid email or password.');
      }
      const { data: profile, error: profErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .single();
      if (profErr || !profile) {
        await supabase.auth.signOut();
        throw new Error('Your account profile is missing. Contact Master Admin.');
      }
      if (!profile.is_active) {
        await supabase.auth.signOut();
        throw new Error('Your account has been deactivated. Contact your DO or Master Admin.');
      }
      return profile as Profile;
    }

    // Local Sandbox Mode: match seeded/created email (any non-empty password accepted for demo preview)
    const db = loadSandboxDb();
    const prof = db.profiles.find((p) => p.email.toLowerCase() === cleanEmail);
    if (!prof) {
      throw new Error('Account not found. Use one of the demo accounts listed below.');
    }
    if (!password.trim()) {
      throw new Error('Password is required.');
    }
    if (!prof.is_active) {
      throw new Error('This account has been deactivated. Access is blocked.');
    }
    localStorage.setItem(SANDBOX_SESSION_KEY, prof.id);
    return prof;
  },

  async signOut(clearOutboxToo = false): Promise<void> {
    await clearPrivateCacheOnLogout(clearOutboxToo);
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
      return;
    }
    localStorage.removeItem(SANDBOX_SESSION_KEY);
  },

  async fetchSnapshot(viewer: Profile): Promise<AppSnapshot> {
    if (isSupabaseConfigured && supabase) {
      try {
        const [
          profilesRes, productsRes, sourcesRes, stagesRes, leadsRes,
          historyRes, notesRes, visitsRes, followupsRes, meetingsRes, targetsRes, reassignRes,
        ] = await Promise.all([
          supabase.from('profiles').select('*').order('full_name'),
          supabase.from('products').select('*').order('sort_order'),
          supabase.from('lead_sources').select('*').order('sort_order'),
          supabase.from('lead_stages').select('*').order('sort_order'),
          supabase.from('leads').select('*').order('created_at', { ascending: false }),
          supabase.from('lead_stage_history').select('*').order('changed_at', { ascending: false }),
          supabase.from('lead_notes').select('*').order('created_at', { ascending: false }),
          supabase.from('lead_visits').select('*').order('visited_at', { ascending: false }),
          supabase.from('lead_followups').select('*').order('scheduled_for', { ascending: true }),
          supabase.from('meetings').select('*').order('scheduled_at', { ascending: true }),
          supabase.from('monthly_targets').select('*'),
          supabase.from('lead_reassignment_history').select('*').order('reassigned_at', { ascending: false }),
        ]);

        if (leadsRes.error) throw new Error(leadsRes.error.message);

        const snap: AppSnapshot = {
          profiles: (profilesRes.data || []) as Profile[],
          products: (productsRes.data || []) as Product[],
          sources: (sourcesRes.data || []) as LeadSource[],
          stages: (stagesRes.data || []) as LeadStage[],
          leads: (leadsRes.data || []) as Lead[],
          stageHistory: (historyRes.data || []) as AppSnapshot['stageHistory'],
          notes: (notesRes.data || []) as LeadNote[],
          visits: (visitsRes.data || []) as LeadVisit[],
          followups: (followupsRes.data || []) as LeadFollowup[],
          meetings: (meetingsRes.data || []) as Meeting[],
          targets: (targetsRes.data || []) as MonthlyTarget[],
          reassignments: (reassignRes.data || []) as AppSnapshot['reassignments'],
        };
        await savePrivateSnapshotCache(viewer.id, snap);
        return snap;
      } catch (err) {
        const cached = await loadPrivateSnapshotCache(viewer.id);
        if (cached && !navigator.onLine) return cached;
        throw err;
      }
    }

    const db = loadSandboxDb();
    const scoped = applyRLSToSnapshot(db, viewer);
    await savePrivateSnapshotCache(viewer.id, scoped);
    return scoped;
  },

  async checkDuplicateMobile(viewer: Profile, mobile: string, excludeLeadId?: string): Promise<DuplicateCheckResult> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('check_team_duplicate_lead', {
        p_mobile: mobile,
        p_exclude_lead_id: excludeLeadId || null,
      });
      if (error) throw new Error(error.message);
      return data as DuplicateCheckResult;
    }

    const db = loadSandboxDb();
    const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id : viewer.id;
    const hit = db.leads.find(
      (l) => l.team_owner_id === teamOwnerId && l.mobile_number === mobile.trim() && l.id !== excludeLeadId
    );
    if (!hit) return { exists: false };
    const ag = db.profiles.find((p) => p.id === hit.assigned_agent_id);
    const st = db.stages.find((s) => s.id === hit.current_stage_id);
    // Privacy rule: NEVER expose private notes, occupation, area, or premium of another agent's lead.
    return {
      exists: true,
      lead_code: hit.lead_code,
      is_own_lead: hit.assigned_agent_id === viewer.id,
      assigned_agent_name: ag?.full_name ?? 'Team Agent',
      stage_name: st?.name ?? 'Open',
      created_at: hit.created_at,
    };
  },

  async createLead(
    viewer: Profile,
    payload: OfflineLeadPayload & { actual_annual_premium?: number | null; client_request_id?: string | null }
  ): Promise<{ lead: Lead; alreadySynced?: boolean }> {
    if (isSupabaseConfigured && supabase) {
      if (payload.client_request_id) {
        const { data, error } = await supabase.rpc('sync_offline_lead', {
          p_client_request_id: payload.client_request_id,
          p_customer_name: payload.customer_name,
          p_mobile_number: payload.mobile_number,
          p_area: payload.area,
          p_occupation: payload.occupation,
          p_source_id: payload.source_id,
          p_product_id: payload.product_id,
          p_expected_annual_premium: payload.expected_annual_premium,
          p_current_stage_id: payload.current_stage_id,
          p_initial_notes: payload.initial_notes,
          p_next_followup_date: payload.next_followup_date,
        });
        if (error) throw new Error(error.message);
        const res = data as { status: string; lead_id?: string; duplicate?: DuplicateCheckResult };
        if (res.status === 'conflict') {
          const err = new Error('Duplicate mobile number exists in your DO team.') as Error & { duplicate?: DuplicateCheckResult };
          err.duplicate = res.duplicate;
          throw err;
        }
        const { data: leadData, error: lErr } = await supabase.from('leads').select('*').eq('id', res.lead_id).single();
        if (lErr) throw new Error(lErr.message);
        return { lead: leadData as Lead, alreadySynced: res.status === 'already_synced' };
      }

      const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id! : viewer.id;
      const { data, error } = await supabase
        .from('leads')
        .insert({
          ...payload,
          assigned_agent_id: viewer.id,
          team_owner_id: teamOwnerId,
          created_by: viewer.id,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return { lead: data as Lead };
    }

    const db = loadSandboxDb();
    if (payload.client_request_id) {
      const existing = db.leads.find((l) => l.client_request_id === payload.client_request_id);
      if (existing) return { lead: existing, alreadySynced: true };
    }

    const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id! : viewer.id;
    const dup = await this.checkDuplicateMobile(viewer, payload.mobile_number);
    if (dup.exists) {
      const err = new Error(
        dup.is_own_lead
          ? `Duplicate mobile number: you already have this lead (${dup.lead_code}).`
          : `Duplicate mobile number exists in your DO team (${dup.lead_code}, handled by ${dup.assigned_agent_name}, stage: ${dup.stage_name}). Private notes are hidden.`
      ) as Error & { duplicate?: DuplicateCheckResult };
      err.duplicate = dup;
      throw err;
    }

    const stage = db.stages.find((s) => s.id === payload.current_stage_id);
    if (!stage) throw new Error('Invalid stage.');
    const now = new Date().toISOString();
    const isWon = stage.category === 'won';
    const isLost = stage.category === 'lost';
    const nextNum = 1001 + db.leads.length + Math.floor(Math.random() * 10);

    const newLead: Lead = {
      id: uuid(),
      lead_code: `LT-${new Date().getFullYear()}-${nextNum}`,
      client_request_id: payload.client_request_id ?? null,
      customer_name: payload.customer_name.trim(),
      mobile_number: payload.mobile_number.trim(),
      area: payload.area.trim(),
      occupation: payload.occupation.trim(),
      source_id: payload.source_id,
      product_id: payload.product_id,
      expected_annual_premium: Number(payload.expected_annual_premium),
      actual_annual_premium: isWon ? Number(payload.actual_annual_premium || 0) : null,
      current_stage_id: payload.current_stage_id,
      assigned_agent_id: viewer.id,
      team_owner_id: teamOwnerId,
      created_by: viewer.id,
      issued_by_agent_id: isWon ? viewer.id : null,
      policy_issued_at: isWon ? now : null,
      closed_at: isWon || isLost ? now : null,
      initial_notes: payload.initial_notes.trim(),
      next_followup_date: payload.next_followup_date,
      last_activity_at: now,
      created_at: now,
      updated_at: now,
    };

    db.leads.unshift(newLead);
    db.stageHistory.unshift({
      id: uuid(),
      lead_id: newLead.id,
      from_stage_id: null,
      to_stage_id: newLead.current_stage_id,
      changed_by: viewer.id,
      reason: 'Lead created',
      changed_at: now,
    });
    if (payload.next_followup_date) {
      db.followups.push({
        id: uuid(),
        lead_id: newLead.id,
        agent_id: viewer.id,
        scheduled_for: payload.next_followup_date,
        note: 'Initial scheduled follow-up',
        status: 'pending',
        completed_at: null,
        created_at: now,
        updated_at: now,
      });
    }
    saveSandboxDb(db);
    return { lead: newLead };
  },

  async updateLead(
    viewer: Profile,
    leadId: string,
    updates: {
      customer_name?: string;
      mobile_number?: string;
      area?: string;
      occupation?: string;
      source_id?: string;
      product_id?: string;
      expected_annual_premium?: number;
      actual_annual_premium?: number | null;
      current_stage_id?: string;
      initial_notes?: string;
      next_followup_date?: string | null;
    }
  ): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('leads').update(updates).eq('id', leadId);
      if (error) throw new Error(error.message);
      return;
    }

    const db = loadSandboxDb();
    const idx = db.leads.findIndex((l) => l.id === leadId);
    if (idx === -1) throw new Error('Lead not found.');
    const prev = db.leads[idx];

    if (viewer.role === 'agent' && prev.assigned_agent_id !== viewer.id) {
      throw new Error('Unauthorized: you can only edit your own leads.');
    }
    if (viewer.role === 'do' && prev.team_owner_id !== viewer.id) {
      throw new Error('Unauthorized: lead belongs to another DO team.');
    }

    if (updates.mobile_number && updates.mobile_number !== prev.mobile_number) {
      const dup = db.leads.find(
        (l) => l.team_owner_id === prev.team_owner_id && l.mobile_number === updates.mobile_number && l.id !== leadId
      );
      if (dup) {
        throw new Error(`Duplicate mobile number already exists in this team (${dup.lead_code}).`);
      }
    }

    const nextStageId = updates.current_stage_id ?? prev.current_stage_id;
    const nextStage = db.stages.find((s) => s.id === nextStageId);
    if (!nextStage) throw new Error('Invalid stage.');
    const now = new Date().toISOString();
    const stageChanged = nextStageId !== prev.current_stage_id;

    let actualPremium = updates.actual_annual_premium !== undefined ? updates.actual_annual_premium : prev.actual_annual_premium;
    let issuedAt = prev.policy_issued_at;
    let issuedBy = prev.issued_by_agent_id;
    let closedAt = prev.closed_at;

    if (nextStage.category === 'won') {
      if (!actualPremium || actualPremium <= 0) {
        throw new Error('Actual annual premium must be greater than ₹0 when issuing a policy.');
      }
      if (stageChanged || !issuedAt) {
        issuedAt = issuedAt ?? now;
        issuedBy = issuedBy ?? prev.assigned_agent_id;
        closedAt = now;
      }
    } else if (nextStage.category === 'lost') {
      actualPremium = null;
      issuedAt = null;
      issuedBy = null;
      closedAt = stageChanged ? now : (closedAt ?? now);
    } else {
      actualPremium = null;
      issuedAt = null;
      issuedBy = null;
      closedAt = null;
    }

    const nextLead: Lead = {
      ...prev,
      ...updates,
      current_stage_id: nextStageId,
      actual_annual_premium: actualPremium,
      policy_issued_at: issuedAt,
      issued_by_agent_id: issuedBy,
      closed_at: closedAt,
      last_activity_at: stageChanged ? now : prev.last_activity_at,
      updated_at: now,
    };

    db.leads[idx] = nextLead;
    if (stageChanged) {
      db.stageHistory.unshift({
        id: uuid(),
        lead_id: leadId,
        from_stage_id: prev.current_stage_id,
        to_stage_id: nextStageId,
        changed_by: viewer.id,
        reason: `Changed to ${nextStage.name}`,
        changed_at: now,
      });
    }
    saveSandboxDb(db);
  },

  async addNote(viewer: Profile, leadId: string, content: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_notes').insert({ lead_id: leadId, author_id: viewer.id, content: content.trim() });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const lead = db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found.');
    const now = new Date().toISOString();
    db.notes.unshift({ id: uuid(), lead_id: leadId, author_id: viewer.id, content: content.trim(), created_at: now });
    lead.last_activity_at = now;
    lead.updated_at = now;
    saveSandboxDb(db);
  },

  async logVisit(viewer: Profile, leadId: string, input: { location: string; summary: string; outcome: string; visited_at?: string }): Promise<void> {
    const visitedAt = input.visited_at || new Date().toISOString();
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_visits').insert({
        lead_id: leadId,
        agent_id: viewer.id,
        visited_at: visitedAt,
        location: input.location.trim(),
        summary: input.summary.trim(),
        outcome: input.outcome.trim(),
      });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const lead = db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found.');
    const now = new Date().toISOString();
    db.visits.unshift({
      id: uuid(),
      lead_id: leadId,
      agent_id: viewer.id,
      visited_at: visitedAt,
      location: input.location.trim(),
      summary: input.summary.trim(),
      outcome: input.outcome.trim(),
      created_at: now,
    });
    lead.last_activity_at = now;
    lead.updated_at = now;
    saveSandboxDb(db);
  },

  async scheduleFollowup(viewer: Profile, leadId: string, scheduledFor: string, note: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_followups').insert({
        lead_id: leadId,
        agent_id: viewer.id,
        scheduled_for: scheduledFor,
        note: note.trim(),
        status: 'pending',
      });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const lead = db.leads.find((l) => l.id === leadId);
    if (!lead) throw new Error('Lead not found.');
    const now = new Date().toISOString();
    db.followups.push({
      id: uuid(),
      lead_id: leadId,
      agent_id: viewer.id,
      scheduled_for: scheduledFor,
      note: note.trim(),
      status: 'pending',
      completed_at: null,
      created_at: now,
      updated_at: now,
    });
    const pendingDates = db.followups
      .filter((f) => f.lead_id === leadId && f.status === 'pending')
      .map((f) => f.scheduled_for)
      .sort();
    lead.next_followup_date = pendingDates[0] ?? null;
    lead.last_activity_at = now;
    lead.updated_at = now;
    saveSandboxDb(db);
  },

  async completeFollowup(leadId: string, followupId: string): Promise<void> {
    const now = new Date().toISOString();
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_followups').update({ status: 'completed', completed_at: now }).eq('id', followupId);
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const fu = db.followups.find((f) => f.id === followupId);
    if (!fu) return;
    fu.status = 'completed';
    fu.completed_at = now;
    fu.updated_at = now;
    const lead = db.leads.find((l) => l.id === leadId);
    if (lead) {
      const pendingDates = db.followups
        .filter((f) => f.lead_id === leadId && f.status === 'pending')
        .map((f) => f.scheduled_for)
        .sort();
      lead.next_followup_date = pendingDates[0] ?? null;
      lead.last_activity_at = now;
      lead.updated_at = now;
    }
    saveSandboxDb(db);
  },

  async reassignLead(viewer: Profile, leadId: string, newAgentId: string, reason: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('reassign_lead', {
        p_lead_id: leadId,
        p_new_agent_id: newAgentId,
        p_reason: reason,
      });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const lead = db.leads.find((l) => l.id === leadId);
    const target = db.profiles.find((p) => p.id === newAgentId && p.is_active);
    if (!lead || !target) throw new Error('Lead or target agent not found.');
    const newTeam = target.role === 'agent' ? target.manager_do_id! : target.id;
    if (viewer.role === 'do' && (lead.team_owner_id !== viewer.id || newTeam !== viewer.id)) {
      throw new Error('DOs can only reassign leads within their own team.');
    }
    if (newTeam !== lead.team_owner_id) {
      const clash = db.leads.find((l) => l.team_owner_id === newTeam && l.mobile_number === lead.mobile_number && l.id !== lead.id);
      if (clash) {
        throw new Error(`Cannot move lead across teams: mobile number already exists in target team (${clash.lead_code}).`);
      }
    }
    const fromAgent = lead.assigned_agent_id;
    const fromTeam = lead.team_owner_id;
    lead.assigned_agent_id = target.id;
    lead.team_owner_id = newTeam;
    // IMPORTANT: last_activity_at, created_by, and issued_by_agent_id are deliberately preserved!
    db.reassignments.unshift({
      id: uuid(),
      lead_id: lead.id,
      from_agent_id: fromAgent,
      to_agent_id: target.id,
      from_team_owner_id: fromTeam,
      to_team_owner_id: newTeam,
      reassigned_by: viewer.id,
      reason: reason.trim(),
      reassigned_at: new Date().toISOString(),
    });
    saveSandboxDb(db);
  },

  async requestMeeting(viewer: Profile, input: { lead_id: string; requested_with: string; scheduled_at: string; purpose: string }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('meetings').insert({
        ...input,
        requested_by: viewer.id,
        status: 'pending',
      });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const now = new Date().toISOString();
    db.meetings.unshift({
      id: uuid(),
      lead_id: input.lead_id,
      requested_by: viewer.id,
      requested_with: input.requested_with,
      scheduled_at: input.scheduled_at,
      purpose: input.purpose.trim(),
      status: 'pending',
      decline_reason: null,
      rescheduled_at: null,
      outcome: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    });
    saveSandboxDb(db);
  },

  async updateMeeting(
    meetingId: string,
    updates: {
      status: MeetingStatus;
      decline_reason?: string | null;
      rescheduled_at?: string | null;
      outcome?: string | null;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const payload = {
      ...updates,
      completed_at: updates.status === 'completed' ? now : undefined,
    };
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('meetings').update(payload).eq('id', meetingId);
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const mt = db.meetings.find((m) => m.id === meetingId);
    if (!mt) throw new Error('Meeting not found.');
    if (updates.status === 'declined' && (!updates.decline_reason || updates.decline_reason.trim().length < 3)) {
      throw new Error('Decline reason is required (at least 3 characters).');
    }
    mt.status = updates.status;
    if (updates.decline_reason !== undefined) mt.decline_reason = updates.decline_reason;
    if (updates.rescheduled_at !== undefined) mt.rescheduled_at = updates.rescheduled_at;
    if (updates.outcome !== undefined) mt.outcome = updates.outcome;
    if (updates.status === 'completed') mt.completed_at = now;
    mt.updated_at = now;
    saveSandboxDb(db);
  },

  async saveTarget(viewer: Profile, input: {
    agent_id: string;
    month_key: string;
    target_leads: number;
    target_meetings: number;
    target_policies: number;
    target_premium: number;
  }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('monthly_targets').upsert(
        { ...input, set_by_id: viewer.id },
        { onConflict: 'agent_id,month_key' }
      );
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const idx = db.targets.findIndex((t) => t.agent_id === input.agent_id && t.month_key === input.month_key);
    const now = new Date().toISOString();
    if (idx >= 0) {
      db.targets[idx] = { ...db.targets[idx], ...input, set_by_id: viewer.id, updated_at: now };
    } else {
      db.targets.push({ id: uuid(), ...input, set_by_id: viewer.id, created_at: now, updated_at: now });
    }
    saveSandboxDb(db);
  },

  async createUser(viewer: Profile, input: { email: string; password: string; full_name: string; phone: string; role: 'do' | 'agent'; manager_do_id: string | null }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sess.session?.access_token || ''}`,
        },
        body: JSON.stringify({ action: 'create', ...input }),
      });
      const json = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Failed to create user.');
      return;
    }
    const db = loadSandboxDb();
    const email = input.email.trim().toLowerCase();
    if (db.profiles.some((p) => p.email.toLowerCase() === email)) {
      throw new Error('A user with this email already exists.');
    }
    if (viewer.role === 'do' && input.role !== 'agent') {
      throw new Error('DOs can only create agent accounts.');
    }
    const now = new Date().toISOString();
    db.profiles.push({
      id: uuid(),
      email,
      full_name: input.full_name.trim(),
      phone: input.phone.trim() || null,
      role: input.role,
      manager_do_id: input.role === 'agent' ? (viewer.role === 'do' ? viewer.id : (input.manager_do_id || viewer.id)) : null,
      is_active: true,
      deactivated_at: null,
      created_at: now,
      updated_at: now,
    });
    saveSandboxDb(db);
  },

  async toggleUserActive(viewer: Profile, userId: string, nextActive: boolean): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sess.session?.access_token || ''}`,
        },
        body: JSON.stringify({ action: nextActive ? 'reactivate' : 'deactivate', user_id: userId }),
      });
      const json = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Failed to update user status.');
      return;
    }
    const db = loadSandboxDb();
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) throw new Error('User not found.');
    if (target.id === viewer.id) throw new Error('You cannot deactivate your own account.');
    if (viewer.role === 'do' && (target.role !== 'agent' || target.manager_do_id !== viewer.id)) {
      throw new Error('DOs can only manage agents in their own team.');
    }
    // Enforce DO deactivation rule (#12)
    if (!nextActive && (target.role === 'do' || target.role === 'master_admin')) {
      const activeAgents = db.profiles.filter((p) => p.manager_do_id === target.id && p.is_active);
      if (activeAgents.length > 0) {
        throw new Error(`Cannot deactivate ${target.full_name}: ${activeAgents.length} active agent(s) are still assigned. Move all agents to another DO first.`);
      }
    }
    target.is_active = nextActive;
    target.deactivated_at = nextActive ? null : new Date().toISOString();
    target.updated_at = new Date().toISOString();
    saveSandboxDb(db);
  },

  async moveAgentToDO(agentId: string, newManagerId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sess.session?.access_token || ''}`,
        },
        body: JSON.stringify({ action: 'update', user_id: agentId, manager_do_id: newManagerId }),
      });
      const json = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Failed to move agent.');
      return;
    }
    const db = loadSandboxDb();
    const agent = db.profiles.find((p) => p.id === agentId && p.role === 'agent');
    if (!agent) throw new Error('Agent not found.');
    // Check mobile number clash between this agent's leads and target DO team's existing leads!
    const agentLeads = db.leads.filter((l) => l.assigned_agent_id === agentId);
    const targetTeamMobiles = new Set(
      db.leads.filter((l) => l.team_owner_id === newManagerId && l.assigned_agent_id !== agentId).map((l) => l.mobile_number)
    );
    const clashLead = agentLeads.find((l) => targetTeamMobiles.has(l.mobile_number));
    if (clashLead) {
      throw new Error(`Cannot move agent: lead ${clashLead.lead_code} clashes with a mobile number already in the target DO team. Reassign or resolve that lead first.`);
    }
    agent.manager_do_id = newManagerId;
    agent.updated_at = new Date().toISOString();
    for (const l of agentLeads) {
      l.team_owner_id = newManagerId;
    }
    saveSandboxDb(db);
  },

  // Configurable Stages / Products / Sources (Master Admin only)
  async saveStage(input: { id?: string; name: string; category: StageCategory; sort_order: number; is_active: boolean }): Promise<void> {
    const stage_key = input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('lead_stages').update({ name: input.name.trim(), category: input.category, sort_order: input.sort_order, is_active: input.is_active }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('lead_stages').insert({ name: input.name.trim(), stage_key, category: input.category, sort_order: input.sort_order, is_active: input.is_active });
        if (error) throw new Error(error.message);
      }
      return;
    }
    const db = loadSandboxDb();
    const now = new Date().toISOString();
    if (input.id) {
      const s = db.stages.find((st) => st.id === input.id);
      if (!s) throw new Error('Stage not found.');
      s.name = input.name.trim();
      s.category = input.category;
      s.sort_order = input.sort_order;
      s.is_active = input.is_active;
      s.updated_at = now;
    } else {
      db.stages.push({ id: uuid(), name: input.name.trim(), stage_key, category: input.category, sort_order: input.sort_order, is_active: input.is_active, created_at: now, updated_at: now });
    }
    db.stages.sort((a, b) => a.sort_order - b.sort_order);
    saveSandboxDb(db);
  },

  async deleteStage(stageId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_stages').delete().eq('id', stageId);
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const inUse = db.leads.some((l) => l.current_stage_id === stageId)
      || db.stageHistory.some((h) => h.from_stage_id === stageId || h.to_stage_id === stageId);
    if (inUse) {
      throw new Error('Cannot delete a stage currently used by leads or stage history. Deactivate it instead.');
    }
    db.stages = db.stages.filter((s) => s.id !== stageId);
    saveSandboxDb(db);
  },

  async saveProduct(input: { id?: string; name: string; code: string; category: string; description: string; is_active: boolean }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('products').update({ ...input }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('products').insert({ ...input, sort_order: 10 });
        if (error) throw new Error(error.message);
      }
      return;
    }
    const db = loadSandboxDb();
    const now = new Date().toISOString();
    if (input.id) {
      const p = db.products.find((pr) => pr.id === input.id);
      if (!p) throw new Error('Product not found.');
      Object.assign(p, { name: input.name.trim(), code: input.code.trim(), category: input.category.trim(), description: input.description.trim(), is_active: input.is_active, updated_at: now });
    } else {
      db.products.push({ id: uuid(), name: input.name.trim(), code: input.code.trim(), category: input.category.trim(), description: input.description.trim(), is_active: input.is_active, sort_order: db.products.length + 1, created_at: now, updated_at: now });
    }
    saveSandboxDb(db);
  },

  async saveSource(input: { id?: string; name: string; description: string; is_active: boolean }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('lead_sources').update({ ...input }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('lead_sources').insert({ ...input, sort_order: 10 });
        if (error) throw new Error(error.message);
      }
      return;
    }
    const db = loadSandboxDb();
    const now = new Date().toISOString();
    if (input.id) {
      const s = db.sources.find((sr) => sr.id === input.id);
      if (!s) throw new Error('Source not found.');
      Object.assign(s, { name: input.name.trim(), description: input.description.trim(), is_active: input.is_active, updated_at: now });
    } else {
      db.sources.push({ id: uuid(), name: input.name.trim(), description: input.description.trim(), is_active: input.is_active, sort_order: db.sources.length + 1, created_at: now, updated_at: now });
    }
    saveSandboxDb(db);
  },
};

export type { UserRole };
