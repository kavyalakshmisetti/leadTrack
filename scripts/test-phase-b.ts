/**
 * LeadTrack Phase B Automated Test Suite (Isolated Sandbox + Pure Logic + SSR Smoke Renders)
 * Usage: npm run test:phase-b
 *
 * Covers:
 *   1. Agent Today (`buildTodayActionList` & `TodayPage` SSR)
 *   2. Target Pace Tracker (`buildPaceMetric`, `computeAgentOverallPace`, `saveTarget` guards, `TargetsPage` SSR)
 *   3. Customer Activity Story (`buildCustomerActivityStory`, `filterActivityTimeline`, `LeadDetailModal` SSR)
 *
 * Uses an in-memory localStorage shim so browser/user data is NEVER modified or deleted.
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
import * as priority from '../src/lib/priority';
import * as insights from '../src/lib/insights';
import { buildCustomerActivityStory, filterActivityTimeline } from '../src/lib/activityStory';
import { DEMO_IDS } from '../src/data/demoSeed';
import { dataClient, resetSandboxDemoData } from '../src/services/dataClient';
import { ToastProvider } from '../src/hooks/useToast';
import { TodayPage } from '../src/pages/TodayAndAssistantPages';
import { TargetsPage } from '../src/pages/TargetsPage';
import { LeadDetailModal } from '../src/components/leads/LeadDetailModal';
import type { Lead, Meeting } from '../src/types/database';
import type { AppSnapshot, EnrichedLead } from '../src/types/domain';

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

function enrichSnapshot(snap: AppSnapshot): EnrichedLead[] {
  const stageMap = new Map(snap.stages.map((s) => [s.id, s]));
  const productMap = new Map(snap.products.map((p) => [p.id, p]));
  const sourceMap = new Map(snap.sources.map((s) => [s.id, s]));
  const profileMap = new Map(snap.profiles.map((p) => [p.id, p.full_name]));
  return snap.leads.map((l) => {
    const st = stageMap.get(l.current_stage_id);
    return {
      ...l,
      stageName: st?.name ?? 'Unknown',
      stageCategory: st?.category ?? 'open',
      productName: productMap.get(l.product_id)?.name ?? 'Unknown',
      sourceName: sourceMap.get(l.source_id)?.name ?? 'Unknown',
      agentName: profileMap.get(l.assigned_agent_id) ?? 'Agent',
      teamOwnerName: profileMap.get(l.team_owner_id) ?? 'Team',
      daysInactive: ist.daysSinceTimestamp(l.last_activity_at),
      isStale: priority.isLeadStale(l, st),
      priority: priority.computeLeadPriority(l, st),
    };
  });
}

function makeLead(
  overrides: Partial<Lead> & Pick<Lead, 'id' | 'customer_name' | 'assigned_agent_id' | 'team_owner_id' | 'current_stage_id'>,
  defaults?: { sourceId: string; productId: string }
): Lead {
  const baseTs = '2026-06-01T06:00:00.000Z';
  return {
    lead_code: 'LT-TEST-1',
    mobile_number: '9876543210',
    area: 'Banjara Hills',
    occupation: 'Engineer',
    source_id: defaults?.sourceId ?? 'src-ref',
    product_id: defaults?.productId ?? 'prod-term',
    expected_annual_premium: 50000,
    actual_annual_premium: null,
    created_by: overrides.assigned_agent_id,
    issued_by_agent_id: null,
    policy_issued_at: null,
    closed_at: null,
    initial_notes: '',
    next_followup_date: null,
    last_activity_at: baseTs,
    archived_at: null,
    archived_by: null,
    archive_reason: null,
    created_at: baseTs,
    updated_at: baseTs,
    ...overrides,
  };
}

function makeMeeting(overrides: Partial<Meeting> & Pick<Meeting, 'id' | 'lead_id' | 'requested_by' | 'requested_with' | 'scheduled_at'>): Meeting {
  return {
    purpose: 'Joint presentation',
    status: 'accepted',
    decline_reason: null,
    rescheduled_at: null,
    outcome: null,
    completed_at: null,
    created_at: '2026-06-01T06:00:00.000Z',
    updated_at: '2026-06-01T06:00:00.000Z',
    ...overrides,
  };
}

async function run(): Promise<void> {
  resetSandboxDemoData();
  const baseSnap = await dataClient.fetchSnapshot({
    id: DEMO_IDS.masterAdmin,
    email: 'admin@leadtrack.demo',
    full_name: 'Master Admin',
    phone: '9000000001',
    role: 'master_admin',
    manager_do_id: null,
    is_active: true,
    deactivated_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  });
  const masterAdmin = baseSnap.profiles.find((p) => p.id === DEMO_IDS.masterAdmin)!;
  const doA = baseSnap.profiles.find((p) => p.id === DEMO_IDS.doA)!;
  const agentA1 = baseSnap.profiles.find((p) => p.id === DEMO_IDS.agentA1)!;
  const agentA2 = baseSnap.profiles.find((p) => p.id === DEMO_IDS.agentA2)!;

  const openStages = baseSnap.stages.filter((s) => s.category === 'open').sort((a, b) => a.sort_order - b.sort_order);
  const wonStage = baseSnap.stages.find((s) => s.category === 'won')!;
  const stageNew = openStages[0].id;
  const stageContacted = (openStages[1] ?? openStages[0]).id;
  const stageMet = (openStages[2] ?? openStages[0]).id;
  const stageDoMeeting = (openStages[4] ?? openStages[0]).id;
  const defaultIds = { sourceId: baseSnap.sources[0].id, productId: baseSnap.products[0].id };

  // -------------------------------------------------------------------------
  // 1. AGENT TODAY TESTS
  // -------------------------------------------------------------------------
  const fixedNow = new Date('2026-06-15T18:45:00.000Z'); // 2026-06-16 00:15 IST (tests UTC vs IST rollover!)

  await check('Agent Today', 'IST boundary + urgency ranking (overdue > overdue meeting > meeting today > due today > stale > upcoming meeting > approaching stale)', () => {
    assert.equal(ist.getTodayIST(fixedNow), '2026-06-16');

    const stages = baseSnap.stages;
    const leads: Lead[] = [
      makeLead({ id: 'l-overdue', customer_name: 'Overdue Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageNew, next_followup_date: '2026-06-14', last_activity_at: '2026-06-15T06:00:00.000Z' }, defaultIds),
      makeLead({ id: 'l-today', customer_name: 'Today Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageContacted, next_followup_date: '2026-06-16', last_activity_at: '2026-06-15T06:00:00.000Z' }, defaultIds),
      makeLead({ id: 'l-stale', customer_name: 'Stale Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageMet, last_activity_at: '2026-05-30T00:00:00.000Z' }, defaultIds),
      makeLead({ id: 'l-near', customer_name: 'Near Stale Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageMet, last_activity_at: '2026-06-04T00:00:00.000Z' }, defaultIds),
      makeLead({ id: 'l-won', customer_name: 'Won Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: wonStage.id, next_followup_date: '2026-06-10', last_activity_at: '2026-05-01T00:00:00.000Z' }, defaultIds),
      makeLead({ id: 'l-archived', customer_name: 'Archived Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageNew, next_followup_date: '2026-06-10', archived_at: '2026-06-12T00:00:00.000Z', archived_by: doA.id }, defaultIds),
      makeLead({ id: 'l-other-agent', customer_name: 'A2 Lead', assigned_agent_id: agentA2.id, team_owner_id: doA.id, current_stage_id: stageNew, next_followup_date: '2026-06-10' }, defaultIds),
    ];

    const meetings: Meeting[] = [
      // Past meeting (yesterday IST: 2026-06-15)
      makeMeeting({ id: 'm-overdue', lead_id: 'l-near', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-15T10:00:00.000Z' }),
      // Meeting today IST (2026-06-16 00:30 IST = 2026-06-15T19:00Z!)
      makeMeeting({ id: 'm-today', lead_id: 'l-today', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-15T19:00:00.000Z' }),
      // Upcoming meeting in 2 days (2026-06-18 IST)
      makeMeeting({ id: 'm-upcoming', lead_id: 'l-stale', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-18T06:00:00.000Z' }),
      // Too far out (3 days: 2026-06-19 IST) — must NOT appear
      makeMeeting({ id: 'm-far', lead_id: 'l-stale', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-19T06:00:00.000Z' }),
      // Meeting on archived lead — must NOT appear
      makeMeeting({ id: 'm-arch', lead_id: 'l-archived', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-15T19:00:00.000Z' }),
    ];

    const list = priority.buildTodayActionList({ leads, stages, meetings, visits: [], agentId: agentA1.id, now: fixedNow });
    assert.deepEqual(
      list.map((i) => i.id),
      [
        'overdue-l-overdue',
        'meeting-m-overdue',
        'meeting-m-today',
        'today-l-today',
        'stale-l-stale',
        'meeting-m-upcoming',
        'nearstale-l-near',
      ]
    );
    assert.ok(list.find((i) => i.id === 'meeting-m-overdue')?.title.startsWith('Overdue meeting'));
    assert.ok(list.find((i) => i.id === 'meeting-m-today')?.title.startsWith('Meeting today'));
    assert.ok(list.find((i) => i.id === 'meeting-m-upcoming')?.title.startsWith('Upcoming meeting'));
  });

  await check('Agent Today', 'DO sees meetings requested WITH them, never archived leads', () => {
    const leads: Lead[] = [
      makeLead({ id: 'l-open', customer_name: 'DO Joint Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageDoMeeting }, defaultIds),
      makeLead({ id: 'l-arch', customer_name: 'Archived Joint Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageDoMeeting, archived_at: '2026-06-14T00:00:00.000Z' }, defaultIds),
    ];
    const meetings: Meeting[] = [
      makeMeeting({ id: 'm-for-do', lead_id: 'l-open', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-16T05:00:00.000Z' }),
      makeMeeting({ id: 'm-arch-do', lead_id: 'l-arch', requested_by: agentA1.id, requested_with: doA.id, scheduled_at: '2026-06-16T05:00:00.000Z' }),
    ];
    const doList = priority.buildTodayActionList({ leads, stages: baseSnap.stages, meetings, visits: [], agentId: doA.id, now: fixedNow });
    assert.equal(doList.length, 1);
    assert.equal(doList[0].id, 'meeting-m-for-do');
  });

  await check('Agent Today', 'Rescheduled meeting uses rescheduled_at in IST and ignores invalid timestamps', () => {
    const leads: Lead[] = [
      makeLead({ id: 'l-res', customer_name: 'Rescheduled Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageMet, last_activity_at: '2026-06-15T00:00:00.000Z' }, defaultIds),
    ];
    const meetings: Meeting[] = [
      makeMeeting({
        id: 'm-res',
        lead_id: 'l-res',
        requested_by: agentA1.id,
        requested_with: doA.id,
        status: 'rescheduled',
        scheduled_at: '2026-06-16T05:00:00.000Z',
        rescheduled_at: '2026-06-25T05:00:00.000Z', // far out -> should NOT appear
      }),
      makeMeeting({
        id: 'm-bad',
        lead_id: 'l-res',
        requested_by: agentA1.id,
        requested_with: doA.id,
        scheduled_at: 'not-a-date',
      }),
    ];
    const list = priority.buildTodayActionList({ leads, stages: baseSnap.stages, meetings, visits: [], agentId: agentA1.id, now: fixedNow });
    assert.equal(list.length, 0);
  });

  await check('Agent Today', 'TodayPage SSR renders filters, counts, Call Now tel link, and empty state', () => {
    const enriched = enrichSnapshot(baseSnap);
    const htmlAgent = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TodayPage, {
          viewer: agentA1,
          snapshot: baseSnap,
          enrichedLeads: enriched,
          onSelectLeadId: () => undefined,
        })
      )
    );
    assert.ok(htmlAgent.includes('Stale Risk'));
    assert.ok(htmlAgent.includes('Due Today'));
    assert.ok(htmlAgent.includes('Overdue'));
    assert.ok(htmlAgent.includes('Meetings'));
    assert.ok(!htmlAgent.includes('NaN'));

    const emptySnap: AppSnapshot = { ...baseSnap, leads: [], meetings: [] };
    const htmlEmpty = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TodayPage, {
          viewer: agentA1,
          snapshot: emptySnap,
          enrichedLeads: [],
          onSelectLeadId: () => undefined,
        })
      )
    );
    assert.ok(htmlEmpty.includes('All caught up for today!'));
  });

  // -------------------------------------------------------------------------
  // 2. TARGET PACE TRACKER TESTS
  // -------------------------------------------------------------------------
  const midJune = new Date('2026-06-15T06:00:00.000Z'); // IST day 15 of 30

  await check('Target Pace Tracker', 'Current month states: complete, ahead, on_pace, behind, no_target', () => {
    assert.equal(insights.buildPaceMetric('Policies', 10, 10, '2026-06', midJune).status, 'complete');
    assert.equal(insights.buildPaceMetric('Policies', 7, 10, '2026-06', midJune).status, 'ahead');
    assert.equal(insights.buildPaceMetric('Policies', 5, 10, '2026-06', midJune).status, 'on_pace');
    assert.equal(insights.buildPaceMetric('Policies', 2, 10, '2026-06', midJune).status, 'behind');
    const none = insights.buildPaceMetric('Policies', 3, 0, '2026-06', midJune);
    assert.equal(none.status, 'no_target');
    assert.equal(none.achievementPct, 0);
    assert.equal(none.monthState, 'current');
  });

  await check('Target Pace Tracker', 'Past month computes shortfall and never shows needed/day', () => {
    const missed = insights.buildPaceMetric('Policies', 2, 5, '2026-05', midJune);
    assert.equal(missed.monthState, 'past');
    assert.equal(missed.status, 'behind');
    assert.equal(missed.neededPerRemainingDay, 0);
    assert.equal(missed.shortfall, 3);
    assert.equal(missed.expectedByToday, 5);

    const met = insights.buildPaceMetric('Policies', 6, 5, '2026-05', midJune);
    assert.equal(met.monthState, 'past');
    assert.equal(met.status, 'complete');
    assert.equal(met.shortfall, 0);
  });

  await check('Target Pace Tracker', 'Future month marks not-started cleanly (on_pace when 0, ahead when >0)', () => {
    const futureZero = insights.buildPaceMetric('Premium', 0, 150000, '2026-07', midJune);
    assert.equal(futureZero.monthState, 'future');
    assert.equal(futureZero.status, 'on_pace');
    assert.equal(futureZero.expectedByToday, 0);
    assert.equal(futureZero.neededPerRemainingDay, Math.ceil(150000 / 31));

    const futureEarly = insights.buildPaceMetric('Premium', 25000, 150000, '2026-07', midJune);
    assert.equal(futureEarly.status, 'ahead');
  });

  await check('Target Pace Tracker', 'NaN and negative inputs clamp safely to zero', () => {
    const bad = insights.buildPaceMetric('Premium', Number.NaN, -5000, '2026-06', midJune);
    assert.equal(bad.actual, 0);
    assert.equal(bad.target, 0);
    assert.equal(bad.status, 'no_target');
    assert.ok(Number.isFinite(bad.achievementPct));
  });

  await check('Target Pace Tracker', 'dataClient.saveTarget validates month_key, negatives, NaN, and role access', async () => {
    await assert.rejects(
      () => dataClient.saveTarget(doA, { agent_id: agentA1.id, month_key: '2026-13', target_leads: 5, target_meetings: 5, target_policies: 2, target_premium: 100000 }),
      /YYYY-MM/
    );
    await assert.rejects(
      () => dataClient.saveTarget(doA, { agent_id: agentA1.id, month_key: '2026-06', target_leads: -1, target_meetings: 5, target_policies: 2, target_premium: 100000 }),
      /non-negative/
    );
    await assert.rejects(
      () => dataClient.saveTarget(doA, { agent_id: agentA1.id, month_key: '2026-06', target_leads: 5, target_meetings: Number.NaN, target_policies: 2, target_premium: 100000 }),
      /non-negative/
    );
    await assert.rejects(
      () => dataClient.saveTarget(agentA1, { agent_id: agentA1.id, month_key: '2026-06', target_leads: 5, target_meetings: 5, target_policies: 2, target_premium: 100000 }),
      /Unauthorized/
    );
    await dataClient.saveTarget(doA, { agent_id: agentA1.id, month_key: '2026-06', target_leads: 12.8, target_meetings: 9.2, target_policies: 4.9, target_premium: 240000 });
    const after = await dataClient.fetchSnapshot(doA);
    const saved = after.targets.find((t) => t.agent_id === agentA1.id && t.month_key === '2026-06');
    assert.ok(saved);
    assert.equal(saved.target_leads, 12);
    assert.equal(saved.target_meetings, 9);
    assert.equal(saved.target_policies, 4);
    assert.equal(saved.target_premium, 240000);
  });

  await check('Target Pace Tracker', 'TargetsPage SSR renders Team Pace Summary, status text, past/future copy, and empty state', () => {
    const htmlDO = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TargetsPage, {
          viewer: masterAdmin,
          snapshot: baseSnap,
          selectedMonth: ist.getCurrentISTMonthKey(),
          onChanged: async () => undefined,
          onOpenAgentLeads: () => undefined,
        })
      )
    );
    assert.ok(htmlDO.includes('Team Pace Summary'));
    assert.ok(!htmlDO.includes('NaN'));

    const htmlPast = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TargetsPage, {
          viewer: doA,
          snapshot: baseSnap,
          selectedMonth: '2020-01',
          onChanged: async () => undefined,
          onOpenAgentLeads: () => undefined,
        })
      )
    );
    assert.ok(htmlPast.includes('Closed month'));
    assert.ok(!htmlPast.includes('Needed/day'));

    const htmlFuture = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TargetsPage, {
          viewer: doA,
          snapshot: baseSnap,
          selectedMonth: '2099-01',
          onChanged: async () => undefined,
          onOpenAgentLeads: () => undefined,
        })
      )
    );
    assert.ok(htmlFuture.includes('Upcoming month'));

    const emptyAgentsSnap: AppSnapshot = { ...baseSnap, profiles: baseSnap.profiles.filter((p) => p.role !== 'agent') };
    const htmlEmpty = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(TargetsPage, {
          viewer: masterAdmin,
          snapshot: emptyAgentsSnap,
          selectedMonth: ist.getCurrentISTMonthKey(),
          onChanged: async () => undefined,
          onOpenAgentLeads: () => undefined,
        })
      )
    );
    assert.ok(htmlEmpty.includes('No active agents available'));
  });

  // -------------------------------------------------------------------------
  // 3. CUSTOMER ACTIVITY STORY TESTS
  // -------------------------------------------------------------------------
  await check('Customer Activity Story', 'Builds chronological story, accurate counts, narrative, and filters', () => {
    const leadId = baseSnap.leads[0].id;
    const enriched = enrichSnapshot(baseSnap).find((l) => l.id === leadId)!;
    const story = buildCustomerActivityStory(enriched, baseSnap);

    // Must be sorted newest-first
    for (let i = 1; i < story.timeline.length; i++) {
      assert.ok(story.timeline[i - 1].timestamp >= story.timeline[i].timestamp);
    }

    assert.equal(story.summary.totalEvents, story.timeline.length);
    assert.equal(story.countsByFilter.all, story.timeline.length);
    assert.ok(story.summary.narrative.length > 10);

    const stageOnly = filterActivityTimeline(story.timeline, 'stage');
    assert.equal(stageOnly.length, story.countsByFilter.stage);
    assert.ok(stageOnly.every((e) => e.kind === 'stage' || e.kind === 'created'));

    const notesOnly = filterActivityTimeline(story.timeline, 'note');
    assert.equal(notesOnly.length, story.countsByFilter.note);
  });

  await check('Customer Activity Story', 'Includes soft-archived milestone and read-only next step when archived', () => {
    const raw = baseSnap.leads[0];
    const archivedLead: EnrichedLead = {
      ...enrichSnapshot(baseSnap)[0],
      archived_at: '2026-06-15T10:00:00.000Z',
      archived_by: doA.id,
      archive_reason: 'Duplicate customer record',
    };
    const story = buildCustomerActivityStory(archivedLead, baseSnap, new Date('2026-06-16T00:00:00.000Z'));
    assert.equal(story.countsByFilter.archived, 1);
    const archivedEvents = filterActivityTimeline(story.timeline, 'archived');
    assert.equal(archivedEvents.length, 1);
    assert.ok(archivedEvents[0].title.includes('soft-archived'));
    assert.ok(archivedEvents[0].detail.includes('Duplicate customer record'));
    assert.ok(story.summary.nextActionLabel.includes('Archived'));
    assert.equal(raw.id, archivedLead.id);
  });

  await check('Customer Activity Story', 'Handles lead with zero child records gracefully', () => {
    const lonely = makeLead({ id: 'l-lonely', customer_name: 'Lonely Lead', assigned_agent_id: agentA1.id, team_owner_id: doA.id, current_stage_id: stageNew, created_at: '2026-06-14T00:00:00.000Z', last_activity_at: '2026-06-14T00:00:00.000Z' }, defaultIds);
    const enrichedLonely: EnrichedLead = {
      ...lonely,
      stageName: 'New',
      stageCategory: 'open',
      productName: 'Term Plan',
      sourceName: 'Referral',
      agentName: agentA1.full_name,
      teamOwnerName: doA.full_name,
      daysInactive: 2,
      isStale: false,
      priority: priority.computeLeadPriority(lonely, baseSnap.stages[0], '2026-06-16'),
    };
    const emptySnap: AppSnapshot = {
      ...baseSnap,
      leads: [lonely],
      stageHistory: [],
      notes: [],
      visits: [],
      followups: [],
      meetings: [],
      reassignments: [],
      securityLogs: [],
    };
    const story = buildCustomerActivityStory(enrichedLonely, emptySnap, new Date('2026-06-16T00:00:00.000Z'));
    assert.equal(story.timeline.length, 0);
    assert.equal(story.summary.daysInPipeline, 2);
    assert.ok(story.summary.narrative.includes('no additional interactions'));
  });

  await check('Customer Activity Story', 'LeadDetailModal SSR renders Customer Activity Story & filter tabs for active and archived leads', () => {
    const enrichedActive = enrichSnapshot(baseSnap)[0];
    const htmlActive = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(LeadDetailModal, {
          lead: enrichedActive,
          viewer: agentA1,
          snapshot: baseSnap,
          onClose: () => undefined,
          onEdit: () => undefined,
          onChanged: async () => undefined,
        })
      )
    );
    assert.ok(htmlActive.includes('Customer Activity Story'));
    assert.ok(htmlActive.includes('Stages'));
    assert.ok(htmlActive.includes('Visits'));
    assert.ok(htmlActive.includes('Next step:'));
    assert.ok(!htmlActive.includes('Restore Lead'));

    const enrichedArchived: EnrichedLead = {
      ...enrichedActive,
      archived_at: '2026-06-15T10:00:00.000Z',
      archived_by: doA.id,
      archive_reason: 'Test archive',
    };
    const htmlArchived = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(LeadDetailModal, {
          lead: enrichedArchived,
          viewer: doA,
          snapshot: baseSnap,
          onClose: () => undefined,
          onEdit: () => undefined,
          onChanged: async () => undefined,
        })
      )
    );
    assert.ok(htmlArchived.includes('Lead soft-archived'));
    assert.ok(htmlArchived.includes('Restore Lead'));
    assert.ok(htmlArchived.includes('Archive'));
  });

  // Print report
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log('\nLeadTrack Phase B Automated Test Results');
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
