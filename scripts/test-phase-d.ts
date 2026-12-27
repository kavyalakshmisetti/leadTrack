/**
 * LeadTrack Phase D Automated Test Suite (Offline Sync Engine + Funnel/Rankings + PWA/Deployment Static Audit + SSR)
 * Usage: npm run test:phase-d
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
import {
  filterOutboxForViewer,
  generateClientRequestId,
  isValidUuidV4,
  sanitizeConflictInfo,
  syncOutboxBatch,
} from '../src/lib/syncEngine';
import { buildConversionFunnel, buildTeamRankings } from '../src/lib/funnel';
import { computeLeadPriority, isLeadStale } from '../src/lib/priority';
import { DEMO_IDS } from '../src/data/demoSeed';
import { computeTargetActualsIST, dataClient, resetSandboxDemoData } from '../src/services/dataClient';
import { ToastProvider } from '../src/hooks/useToast';
import { OfflineQueuePage } from '../src/pages/OfflineQueuePage';
import { AnalyticsPage } from '../src/pages/AnalyticsPage';
import type { LeadStage, Profile } from '../src/types/database';
import type { AppSnapshot, DuplicateCheckResult, EnrichedLead, OfflineOutboxItem } from '../src/types/domain';

interface CheckResult {
  test: string;
  ok: boolean;
  detail: string;
}

const results: CheckResult[] = [];

async function check(test: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ test, ok: true, detail: 'PASS' });
  } catch (err) {
    results.push({ test, ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
}

function makeEnriched(snap: AppSnapshot): EnrichedLead[] {
  const stageMap = new Map(snap.stages.map((s) => [s.id, s]));
  const productMap = new Map(snap.products.map((p) => [p.id, p]));
  const sourceMap = new Map(snap.sources.map((s) => [s.id, s]));
  const profileMap = new Map(snap.profiles.map((p) => [p.id, p]));
  return snap.leads.map((lead) => {
    const stage = stageMap.get(lead.current_stage_id);
    return {
      ...lead,
      stageName: stage?.name ?? 'Unknown',
      stageCategory: stage?.category ?? 'open',
      productName: productMap.get(lead.product_id)?.name ?? 'Unknown',
      sourceName: sourceMap.get(lead.source_id)?.name ?? 'Unknown',
      agentName: profileMap.get(lead.assigned_agent_id)?.full_name ?? 'Agent',
      teamOwnerName: profileMap.get(lead.team_owner_id)?.full_name ?? 'Team',
      daysInactive: ist.daysSinceTimestamp(lead.last_activity_at),
      isStale: isLeadStale(lead, stage),
      priority: computeLeadPriority(lead, stage, undefined, 0),
    };
  });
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
  const agentA1 = fullSnap.profiles.find((p) => p.id === DEMO_IDS.agentA1)!;
  const doA = fullSnap.profiles.find((p) => p.id === DEMO_IDS.doA)!;
  const currentMonth = ist.getCurrentISTMonthKey();
  const sampleProductId = fullSnap.products[0].id;
  const sampleSourceId = fullSnap.sources[0].id;
  const sampleStageId = fullSnap.stages.find((s) => s.category === 'open')!.id;

  const basePayload = {
    customer_name: 'Offline Test Customer',
    mobile_number: '9876501234',
    area: 'Gachibowli',
    occupation: 'Architect',
    source_id: sampleSourceId,
    product_id: sampleProductId,
    expected_annual_premium: 45000,
    current_stage_id: sampleStageId,
    initial_notes: 'Confidential customer note never leaked',
    next_followup_date: ist.getTodayIST(),
  };

  // 1. UUID v4 generation (native + fallback)
  await check('Offline Sync — generateClientRequestId produces valid unique UUID v4 (native & fallback)', () => {
    const id1 = generateClientRequestId();
    const id2 = generateClientRequestId();
    assert.equal(isValidUuidV4(id1), true);
    assert.equal(isValidUuidV4(id2), true);
    assert.notEqual(id1, id2);
    assert.equal(isValidUuidV4('off-12345-abc'), false);

    // Test fallback path when randomUUID is missing (older WebView)
    const origCrypto = globalThis.crypto;
    const origRandomUuid = origCrypto?.randomUUID;
    try {
      if (origCrypto) {
        Object.defineProperty(origCrypto, 'randomUUID', { value: undefined, configurable: true });
      }
      const fallbackId = generateClientRequestId();
      assert.equal(isValidUuidV4(fallbackId), true);
    } finally {
      if (origCrypto && origRandomUuid !== undefined) {
        Object.defineProperty(origCrypto, 'randomUUID', { value: origRandomUuid, configurable: true });
      }
    }
  });

  // 2. Sync engine: idempotency, conflict stripping, error retention, retry, cross-user isolation
  await check('Offline Sync — handles success, alreadySynced, conflict privacy, errors, retry, and cross-user isolation', async () => {
    const store = new Map<string, OfflineOutboxItem>();
    const okId = generateClientRequestId();
    const alreadyId = generateClientRequestId();
    const conflictId = generateClientRequestId();
    const errId = generateClientRequestId();
    const otherUserId = generateClientRequestId();
    const badId = 'not-a-uuid';

    const items: OfflineOutboxItem[] = [
      { client_request_id: okId, owner_user_id: agentA1.id, payload: basePayload, created_at: '2026-12-01T00:00:00.000Z', sync_status: 'pending' },
      { client_request_id: alreadyId, owner_user_id: agentA1.id, payload: { ...basePayload, mobile_number: '9876501235' }, created_at: '2026-12-01T00:01:00.000Z', sync_status: 'pending' },
      { client_request_id: conflictId, owner_user_id: agentA1.id, payload: { ...basePayload, mobile_number: '9876501236' }, created_at: '2026-12-01T00:02:00.000Z', sync_status: 'pending' },
      { client_request_id: errId, owner_user_id: agentA1.id, payload: { ...basePayload, mobile_number: '9876501237' }, created_at: '2026-12-01T00:03:00.000Z', sync_status: 'pending' },
      { client_request_id: otherUserId, owner_user_id: doA.id, payload: { ...basePayload, mobile_number: '9876501238' }, created_at: '2026-12-01T00:04:00.000Z', sync_status: 'pending' },
      { client_request_id: badId, owner_user_id: agentA1.id, payload: { ...basePayload, mobile_number: '9876501239' }, created_at: '2026-12-01T00:05:00.000Z', sync_status: 'pending' },
    ];
    for (const item of items) store.set(item.client_request_id, item);

    assert.equal(filterOutboxForViewer(items, agentA1.id).length, 5);

    let failErrOnce = true;
    const res1 = await syncOutboxBatch(agentA1.id, items, {
      createLead: async (payload) => {
        if (payload.client_request_id === alreadyId) {
          return { lead: fullSnap.leads[0], alreadySynced: true };
        }
        if (payload.client_request_id === conflictId) {
          const e = new Error('Duplicate mobile in DO team') as Error & { duplicate?: DuplicateCheckResult & { initial_notes?: string } };
          e.duplicate = {
            exists: true,
            lead_code: 'LT-2026-9999',
            is_own_lead: false,
            assigned_agent_name: 'Kiran Kumar',
            stage_name: 'Contacted',
            created_at: '2026-11-15T05:30:00.000Z',
            initial_notes: 'SECRET_NOTE_MUST_NOT_PERSIST',
          };
          throw e;
        }
        if (payload.client_request_id === errId && failErrOnce) {
          failErrOnce = false;
          throw new Error('Temporary network timeout');
        }
        return { lead: fullSnap.leads[0], alreadySynced: false };
      },
      saveItem: async (item) => {
        store.set(item.client_request_id, item);
      },
      removeItem: async (id) => {
        store.delete(id);
      },
    });

    assert.equal(res1.syncedCount, 1);
    assert.equal(res1.alreadySyncedCount, 1);
    assert.equal(res1.conflictCount, 1);
    assert.equal(res1.errorCount, 2);
    assert.equal(store.has(okId), false);
    assert.equal(store.has(alreadyId), false);
    assert.equal(store.has(otherUserId), true, 'Other user item must never be touched');

    const conflictSaved = store.get(conflictId)!;
    assert.equal(conflictSaved.sync_status, 'conflict');
    assert.equal(JSON.stringify(conflictSaved.conflict_info).includes('SECRET_NOTE_MUST_NOT_PERSIST'), false);
    assert.equal(sanitizeConflictInfo({ exists: false }).exists, false);

    const errSaved = store.get(errId)!;
    assert.equal(errSaved.sync_status, 'error');
    assert.equal(store.get(badId)!.sync_status, 'error');

    // Explicit retry of error item succeeds cleanly
    const res2 = await syncOutboxBatch(
      agentA1.id,
      [...store.values()],
      {
        createLead: async () => ({ lead: fullSnap.leads[0] }),
        saveItem: async (item) => {
          store.set(item.client_request_id, item);
        },
        removeItem: async (id) => {
          store.delete(id);
        },
      },
      { includeErrors: true, onlyId: errId }
    );
    assert.equal(res2.syncedCount, 1);
    assert.equal(store.has(errId), false);
  });

  // 3. Offline Sync — single-flight lock prevents double submission
  await check('Offline Sync — single-flight lock prevents overlapping batch syncs', async () => {
    const id = generateClientRequestId();
    const item: OfflineOutboxItem = {
      client_request_id: id,
      owner_user_id: agentA1.id,
      payload: basePayload,
      created_at: '2026-12-01T00:00:00.000Z',
      sync_status: 'pending',
    };
    let calls = 0;
    const deps = {
      createLead: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return { lead: fullSnap.leads[0] };
      },
      saveItem: async () => {},
      removeItem: async () => {},
    };

    const [a, b] = await Promise.all([
      syncOutboxBatch(agentA1.id, [item], deps),
      syncOutboxBatch(agentA1.id, [item], deps),
    ]);
    assert.equal(calls, 1);
    assert.equal(a.wasLocked || b.wasLocked, true);
  });

  // 4. OfflineQueuePage SSR (empty, conflict metadata without private notes, error Retry)
  await check('OfflineQueuePage SSR — renders empty state, conflict details (no private notes), and Retry button', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(OfflineQueuePage, {
          viewer: agentA1,
          outbox: [],
          onSynced: async () => {},
          onOutboxChanged: async () => {},
        })
      )
    );
    assert.match(emptyHtml, /Offline queue is empty/i);

    const queueItems: OfflineOutboxItem[] = [
      {
        client_request_id: generateClientRequestId(),
        owner_user_id: agentA1.id,
        payload: basePayload,
        created_at: '2026-12-01T05:30:00.000Z',
        sync_status: 'conflict',
        conflict_info: {
          exists: true,
          lead_code: 'LT-2026-7777',
          is_own_lead: false,
          assigned_agent_name: 'Kiran Kumar',
          stage_name: 'Canvassing',
          created_at: '2026-11-10T05:30:00.000Z',
        },
        error_message: 'Duplicate mobile in DO team',
      },
      {
        client_request_id: generateClientRequestId(),
        owner_user_id: agentA1.id,
        payload: { ...basePayload, customer_name: 'Retry Lead Person', mobile_number: '9876501299' },
        created_at: '2026-12-01T06:30:00.000Z',
        sync_status: 'error',
        error_message: 'Network timeout',
      },
    ];

    const populatedHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(OfflineQueuePage, {
          viewer: agentA1,
          outbox: queueItems,
          onSynced: async () => {},
          onOutboxChanged: async () => {},
        })
      )
    );
    assert.match(populatedHtml, /LT-2026-7777/);
    assert.match(populatedHtml, /Kiran Kumar/);
    assert.match(populatedHtml, /Private notes are hidden/i);
    assert.match(populatedHtml, /Retry/);
    assert.equal(populatedHtml.includes('Confidential customer note never leaked'), false);
  });

  // 5. Conversion Funnel & Team Rankings (category-driven, archived excluded, zero NaN)
  await check('Conversion Funnel — uses stage category/history, custom names, excludes archived, zero NaN', () => {
    const customStages: LeadStage[] = [
      { id: 'st-1', name: 'Lead In', stage_key: 'lead_in', category: 'open', sort_order: 1, is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'st-2', name: 'Consultation', stage_key: 'consult', category: 'open', sort_order: 2, is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'st-3', name: 'Closed Deal', stage_key: 'closed_deal', category: 'won', sort_order: 3, is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'st-4', name: 'Dropped', stage_key: 'dropped', category: 'lost', sort_order: 4, is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    ];
    const base = fullSnap.leads[0];
    const leads: EnrichedLead[] = [
      { ...base, id: 'l1', current_stage_id: 'st-3', stageCategory: 'won', stageName: 'Closed Deal', archived_at: null, productName: '', sourceName: '', agentName: '', teamOwnerName: '', daysInactive: 0, isStale: false, priority: { tier: 'low', score: 0, reason: '' } },
      { ...base, id: 'l2', current_stage_id: 'st-2', stageCategory: 'open', stageName: 'Consultation', archived_at: null, productName: '', sourceName: '', agentName: '', teamOwnerName: '', daysInactive: 0, isStale: false, priority: { tier: 'low', score: 0, reason: '' } },
      { ...base, id: 'l3', current_stage_id: 'st-4', stageCategory: 'lost', stageName: 'Dropped', archived_at: null, productName: '', sourceName: '', agentName: '', teamOwnerName: '', daysInactive: 0, isStale: false, priority: { tier: 'low', score: 0, reason: '' } },
      { ...base, id: 'l-arch', current_stage_id: 'st-3', stageCategory: 'won', stageName: 'Closed Deal', archived_at: '2026-12-01T00:00:00Z', productName: '', sourceName: '', agentName: '', teamOwnerName: '', daysInactive: 0, isStale: false, priority: { tier: 'low', score: 0, reason: '' } },
    ];
    const history = [
      { id: 'h1', lead_id: 'l1', from_stage_id: null, to_stage_id: 'st-1', changed_by: agentA1.id, reason: '', changed_at: '2026-12-01T00:00:00Z' },
      { id: 'h2', lead_id: 'l1', from_stage_id: 'st-1', to_stage_id: 'st-2', changed_by: agentA1.id, reason: '', changed_at: '2026-12-02T00:00:00Z' },
      { id: 'h3', lead_id: 'l1', from_stage_id: 'st-2', to_stage_id: 'st-3', changed_by: agentA1.id, reason: '', changed_at: '2026-12-03T00:00:00Z' },
      { id: 'h4', lead_id: 'l2', from_stage_id: null, to_stage_id: 'st-1', changed_by: agentA1.id, reason: '', changed_at: '2026-12-01T00:00:00Z' },
      { id: 'h5', lead_id: 'l2', from_stage_id: 'st-1', to_stage_id: 'st-2', changed_by: agentA1.id, reason: '', changed_at: '2026-12-02T00:00:00Z' },
      { id: 'h-arch', lead_id: 'l-arch', from_stage_id: null, to_stage_id: 'st-3', changed_by: agentA1.id, reason: '', changed_at: '2026-12-01T00:00:00Z' },
    ];
    const funnel = buildConversionFunnel(customStages, leads, history);
    assert.equal(funnel.totalActiveLeads, 3);
    assert.equal(funnel.wonLeads, 1);
    assert.equal(funnel.lostLeads, 1);
    assert.equal(funnel.steps.map((s) => s.stageName).join(','), 'Lead In,Consultation,Closed Deal');
    assert.equal(funnel.steps[0].reachedCount, 2);
    assert.equal(funnel.steps[1].reachedCount, 2);
    assert.equal(funnel.steps[2].reachedCount, 1);

    const emptyFunnel = buildConversionFunnel([], [], []);
    assert.equal(Number.isNaN(emptyFunnel.winRatePct), false);
    assert.equal(emptyFunnel.totalActiveLeads, 0);
  });

  await check('Team Rankings — ranks DO teams accurately and handles empty dataset cleanly', () => {
    const activeSnap: AppSnapshot = { ...fullSnap, leads: fullSnap.leads.filter((l) => !l.archived_at) };
    const actuals = computeTargetActualsIST(activeSnap, currentMonth);
    const rankings = buildTeamRankings(activeSnap, actuals, currentMonth);
    assert.ok(rankings.length >= 2);
    for (let i = 1; i < rankings.length; i += 1) {
      assert.ok(rankings[i - 1].actualPremium >= rankings[i].actualPremium);
    }

    const emptySnap: AppSnapshot = {
      profiles: [],
      products: [],
      sources: [],
      stages: [],
      leads: [],
      stageHistory: [],
      notes: [],
      visits: [],
      followups: [],
      meetings: [],
      targets: [],
      reassignments: [],
      securityLogs: [],
    };
    const emptyRankings = buildTeamRankings(emptySnap, new Map(), currentMonth);
    assert.equal(emptyRankings.length, 0);
  });

  // 6. AnalyticsPage SSR (Master Admin + Empty State)
  await check('AnalyticsPage SSR — renders Stage Conversion Funnel, DO Team Ranking, Agent Ranking, and empty state', () => {
    const activeSnap: AppSnapshot = { ...fullSnap, leads: fullSnap.leads.filter((l) => !l.archived_at) };
    const html = renderToStaticMarkup(
      React.createElement(AnalyticsPage, {
        viewer: masterViewer,
        snapshot: activeSnap,
        enrichedLeads: makeEnriched(activeSnap),
        selectedMonth: currentMonth,
      })
    );
    assert.match(html, /Stage Conversion Funnel/);
    assert.match(html, /DO Team Ranking/);
    assert.match(html, /Agent Ranking/);
    assert.equal(html.includes('NaN'), false);

    const emptySnap: AppSnapshot = {
      profiles: [],
      products: [],
      sources: [],
      stages: [],
      leads: [],
      stageHistory: [],
      notes: [],
      visits: [],
      followups: [],
      meetings: [],
      targets: [],
      reassignments: [],
      securityLogs: [],
    };
    const emptyHtml = renderToStaticMarkup(
      React.createElement(AnalyticsPage, {
        viewer: masterViewer,
        snapshot: emptySnap,
        enrichedLeads: [],
        selectedMonth: currentMonth,
      })
    );
    assert.match(emptyHtml, /No funnel data yet/);
    assert.equal(emptyHtml.includes('NaN'), false);
  });

  // 7. PWA Compliance & Deployment Readiness Static Audit
  await check('PWA & Config Audit — manifest, icons, NetworkOnly API rules, mobile install button, and vercel.json', () => {
    const viteCfg = fs.readFileSync('vite.config.ts', 'utf8');
    assert.match(viteCfg, /registerType:\s*'prompt'/);
    assert.match(viteCfg, /short_name:\s*'LeadTrack'/);
    assert.match(viteCfg, /purpose:\s*'any'/);
    assert.match(viteCfg, /purpose:\s*'maskable'/);
    assert.match(viteCfg, /handler:\s*'NetworkOnly'/);
    assert.equal(viteCfg.includes('__dirname'), false, 'vite.config.ts should not use __dirname');

    for (const file of [
      'public/icon.svg',
      'public/pwa-192x192.png',
      'public/pwa-512x512.png',
      'public/pwa-maskable-512x512.png',
      'public/apple-touch-icon.png',
    ]) {
      assert.equal(fs.existsSync(file), true, `Missing PWA asset: ${file}`);
    }

    const indexHtml = fs.readFileSync('index.html', 'utf8');
    assert.match(indexHtml, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
    assert.match(indexHtml, /rel="icon" type="image\/svg\+xml" href="\/icon\.svg"/);
    assert.match(indexHtml, /viewport-fit=cover/);

    const appShell = fs.readFileSync('src/components/layout/AppShell.tsx', 'utf8');
    assert.match(appShell, /sm:hidden[\s\S]{0,120}<PWAInstallButton/);

    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8')) as {
      framework?: string;
      outputDirectory?: string;
      rewrites: Array<{ source: string; destination: string }>;
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };
    assert.equal(vercel.framework, 'vite');
    assert.equal(vercel.outputDirectory, 'dist');
    assert.ok(vercel.rewrites.some((r) => r.source.includes('(?!api/)') && r.destination === '/index.html'));
    assert.ok(vercel.headers.some((h) => h.source === '/sw.js'));
    assert.ok(vercel.headers.some((h) => h.source === '/manifest.webmanifest'));
  });

  // 8. Proof-of-Security script & README TC01–TC28 audit
  await check('Docs & RLS Script Audit — test-rls covers 0004/archive/TC12/TC17 and README lists 0001-0004 & TC01-TC28', () => {
    const rlsScript = fs.readFileSync('scripts/test-rls.ts', 'utf8');
    for (const token of ['TC05', 'TC06', 'TC07', 'TC08', 'TC09', 'TC12', 'TC13', 'TC17', 'archive_lead', 'security_audit_log']) {
      assert.ok(rlsScript.includes(token), `test-rls.ts missing ${token}`);
    }

    const readme = fs.readFileSync('README.md', 'utf8');
    for (const mig of ['0001_initial_schema.sql', '0002_rls_policies.sql', '0003_rpc_functions.sql', '0004_security_audit_log.sql']) {
      assert.ok(readme.includes(mig), `README.md missing ${mig}`);
    }
    for (let i = 1; i <= 28; i += 1) {
      const tc = `TC${String(i).padStart(2, '0')}`;
      assert.ok(readme.includes(`| ${tc} |`), `README.md missing individual row for ${tc}`);
    }
  });

  // 9. Must Have Audit Fixes (DB triggers, offline won premium sync, API hardening, pure-IST month keys)
  await check('Must Have Audit Fixes — DB triggers, sync_offline_lead premium, API hardening, and seed.sql docs', () => {
    const m1 = fs.readFileSync('supabase/migrations/0001_initial_schema.sql', 'utf8');
    assert.ok(m1.includes('BEFORE UPDATE OF manager_do_id ON profiles'), 'Missing BEFORE validate trigger');
    assert.ok(m1.includes('AFTER UPDATE OF manager_do_id ON profiles'), 'Missing AFTER cascade trigger');
    assert.ok(m1.includes('trg_create_initial_lead_followup'), 'Missing initial follow-up trigger');
    assert.ok(m1.includes('pg_trigger_depth() > 1'), 'Missing pg_trigger_depth guard for seed timestamps');
    assert.ok(m1.includes('IF auth.uid() IS NOT NULL THEN'), 'Missing auth.uid() spoofing lock in enforce_lead_stage_rules');

    const m2 = fs.readFileSync('supabase/migrations/0002_rls_policies.sql', 'utf8');
    assert.ok(m2.includes('trg_guard_followup_keys'), 'Missing follow-up key lock trigger');

    const m3 = fs.readFileSync('supabase/migrations/0003_rpc_functions.sql', 'utf8');
    assert.ok(m3.includes('p_actual_annual_premium numeric DEFAULT NULL'), 'Missing p_actual_annual_premium in sync_offline_lead');
    assert.ok(m3.includes('DROP FUNCTION IF EXISTS sync_offline_lead('), 'Missing old overload drop');

    const apiUsers = fs.readFileSync('api/admin/users.ts', 'utf8');
    assert.ok(apiUsers.includes('Invalid JSON request body.'), 'Missing safe JSON parse handling');
    assert.ok(apiUsers.includes('Target manager must be an active DO or Master Admin.'), 'Missing manager validation on update');
    assert.ok(apiUsers.includes('409 : 400'), 'Missing 409 conflict status mapping');

    const seed = fs.readFileSync('supabase/seed.sql', 'utf8');
    assert.ok(seed.includes('0001, 0002, 0003, 0004'), 'seed.sql comment missing 0004');
  });

  await check('Offline Won-Stage & IST Month Keys — preserves actual_annual_premium and year rollover', async () => {
    const wonStageId = fullSnap.stages.find((s) => s.category === 'won')!.id;
    const reqId = generateClientRequestId();
    const res = await dataClient.createLead(agentA1, {
      ...basePayload,
      mobile_number: '9876598765',
      current_stage_id: wonStageId,
      actual_annual_premium: 84000,
      client_request_id: reqId,
    });
    assert.equal(res.lead.actual_annual_premium, 84000);
    assert.equal(res.lead.issued_by_agent_id, agentA1.id);

    const leadFormSrc = fs.readFileSync('src/components/leads/LeadFormModal.tsx', 'utf8');
    assert.match(leadFormSrc, /actual_annual_premium:\s*isWonStage\s*\?\s*Number\(values\.actual_annual_premium\)\s*:\s*null/);

    const dataClientSrc = fs.readFileSync('src/services/dataClient.ts', 'utf8');
    assert.ok(dataClientSrc.includes('p_actual_annual_premium: payload.actual_annual_premium ?? null'));

    const keys = ist.getRecentMonthKeys(4, new Date('2027-01-15T00:00:00+05:30'));
    assert.deepEqual(keys, ['2027-01', '2026-12', '2026-11', '2026-10']);

    const midnightRollover = ist.getRecentMonthKeys(2, new Date('2026-12-31T20:00:00.000Z'));
    assert.deepEqual(midnightRollover, ['2027-01', '2026-12']);
  });

  console.log('\nLeadTrack Phase D Automated Test Results');
  console.log('========================================');
  let passed = 0;
  for (const r of results) {
    if (r.ok) passed += 1;
    console.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.test}${r.ok ? '' : ` — ${r.detail}`}`);
  }
  const failed = results.length - passed;
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Phase D test runner crashed:', err);
  process.exit(1);
});
