/**
 * LeadTrack Phase A Automated Test Suite (Isolated Sandbox + Pure Logic + SSR Smoke Renders)
 * Usage: npm run test:phase-a
 *
 * Uses an in-memory localStorage shim so browser/user data is NEVER modified or deleted.
 * Note: This verifies client logic, sandbox dataClient rules, and React SSR rendering.
 * Live Supabase Auth/RLS/RPCs still require `npm run test:rls` with real `.env` credentials.
 */
import assert from 'node:assert/strict';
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
import * as validation from '../src/lib/validation';
import * as csv from '../src/lib/csv';
import * as priority from '../src/lib/priority';
import * as insights from '../src/lib/insights';
import { createDemoSeed, DEMO_IDS } from '../src/data/demoSeed';
import { dataClient, computeTargetActualsIST, resetSandboxDemoData } from '../src/services/dataClient';
import { ToastProvider } from '../src/hooks/useToast';
import { LeadsPage, filterLeads } from '../src/pages/LeadsPage';
import { LeadDetailModal } from '../src/components/leads/LeadDetailModal';
import { CatalogSettingsPage } from '../src/pages/AdminPages';
import { MeetingsPage } from '../src/pages/MeetingsPage';
import type { AppSnapshot, EnrichedLead, LeadFilters } from '../src/types/domain';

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

const EMPTY_FILTERS: LeadFilters = {
  search: '',
  dateFrom: '',
  dateTo: '',
  doId: '',
  agentId: '',
  stageId: '',
  stageCategory: '',
  productId: '',
  sourceId: '',
  area: '',
  onlyStale: false,
  onlyFollowupToday: false,
  onlyOverdueFollowup: false,
  onlyMonthIssued: '',
  showArchived: false,
};

function enrichSnapshot(snap: AppSnapshot): EnrichedLead[] {
  const stageMap = new Map(snap.stages.map((s) => [s.id, s]));
  const productMap = new Map(snap.products.map((p) => [p.id, p]));
  const sourceMap = new Map(snap.sources.map((s) => [s.id, s]));
  const profileMap = new Map(snap.profiles.map((p) => [p.id, p]));
  return snap.leads.map((l) => {
    const st = stageMap.get(l.current_stage_id);
    return {
      ...l,
      stageName: st?.name ?? 'Unknown',
      stageCategory: st?.category ?? 'open',
      productName: productMap.get(l.product_id)?.name ?? 'Unknown',
      sourceName: sourceMap.get(l.source_id)?.name ?? 'Unknown',
      agentName: profileMap.get(l.assigned_agent_id)?.full_name ?? 'Agent',
      teamOwnerName: profileMap.get(l.team_owner_id)?.full_name ?? 'Team',
      daysInactive: ist.daysSinceTimestamp(l.last_activity_at),
      isStale: priority.isLeadStale(l, st),
      priority: priority.computeLeadPriority(l, st),
    };
  });
}

function renderWithToast(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(ToastProvider, null, node));
}

