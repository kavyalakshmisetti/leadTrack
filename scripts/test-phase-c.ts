/**
 * LeadTrack Phase C Automated Test Suite (Isolated Sandbox + Pure Logic + SQL Policy Audit + SSR Smoke Renders)
 * Usage: npm run test:phase-c
 *
 * Covers:
 *   1. Team Health Monitor (`computeTeamHealth`, archived-lead exclusion, DO scoping, score math, `TeamHealthPage` SSR)
 *   2. Security Activity Log (`sanitizeAuditDetails`, PII masking, IST filtering, real mutation audit entries,
 *      append-only RBAC isolation across Master Admin/DO-A/DO-B/Agent/Deactivated, `0004_security_audit_log.sql` static checks,
 *      `SecurityLogPage` SSR)
 *
 * Uses an in-memory localStorage shim so browser/user data is NEVER modified or deleted.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, String(v));
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
    clear: () => {
      mem.clear();
    },
  },
  configurable: true,
});

import * as ist from '../src/lib/ist';
import { computeTeamHealth, getHealthStatusLabel } from '../src/lib/teamHealth';
import {
  filterSecurityLogs,
  formatAuditDetailsSummary,
  maskSensitiveText,
  sanitizeAuditDetails,
} from '../src/lib/securityAudit';
import { DEMO_IDS } from '../src/data/demoSeed';
import { dataClient, resetSandboxDemoData } from '../src/services/dataClient';
import { ToastProvider } from '../src/hooks/useToast';
import { TeamHealthPage } from '../src/pages/TeamHealthPage';
import { SecurityLogPage } from '../src/pages/SecurityLogPage';
import type { Profile, SecurityAuditLog } from '../src/types/database';
import type { AppSnapshot } from '../src/types/domain';

interface CheckResult {
  feature: string;
  test: string;
  ok: boolean;
  detail: string;
}

const results: CheckResult[] = [];

async function check(feature: string, test: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ feature, test, ok: true, detail: 'PASS' });
  } catch (err) {
    results.push({
      feature,
      test,
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

async function run(): Promise<void> {
  resetSandboxDemoData();

  const masterViewer: Profile = {
    id: DEMO_IDS.masterAdmin,
    email: 'admin@leadtrack.demo',
    full_name: 'Rajesh Nair',
    phone: '9849000001',
    role: 'master_admin',
    manager_do_id: null,
    is_active: true,
    deactivated_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  const fullSnap = await dataClient.fetchSnapshot(masterViewer);
  const masterAdmin = fullSnap.profiles.find((p) => p.id === DEMO_IDS.masterAdmin)!;
  const doA = fullSnap.profiles.find((p) => p.id === DEMO_IDS.doA)!;
  const doB = fullSnap.profiles.find((p) => p.id === DEMO_IDS.doB)!;
  const agentA1 = fullSnap.profiles.find((p) => p.id === DEMO_IDS.agentA1)!;
  const agentA2 = fullSnap.profiles.find((p) => p.id === DEMO_IDS.agentA2)!;
  const currentMonth = ist.getCurrentISTMonthKey();

  // -------------------------------------------------------------------------
  // 1. TEAM HEALTH MONITOR TESTS
  // -------------------------------------------------------------------------
  await check('Team Health Monitor', 'Computes valid 0-100 health scores, reasons, sorting (worst first), and team rollups', () => {
    const report = computeTeamHealth(fullSnap, currentMonth);
    assert.ok(report.agents.length >= 3);
    assert.equal(
      report.overview.healthyCount + report.overview.watchCount + report.overview.atRiskCount,
      report.overview.totalAgents
    );

    for (let i = 0; i < report.agents.length; i++) {
      const row = report.agents[i];
      assert.ok(Number.isFinite(row.healthScore));
      assert.ok(row.healthScore >= 0 && row.healthScore <= 100);
      assert.ok(row.reasons.length >= 1);
      if (i > 0) {
        assert.ok(report.agents[i - 1].healthScore <= row.healthScore);
      }
    }

    assert.ok(report.teams.length >= 2);
    const totalFromTeams = report.teams.reduce((s, t) => s + t.activeAgents, 0);
    assert.equal(totalFromTeams, report.overview.totalAgents);
    assert.equal(getHealthStatusLabel('at_risk'), 'At Risk');
    assert.equal(getHealthStatusLabel('watch'), 'Watch');
    assert.equal(getHealthStatusLabel('healthy'), 'Healthy');
  });

  await check('Team Health Monitor', 'Excludes archived leads and respects DO team filter strictly', () => {
    const openStage = fullSnap.stages.find((s) => s.category === 'open')!;
    const oldTs = '2025-01-01T00:00:00.000Z';

    const withArchived: AppSnapshot = {
      ...fullSnap,
      leads: [
        ...fullSnap.leads,
        {
          id: 'arch-stale-test',
          lead_code: 'LT-ARCH-99',
          client_request_id: null,
          customer_name: 'Archived Stale',
          mobile_number: '9999988888',
          area: 'Test',
          occupation: 'Test',
          source_id: fullSnap.sources[0].id,
          product_id: fullSnap.products[0].id,
          expected_annual_premium: 50000,
          actual_annual_premium: null,
          current_stage_id: openStage.id,
          assigned_agent_id: agentA1.id,
          team_owner_id: doA.id,
          created_by: agentA1.id,
          issued_by_agent_id: null,
          policy_issued_at: null,
          closed_at: null,
          initial_notes: '',
          next_followup_date: '2025-01-02',
          last_activity_at: oldTs,
          archived_at: '2026-01-01T00:00:00.000Z',
          archived_by: doA.id,
          archive_reason: 'Duplicate',
          created_at: oldTs,
          updated_at: oldTs,
        },
      ],
    };

    const baseline = computeTeamHealth(fullSnap, currentMonth, { doFilterId: doA.id });
    const afterArchived = computeTeamHealth(withArchived, currentMonth, { doFilterId: doA.id });
    assert.equal(baseline.overview.totalOpenLeads, afterArchived.overview.totalOpenLeads);
    assert.equal(baseline.overview.totalStaleLeads, afterArchived.overview.totalStaleLeads);
    assert.equal(baseline.overview.totalOverdueFollowups, afterArchived.overview.totalOverdueFollowups);
    assert.ok(baseline.agents.every((a) => a.managerId === doA.id));
  });

  await check('Team Health Monitor', 'Handles empty agent roster without NaN', () => {
    const emptySnap: AppSnapshot = { ...fullSnap, profiles: [masterAdmin], leads: [] };
    const report = computeTeamHealth(emptySnap, currentMonth);
    assert.equal(report.overview.totalAgents, 0);
    assert.equal(report.overview.averageScore, 0);
    assert.equal(report.teams.length, 0);
  });

  await check('Team Health Monitor', 'TeamHealthPage SSR renders correctly for Master Admin, DO, and blocks Agent', () => {
    const htmlMaster = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TeamHealthPage, {
          viewer: masterAdmin,
          snapshot: fullSnap,
          selectedMonth: currentMonth,
          onDrillDown: () => undefined,
        })
      )
    );
    assert.ok(htmlMaster.includes('Team Health Monitor'));
    assert.ok(htmlMaster.includes('Team Health by Development Officer'));
    assert.ok(!htmlMaster.includes('NaN'));

    const htmlAgent = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TeamHealthPage, {
          viewer: agentA1,
          snapshot: fullSnap,
          selectedMonth: currentMonth,
          onDrillDown: () => undefined,
        })
      )
    );
    assert.ok(htmlAgent.includes('Restricted View'));
    assert.ok(!htmlAgent.includes('Agent Health Score (0–100)'));
  });

  // -------------------------------------------------------------------------
  // 2. SECURITY ACTIVITY LOG TESTS
  // -------------------------------------------------------------------------
  await check('Security Activity Log', 'sanitizeAuditDetails strips secrets/notes and masks mobile numbers & emails', () => {
    const sanitized = sanitizeAuditDetails({
      password: 'SecretPassword123!',
      access_token: 'jwt.abc.def',
      authorization: 'Bearer xyz',
      service_role_key: 'sb_secret_123',
      initial_notes: 'Private customer salary details',
      content: 'Private call note',
      lead_code: 'LT-2026-1001',
      reason: 'Duplicate for 9849012345 contact rahul.kumar@example.com',
      count: 3,
      flag: true,
      broken: Number.NaN,
    });

    assert.equal('password' in sanitized, false);
    assert.equal('access_token' in sanitized, false);
    assert.equal('authorization' in sanitized, false);
    assert.equal('service_role_key' in sanitized, false);
    assert.equal('initial_notes' in sanitized, false);
    assert.equal('content' in sanitized, false);
    assert.equal(sanitized.lead_code, 'LT-2026-1001');
    assert.equal(sanitized.count, 3);
    assert.equal(sanitized.flag, true);
    assert.equal(sanitized.broken, null);
    assert.ok(String(sanitized.reason).includes('XXXXXX2345'));
    assert.ok(!String(sanitized.reason).includes('9849012345'));
    assert.ok(String(sanitized.reason).includes('r***@example.com'));
    assert.ok(!String(sanitized.reason).includes('rahul.kumar@example.com'));

    assert.equal(maskSensitiveText('Call 9876543210'), 'Call XXXXXX3210');
    assert.ok(!formatAuditDetailsSummary(sanitized).includes('9849012345'));
  });

  await check('Security Activity Log', 'filterSecurityLogs enforces IST date boundaries, event type, severity, and search', () => {
    const logs: SecurityAuditLog[] = [
      {
        id: 'sl-1',
        event_type: 'lead_archived',
        severity: 'warning',
        actor_id: doA.id,
        actor_name: 'Srinivas Rao (DO-A)',
        actor_role: 'do',
        team_owner_id: doA.id,
        target_type: 'lead',
        target_id: 'ld-1',
        summary: 'Soft-archived lead LT-2026-1001',
        details: { lead_code: 'LT-2026-1001', reason: 'Duplicate' },
        created_at: '2026-06-15T18:45:00.000Z', // 2026-06-16 00:15 IST!
      },
      {
        id: 'sl-2',
        event_type: 'user_role_changed',
        severity: 'critical',
        actor_id: masterAdmin.id,
        actor_name: 'Rajesh Nair',
        actor_role: 'master_admin',
        team_owner_id: doB.id,
        target_type: 'user',
        target_id: doB.id,
        summary: 'Changed role test',
        details: { from_role: 'agent', to_role: 'do' },
        created_at: '2026-06-15T10:00:00.000Z', // 2026-06-15 15:30 IST
      },
      {
        id: 'sl-bad',
        event_type: 'auth_sign_in',
        severity: 'info',
        actor_id: doA.id,
        actor_name: 'Bad Ts',
        actor_role: 'do',
        team_owner_id: doA.id,
        target_type: 'session',
        target_id: doA.id,
        summary: 'Bad timestamp event',
        details: {},
        created_at: 'invalid-date',
      },
    ];

    const onJune16 = filterSecurityLogs(logs, { search: '', eventType: '', severity: '', dateFrom: '2026-06-16', dateTo: '2026-06-16' });
    assert.deepEqual(onJune16.map((l) => l.id), ['sl-1']);

    const criticalOnly = filterSecurityLogs(logs, { search: '', eventType: '', severity: 'critical', dateFrom: '', dateTo: '' });
    assert.deepEqual(criticalOnly.map((l) => l.id), ['sl-2']);

    const bySearch = filterSecurityLogs(logs, { search: 'LT-2026-1001', eventType: '', severity: '', dateFrom: '', dateTo: '' });
    assert.deepEqual(bySearch.map((l) => l.id), ['sl-1']);
  });

  await check('Security Activity Log', 'Real sandbox mutations append audit logs and enforce Master Admin / DO / Agent / Deactivated isolation', async () => {
    resetSandboxDemoData();
    const adminSnapBefore = await dataClient.fetchSnapshot(masterAdmin);
    const targetLead = adminSnapBefore.leads.find((l) => l.team_owner_id === doA.id && !l.archived_at)!;

    // Archive, restore, deactivate agent A2, reactivate agent A2
    await dataClient.archiveLead(doA, targetLead.id, 'Audit test 9849012345');
    await dataClient.restoreLead(doA, targetLead.id);
    await dataClient.toggleUserActive(doA, agentA2.id, false);
    await dataClient.toggleUserActive(doA, agentA2.id, true);

    // Master Admin sees all events including DO-A and DO-B
    const masterLogs = await dataClient.fetchSecurityLogs(masterAdmin);
    assert.ok(masterLogs.some((l) => l.event_type === 'lead_archived' && l.target_id === targetLead.id));
    assert.ok(masterLogs.some((l) => l.event_type === 'lead_restored' && l.target_id === targetLead.id));
    assert.ok(masterLogs.some((l) => l.event_type === 'user_deactivated' && l.target_id === agentA2.id));
    assert.ok(masterLogs.some((l) => l.event_type === 'user_reactivated' && l.target_id === agentA2.id));

    // Verify phone number inside archive reason was masked automatically
    const archivedLog = masterLogs.find((l) => l.event_type === 'lead_archived' && l.target_id === targetLead.id)!;
    assert.ok(!String(archivedLog.details.reason).includes('9849012345'));
    assert.ok(String(archivedLog.details.reason).includes('XXXXXX2345'));

    // DO-A sees DO-A logs only (never DO-B)
    const doALogs = await dataClient.fetchSecurityLogs(doA);
    assert.ok(doALogs.length >= 4);
    assert.ok(doALogs.every((l) => l.team_owner_id === doA.id || l.actor_id === doA.id));

    // DO-B never sees DO-A's archive/deactivation logs
    const doBLogs = await dataClient.fetchSecurityLogs(doB);
    assert.ok(!doBLogs.some((l) => l.event_type === 'lead_archived' && l.target_id === targetLead.id));
    assert.ok(!doBLogs.some((l) => l.event_type === 'user_deactivated' && l.target_id === agentA2.id));

    // Agent is strictly blocked from reading security logs (both snapshot & fetchSecurityLogs)
    const agentSnap = await dataClient.fetchSnapshot(agentA1);
    assert.equal(agentSnap.securityLogs.length, 0);
    await assert.rejects(() => dataClient.fetchSecurityLogs(agentA1), /Unauthorized/);

    // Deactivated user is strictly blocked
    const inactiveDo: Profile = { ...doA, is_active: false };
    await assert.rejects(() => dataClient.fetchSecurityLogs(inactiveDo), /deactivated/);

    // Ensure no client mutation/delete methods exist on dataClient for security logs
    const clientRecord = dataClient as Record<string, unknown>;
    assert.equal('deleteSecurityLog' in clientRecord, false);
    assert.equal('updateSecurityLog' in clientRecord, false);
    assert.equal('clearSecurityLogs' in clientRecord, false);
  });

  await check('Security Activity Log', 'SQL migration 0004 enforces RLS, denies direct writes/updates/deletes, and locks internal helper', () => {
    const sql = fs.readFileSync('supabase/migrations/0004_security_audit_log.sql', 'utf8');
    assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(sql.includes('FOR INSERT WITH CHECK (false)'));
    assert.ok(sql.includes('FOR UPDATE USING (false)'));
    assert.ok(sql.includes('FOR DELETE USING (false)'));
    assert.ok(sql.includes('trg_security_audit_immutable'));
    assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.record_security_event'));
    assert.ok(sql.includes('FROM PUBLIC, anon, authenticated'));
    assert.ok(sql.includes('trg_audit_profiles'));
    assert.ok(sql.includes('trg_audit_leads_security'));
    assert.ok(sql.includes('trg_audit_meetings'));
    assert.ok(sql.includes('trg_audit_targets'));
    assert.ok(sql.includes('trg_audit_stages'));
    assert.ok(sql.includes('trg_audit_products'));
    assert.ok(sql.includes('trg_audit_sources'));
  });

  await check('Security Activity Log', 'SecurityLogPage SSR renders for Master Admin/DO and restricts Agent', () => {
    const htmlMaster = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(SecurityLogPage, {
          viewer: masterAdmin,
          snapshot: fullSnap,
        })
      )
    );
    assert.ok(htmlMaster.includes('Security Activity Log'));
    assert.ok(htmlMaster.includes('Append-only audit trail'));
    assert.ok(htmlMaster.includes('Export CSV'));

    const htmlAgent = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(SecurityLogPage, {
          viewer: agentA1,
          snapshot: fullSnap,
        })
      )
    );
    assert.ok(htmlAgent.includes('Access Restricted'));
    assert.ok(!htmlAgent.includes('Export CSV'));
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log('\nLeadTrack Phase C Automated Test Results');
  console.log('========================================');
  for (const r of results) {
    console.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.feature} — ${r.test}${r.ok ? '' : ` :: ${r.detail}`}`);
  }
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

void run();
