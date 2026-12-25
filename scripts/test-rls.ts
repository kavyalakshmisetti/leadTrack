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
  const a1Leads = await a1.client.from('leads').select('id, assigned_agent_id, team_owner_id');
  const a2Leads = await a2.client.from('leads').select('id, assigned_agent_id, team_owner_id');
  const b1Leads = await b1.client.from('leads').select('id, assigned_agent_id, team_owner_id');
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

  // TC13: Agent A1 attempts to directly mutate immutable stage history
  const stageMutate = await a1.client.from('lead_stage_history').insert({
    lead_id: a1Leads.data?.[0]?.id,
    to_stage_id: null,
    changed_by: a1.userId,
    reason: 'Tampered',
  });
  record('TC13', 'Direct INSERT into lead_stage_history blocked', Boolean(stageMutate.error), stageMutate.error ? stageMutate.error.message : 'ERROR: insert succeeded!');

  // Summary
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} RLS security checks passed.`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('RLS test runner failed:', err);
  process.exit(1);
});
