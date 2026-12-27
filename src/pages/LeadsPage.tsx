import React, { useMemo, useState } from 'react';
import { Download, Plus, Search, Phone, SlidersHorizontal, X } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, EnrichedLead, LeadFilters } from '../types/domain';
import { buildLeadsCsv, downloadCsv } from '../lib/csv';
import { formatINR, formatISTDate, getTodayIST, isTimestampInISTMonth, toISTDateString } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, EmptyState, inputClass, Panel } from '../components/ui/Primitives';

export function filterLeads(leads: EnrichedLead[], filters: LeadFilters): EnrichedLead[] {
  const q = filters.search.trim().toLowerCase();
  const todayIST = getTodayIST();

  return leads.filter((l) => {
    if (filters.showArchived) {
      if (!l.archived_at) return false;
    } else if (l.archived_at) {
      return false;
    }
    if (q) {
      const hay = `${l.lead_code} ${l.customer_name} ${l.mobile_number} ${l.area} ${l.occupation} ${l.agentName} ${l.productName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const createdDateIST = toISTDateString(l.created_at);
    if ((filters.dateFrom || filters.dateTo) && !createdDateIST) return false;
    if (filters.dateFrom && createdDateIST < filters.dateFrom) return false;
    if (filters.dateTo && createdDateIST > filters.dateTo) return false;
    if (filters.doId && l.team_owner_id !== filters.doId) return false;
    if (filters.agentId && l.assigned_agent_id !== filters.agentId) return false;
    if (filters.stageId && l.current_stage_id !== filters.stageId) return false;
    if (filters.stageCategory && l.stageCategory !== filters.stageCategory) return false;
    if (filters.productId && l.product_id !== filters.productId) return false;
    if (filters.sourceId && l.source_id !== filters.sourceId) return false;
    if (filters.area && l.area.toLowerCase() !== filters.area.toLowerCase()) return false;
    if (filters.onlyStale && (Boolean(l.archived_at) || !l.isStale)) return false;
    if (filters.onlyFollowupToday && !(l.stageCategory === 'open' && !l.archived_at && l.next_followup_date === todayIST)) return false;
    if (filters.onlyOverdueFollowup && !(l.stageCategory === 'open' && !l.archived_at && l.next_followup_date && l.next_followup_date < todayIST)) return false;
    if (filters.onlyMonthIssued && !(l.stageCategory === 'won' && !l.archived_at && isTimestampInISTMonth(l.policy_issued_at, filters.onlyMonthIssued))) return false;
    return true;
  });
}

export const LeadsPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  enrichedLeads: EnrichedLead[];
  filters: LeadFilters;
  onFiltersChange: (next: LeadFilters) => void;
  onResetFilters: () => void;
  onAddLead: () => void;
  onSelectLead: (lead: EnrichedLead) => void;
  titleOverride?: string;
}> = ({ viewer, snapshot, enrichedLeads, filters, onFiltersChange, onResetFilters, onAddLead, onSelectLead, titleOverride }) => {
  const { showToast } = useToast();
  const [showFilters, setShowFilters] = useState(false);

  const canManageArchive = viewer.role === 'master_admin' || viewer.role === 'do';
  const archivedCount = useMemo(() => enrichedLeads.filter((l) => Boolean(l.archived_at)).length, [enrichedLeads]);
  const activeCount = enrichedLeads.length - archivedCount;
  const filtered = useMemo(() => filterLeads(enrichedLeads, filters), [enrichedLeads, filters]);
  const totalExpected = filtered.reduce((s, l) => s + l.expected_annual_premium, 0);
  const totalActual = filtered.reduce((s, l) => s + (l.actual_annual_premium ?? 0), 0);

  const areas = useMemo(
    () =>
      [...new Set(enrichedLeads.filter((l) => Boolean(l.archived_at) === filters.showArchived).map((l) => l.area))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [enrichedLeads, filters.showArchived]
  );
  const doOptions = snapshot.profiles.filter((p) => p.role === 'do' || (viewer.role === 'master_admin' && p.role === 'master_admin'));
  const agentOptions = snapshot.profiles.filter((p) => p.role === 'agent');

  const activeFilterCount = [
    filters.dateFrom, filters.dateTo, filters.doId, filters.agentId, filters.stageId,
    filters.stageCategory, filters.productId, filters.sourceId, filters.area,
    filters.onlyStale ? '1' : '', filters.onlyFollowupToday ? '1' : '',
    filters.onlyOverdueFollowup ? '1' : '', filters.onlyMonthIssued,
    filters.showArchived ? '1' : '',
  ].filter(Boolean).length;

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      showToast('No filtered leads to export.', 'info');
      return;
    }
    const csv = buildLeadsCsv(filtered);
    downloadCsv(`leadtrack-${filters.showArchived ? 'archived-' : ''}leads-${getTodayIST()}.csv`, csv);
    showToast(`Exported ${filtered.length} matching lead(s) to CSV.`, 'success');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
            {filters.showArchived ? 'Archived Leads' : (titleOverride || 'Customer Leads')}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            Showing <strong>{filtered.length}</strong> of {filters.showArchived ? archivedCount : activeCount} · Expected {formatINR(totalExpected)} · Actual Issued {formatINR(totalActual)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button size="sm" onClick={onAddLead}>
            <Plus className="h-4 w-4" />
            Add Lead
          </Button>
        </div>
      </div>

      {/* Search + filter toggle */}
      <Panel className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
              placeholder="Search name, phone, area, lead code..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => setShowFilters((v) => !v)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          {activeFilterCount > 0 && (
            <Button variant="ghost" size="sm" onClick={onResetFilters}>
              <X className="h-3.5 w-3.5" />
              Clear
            </Button>
          )}
        </div>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
            <select value={filters.stageId} onChange={(e) => onFiltersChange({ ...filters, stageId: e.target.value, stageCategory: '' })} className={inputClass} aria-label="Filter by stage">
              <option value="">All Stages</option>
              {snapshot.stages.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <select value={filters.productId} onChange={(e) => onFiltersChange({ ...filters, productId: e.target.value })} className={inputClass} aria-label="Filter by product">
              <option value="">All Products</option>
              {snapshot.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>

            <select value={filters.sourceId} onChange={(e) => onFiltersChange({ ...filters, sourceId: e.target.value })} className={inputClass} aria-label="Filter by source">
              <option value="">All Sources</option>
              {snapshot.sources.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <select value={filters.area} onChange={(e) => onFiltersChange({ ...filters, area: e.target.value })} className={inputClass} aria-label="Filter by area">
              <option value="">All Areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>

            {viewer.role === 'master_admin' && (
              <select value={filters.doId} onChange={(e) => onFiltersChange({ ...filters, doId: e.target.value })} className={inputClass} aria-label="Filter by DO">
                <option value="">All DO Teams</option>
                {doOptions.map((d) => (
                  <option key={d.id} value={d.id}>{d.full_name}</option>
                ))}
              </select>
            )}

            {viewer.role !== 'agent' && (
              <select value={filters.agentId} onChange={(e) => onFiltersChange({ ...filters, agentId: e.target.value })} className={inputClass} aria-label="Filter by agent">
                <option value="">All Agents</option>
                {agentOptions.map((a) => (
                  <option key={a.id} value={a.id}>{a.full_name}</option>
                ))}
              </select>
            )}

            <input type="date" value={filters.dateFrom} onChange={(e) => onFiltersChange({ ...filters, dateFrom: e.target.value })} className={inputClass} aria-label="Created from date" />
            <input type="date" value={filters.dateTo} onChange={(e) => onFiltersChange({ ...filters, dateTo: e.target.value })} className={inputClass} aria-label="Created to date" />

            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input type="checkbox" checked={filters.onlyStale} onChange={(e) => onFiltersChange({ ...filters, onlyStale: e.target.checked, showArchived: false })} className="h-4 w-4 accent-emerald-600" />
              Stale only (14+ days idle)
            </label>

            {canManageArchive && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filters.showArchived}
                  onChange={(e) =>
                    onFiltersChange({
                      ...filters,
                      showArchived: e.target.checked,
                      onlyStale: e.target.checked ? false : filters.onlyStale,
                    })
                  }
                  className="h-4 w-4 accent-emerald-600"
                />
                Show archived only ({archivedCount})
              </label>
            )}
          </div>
        )}
      </Panel>

      {/* Results: Empty, Mobile Cards, Desktop Table */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No matching leads found"
          description="Try clearing active filters or add your first customer lead to start tracking."
          actionLabel={activeFilterCount > 0 ? 'Clear Filters' : 'Add First Lead'}
          onAction={activeFilterCount > 0 ? onResetFilters : onAddLead}
        />
      ) : (
        <>
          {/* Mobile stacked cards (<= lg) — zero horizontal overflow at 360px */}
          <div className="lg:hidden space-y-2.5">
            {filtered.map((lead) => (
              <div
                key={lead.id}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => onSelectLead(lead)} className="text-left min-w-0 flex-1 cursor-pointer">
                    <div className="text-sm font-semibold text-[#0F172A] truncate">
                      {lead.customer_name}
                      {lead.archived_at && <span className="ml-2 text-[10px] font-bold uppercase text-amber-800">Archived</span>}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {lead.stageName} · {lead.area} · {lead.productName}
                    </div>
                  </button>
                  <a
                    href={`tel:${lead.mobile_number}`}
                    aria-label={`Call ${lead.customer_name}`}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-emerald-700 hover:bg-emerald-50 shrink-0"
                  >
                    <Phone className="h-4 w-4" />
                  </a>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 border-t border-slate-100 pt-2">
                  <span className="font-mono tabular-nums">{lead.mobile_number}</span>
                  <span className="font-semibold tabular-nums text-slate-900">
                    {lead.actual_annual_premium !== null ? formatINR(lead.actual_annual_premium) : formatINR(lead.expected_annual_premium)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={`font-medium truncate ${lead.priority.tier === 'high' ? 'text-red-700' : lead.priority.tier === 'medium' ? 'text-amber-700' : 'text-slate-500'}`}>
                    {lead.priority.reason}
                  </span>
                  <button type="button" onClick={() => onSelectLead(lead)} className="font-semibold text-emerald-700 shrink-0 cursor-pointer">
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop compact table (>= lg) */}
          <Panel className="hidden lg:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-3">Mobile</th>
                    <th className="py-3 px-3">Stage & Type</th>
                    <th className="py-3 px-3">Product / Source</th>
                    <th className="py-3 px-3">Agent</th>
                    <th className="py-3 px-3 text-right">Premium (₹)</th>
                    <th className="py-3 px-3">Priority & Follow-up</th>
                    <th className="py-3 px-4 text-right">Inactive</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => onSelectLead(lead)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-[#0F172A]">
                          {lead.customer_name}
                          {lead.archived_at && <span className="ml-2 text-[10px] font-bold uppercase text-amber-800">Archived</span>}
                        </div>
                        <div className="text-xs text-slate-500">{lead.lead_code} · {lead.area}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-700">{lead.mobile_number}</td>
                      <td className="py-2.5 px-3 text-xs">
                        <span className={`font-semibold ${lead.stageCategory === 'won' ? 'text-emerald-700' : lead.stageCategory === 'lost' ? 'text-red-700' : 'text-slate-900'}`}>
                          {lead.stageName}
                        </span>
                        <div className="text-slate-400">{lead.stageCategory}</div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700">
                        <div>{lead.productName}</div>
                        <div className="text-slate-400">{lead.sourceName}</div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700">{lead.agentName}</td>
                      <td className="py-2.5 px-3 text-right text-xs tabular-nums">
                        <div className={lead.actual_annual_premium !== null ? 'font-bold text-emerald-700' : 'font-medium text-slate-900'}>
                          {lead.actual_annual_premium !== null ? formatINR(lead.actual_annual_premium) : formatINR(lead.expected_annual_premium)}
                        </div>
                        <div className="text-slate-400">{lead.actual_annual_premium !== null ? 'Actual' : 'Expected'}</div>
                      </td>
                      <td className="py-2.5 px-3 text-xs max-w-[240px]">
                        <div className={`font-medium truncate ${lead.priority.tier === 'high' ? 'text-red-700' : lead.priority.tier === 'medium' ? 'text-amber-700' : 'text-slate-600'}`}>
                          {lead.priority.tier.toUpperCase()} · {lead.next_followup_date ? formatISTDate(lead.next_followup_date) : 'No date'}
                        </div>
                        <div className="text-slate-500 truncate">{lead.priority.reason}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right text-xs tabular-nums">
                        <span className={lead.isStale ? 'font-bold text-red-700' : 'text-slate-600'}>
                          {lead.daysInactive}d{lead.isStale ? ' (Stale)' : ''}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};
