import React, { useState } from 'react';
import { Phone, ArrowRight, AlertTriangle, CalendarClock, Sparkles } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, EnrichedLead } from '../types/domain';
import { buildTodayActionList } from '../lib/priority';
import { formatISTDate } from '../lib/ist';
import { EmptyState, Panel } from '../components/ui/Primitives';

type TodayFilter = 'all' | 'overdue' | 'today' | 'meetings' | 'stale';

export const TodayPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  enrichedLeads: EnrichedLead[];
  onSelectLeadId: (leadId: string) => void;
}> = ({ viewer, snapshot, enrichedLeads, onSelectLeadId }) => {
  const [filter, setFilter] = useState<TodayFilter>('all');

  const items = buildTodayActionList({
    leads: snapshot.leads,
    stages: snapshot.stages,
    meetings: snapshot.meetings,
    visits: snapshot.visits,
    agentId: viewer.id,
  });

  const overdueCount = items.filter((i) => i.category === 'overdue_followup').length;
  const dueTodayCount = items.filter((i) => i.category === 'today_followup').length;
  const meetingCount = items.filter((i) => i.category === 'meeting').length;
  const staleCount = items.filter((i) => i.category === 'stale' || i.category === 'approaching_stale').length;

  const filteredItems = items.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'overdue') return item.category === 'overdue_followup';
    if (filter === 'today') return item.category === 'today_followup';
    if (filter === 'meetings') return item.category === 'meeting';
    return item.category === 'stale' || item.category === 'approaching_stale';
  });

  const leadMap = new Map(enrichedLeads.map((l) => [l.id, l]));

  const filterButtons: { key: TodayFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: items.length },
    { key: 'overdue', label: 'Overdue', count: overdueCount },
    { key: 'today', label: 'Due Today', count: dueTodayCount },
    { key: 'meetings', label: 'Meetings', count: meetingCount },
    { key: 'stale', label: 'Stale Risk', count: staleCount },
  ];

  const emptyMessage: Record<TodayFilter, { title: string; description: string }> = {
    all: {
      title: 'All caught up for today!',
      description: 'No overdue follow-ups, approaching stale leads, or pending meetings.',
    },
    overdue: {
      title: 'No overdue follow-ups',
      description: 'Every scheduled follow-up is up to date (IST).',
    },
    today: {
      title: 'No follow-ups due today',
      description: 'Check Overdue or Stale Risk for leads that need attention.',
    },
    meetings: {
      title: 'No urgent meetings',
      description: 'No pending, accepted, or rescheduled meetings due within the next 2 days.',
    },
    stale: {
      title: 'No stale or at-risk leads',
      description: 'All open assigned leads have recent activity within the 14-day window.',
    },
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-700" />
            Today
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {overdueCount} overdue · {dueTodayCount} due today · {meetingCount} meetings · {staleCount} stale risk
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter today action items">
        {filterButtons.map((btn) => {
          const active = filter === btn.key;
          return (
            <button
              key={btn.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(btn.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium min-h-[38px] transition-colors cursor-pointer ${
                active
                  ? 'border-[#0F172A] bg-[#0F172A] text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{btn.label}</span>
              <span className={`tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}`}>({btn.count})</span>
            </button>
          );
        })}
      </div>

      {filteredItems.length === 0 ? (
        <EmptyState
          title={emptyMessage[filter].title}
          description={emptyMessage[filter].description}
        />
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((item) => {
            const lead = leadMap.get(item.leadId);
            const urgentColor =
              item.category === 'overdue_followup'
                ? 'text-red-700'
                : item.category === 'stale' || item.category === 'approaching_stale'
                ? 'text-amber-700'
                : item.category === 'meeting'
                ? 'text-emerald-700'
                : 'text-[#0F172A]';

            return (
              <Panel key={item.id} className="p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={`font-semibold ${urgentColor}`}>{item.title}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-medium text-slate-600 tabular-nums">{item.dueLabel}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">{item.stageName}</span>
                    </div>
                    <div className="text-base font-bold text-[#0F172A] truncate">
                      {item.customerName}
                      <span className="ml-2 text-xs font-normal text-slate-500">{item.area}</span>
                    </div>
                    <p className="text-xs text-slate-600">{item.reason}</p>
                    {lead && (
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">{lead.mobile_number}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={`tel:${item.mobileNumber}`}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#059669] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#047857] min-h-[44px]"
                    >
                      <Phone className="h-4 w-4" />
                      Call Now
                    </a>
                    <button
                      type="button"
                      onClick={() => onSelectLeadId(item.leadId)}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[44px] cursor-pointer"
                    >
                      Open Lead
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const FollowUpAssistantPage: React.FC<{
  enrichedLeads: EnrichedLead[];
  onSelectLead: (lead: EnrichedLead) => void;
}> = ({ enrichedLeads, onSelectLead }) => {
  const openLeads = enrichedLeads
    .filter((l) => l.stageCategory === 'open')
    .sort((a, b) => b.priority.score - a.priority.score);

  const high = openLeads.filter((l) => l.priority.tier === 'high');
  const medium = openLeads.filter((l) => l.priority.tier === 'medium');
  const low = openLeads.filter((l) => l.priority.tier === 'low');

  const Section: React.FC<{ title: string; subtitle: string; list: EnrichedLead[]; tone: string }> = ({
    title,
    subtitle,
    list,
    tone,
  }) => (
    <Panel className="overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
        <div>
          <h2 className={`text-sm font-semibold ${tone}`}>{title} ({list.length})</h2>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      {list.length === 0 ? (
        <p className="px-5 py-6 text-xs text-slate-500">No leads in this priority tier.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {list.map((lead, idx) => (
            <div key={lead.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-400">#{idx + 1}</span>
                  <span className="font-semibold text-slate-900 text-sm truncate">{lead.customer_name}</span>
                  <span>·</span>
                  <span>{lead.stageName}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{lead.priority.reason}</p>
                <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {lead.agentName} · Next follow-up: {lead.next_followup_date ? formatISTDate(lead.next_followup_date) : 'Not set'} · Inactive {lead.daysInactive}d
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={`tel:${lead.mobile_number}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 min-h-[38px]"
                >
                  <Phone className="h-3.5 w-3.5 text-emerald-700" />
                  Call
                </a>
                <button
                  type="button"
                  onClick={() => onSelectLead(lead)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 min-h-[38px] cursor-pointer"
                >
                  Open Lead
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Follow-up Assistant</h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          Transparent rule-based contact order using overdue dates, inactivity days, and lead stage.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5 text-red-600" /> High</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-red-700">{high.length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5 text-amber-600" /> Medium</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{medium.length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Low</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-700">{low.length}</div>
        </Panel>
      </div>

      <Section title="High Priority — Act Now" subtitle="Overdue follow-ups, due today, stale open leads, or closing-stage deals" list={high} tone="text-red-700" />
      <Section title="Medium Priority — Follow Soon" subtitle="Approaching 14-day stale window, upcoming follow-ups, or engaged prospects" list={medium} tone="text-amber-700" />
      <Section title="Low Priority — Routine" subtitle="Recently active with no urgent deadline" list={low} tone="text-slate-700" />
    </div>
  );
};