async function run(): Promise<void> {
  // Ensure clean isolated in-memory seed
  resetSandboxDemoData();

  const admin = await dataClient.signIn('admin@leadtrack.demo', 'demo1234');
  const doA = await dataClient.signIn('do.a@leadtrack.demo', 'demo1234');
  const doB = await dataClient.signIn('do.b@leadtrack.demo', 'demo1234');
  const a1 = await dataClient.signIn('a1@leadtrack.demo', 'demo1234');
  const a2 = await dataClient.signIn('a2@leadtrack.demo', 'demo1234');
  const direct = await dataClient.signIn('direct@leadtrack.demo', 'demo1234');
  const inactive = { ...a1, is_active: false };

  // =========================================================================
  // 1. IST DATE FILTER
  // =========================================================================
  await check('1. IST Date Filter', 'toISTDateString converts UTC timestamps across IST midnight and year boundaries', () => {
    assert.equal(ist.toISTDateString('2026-12-26T18:29:59Z'), '2026-12-26');
    assert.equal(ist.toISTDateString('2026-12-26T18:30:00Z'), '2026-12-27');
    assert.equal(ist.toISTDateString('2026-12-31T18:29:59Z'), '2026-12-31');
    assert.equal(ist.toISTDateString('2026-12-31T18:30:00Z'), '2027-01-01');
    assert.equal(ist.toISTDateString('invalid-date'), '');
  });

  await check('1. IST Date Filter', 'isTimestampInISTMonth enforces strict Asia/Kolkata month boundaries', () => {
    assert.equal(ist.isTimestampInISTMonth('2026-11-30T18:29:59Z', '2026-12'), false);
    assert.equal(ist.isTimestampInISTMonth('2026-11-30T18:30:00Z', '2026-12'), true);
    assert.equal(ist.isTimestampInISTMonth('2026-12-31T18:29:59Z', '2026-12'), true);
    assert.equal(ist.isTimestampInISTMonth('2026-12-31T18:30:00Z', '2026-12'), false);
  });

  await check('1. IST Date Filter', 'filterLeads handles single-day IST match, ranges, dateFrom/dateTo only, inverted range, invalid date, archived exclusion', () => {
    const seed = createDemoSeed();
    const baseLead = enrichSnapshot(seed)[0];
    const items: EnrichedLead[] = [
      { ...baseLead, id: 'dec26-late', created_at: '2026-12-26T18:29:59Z', archived_at: null },
      { ...baseLead, id: 'dec27-start', created_at: '2026-12-26T18:30:00Z', archived_at: null },
      { ...baseLead, id: 'dec27-end', created_at: '2026-12-27T18:29:59Z', archived_at: null },
      { ...baseLead, id: 'dec28-start', created_at: '2026-12-27T18:30:00Z', archived_at: null },
      { ...baseLead, id: 'bad-date', created_at: 'not-a-timestamp', archived_at: null },
      { ...baseLead, id: 'dec27-archived', created_at: '2026-12-27T04:00:00Z', archived_at: '2026-12-27T05:00:00Z' },
    ];

    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, dateFrom: '2026-12-27', dateTo: '2026-12-27' }).map((l) => l.id),
      ['dec27-start', 'dec27-end']
    );
    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, dateFrom: '2026-12-26', dateTo: '2026-12-27' }).map((l) => l.id),
      ['dec26-late', 'dec27-start', 'dec27-end']
    );
    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, dateTo: '2026-12-26' }).map((l) => l.id),
      ['dec26-late']
    );
    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, dateFrom: '2026-12-28' }).map((l) => l.id),
      ['dec28-start']
    );
    assert.equal(filterLeads(items, { ...EMPTY_FILTERS, dateFrom: '2026-12-28', dateTo: '2026-12-26' }).length, 0);
    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, showArchived: true, dateFrom: '2026-12-27', dateTo: '2026-12-27' }).map((l) => l.id),
      ['dec27-archived']
    );
  });

  await check('1. IST Date Filter', 'filterLeads filters today IST leads accurately against dynamic getTodayIST()', () => {
    const today = ist.getTodayIST();
    const seed = createDemoSeed();
    const base = enrichSnapshot(seed)[0];
    const items: EnrichedLead[] = [
      { ...base, id: 'today-now', created_at: new Date().toISOString(), archived_at: null },
      { ...base, id: 'ten-days-ago', created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), archived_at: null },
    ];
    assert.deepEqual(
      filterLeads(items, { ...EMPTY_FILTERS, dateFrom: today, dateTo: today }).map((l) => l.id),
      ['today-now']
    );
  });

  // =========================================================================
  // 2. LEAD STAGE DROPDOWN RESET (Logic + SSR Smoke Render)
  // =========================================================================
  await check('2. Lead Stage Reset', 'Stage transitions write immutable history, enforce actual premium on Won, and clear credit on Won->Lost/Open', async () => {
    const snapBefore = await dataClient.fetchSnapshot(a1);
    const openLead = snapBefore.leads.find((l) => snapBefore.stages.find((s) => s.id === l.current_stage_id)?.category === 'open')!;
    const wonStage = snapBefore.stages.find((s) => s.category === 'won')!;
    const lostStage = snapBefore.stages.find((s) => s.category === 'lost')!;
    const nextOpenStage = snapBefore.stages.find((s) => s.category === 'open' && s.id !== openLead.current_stage_id)!;
    const origStageId = openLead.current_stage_id;
    const histCount0 = snapBefore.stageHistory.filter((h) => h.lead_id === openLead.id).length;

    // Won without positive premium must reject
    await assert.rejects(() => dataClient.updateLead(a1, openLead.id, { current_stage_id: wonStage.id, actual_annual_premium: 0 }));

    // Open -> Open records history
    await dataClient.updateLead(a1, openLead.id, { current_stage_id: nextOpenStage.id });
    let snap = await dataClient.fetchSnapshot(a1);
    assert.equal(snap.leads.find((l) => l.id === openLead.id)!.current_stage_id, nextOpenStage.id);
    assert.equal(snap.stageHistory.filter((h) => h.lead_id === openLead.id).length, histCount0 + 1);

    // Open -> Won sets issued credit
    await dataClient.updateLead(a1, openLead.id, { current_stage_id: wonStage.id, actual_annual_premium: 65000 });
    snap = await dataClient.fetchSnapshot(a1);
    const wonLead = snap.leads.find((l) => l.id === openLead.id)!;
    assert.equal(wonLead.actual_annual_premium, 65000);
    assert.ok(wonLead.policy_issued_at && wonLead.issued_by_agent_id === a1.id && wonLead.closed_at);

    // Won -> Lost clears issued credit
    await dataClient.updateLead(a1, openLead.id, { current_stage_id: lostStage.id, actual_annual_premium: null });
    snap = await dataClient.fetchSnapshot(a1);
    const lostLead = snap.leads.find((l) => l.id === openLead.id)!;
    assert.equal(lostLead.actual_annual_premium, null);
    assert.equal(lostLead.policy_issued_at, null);
    assert.equal(lostLead.issued_by_agent_id, null);

    // Restore lead back to original open stage
    await dataClient.updateLead(a1, openLead.id, { current_stage_id: origStageId, actual_annual_premium: null });
    snap = await dataClient.fetchSnapshot(a1);
    assert.equal(snap.leads.find((l) => l.id === openLead.id)!.current_stage_id, origStageId);
    assert.equal(snap.stageHistory.filter((h) => h.lead_id === openLead.id).length, histCount0 + 4);
  });

  await check('2. Lead Stage Reset', 'LeadDetailModal SSR renders distinct lead details and hides edit/stage/action tabs when archived', async () => {
    const snap = await dataClient.fetchSnapshot(admin);
    const enriched = enrichSnapshot(snap);
    const [leadA, leadB] = enriched;

    const htmlA = renderWithToast(
      React.createElement(LeadDetailModal, {
        lead: leadA, viewer: admin, snapshot: snap, onClose: () => undefined, onEdit: () => undefined, onChanged: async () => undefined,
      })
    );
    const htmlB = renderWithToast(
      React.createElement(LeadDetailModal, {
        lead: leadB, viewer: admin, snapshot: snap, onClose: () => undefined, onEdit: () => undefined, onChanged: async () => undefined,
      })
    );
    assert.ok(htmlA.includes(leadA.customer_name) && htmlA.includes(leadA.lead_code));
    assert.ok(htmlB.includes(leadB.customer_name) && htmlB.includes(leadB.lead_code));
    assert.ok(!htmlA.includes(leadB.lead_code));
    assert.ok(htmlA.includes('Archive') && htmlA.includes('Reassign'));

    const archivedLead: EnrichedLead = {
      ...leadA,
      archived_at: new Date().toISOString(),
      archived_by: admin.id,
      archive_reason: 'Duplicate entry',
    };
    const htmlArchived = renderWithToast(
      React.createElement(LeadDetailModal, {
        lead: archivedLead, viewer: admin, snapshot: snap, onClose: () => undefined, onEdit: () => undefined, onChanged: async () => undefined,
      })
    );
    assert.ok(htmlArchived.includes('Restore Lead'));
    assert.ok(htmlArchived.includes('Duplicate entry'));
    assert.ok(htmlArchived.includes('Timeline ('));
    assert.ok(!htmlArchived.includes('>Reassign<'));
    assert.ok(!htmlArchived.includes('>Request Meeting<'));
    assert.ok(!htmlArchived.includes('>Visit / Note / Follow-up<'));
  });

  // =========================================================================
  // 3. PRODUCT & SOURCE MANAGEMENT
  // =========================================================================
  await check('3. Product & Source', 'Product add, uppercase code, default category, edit, deactivate, activate, duplicate & empty validation', async () => {
    await assert.rejects(() => dataClient.saveProduct(admin, { name: ' ', code: 'X', category: '', description: '', is_active: true }));
    await assert.rejects(() => dataClient.saveProduct(admin, { name: 'Valid Name', code: 'A', category: 'Term', description: '', is_active: true }));

    await dataClient.saveProduct(admin, { name: 'QA Protection Plan', code: 'qa-01', category: '  ', description: 'QA item', is_active: true });
    let snap = await dataClient.fetchSnapshot(admin);
    const added = snap.products.find((p) => p.name === 'QA Protection Plan');
    assert.ok(added && added.code === 'QA-01' && added.category === 'Term' && added.is_active === true);

    await assert.rejects(() => dataClient.saveProduct(admin, { name: 'qa protection plan', code: 'QA-99', category: 'Term', description: '', is_active: true }));
    await assert.rejects(() => dataClient.saveProduct(admin, { name: 'Unique Name', code: 'qa-01', category: 'Term', description: '', is_active: true }));

    await dataClient.saveProduct(admin, { ...added, name: 'QA Protection Plus', description: 'Updated', is_active: false });
    snap = await dataClient.fetchSnapshot(admin);
    const edited = snap.products.find((p) => p.id === added.id)!;
    assert.equal(edited.name, 'QA Protection Plus');
    assert.equal(edited.description, 'Updated');
    assert.equal(edited.is_active, false);

    await dataClient.saveProduct(admin, { ...edited, is_active: true });
    snap = await dataClient.fetchSnapshot(admin);
    assert.equal(snap.products.find((p) => p.id === added.id)!.is_active, true);
  });

  await check('3. Product & Source', 'Source add, edit, deactivate, activate, duplicate & empty validation', async () => {
    await assert.rejects(() => dataClient.saveSource(admin, { name: ' ', description: '', is_active: true }));
    await assert.rejects(() => dataClient.saveSource(admin, { name: 'X', description: '', is_active: true }));

    await dataClient.saveSource(admin, { name: 'QA Seminar', description: 'Initial', is_active: true });
    let snap = await dataClient.fetchSnapshot(admin);
    const added = snap.sources.find((s) => s.name === 'QA Seminar')!;
    assert.ok(added && added.is_active === true);

    await assert.rejects(() => dataClient.saveSource(admin, { name: 'qa seminar', description: '', is_active: true }));

    await dataClient.saveSource(admin, { ...added, name: 'QA Webinar', is_active: false });
    snap = await dataClient.fetchSnapshot(admin);
    assert.equal(snap.sources.find((s) => s.id === added.id)!.is_active, false);

    await dataClient.saveSource(admin, { ...added, name: 'QA Webinar', is_active: true });
    snap = await dataClient.fetchSnapshot(admin);
    assert.equal(snap.sources.find((s) => s.id === added.id)!.name, 'QA Webinar');
    assert.equal(snap.sources.find((s) => s.id === added.id)!.is_active, true);
  });

  await check('3. Product & Source', 'Stage validation prevents duplicates, short names, and deleting stages in use', async () => {
    await assert.rejects(() => dataClient.saveStage(admin, { name: 'A', category: 'open', sort_order: 99, is_active: true }));
    const snap = await dataClient.fetchSnapshot(admin);
    await assert.rejects(() => dataClient.saveStage(admin, { name: snap.stages[0].name.toLowerCase(), category: 'open', sort_order: 99, is_active: true }));
    await assert.rejects(() => dataClient.deleteStage(admin, snap.stages[0].id));

    await dataClient.saveStage(admin, { name: 'QA Temp Stage', category: 'open', sort_order: 99, is_active: true });
    const afterAdd = await dataClient.fetchSnapshot(admin);
    const temp = afterAdd.stages.find((s) => s.name === 'QA Temp Stage')!;
    assert.ok(temp);
    await dataClient.deleteStage(admin, temp.id);
    const afterDel = await dataClient.fetchSnapshot(admin);
    assert.equal(afterDel.stages.some((s) => s.id === temp.id), false);
  });

  await check('3. Product & Source', 'Catalog changes persist across simulated refresh and CatalogSettingsPage renders Edit/Deactivate controls', async () => {
    await dataClient.signIn('admin@leadtrack.demo', 'demo1234');
    const reloadedProfile = await dataClient.getCurrentSessionProfile();
    assert.equal(reloadedProfile?.id, DEMO_IDS.masterAdmin);
    const snap = await dataClient.fetchSnapshot(reloadedProfile!);
    assert.ok(snap.products.some((p) => p.name === 'QA Protection Plus'));
    assert.ok(snap.sources.some((s) => s.name === 'QA Webinar'));

    const html = renderWithToast(
      React.createElement(CatalogSettingsPage, { viewer: admin, snapshot: snap, onChanged: async () => undefined })
    );
    assert.ok(html.includes('Add Product') && html.includes('Add Source'));
    assert.ok(html.includes('Edit') && html.includes('Deactivate'));
    assert.ok(html.includes('QA Protection Plus') && html.includes('QA Webinar'));
  });

  // =========================================================================
  // 4. SOFT ARCHIVE & RESTORE
  // =========================================================================
  await check('4. Soft Archive & Restore', 'Archive hides open lead from agent, duplicate check, active list, targets (incl. visits/meetings), preserves history, blocks mutations, clash-guards restore', async () => {
    resetSandboxDemoData();
    const a1SnapBefore = await dataClient.fetchSnapshot(a1);
    const lead = a1SnapBefore.leads[0];
    const histBefore = a1SnapBefore.stageHistory.filter((h) => h.lead_id === lead.id).length;

    await dataClient.logVisit(a1, lead.id, { location: 'QA Office', summary: 'Visited before archive', outcome: 'Next call' });
    const monthKey = ist.getCurrentISTMonthKey();
    const adminBefore = await dataClient.fetchSnapshot(admin);
    const leadMeetingsInMonth =
      adminBefore.visits.filter((v) => v.lead_id === lead.id && v.agent_id === a1.id && ist.isTimestampInISTMonth(v.visited_at, monthKey)).length +
      adminBefore.meetings.filter((m) => m.lead_id === lead.id && m.requested_by === a1.id && m.status === 'completed' && ist.isTimestampInISTMonth(m.completed_at, monthKey)).length;
    const meetingsBefore = computeTargetActualsIST(adminBefore, monthKey).get(a1.id)?.meetings_held ?? 0;

    await dataClient.archiveLead(doA, lead.id, 'QA duplicate test');
    // Double-archive is idempotent
    await dataClient.archiveLead(doA, lead.id, 'Should not overwrite');

    const a1After = await dataClient.fetchSnapshot(a1);
    assert.equal(a1After.leads.some((l) => l.id === lead.id), false);
    assert.equal(a1After.stageHistory.some((h) => h.lead_id === lead.id), false);
    assert.equal((await dataClient.checkDuplicateMobile(a1, lead.mobile_number)).exists, false);

    const adminAfter = await dataClient.fetchSnapshot(admin);
    const arch = adminAfter.leads.find((l) => l.id === lead.id)!;
    assert.ok(arch.archived_at && arch.archived_by === doA.id && arch.archive_reason === 'QA duplicate test');
    assert.equal(adminAfter.stageHistory.filter((h) => h.lead_id === lead.id).length, histBefore);
    assert.equal(computeTargetActualsIST(adminAfter, monthKey).get(a1.id)?.meetings_held ?? 0, meetingsBefore - leadMeetingsInMonth);

    const enriched = enrichSnapshot(adminAfter);
    assert.equal(filterLeads(enriched, EMPTY_FILTERS).some((l) => l.id === lead.id), false);
    assert.equal(filterLeads(enriched, { ...EMPTY_FILTERS, showArchived: true }).some((l) => l.id === lead.id), true);

    await assert.rejects(() => dataClient.updateLead(doA, lead.id, { area: 'Blocked' }));
    await assert.rejects(() => dataClient.addNote(doA, lead.id, 'Blocked'));
    await assert.rejects(() => dataClient.logVisit(doA, lead.id, { location: '', summary: 'Blocked', outcome: '' }));
    await assert.rejects(() => dataClient.scheduleFollowup(doA, lead.id, ist.getTodayIST(), 'Blocked'));
    await assert.rejects(() => dataClient.reassignLead(doA, lead.id, a2.id, 'Blocked'));
    await assert.rejects(() => dataClient.requestMeeting(doA, { lead_id: lead.id, requested_with: admin.id, scheduled_at: new Date().toISOString(), purpose: 'Blocked' }));

    const { lead: clash } = await dataClient.createLead(a1, {
      customer_name: 'Clash Customer', mobile_number: lead.mobile_number, area: 'Madhapur',
      occupation: 'Engineer', source_id: adminAfter.sources[0].id, product_id: adminAfter.products[0].id,
      expected_annual_premium: 40000, current_stage_id: adminAfter.stages[0].id,
      initial_notes: '', next_followup_date: null,
    });
    await assert.rejects(() => dataClient.restoreLead(doA, lead.id), /active lead/i);

    await dataClient.archiveLead(doA, clash.id, 'Clear clash');
    await dataClient.restoreLead(doA, lead.id);
    // Double-restore is idempotent
    await dataClient.restoreLead(doA, lead.id);

    const a1Restored = await dataClient.fetchSnapshot(a1);
    assert.equal(a1Restored.leads.some((l) => l.id === lead.id), true);
    const adminRestored = await dataClient.fetchSnapshot(admin);
    assert.equal(computeTargetActualsIST(adminRestored, monthKey).get(a1.id)?.meetings_held ?? 0, meetingsBefore);
  });

  await check('4. Soft Archive & Restore', 'Archiving a Won policy drops policies_issued and actual_premium, and restoring brings them back', async () => {
    const snapBefore = await dataClient.fetchSnapshot(admin);
    const monthKey = ist.getCurrentISTMonthKey();
    const wonLead = snapBefore.leads.find((l) => {
      const st = snapBefore.stages.find((s) => s.id === l.current_stage_id);
      return !l.archived_at && st?.category === 'won' && l.issued_by_agent_id && ist.isTimestampInISTMonth(l.policy_issued_at, monthKey);
    });
    assert.ok(wonLead, 'Expected a current-month Won lead in demo seed');
    const agentId = wonLead.issued_by_agent_id!;
    const before = computeTargetActualsIST(snapBefore, monthKey).get(agentId)!;

    await dataClient.archiveLead(admin, wonLead.id, 'Won archive check');
    const snapMid = await dataClient.fetchSnapshot(admin);
    const mid = computeTargetActualsIST(snapMid, monthKey).get(agentId)!;
    assert.equal(mid.policies_issued, before.policies_issued - 1);
    assert.equal(mid.actual_premium, before.actual_premium - Number(wonLead.actual_annual_premium ?? 0));

    await dataClient.restoreLead(admin, wonLead.id);
    const snapAfter = await dataClient.fetchSnapshot(admin);
    const after = computeTargetActualsIST(snapAfter, monthKey).get(agentId)!;
    assert.equal(after.policies_issued, before.policies_issued);
    assert.equal(after.actual_premium, before.actual_premium);
  });

  await check('4. Soft Archive & Restore', 'Legacy localStorage records missing archive fields normalize cleanly to null', async () => {
    const raw = JSON.parse(localStorage.getItem('leadtrack_sandbox_db_v1')!) as AppSnapshot;
    const legacy = {
      ...raw,
      leads: raw.leads.map((l) => {
        const copy = { ...l } as Partial<typeof l>;
        delete copy.archived_at;
        delete copy.archived_by;
        delete copy.archive_reason;
        return copy;
      }),
    };
    localStorage.setItem('leadtrack_sandbox_db_v1', JSON.stringify(legacy));
    const snap = await dataClient.fetchSnapshot(admin);
    assert.ok(snap.leads.length > 0 && snap.leads.every((l) => l.archived_at === null && l.archived_by === null && l.archive_reason === null));
  });

  // =========================================================================
  // 5. ROLE-BASED PERMISSIONS
  // =========================================================================
  await check('5. Role-Based Permissions', 'Agent A1 blocked from archive, restore, other agents leads, catalog, users, targets, meetings, reassign', async () => {
    const a1Leads = (await dataClient.fetchSnapshot(a1)).leads;
    const a2Leads = (await dataClient.fetchSnapshot(a2)).leads;
    const snapAdmin = await dataClient.fetchSnapshot(admin);
    const doAMeeting = snapAdmin.meetings.find((m) => m.requested_with === doA.id && m.status !== 'completed')!;
    assert.equal(a1Leads.some((l) => l.assigned_agent_id !== a1.id), false);

    await assert.rejects(() => dataClient.archiveLead(a1, a1Leads[0].id, 'Hack'));
    await assert.rejects(() => dataClient.restoreLead(a1, a1Leads[0].id));
    await assert.rejects(() => dataClient.updateLead(a1, a2Leads[0].id, { area: 'Hack' }));
    await assert.rejects(() => dataClient.addNote(a1, a2Leads[0].id, 'Hack'));
    await assert.rejects(() => dataClient.logVisit(a1, a2Leads[0].id, { location: '', summary: 'Hack', outcome: '' }));
    await assert.rejects(() => dataClient.scheduleFollowup(a1, a2Leads[0].id, ist.getTodayIST(), 'Hack'));
    await assert.rejects(() => dataClient.reassignLead(a1, a1Leads[0].id, a2.id, 'Hack'));
    await assert.rejects(() => dataClient.updateMeeting(a1, doAMeeting.id, { status: 'accepted' }));
    await assert.rejects(() => dataClient.saveTarget(a1, { agent_id: a1.id, month_key: '2026-12', target_leads: 99, target_meetings: 1, target_policies: 1, target_premium: 1 }));
    await assert.rejects(() => dataClient.createUser(a1, { email: 'hack@leadtrack.demo', password: 'password1', full_name: 'Hack User', phone: '', role: 'agent', manager_do_id: doA.id }));
    await assert.rejects(() => dataClient.toggleUserActive(a1, a2.id, false));
    await assert.rejects(() => dataClient.moveAgentToDO(a1, a2.id, doB.id));
    await assert.rejects(() => dataClient.saveStage(a1, { name: 'Hack Stage', category: 'open', sort_order: 99, is_active: true }));
    await assert.rejects(() => dataClient.deleteStage(a1, 'stg-1'));
    await assert.rejects(() => dataClient.saveProduct(a1, { name: 'Hack Plan', code: 'HK', category: 'Term', description: '', is_active: true }));
    await assert.rejects(() => dataClient.saveSource(a1, { name: 'Hack Source', description: '', is_active: true }));
  });

  await check('5. Role-Based Permissions', 'DO-A and DO-B are isolated from each other and blocked from Master Admin operations', async () => {
    const doALeads = (await dataClient.fetchSnapshot(doA)).leads;
    const doBLeads = (await dataClient.fetchSnapshot(doB)).leads;
    assert.ok(doALeads.every((l) => l.team_owner_id === doA.id));
    assert.ok(doBLeads.every((l) => l.team_owner_id === doB.id));

    await assert.rejects(() => dataClient.archiveLead(doB, doALeads[0].id, 'Cross-team'));
    await assert.rejects(() => dataClient.restoreLead(doB, doALeads[0].id));
    await assert.rejects(() => dataClient.updateLead(doB, doALeads[0].id, { area: 'Cross-team' }));
    await assert.rejects(() => dataClient.reassignLead(doB, doALeads[0].id, a2.id, 'Cross-team'));
    await assert.rejects(() => dataClient.saveTarget(doB, { agent_id: a1.id, month_key: '2026-12', target_leads: 1, target_meetings: 1, target_policies: 1, target_premium: 1 }));
    await assert.rejects(() => dataClient.createUser(doB, { email: 'newdo@leadtrack.demo', password: 'password1', full_name: 'New DO', phone: '', role: 'do', manager_do_id: null }));
    await assert.rejects(() => dataClient.toggleUserActive(doB, a1.id, false));
    await assert.rejects(() => dataClient.moveAgentToDO(doB, a1.id, doB.id));
    await assert.rejects(() => dataClient.saveProduct(doB, { name: 'DO Plan', code: 'DP', category: 'Term', description: '', is_active: true }));
    await assert.rejects(() => dataClient.saveSource(doB, { name: 'DO Src', description: '', is_active: true }));
    await assert.rejects(() => dataClient.toggleUserActive(admin, doA.id, false), /active agent/i);
  });

  await check('5. Role-Based Permissions', 'Direct Agent isolated to own leads and blocked from DO/admin actions', async () => {
    const directLeads = (await dataClient.fetchSnapshot(direct)).leads;
    assert.ok(directLeads.every((l) => l.assigned_agent_id === direct.id));
    await assert.rejects(() => dataClient.archiveLead(direct, directLeads[0].id, 'Nope'));
    await assert.rejects(() => dataClient.saveProduct(direct, { name: 'Nope Plan', code: 'NP', category: 'Term', description: '', is_active: true }));
  });

  await check('5. Role-Based Permissions', 'Deactivated user gets zero rows and is blocked from every mutation', async () => {
    const empty = await dataClient.fetchSnapshot(inactive);
    assert.equal(empty.leads.length, 0);
    assert.equal(empty.profiles.length, 0);
    await assert.rejects(() => dataClient.checkDuplicateMobile(inactive, '9848012345'));
    await assert.rejects(() => dataClient.createUser(inactive, { email: 'i@leadtrack.demo', password: 'password1', full_name: 'X Y', phone: '', role: 'agent', manager_do_id: doA.id }));
    await assert.rejects(() => dataClient.toggleUserActive(inactive, a2.id, false));
    await assert.rejects(() => dataClient.saveProduct(inactive, { name: 'Inact', code: 'IN', category: 'Term', description: '', is_active: true }));
  });

  await check('5. Role-Based Permissions', 'SSR UI renders LeadsPage cleanly and hides restricted controls by role (LeadDetailModal, MeetingsPage)', async () => {
    const a1Snap = await dataClient.fetchSnapshot(a1);
    const a1Enriched = enrichSnapshot(a1Snap);
    const a1LeadsHtml = renderWithToast(
      React.createElement(LeadsPage, {
        viewer: a1, snapshot: a1Snap, enrichedLeads: a1Enriched, filters: EMPTY_FILTERS,
        onFiltersChange: () => undefined, onResetFilters: () => undefined, onAddLead: () => undefined, onSelectLead: () => undefined,
      })
    );
    assert.ok(a1LeadsHtml.includes('Customer Leads') && a1LeadsHtml.includes('Export CSV'));

    const adminSnap = await dataClient.fetchSnapshot(admin);
    const adminEnriched = enrichSnapshot(adminSnap);
    const archivedLeadsHtml = renderWithToast(
      React.createElement(LeadsPage, {
        viewer: admin,
        snapshot: adminSnap,
        enrichedLeads: adminEnriched.map((l, i) => (i === 0 ? { ...l, archived_at: new Date().toISOString() } : l)),
        filters: { ...EMPTY_FILTERS, showArchived: true },
        onFiltersChange: () => undefined,
        onResetFilters: () => undefined,
        onAddLead: () => undefined,
        onSelectLead: () => undefined,
      })
    );
    assert.ok(archivedLeadsHtml.includes('Archived Leads') && archivedLeadsHtml.includes('Archived'));

    const a1ModalHtml = renderWithToast(
      React.createElement(LeadDetailModal, {
        lead: a1Enriched[0], viewer: a1, snapshot: a1Snap, onClose: () => undefined, onEdit: () => undefined, onChanged: async () => undefined,
      })
    );
    assert.ok(!a1ModalHtml.includes('>Archive<'));
    assert.ok(!a1ModalHtml.includes('>Reassign<'));

    const doSnap = await dataClient.fetchSnapshot(doA);
    const meetingHtmlAgent = renderWithToast(
      React.createElement(MeetingsPage, { viewer: a1, snapshot: a1Snap, onChanged: async () => undefined, onSelectLeadId: () => undefined })
    );
    const meetingHtmlDo = renderWithToast(
      React.createElement(MeetingsPage, { viewer: doA, snapshot: doSnap, onChanged: async () => undefined, onSelectLeadId: () => undefined })
    );
    assert.ok(!meetingHtmlAgent.includes('>Accept<'));
    assert.ok(!meetingHtmlAgent.includes('>Decline<'));
    assert.ok(meetingHtmlDo.includes('Decline') || meetingHtmlDo.includes('Outcome'));
  });

  // =========================================================================
  // 6. SHARED VALIDATION, CSV & PRIORITY
  // =========================================================================
  await check('Shared Utilities', 'Validation, CSV formula injection neutralization, stale rule & pace metric edge cases', () => {
    const errs = validation.validateLeadForm({
      customer_name: 'A', mobile_number: '12345', area: '', occupation: '', source_id: '', product_id: '',
      expected_annual_premium: '-1', actual_annual_premium: '0', current_stage_id: '', initial_notes: '', next_followup_date: '',
    }, 'won');
    assert.ok(errs.customer_name && errs.mobile_number && errs.area && errs.occupation && errs.expected_annual_premium && errs.actual_annual_premium);
    const uErrs = validation.validateUserForm({ full_name: 'X', email: 'bad', phone: '5123456789', password: '123', requirePassword: true });
    assert.ok(uErrs.full_name && uErrs.email && uErrs.phone && uErrs.password);
    assert.equal(csv.sanitizeCsvCell('=CMD|calc'), `"'=CMD|calc"`);
    assert.equal(csv.sanitizeCsvCell('+91'), `"'+91"`);
    const seed = createDemoSeed();
    const wonStage = seed.stages.find((s) => s.category === 'won')!;
    const lostStage = seed.stages.find((s) => s.category === 'lost')!;
    const oldLead = { ...seed.leads[0], last_activity_at: '2020-01-01T00:00:00Z' };
    assert.equal(priority.isLeadStale(oldLead, wonStage), false);
    assert.equal(priority.isLeadStale(oldLead, lostStage), false);
    assert.equal(insights.buildPaceMetric('Leads Added', 5, 0, '2026-12').status, 'no_target');
  });

  // Print summary table
  let passed = 0;
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'} [${r.feature}] ${r.test}${r.ok ? '' : ' — ' + r.detail}`);
    if (r.ok) passed += 1;
  }
  console.log(`\nPHASE_A_SUMMARY: ${passed}/${results.length} automated checks passed`);
  process.exit(passed === results.length ? 0 : 1);
}

run().catch((err) => {
  console.error('Phase A test runner failed:', err);
  process.exit(1);
});
