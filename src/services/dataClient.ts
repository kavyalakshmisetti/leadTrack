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
  SecurityAuditLog,
  SecurityEventType,
  SecuritySeverity,
  SecurityTargetType,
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
import { sanitizeAuditDetails } from '../lib/securityAudit';
import { clearPrivateCacheOnLogout, loadPrivateSnapshotCache, savePrivateSnapshotCache } from '../lib/offlineDb';

const SANDBOX_DB_KEY = 'leadtrack_sandbox_db_v1';
const SANDBOX_SESSION_KEY = 'leadtrack_sandbox_session_v1';

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeLeadArchiveFields(lead: Lead): Lead {
  return {
    ...lead,
    archived_at: lead.archived_at ?? null,
    archived_by: lead.archived_by ?? null,
    archive_reason: lead.archive_reason ?? null,
  };
}

function assertActiveViewer(viewer: Profile): void {
  if (!viewer.is_active) {
    throw new Error('Unauthorized: your account has been deactivated.');
  }
}

function assertCanAccessLead(db: AppSnapshot, viewer: Profile, leadId: string, allowArchived = false): Lead {
  assertActiveViewer(viewer);
  const lead = db.leads.find((l) => l.id === leadId);
  if (!lead) throw new Error('Lead not found.');
  if (viewer.role === 'master_admin') {
    if (!allowArchived && lead.archived_at) {
      throw new Error('This lead is archived. Restore it before modifying.');
    }
    return lead;
  }
  if (viewer.role === 'do') {
    if (lead.team_owner_id !== viewer.id) {
      throw new Error('Unauthorized: lead belongs to another DO team.');
    }
    if (!allowArchived && lead.archived_at) {
      throw new Error('This lead is archived. Restore it before modifying.');
    }
    return lead;
  }
  if (lead.assigned_agent_id !== viewer.id || lead.archived_at) {
    throw new Error('Unauthorized: you can only access your own active leads.');
  }
  return lead;
}

const MAX_SANDBOX_AUDIT_LOGS = 500;

function appendSandboxAudit(
  db: AppSnapshot,
  entry: {
    event_type: SecurityEventType;
    severity?: SecuritySeverity;
    actor: Profile | null;
    team_owner_id: string | null;
    target_type: SecurityTargetType;
    target_id: string | null;
    summary: string;
    details?: Record<string, unknown>;
  }
): void {
  const list = Array.isArray(db.securityLogs) ? db.securityLogs : [];
  const log: SecurityAuditLog = {
    id: uuid(),
    event_type: entry.event_type,
    severity: entry.severity ?? 'info',
    actor_id: entry.actor?.id ?? null,
    actor_name: entry.actor?.full_name ?? 'System',
    actor_role: entry.actor?.role ?? 'system',
    team_owner_id: entry.team_owner_id,
    target_type: entry.target_type,
    target_id: entry.target_id,
    summary: entry.summary,
    details: sanitizeAuditDetails(entry.details),
    created_at: new Date().toISOString(),
  };
  db.securityLogs = [log, ...list].slice(0, MAX_SANDBOX_AUDIT_LOGS);
}

