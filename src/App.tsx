import { useCallback, useEffect, useMemo, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import type { Lead } from './types/database';
import type { AppSnapshot, EnrichedLead, LeadFilters, OfflineOutboxItem } from './types/domain';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { ToastProvider, useToast } from './hooks/useToast';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { dataClient } from './services/dataClient';
import { listOutboxLeads, removeOutboxLead, saveOutboxLead } from './lib/offlineDb';
import { syncOutboxBatch } from './lib/syncEngine';
import { computeLeadPriority, isLeadStale } from './lib/priority';
import { daysSinceTimestamp, getCurrentISTMonthKey } from './lib/ist';
import { AppShell, type RouteKey } from './components/layout/AppShell';
import { OfflineBanner, SWUpdateBanner } from './components/pwa/PWAControls';
import { ConfirmDialog, LoadingSkeleton } from './components/ui/Primitives';
import { LeadFormModal } from './components/leads/LeadFormModal';
import { LeadDetailModal } from './components/leads/LeadDetailModal';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/Dashboards';
import { LeadsPage } from './pages/LeadsPage';
import { FollowUpAssistantPage, TodayPage } from './pages/TodayAndAssistantPages';
import { MeetingsPage } from './pages/MeetingsPage';
import { TargetsPage } from './pages/TargetsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { TeamHealthPage } from './pages/TeamHealthPage';
import { SecurityLogPage } from './pages/SecurityLogPage';
import { CatalogSettingsPage, UsersManagementPage } from './pages/AdminPages';
import { OfflineQueuePage } from './pages/OfflineQueuePage';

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

function enrichLeads(snapshot: AppSnapshot): EnrichedLead[] {
  const stageMap = new Map(snapshot.stages.map((s) => [s.id, s]));
  const productMap = new Map(snapshot.products.map((p) => [p.id, p]));
  const sourceMap = new Map(snapshot.sources.map((s) => [s.id, s]));
  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p]));
  const visitCountMap = new Map<string, number>();
  for (const v of snapshot.visits) {
    visitCountMap.set(v.lead_id, (visitCountMap.get(v.lead_id) ?? 0) + 1);
  }

  return snapshot.leads.map((lead) => {
    const stage = stageMap.get(lead.current_stage_id);
    return {
      ...lead,
      stageName: stage?.name ?? 'Unknown',
      stageCategory: stage?.category ?? 'open',
      productName: productMap.get(lead.product_id)?.name ?? 'Unknown',
      sourceName: sourceMap.get(lead.source_id)?.name ?? 'Unknown',
      agentName: profileMap.get(lead.assigned_agent_id)?.full_name ?? 'Agent',
      teamOwnerName: profileMap.get(lead.team_owner_id)?.full_name ?? 'Team',
      daysInactive: daysSinceTimestamp(lead.last_activity_at),
      isStale: isLeadStale(lead, stage),
      priority: computeLeadPriority(lead, stage, undefined, visitCountMap.get(lead.id) ?? 0),
    };
  });
}

