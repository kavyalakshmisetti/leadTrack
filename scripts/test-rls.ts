/**
 * LeadTrack Automated Proof-of-Security RLS Test Script
 * Usage: npm run test:rls
 *
 * Requires VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and test credentials in .env:
 *   TEST_DO_A_EMAIL / TEST_DO_A_PASSWORD
 *   TEST_DO_B_EMAIL / TEST_DO_B_PASSWORD
 *   TEST_AGENT_A1_EMAIL / TEST_AGENT_A1_PASSWORD
 *   TEST_AGENT_A2_EMAIL / TEST_AGENT_A2_PASSWORD
 *   TEST_AGENT_B1_EMAIL / TEST_AGENT_B1_PASSWORD
 *
 * Covers live PostgreSQL RLS / RPC enforcement for:
 *   TC05, TC06, TC07, TC08, TC09, TC12, TC13, TC17, Soft Archive RPCs, and 0004 security_audit_log.
 */
import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL || '';
const anon = process.env.VITE_SUPABASE_ANON_KEY || '';

if (!url || !anon) {
  console.error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Configure .env before running npm run test:rls.');
  process.exit(1);
}

interface TestResult {
  tc: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function record(tc: string, name: string, passed: boolean, detail: string) {
  results.push({ tc, name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'} [${tc}] ${name} — ${detail}`);
}

async function login(email?: string, password?: string): Promise<{ client: SupabaseClient; userId: string }> {
  if (!email || !password) {
    throw new Error('Missing test account credentials in environment.');
  }
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw new Error(`Login failed for ${email}: ${error?.message || 'no user'}`);
  }
  return { client, userId: data.user.id };
}

async function run() {
  const doA = await login(process.env.TEST_DO_A_EMAIL, process.env.TEST_DO_A_PASSWORD);
  const doB = await login(process.env.TEST_DO_B_EMAIL, process.env.TEST_DO_B_PASSWORD);
  const a1 = await login(process.env.TEST_AGENT_A1_EMAIL, process.env.TEST_AGENT_A1_PASSWORD);
  const a2 = await login(process.env.TEST_AGENT_A2_EMAIL, process.env.TEST_AGENT_A2_PASSWORD);
  const b1 = await login(process.env.TEST_AGENT_B1_EMAIL, process.env.TEST_AGENT_B1_PASSWORD);

  // Read each user's visible leads
  const a1Leads = await a1.client.from('leads').select('id, assigned_agent_id, team_owner_id, mobile_number');
  const a2Leads = await a2.client.from('leads').select('id, assigned_agent_id, team_owner_id, mobile_number');
  const b1Leads = await b1.client.from('leads').select('id, assigned_agent_id, team_owner_id, mobile_number');
  const doALeads = await doA.client.from('leads').select('id, assigned_agent_id, team_owner_id');
  const doBLeads = await doB.client.from('leads').select('id, assigned_agent_id, team_owner_id');

  // TC05: DO-A sees only own team leads (never DO-B leads)
  const doALeak = (doALeads.data || []).some((l) => l.team_owner_id !== doA.userId);
  record('TC05', 'DO-A cannot see DO-B team leads', !doALeak, doALeak ? 'Saw lead outside team' : `All ${(doALeads.data || []).length} rows belong to DO-A`);

  const doBLeak = (doBLeads.data || []).some((l) => l.team_owner_id !== doB.userId);
  record('TC05', 'DO-B cannot see DO-A team leads', !doBLeak, doBLeak ? 'Saw lead outside team' : `All ${(doBLeads.data || []).length} rows belong to DO-B`);

  // TC06: Agent A1 sees only own leads
  const a1Leak = (a1Leads.data || []).some((l) => l.assigned_agent_id !== a1.userId);
  record('TC06', 'Agent A1 sees only own leads', !a1Leak, a1Leak ? 'Saw another agent lead' : `All ${(a1Leads.data || []).length} rows belong to A1`);

  // TC07/TC08: Agent A1 tries to fetch Agent A2 / Agent B1 lead directly by ID
  const targetA2LeadId = a2Leads.data?.[0]?.id;
  if (targetA2LeadId) {
    const crossRead = await a1.client.from('leads').select('id').eq('id', targetA2LeadId);
    record('TC07', 'Agent A1 blocked reading Agent A2 lead by ID', (crossRead.data || []).length === 0, `Returned ${(crossRead.data || []).length} rows`);
  } else {
    record('TC07', 'Agent A1 blocked reading Agent A2 lead by ID', false, 'No lead found for A2 in seed data');
  }

  const targetB1LeadId = b1Leads.data?.[0]?.id;
  if (targetB1LeadId) {
    const crossTeamRead = await a1.client.from('leads').select('id').eq('id', targetB1LeadId);
    record('TC08', 'Agent A1 blocked reading Agent B1 lead via REST API', (crossTeamRead.data || []).length === 0, `Returned ${(crossTeamRead.data || []).length} rows`);
  } else {
    record('TC08', 'Agent A1 blocked reading Agent B1 lead via REST API', false, 'No lead found for B1 in seed data');
  }

  // TC09: Agent A1 attempts self role escalation
  const escalate = await a1.client.from('profiles').update({ role: 'master_admin' }).eq('id', a1.userId);
  record('TC09', 'Agent A1 blocked escalating own role to master_admin', Boolean(escalate.error), escalate.error ? escalate.error.message : 'ERROR: update succeeded!');

  // TC09: Agent A1 attempts to create a product (admin-only action)
  const addProduct = await a1.client.from('products').insert({ name: 'Unauthorized Plan', code: 'HACK-1', category: 'Test' });
  record('TC09', 'Agent A1 blocked inserting catalog product', Boolean(addProduct.error), addProduct.error ? addProduct.error.message : 'ERROR: insert succeeded!');

  // TC12: Privacy-safe duplicate mobile check never leaks private notes or premiums
  const a2Mobile = a2Leads.data?.[0]?.mobile_number;
  if (a2Mobile) {
    const dupRes = await a1.client.rpc('check_team_duplicate_lead', { p_mobile: a2Mobile });
    const payload = (dupRes.data || {}) as Record<string, unknown>;
    const leaked =
      'initial_notes' in payload ||
      'actual_annual_premium' in payload ||
      'expected_annual_premium' in payload ||
      'occupation' in payload ||
      'area' in payload;
    record(
      'TC12',
      'Duplicate check reveals existence only (no private notes/premium)',
      !dupRes.error && payload.exists === true && !leaked,
      dupRes.error ? dupRes.error.message : leaked ? 'Private field leaked!' : `exists=${String(payload.exists)}, keys=${Object.keys(payload).join(',')}`
    );
  } else {
    record('TC12', 'Duplicate check reveals existence only (no private notes/premium)', false, 'No mobile found for A2 in seed data');
  }

  // TC13: Agent A1 attempts to directly mutate immutable stage history
  const stageMutate = await a1.client.from('lead_stage_history').insert({
    lead_id: a1Leads.data?.[0]?.id,
    to_stage_id: null,
    changed_by: a1.userId,
    reason: 'Tampered',
  });
  record('TC13', 'Direct INSERT into lead_stage_history blocked', Boolean(stageMutate.error), stageMutate.error ? stageMutate.error.message : 'ERROR: insert succeeded!');

  // TC17: Meeting visibility isolation (Agent A1 cannot read Agent B1's meetings)
  const b1Meetings = await b1.client.from('meetings').select('id, requested_by, requested_with');
  const b1MeetingId = b1Meetings.data?.[0]?.id;
  if (b1MeetingId) {
    const crossMeeting = await a1.client.from('meetings').select('id').eq('id', b1MeetingId);
    record('TC17', 'Agent A1 blocked reading Agent B1 meeting', (crossMeeting.data || []).length === 0, `Returned ${(crossMeeting.data || []).length} rows`);
  } else {
    record('TC17', 'Agent A1 blocked reading Agent B1 meeting', true, 'No B1 meetings present to cross-read');
  }

  // Soft Archive RPC isolation (Phase A)
  const a1LeadId = a1Leads.data?.[0]?.id;
  if (a1LeadId) {
    const agentArchive = await a1.client.rpc('archive_lead', { p_lead_id: a1LeadId, p_reason: 'Unauthorized test' });
    record('ARCHIVE', 'Agent A1 blocked from archiving own lead', Boolean(agentArchive.error), agentArchive.error ? agentArchive.error.message : 'ERROR: agent archived lead!');

    const doBArchive = await doB.client.rpc('archive_lead', { p_lead_id: a1LeadId, p_reason: 'Cross-team test' });
    record('ARCHIVE', 'DO-B blocked from archiving DO-A team lead', Boolean(doBArchive.error), doBArchive.error ? doBArchive.error.message : 'ERROR: cross-team archive succeeded!');
  } else {
    record('ARCHIVE', 'Soft archive RPC isolation checks', false, 'No lead found for A1 in seed data');
  }

  // Phase C Security Audit Log (0004) isolation & immutability
  const agentLogs = await a1.client.from('security_audit_log').select('id');
  record(
    'AUDIT',
    'Agent A1 receives zero security_audit_log rows',
    !agentLogs.error && (agentLogs.data || []).length === 0,
    agentLogs.error ? agentLogs.error.message : `Returned ${(agentLogs.data || []).length} rows`
  );

  const doALogs = await doA.client.from('security_audit_log').select('id, actor_id, team_owner_id');
  const doALogLeak = (doALogs.data || []).some(
    (row) => row.team_owner_id !== doA.userId && row.actor_id !== doA.userId
  );
  record(
    'AUDIT',
    'DO-A sees only own team / own security_audit_log rows',
    !doALogs.error && !doALogLeak,
    doALogs.error ? doALogs.error.message : doALogLeak ? 'Saw audit entry from another team!' : `All ${(doALogs.data || []).length} rows scoped cleanly`
  );

  const insertAudit = await doA.client.from('security_audit_log').insert({
    event_type: 'auth_sign_in',
    severity: 'info',
    actor_id: doA.userId,
    actor_name: 'Tamper',
    actor_role: 'do',
    team_owner_id: doA.userId,
    target_type: 'session',
    summary: 'Spoofed entry',
    details: {},
  });
  record('AUDIT', 'Direct INSERT into security_audit_log blocked', Boolean(insertAudit.error), insertAudit.error ? insertAudit.error.message : 'ERROR: direct insert succeeded!');

  const existingLogId = doALogs.data?.[0]?.id;
  if (existingLogId) {
    const deleteAudit = await doA.client.from('security_audit_log').delete().eq('id', existingLogId);
    const verifyStillThere = await doA.client.from('security_audit_log').select('id').eq('id', existingLogId);
    record(
      'AUDIT',
      'Direct DELETE from security_audit_log blocked',
      Boolean(deleteAudit.error) || (verifyStillThere.data || []).length === 1,
      deleteAudit.error ? deleteAudit.error.message : `Remaining rows=${(verifyStillThere.data || []).length}`
    );
  }

  // Summary
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} RLS security checks passed.`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('RLS test runner failed:', err);
  process.exit(1);
});