function loadSandboxDb(): AppSnapshot {
  try {
    const raw = localStorage.getItem(SANDBOX_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppSnapshot;
      parsed.leads = (parsed.leads || []).map(normalizeLeadArchiveFields);
      parsed.securityLogs = Array.isArray(parsed.securityLogs) ? parsed.securityLogs : [];
      return parsed;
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
      securityLogs: [],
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
    return l.assigned_agent_id === viewer.id && !l.archived_at;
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

  // Mirror 0004_security_audit_log.sql RLS strictly: Master Admin (all), DO (own team / own actions), Agents (none).
  const allSecurityLogs = Array.isArray(db.securityLogs) ? db.securityLogs : [];
  const visibleSecurityLogs = allSecurityLogs.filter((log) => {
    if (viewer.role === 'master_admin') return true;
    if (viewer.role === 'do') return log.team_owner_id === viewer.id || log.actor_id === viewer.id;
    return false;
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
    securityLogs: [...visibleSecurityLogs].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  };
}

export function computeTargetActualsIST(snapshot: AppSnapshot, monthKey: string): Map<string, TargetActuals> {
  const map = new Map<string, TargetActuals>();
  const stageMap = new Map(snapshot.stages.map((s) => [s.id, s]));
  const activeLeadIds = new Set(snapshot.leads.filter((l) => !l.archived_at).map((l) => l.id));

  for (const p of snapshot.profiles) {
    if (p.role === 'agent') {
      map.set(p.id, { agent_id: p.id, leads_added: 0, meetings_held: 0, policies_issued: 0, actual_premium: 0 });
    }
  }

  for (const l of snapshot.leads) {
    if (l.archived_at) continue;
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
    if (!activeLeadIds.has(v.lead_id)) continue;
    if (isTimestampInISTMonth(v.visited_at, monthKey)) {
      const rec = map.get(v.agent_id);
      if (rec) rec.meetings_held += 1;
    }
  }

  for (const m of snapshot.meetings) {
    if (!activeLeadIds.has(m.lead_id)) continue;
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
      appendSandboxAudit(db, {
        event_type: 'auth_failed',
        severity: 'warning',
        actor: prof,
        team_owner_id: prof.role === 'agent' ? prof.manager_do_id : prof.id,
        target_type: 'session',
        target_id: prof.id,
        summary: `Blocked sign-in attempt for deactivated user ${prof.full_name}`,
        details: { reason: 'account_deactivated' },
      });
      saveSandboxDb(db);
      throw new Error('This account has been deactivated. Access is blocked.');
    }
    appendSandboxAudit(db, {
      event_type: 'auth_sign_in',
      severity: 'info',
      actor: prof,
      team_owner_id: prof.role === 'agent' ? prof.manager_do_id : prof.id,
      target_type: 'session',
      target_id: prof.id,
      summary: `${prof.full_name} signed in`,
      details: { role: prof.role },
    });
    saveSandboxDb(db);
    localStorage.setItem(SANDBOX_SESSION_KEY, prof.id);
    return prof;
  },

  async signOut(clearOutboxToo = false): Promise<void> {
    await clearPrivateCacheOnLogout(clearOutboxToo);
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
      return;
    }
    const prevId = localStorage.getItem(SANDBOX_SESSION_KEY);
    if (prevId) {
      const db = loadSandboxDb();
      const prev = db.profiles.find((p) => p.id === prevId) ?? null;
      if (prev) {
        appendSandboxAudit(db, {
          event_type: 'auth_sign_out',
          severity: 'info',
          actor: prev,
          team_owner_id: prev.role === 'agent' ? prev.manager_do_id : prev.id,
          target_type: 'session',
          target_id: prev.id,
          summary: `${prev.full_name} signed out`,
          details: { cleared_outbox: clearOutboxToo },
        });
        saveSandboxDb(db);
      }
    }
    localStorage.removeItem(SANDBOX_SESSION_KEY);
  },

  async fetchSnapshot(viewer: Profile): Promise<AppSnapshot> {
    if (isSupabaseConfigured && supabase) {
      try {
        const [
          profilesRes, productsRes, sourcesRes, stagesRes, leadsRes,
          historyRes, notesRes, visitsRes, followupsRes, meetingsRes, targetsRes, reassignRes, securityRes,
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
          viewer.role === 'agent'
            ? Promise.resolve({ data: [] as SecurityAuditLog[], error: null })
            : supabase.from('security_audit_log').select('*').order('created_at', { ascending: false }).limit(500),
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
          // Gracefully handle older Supabase projects where migration 0004 has not been applied yet
          securityLogs: securityRes.error ? [] : ((securityRes.data || []) as SecurityAuditLog[]),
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
    assertActiveViewer(viewer);
    const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id : viewer.id;
    const hit = db.leads.find(
      (l) => l.team_owner_id === teamOwnerId && l.mobile_number === mobile.trim() && !l.archived_at && l.id !== excludeLeadId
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
          p_actual_annual_premium: payload.actual_annual_premium ?? null,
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
    assertActiveViewer(viewer);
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
      archived_at: null,
      archived_by: null,
      archive_reason: null,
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
    const prev = assertCanAccessLead(db, viewer, leadId, false);
    const idx = db.leads.findIndex((l) => l.id === prev.id);

    if (updates.mobile_number !== undefined) {
      const cleanMobile = updates.mobile_number.trim();
      if (cleanMobile !== prev.mobile_number) {
        const dup = db.leads.find(
          (l) => l.team_owner_id === prev.team_owner_id && l.mobile_number === cleanMobile && !l.archived_at && l.id !== leadId
        );
        if (dup) {
          throw new Error(`Duplicate mobile number already exists in this team (${dup.lead_code}).`);
        }
      }
      updates = { ...updates, mobile_number: cleanMobile };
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
    const lead = assertCanAccessLead(db, viewer, leadId, false);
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
    const lead = assertCanAccessLead(db, viewer, leadId, false);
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
    const lead = assertCanAccessLead(db, viewer, leadId, false);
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

  async completeFollowup(viewer: Profile, leadId: string, followupId: string): Promise<void> {
    const now = new Date().toISOString();
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_followups').update({ status: 'completed', completed_at: now }).eq('id', followupId);
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    const lead = assertCanAccessLead(db, viewer, leadId, false);
    const fu = db.followups.find((f) => f.id === followupId && f.lead_id === leadId);
    if (!fu) throw new Error('Follow-up not found.');
    fu.status = 'completed';
    fu.completed_at = now;
    fu.updated_at = now;
    const pendingDates = db.followups
      .filter((f) => f.lead_id === leadId && f.status === 'pending')
      .map((f) => f.scheduled_for)
      .sort();
    lead.next_followup_date = pendingDates[0] ?? null;
    lead.last_activity_at = now;
    lead.updated_at = now;
    saveSandboxDb(db);
  },

  async archiveLead(viewer: Profile, leadId: string, reason: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('archive_lead', {
        p_lead_id: leadId,
        p_reason: reason.trim(),
      });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin' && viewer.role !== 'do') {
      throw new Error('Only authorized administrators (Master Admin or DO) can archive leads.');
    }
    const lead = assertCanAccessLead(db, viewer, leadId, true);
    if (lead.archived_at) return;
    const now = new Date().toISOString();
    lead.archived_at = now;
    lead.archived_by = viewer.id;
    lead.archive_reason = reason.trim() || 'Archived by administrator';
    lead.updated_at = now;
    appendSandboxAudit(db, {
      event_type: 'lead_archived',
      severity: 'warning',
      actor: viewer,
      team_owner_id: lead.team_owner_id,
      target_type: 'lead',
      target_id: lead.id,
      summary: `Soft-archived lead ${lead.lead_code}`,
      details: { lead_code: lead.lead_code, reason: lead.archive_reason },
    });
    saveSandboxDb(db);
  },

  async restoreLead(viewer: Profile, leadId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('restore_lead', { p_lead_id: leadId });
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin' && viewer.role !== 'do') {
      throw new Error('Only authorized administrators (Master Admin or DO) can restore leads.');
    }
    const lead = assertCanAccessLead(db, viewer, leadId, true);
    if (!lead.archived_at) return;
    const clash = db.leads.find(
      (l) => l.team_owner_id === lead.team_owner_id && l.mobile_number === lead.mobile_number && !l.archived_at && l.id !== lead.id
    );
    if (clash) {
      throw new Error(`Cannot restore lead: an active lead (${clash.lead_code}) with the same mobile number already exists in this team.`);
    }
    lead.archived_at = null;
    lead.archived_by = null;
    lead.archive_reason = null;
    lead.updated_at = new Date().toISOString();
    appendSandboxAudit(db, {
      event_type: 'lead_restored',
      severity: 'info',
      actor: viewer,
      team_owner_id: lead.team_owner_id,
      target_type: 'lead',
      target_id: lead.id,
      summary: `Restored archived lead ${lead.lead_code}`,
      details: { lead_code: lead.lead_code },
    });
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
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin' && viewer.role !== 'do') {
      throw new Error('Only Master Admin or DO can reassign leads.');
    }
    const lead = assertCanAccessLead(db, viewer, leadId, false);
    const target = db.profiles.find((p) => p.id === newAgentId && p.is_active);
    if (!target) throw new Error('Target agent does not exist or is inactive.');
    const newTeam = target.role === 'agent' ? target.manager_do_id! : target.id;
    if (viewer.role === 'do' && (lead.team_owner_id !== viewer.id || newTeam !== viewer.id)) {
      throw new Error('DOs can only reassign leads within their own team.');
    }
    if (newTeam !== lead.team_owner_id) {
      const clash = db.leads.find((l) => l.team_owner_id === newTeam && l.mobile_number === lead.mobile_number && !l.archived_at && l.id !== lead.id);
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
    appendSandboxAudit(db, {
      event_type: 'lead_reassigned',
      severity: newTeam !== fromTeam ? 'warning' : 'info',
      actor: viewer,
      team_owner_id: newTeam,
      target_type: 'lead',
      target_id: lead.id,
      summary: `Reassigned lead ${lead.lead_code} to ${target.full_name}`,
      details: { lead_code: lead.lead_code, cross_team: newTeam !== fromTeam, reason: reason.trim() || 'Not specified' },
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
    assertCanAccessLead(db, viewer, input.lead_id, false);
    const teamOwnerId = viewer.role === 'agent' ? viewer.manager_do_id : viewer.id;
    const recipient = db.profiles.find((p) => p.id === input.requested_with && p.is_active);
    if (!recipient || (recipient.id !== teamOwnerId && recipient.role !== 'master_admin')) {
      throw new Error('Unauthorized: meetings can only be requested with your team DO or Master Admin.');
    }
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
    viewer: Profile,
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
    assertActiveViewer(viewer);
    const mt = db.meetings.find((m) => m.id === meetingId);
    if (!mt) throw new Error('Meeting not found.');
    if (viewer.role !== 'master_admin' && mt.requested_with !== viewer.id) {
      throw new Error('Unauthorized: only the meeting recipient or Master Admin can update this meeting.');
    }
    if (updates.status === 'declined' && (!updates.decline_reason || updates.decline_reason.trim().length < 3)) {
      throw new Error('Decline reason is required (at least 3 characters).');
    }
    const prevStatus = mt.status;
    mt.status = updates.status;
    if (updates.decline_reason !== undefined) mt.decline_reason = updates.decline_reason;
    if (updates.rescheduled_at !== undefined) mt.rescheduled_at = updates.rescheduled_at;
    if (updates.outcome !== undefined) mt.outcome = updates.outcome;
    if (updates.status === 'completed') mt.completed_at = now;
    mt.updated_at = now;
    if (prevStatus !== updates.status) {
      const lead = db.leads.find((l) => l.id === mt.lead_id);
      appendSandboxAudit(db, {
        event_type: 'meeting_status_changed',
        severity: 'info',
        actor: viewer,
        team_owner_id: lead?.team_owner_id ?? null,
        target_type: 'meeting',
        target_id: mt.id,
        summary: `Meeting status updated: ${prevStatus} to ${updates.status}`,
        details: { from_status: prevStatus, to_status: updates.status },
      });
    }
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
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month_key)) {
      throw new Error('Month key must be in YYYY-MM format.');
    }
    const vals = [input.target_leads, input.target_meetings, input.target_policies, input.target_premium];
    if (vals.some((v) => !Number.isFinite(v) || v < 0)) {
      throw new Error('Target values must be finite non-negative numbers.');
    }
    const normalized = {
      ...input,
      target_leads: Math.floor(input.target_leads),
      target_meetings: Math.floor(input.target_meetings),
      target_policies: Math.floor(input.target_policies),
      target_premium: input.target_premium,
    };

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('monthly_targets').upsert(
        { ...normalized, set_by_id: viewer.id },
        { onConflict: 'agent_id,month_key' }
      );
      if (error) throw new Error(error.message);
      return;
    }
    const db = loadSandboxDb();
    assertActiveViewer(viewer);
    const agent = db.profiles.find((p) => p.id === normalized.agent_id && p.role === 'agent');
    if (!agent) throw new Error('Agent not found.');
    if (viewer.role === 'agent' || (viewer.role === 'do' && agent.manager_do_id !== viewer.id)) {
      throw new Error('Unauthorized: only Master Admin or the agent’s DO can set monthly targets.');
    }
    const idx = db.targets.findIndex((t) => t.agent_id === normalized.agent_id && t.month_key === normalized.month_key);
    const now = new Date().toISOString();
    const targetRecordId = idx >= 0 ? db.targets[idx].id : uuid();
    if (idx >= 0) {
      db.targets[idx] = { ...db.targets[idx], ...normalized, set_by_id: viewer.id, updated_at: now };
    } else {
      db.targets.push({ id: targetRecordId, ...normalized, set_by_id: viewer.id, created_at: now, updated_at: now });
    }
    appendSandboxAudit(db, {
      event_type: 'target_updated',
      severity: 'info',
      actor: viewer,
      team_owner_id: agent.manager_do_id,
      target_type: 'target',
      target_id: targetRecordId,
      summary: `Updated monthly target for ${agent.full_name} (${normalized.month_key})`,
      details: {
        month_key: normalized.month_key,
        target_policies: normalized.target_policies,
        target_premium: normalized.target_premium,
      },
    });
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
    assertActiveViewer(viewer);
    if (viewer.role === 'agent') {
      throw new Error('Unauthorized: agents cannot create user accounts.');
    }
    const db = loadSandboxDb();
    const email = input.email.trim().toLowerCase();
    if (!email || input.full_name.trim().length < 2) {
      throw new Error('Valid email and full name (at least 2 characters) are required.');
    }
    if (input.phone.trim() && !/^[6-9][0-9]{9}$/.test(input.phone.trim())) {
      throw new Error('Phone must be a valid 10-digit Indian mobile number.');
    }
    if (db.profiles.some((p) => p.email.toLowerCase() === email)) {
      throw new Error('A user with this email already exists.');
    }
    if (viewer.role === 'do' && input.role !== 'agent') {
      throw new Error('DOs can only create agent accounts.');
    }
    const now = new Date().toISOString();
    const newUserId = uuid();
    const assignedManagerId = input.role === 'agent' ? (viewer.role === 'do' ? viewer.id : (input.manager_do_id || viewer.id)) : null;
    db.profiles.push({
      id: newUserId,
      email,
      full_name: input.full_name.trim(),
      phone: input.phone.trim() || null,
      role: input.role,
      manager_do_id: assignedManagerId,
      is_active: true,
      deactivated_at: null,
      created_at: now,
      updated_at: now,
    });
    appendSandboxAudit(db, {
      event_type: 'user_created',
      severity: 'info',
      actor: viewer,
      team_owner_id: input.role === 'agent' ? assignedManagerId : newUserId,
      target_type: 'user',
      target_id: newUserId,
      summary: `Created ${input.role} account for ${input.full_name.trim()}`,
      details: { role: input.role, is_active: true },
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
    assertActiveViewer(viewer);
    if (viewer.role === 'agent') {
      throw new Error('Unauthorized: agents cannot activate or deactivate accounts.');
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
    appendSandboxAudit(db, {
      event_type: nextActive ? 'user_reactivated' : 'user_deactivated',
      severity: nextActive ? 'info' : 'warning',
      actor: viewer,
      team_owner_id: target.role === 'agent' ? target.manager_do_id : target.id,
      target_type: 'user',
      target_id: target.id,
      summary: `${nextActive ? 'Reactivated' : 'Deactivated'} account for ${target.full_name}`,
      details: { role: target.role, is_active: nextActive },
    });
    saveSandboxDb(db);
  },

  async moveAgentToDO(viewer: Profile, agentId: string, newManagerId: string): Promise<void> {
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
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin') {
      throw new Error('Unauthorized: only Master Admin can move agents between DO teams.');
    }
    const agent = db.profiles.find((p) => p.id === agentId && p.role === 'agent');
    if (!agent) throw new Error('Agent not found.');
    const targetManager = db.profiles.find((p) => p.id === newManagerId && (p.role === 'do' || p.role === 'master_admin') && p.is_active);
    if (!targetManager) throw new Error('Target manager must be an active DO or Master Admin.');
    // Check mobile number clash among active leads between this agent's leads and target DO team's existing leads!
    const agentLeads = db.leads.filter((l) => l.assigned_agent_id === agentId);
    const activeAgentLeads = agentLeads.filter((l) => !l.archived_at);
    const targetTeamMobiles = new Set(
      db.leads.filter((l) => l.team_owner_id === newManagerId && !l.archived_at && l.assigned_agent_id !== agentId).map((l) => l.mobile_number)
    );
    const clashLead = activeAgentLeads.find((l) => targetTeamMobiles.has(l.mobile_number));
    if (clashLead) {
      throw new Error(`Cannot move agent: active lead ${clashLead.lead_code} clashes with a mobile number already in the target DO team. Reassign or archive that lead first.`);
    }
    const prevManagerId = agent.manager_do_id;
    agent.manager_do_id = newManagerId;
    agent.updated_at = new Date().toISOString();
    for (const l of agentLeads) {
      l.team_owner_id = newManagerId;
    }
    appendSandboxAudit(db, {
      event_type: 'user_team_changed',
      severity: 'warning',
      actor: viewer,
      team_owner_id: newManagerId,
      target_type: 'user',
      target_id: agent.id,
      summary: `Moved agent ${agent.full_name} to ${targetManager.full_name}`,
      details: { from_manager_id: prevManagerId, to_manager_id: newManagerId, leads_moved: agentLeads.length },
    });
    saveSandboxDb(db);
  },

  // Configurable Stages / Products / Sources (Master Admin only)
  async saveStage(viewer: Profile, input: { id?: string; name: string; category: StageCategory; sort_order: number; is_active: boolean }): Promise<void> {
    const cleanName = input.name.trim();
    if (cleanName.length < 2) throw new Error('Stage name must be at least 2 characters.');
    const stage_key = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('lead_stages').update({ name: cleanName, category: input.category, sort_order: input.sort_order, is_active: input.is_active }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('lead_stages').insert({ name: cleanName, stage_key, category: input.category, sort_order: input.sort_order, is_active: input.is_active });
        if (error) throw new Error(error.message);
      }
      return;
    }
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin') throw new Error('Unauthorized: only Master Admin can manage stages.');
    const db = loadSandboxDb();
    const clash = db.stages.find((st) => st.id !== input.id && st.name.toLowerCase() === cleanName.toLowerCase());
    if (clash) throw new Error('Another stage already uses this name.');
    const now = new Date().toISOString();
    const targetStageId = input.id ?? uuid();
    if (input.id) {
      const s = db.stages.find((st) => st.id === input.id);
      if (!s) throw new Error('Stage not found.');
      s.name = cleanName;
      s.category = input.category;
      s.sort_order = input.sort_order;
      s.is_active = input.is_active;
      s.updated_at = now;
    } else {
      db.stages.push({ id: targetStageId, name: cleanName, stage_key, category: input.category, sort_order: input.sort_order, is_active: input.is_active, created_at: now, updated_at: now });
    }
    db.stages.sort((a, b) => a.sort_order - b.sort_order);
    appendSandboxAudit(db, {
      event_type: 'stage_updated',
      severity: 'info',
      actor: viewer,
      team_owner_id: null,
      target_type: 'stage',
      target_id: targetStageId,
      summary: `${input.id ? 'Updated' : 'Created'} stage: ${cleanName}`,
      details: { operation: input.id ? 'update' : 'insert', category: input.category, is_active: input.is_active },
    });
    saveSandboxDb(db);
  },

  async deleteStage(viewer: Profile, stageId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('lead_stages').delete().eq('id', stageId);
      if (error) throw new Error(error.message);
      return;
    }
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin') throw new Error('Unauthorized: only Master Admin can delete stages.');
    const db = loadSandboxDb();
    const inUse = db.leads.some((l) => l.current_stage_id === stageId)
      || db.stageHistory.some((h) => h.from_stage_id === stageId || h.to_stage_id === stageId);
    if (inUse) {
      throw new Error('Cannot delete a stage currently used by leads or stage history. Deactivate it instead.');
    }
    const removed = db.stages.find((s) => s.id === stageId);
    db.stages = db.stages.filter((s) => s.id !== stageId);
    if (removed) {
      appendSandboxAudit(db, {
        event_type: 'stage_updated',
        severity: 'warning',
        actor: viewer,
        team_owner_id: null,
        target_type: 'stage',
        target_id: stageId,
        summary: `Deleted stage: ${removed.name}`,
        details: { operation: 'delete', name: removed.name },
      });
    }
    saveSandboxDb(db);
  },

  async saveProduct(viewer: Profile, input: { id?: string; name: string; code: string; category: string; description: string; is_active: boolean }): Promise<void> {
    const cleanName = input.name.trim();
    const cleanCode = input.code.trim().toUpperCase();
    const cleanCategory = input.category.trim() || 'Term';
    if (cleanName.length < 2 || cleanCode.length < 2) {
      throw new Error('Product name and code are required (min 2 characters).');
    }
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('products').update({
          name: cleanName,
          code: cleanCode,
          category: cleanCategory,
          description: input.description.trim(),
          is_active: input.is_active,
        }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('products').insert({
          name: cleanName,
          code: cleanCode,
          category: cleanCategory,
          description: input.description.trim(),
          is_active: input.is_active,
          sort_order: 10,
        });
        if (error) throw new Error(error.message);
      }
      return;
    }
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin') throw new Error('Unauthorized: only Master Admin can manage products.');
    const db = loadSandboxDb();
    const clash = db.products.find(
      (pr) => pr.id !== input.id && (pr.name.toLowerCase() === cleanName.toLowerCase() || pr.code.toLowerCase() === cleanCode.toLowerCase())
    );
    if (clash) throw new Error('Another product already uses this name or code.');
    const now = new Date().toISOString();
    const targetProductId = input.id ?? uuid();
    if (input.id) {
      const p = db.products.find((pr) => pr.id === input.id);
      if (!p) throw new Error('Product not found.');
      Object.assign(p, { name: cleanName, code: cleanCode, category: cleanCategory, description: input.description.trim(), is_active: input.is_active, updated_at: now });
    } else {
      db.products.push({ id: targetProductId, name: cleanName, code: cleanCode, category: cleanCategory, description: input.description.trim(), is_active: input.is_active, sort_order: db.products.length + 1, created_at: now, updated_at: now });
    }
    appendSandboxAudit(db, {
      event_type: 'product_updated',
      severity: 'info',
      actor: viewer,
      team_owner_id: null,
      target_type: 'product',
      target_id: targetProductId,
      summary: `${input.id ? 'Updated' : 'Created'} product: ${cleanName}`,
      details: { operation: input.id ? 'update' : 'insert', code: cleanCode, is_active: input.is_active },
    });
    saveSandboxDb(db);
  },

  async saveSource(viewer: Profile, input: { id?: string; name: string; description: string; is_active: boolean }): Promise<void> {
    const cleanName = input.name.trim();
    if (cleanName.length < 2) {
      throw new Error('Source name must be at least 2 characters.');
    }
    if (isSupabaseConfigured && supabase) {
      if (input.id) {
        const { error } = await supabase.from('lead_sources').update({
          name: cleanName,
          description: input.description.trim(),
          is_active: input.is_active,
        }).eq('id', input.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('lead_sources').insert({
          name: cleanName,
          description: input.description.trim(),
          is_active: input.is_active,
          sort_order: 10,
        });
        if (error) throw new Error(error.message);
      }
      return;
    }
    assertActiveViewer(viewer);
    if (viewer.role !== 'master_admin') throw new Error('Unauthorized: only Master Admin can manage lead sources.');
    const db = loadSandboxDb();
    const clash = db.sources.find((sr) => sr.id !== input.id && sr.name.toLowerCase() === cleanName.toLowerCase());
    if (clash) throw new Error('Another lead source already uses this name.');
    const now = new Date().toISOString();
    const targetSourceId = input.id ?? uuid();
    if (input.id) {
      const s = db.sources.find((sr) => sr.id === input.id);
      if (!s) throw new Error('Source not found.');
      Object.assign(s, { name: cleanName, description: input.description.trim(), is_active: input.is_active, updated_at: now });
    } else {
      db.sources.push({ id: targetSourceId, name: cleanName, description: input.description.trim(), is_active: input.is_active, sort_order: db.sources.length + 1, created_at: now, updated_at: now });
    }
    appendSandboxAudit(db, {
      event_type: 'source_updated',
      severity: 'info',
      actor: viewer,
      team_owner_id: null,
      target_type: 'source',
      target_id: targetSourceId,
      summary: `${input.id ? 'Updated' : 'Created'} source: ${cleanName}`,
      details: { operation: input.id ? 'update' : 'insert', is_active: input.is_active },
    });
    saveSandboxDb(db);
  },

  /** Read-only security audit log reader (strictly blocked for agents and deactivated accounts). */
  async fetchSecurityLogs(viewer: Profile): Promise<SecurityAuditLog[]> {
    assertActiveViewer(viewer);
    if (viewer.role === 'agent') {
      throw new Error('Unauthorized: only Master Admin or DO can view the Security Activity Log.');
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('security_audit_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);
      return (data || []) as SecurityAuditLog[];
    }
    const db = loadSandboxDb();
    return applyRLSToSnapshot(db, viewer).securityLogs;
  },
};

export type { UserRole };