function WorkspaceApp() {
  const { profile, loading: authLoading, requestSignOut, confirmSignOut } = useAuth();
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();

  const [route, setRoute] = useState<RouteKey>('dashboard');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentISTMonthKey());
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [filters, setFilters] = useState<LeadFilters>(EMPTY_FILTERS);
  const [outbox, setOutbox] = useState<OfflineOutboxItem[]>([]);

  const [leadFormOpen, setLeadFormOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [logoutConfirm, setLogoutConfirm] = useState<{ open: boolean; count: number }>({ open: false, count: 0 });
  const [swUpdateReady, setSwUpdateReady] = useState<(() => void) | null>(null);

  // Register safe prompt-based service worker update handler (preserves IndexedDB outbox)
  useEffect(() => {
    try {
      const updateSW = registerSW({
        onNeedRefresh() {
          setSwUpdateReady(() => () => {
            void updateSW(true);
          });
        },
      });
    } catch {
      // SW registration may be unavailable in restricted preview frames
    }
  }, []);

  // Default agent landing view to standout "Today" screen on login
  useEffect(() => {
    if (profile?.role === 'agent') {
      setRoute('today');
    } else if (profile) {
      setRoute('dashboard');
    }
  }, [profile?.id, profile?.role]);

  const reloadData = useCallback(async () => {
    if (!profile) return;
    setDataLoading(true);
    setDataError(null);
    try {
      const snap = await dataClient.fetchSnapshot(profile);
      setSnapshot(snap);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load CRM data.';
      setDataError(msg);
      showToast(msg, 'error');
    } finally {
      setDataLoading(false);
    }
  }, [profile, showToast]);

  const reloadOutbox = useCallback(async () => {
    if (!profile) {
      setOutbox([]);
      return;
    }
    const items = await listOutboxLeads(profile.id);
    setOutbox(items);
  }, [profile]);

  useEffect(() => {
    if (profile) {
      void reloadData();
      void reloadOutbox();
    } else {
      setSnapshot(null);
      setOutbox([]);
    }
  }, [profile, reloadData, reloadOutbox]);

  // Auto-sync pending offline leads when connectivity returns (single-flight & exactly-once via client_request_id)
  useEffect(() => {
    if (!isOnline || !profile || outbox.length === 0) return;
    const pending = outbox.filter((item) => item.sync_status === 'pending');
    if (pending.length === 0) return;

    let active = true;
    void (async () => {
      const res = await syncOutboxBatch(profile.id, outbox, {
        createLead: (payload) => dataClient.createLead(profile, payload),
        saveItem: saveOutboxLead,
        removeItem: removeOutboxLead,
      });
      if (!active || res.wasLocked) return;
      const totalChanges = res.syncedCount + res.alreadySyncedCount + res.conflictCount + res.errorCount;
      if (totalChanges > 0) {
        await reloadOutbox();
        await reloadData();
        const totalOk = res.syncedCount + res.alreadySyncedCount;
        if (totalOk > 0) {
          showToast(`Synced ${totalOk} offline lead(s) automatically.`, 'success');
        }
        if (res.conflictCount > 0) {
          showToast(`${res.conflictCount} offline lead(s) flagged with duplicate conflicts.`, 'error');
        }
        if (res.errorCount > 0) {
          showToast(`${res.errorCount} offline lead(s) failed to sync — open Offline Queue to retry.`, 'error');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [isOnline, profile, outbox, reloadData, reloadOutbox, showToast]);

  const enrichedLeads = useMemo(() => (snapshot ? enrichLeads(snapshot) : []), [snapshot]);
  const activeEnrichedLeads = useMemo(() => enrichedLeads.filter((l) => !l.archived_at), [enrichedLeads]);
  const activeSnapshot = useMemo(() => {
    if (!snapshot) return null;
    const activeLeads = snapshot.leads.filter((l) => !l.archived_at);
    const activeLeadIds = new Set(activeLeads.map((l) => l.id));
    return {
      ...snapshot,
      leads: activeLeads,
      stageHistory: snapshot.stageHistory.filter((h) => activeLeadIds.has(h.lead_id)),
      notes: snapshot.notes.filter((n) => activeLeadIds.has(n.lead_id)),
      visits: snapshot.visits.filter((v) => activeLeadIds.has(v.lead_id)),
      followups: snapshot.followups.filter((f) => activeLeadIds.has(f.lead_id)),
      meetings: snapshot.meetings.filter((m) => activeLeadIds.has(m.lead_id)),
      reassignments: snapshot.reassignments.filter((r) => activeLeadIds.has(r.lead_id)),
    };
  }, [snapshot]);
  const selectedLead = useMemo(
    () => (selectedLeadId ? enrichedLeads.find((l) => l.id === selectedLeadId) ?? null : null),
    [selectedLeadId, enrichedLeads]
  );

  const handleDrillDown = (partial: Partial<LeadFilters>) => {
    setFilters({ ...EMPTY_FILTERS, ...partial });
    setRoute('leads');
  };

  const handleLogoutClick = async () => {
    const check = await requestSignOut();
    if (check.needsConfirm) {
      setLogoutConfirm({ open: true, count: check.unsyncedCount });
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
        <div className="w-full max-w-2xl">
          <LoadingSkeleton rows={4} />
        </div>
      </div>
    );
  }

  if (!profile) {
    return <LoginPage />;
  }

  return (
    <>
      <SWUpdateBanner
        visible={Boolean(swUpdateReady)}
        onReload={() => swUpdateReady?.()}
        onDismiss={() => setSwUpdateReady(null)}
      />

      <AppShell
        profile={profile}
        activeRoute={route}
        onNavigate={(next) => {
          if (next === 'stale') {
            setFilters({ ...EMPTY_FILTERS, onlyStale: true });
          }
          setRoute(next);
        }}
        selectedMonth={selectedMonth}
        onMonthChange={setSelectedMonth}
        unsyncedCount={outbox.length}
        onLogout={() => void handleLogoutClick()}
      >
        <OfflineBanner unsyncedCount={outbox.length} onOpenQueue={() => setRoute('offline')} />

        {dataError && (
          <div role="alert" className="my-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-center justify-between gap-3">
            <span>{dataError}</span>
            <button type="button" onClick={() => void reloadData()} className="underline font-semibold whitespace-nowrap cursor-pointer">
              Retry
            </button>
          </div>
        )}

        {dataLoading && !snapshot ? (
          <div className="pt-4">
            <LoadingSkeleton rows={6} />
          </div>
        ) : snapshot ? (
          <div className="pt-2">
            {route === 'today' && activeSnapshot && (
              <TodayPage
                viewer={profile}
                snapshot={activeSnapshot}
                enrichedLeads={activeEnrichedLeads}
                onSelectLeadId={(id) => setSelectedLeadId(id)}
              />
            )}

            {route === 'dashboard' && activeSnapshot && (
              <DashboardPage
                profile={profile}
                snapshot={activeSnapshot}
                enrichedLeads={activeEnrichedLeads}
                selectedMonth={selectedMonth}
                onDrillDown={handleDrillDown}
                onOpenRoute={(r) => setRoute(r)}
                onAddLead={() => {
                  setEditingLead(null);
                  setLeadFormOpen(true);
                }}
                onSelectLead={(id) => setSelectedLeadId(id)}
              />
            )}

            {(route === 'leads' || route === 'stale') && (
              <LeadsPage
                viewer={profile}
                snapshot={snapshot}
                enrichedLeads={enrichedLeads}
                filters={route === 'stale' ? { ...filters, onlyStale: true } : filters}
                onFiltersChange={(next) => {
                  if (route === 'stale' && !next.onlyStale) setRoute('leads');
                  setFilters(next);
                }}
                onResetFilters={() => {
                  setFilters(EMPTY_FILTERS);
                  if (route === 'stale') setRoute('leads');
                }}
                onAddLead={() => {
                  setEditingLead(null);
                  setLeadFormOpen(true);
                }}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                titleOverride={route === 'stale' ? 'Stale Leads (14+ Days Inactive)' : undefined}
              />
            )}

            {route === 'followups' && (
              <FollowUpAssistantPage
                enrichedLeads={activeEnrichedLeads}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              />
            )}

            {route === 'meetings' && (
              <MeetingsPage
                viewer={profile}
                snapshot={snapshot}
                onChanged={reloadData}
                onSelectLeadId={(id) => setSelectedLeadId(id)}
              />
            )}

            {route === 'targets' && activeSnapshot && (
              <TargetsPage
                viewer={profile}
                snapshot={activeSnapshot}
                selectedMonth={selectedMonth}
                onChanged={reloadData}
                onOpenAgentLeads={(agentId) => handleDrillDown({ agentId })}
              />
            )}

            {route === 'health' && profile.role !== 'agent' && activeSnapshot && (
              <TeamHealthPage
                viewer={profile}
                snapshot={activeSnapshot}
                selectedMonth={selectedMonth}
                onDrillDown={handleDrillDown}
              />
            )}

            {route === 'analytics' && profile.role !== 'agent' && activeSnapshot && (
              <AnalyticsPage
                viewer={profile}
                snapshot={activeSnapshot}
                enrichedLeads={activeEnrichedLeads}
                selectedMonth={selectedMonth}
              />
            )}

            {route === 'users' && profile.role !== 'agent' && activeSnapshot && (
              <UsersManagementPage
                viewer={profile}
                snapshot={activeSnapshot}
                onChanged={reloadData}
              />
            )}

            {route === 'security' && profile.role !== 'agent' && (
              <SecurityLogPage
                viewer={profile}
                snapshot={snapshot}
              />
            )}

            {route === 'catalog' && profile.role === 'master_admin' && (
              <CatalogSettingsPage viewer={profile} snapshot={snapshot} onChanged={reloadData} />
            )}

            {route === 'offline' && (
              <OfflineQueuePage
                viewer={profile}
                outbox={outbox}
                onSynced={reloadData}
                onOutboxChanged={reloadOutbox}
              />
            )}
          </div>
        ) : null}
      </AppShell>

      {snapshot && (
        <>
          <LeadFormModal
            open={leadFormOpen}
            viewer={profile}
            editingLead={editingLead}
            products={snapshot.products}
            sources={snapshot.sources}
            stages={snapshot.stages}
            onClose={() => {
              setLeadFormOpen(false);
              setEditingLead(null);
            }}
            onSaved={reloadData}
            onOutboxChanged={reloadOutbox}
          />

          <LeadDetailModal
            lead={selectedLead}
            viewer={profile}
            snapshot={snapshot}
            onClose={() => setSelectedLeadId(null)}
            onEdit={(lead) => {
              setSelectedLeadId(null);
              setEditingLead(lead);
              setLeadFormOpen(true);
            }}
            onChanged={reloadData}
          />
        </>
      )}

      <ConfirmDialog
        open={logoutConfirm.open}
        title="Unsynced offline leads found"
        message={`You have ${logoutConfirm.count} offline lead(s) not yet synced. Keeping them lets you sync after signing back in. Signing out clears all private cached lead data on this device.`}
        confirmLabel="Sign Out & Keep Outbox"
        secondaryLabel="Discard & Sign Out"
        tone="primary"
        onConfirm={() => {
          setLogoutConfirm({ open: false, count: 0 });
          void confirmSignOut(false);
        }}
        onSecondary={() => {
          setLogoutConfirm({ open: false, count: 0 });
          void confirmSignOut(true);
        }}
        onCancel={() => setLogoutConfirm({ open: false, count: 0 })}
      />
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <WorkspaceApp />
      </AuthProvider>
    </ToastProvider>
  );
}
