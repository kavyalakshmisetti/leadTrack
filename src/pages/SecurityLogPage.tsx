import React, { useMemo, useState } from 'react';
import { ShieldCheck, Download, AlertTriangle, ShieldAlert, Lock } from 'lucide-react';
import type { Profile, SecurityEventType, SecuritySeverity } from '../types/database';
import type { AppSnapshot } from '../types/domain';
import {
  filterSecurityLogs,
  formatAuditDetailsSummary,
  getSecuritySeverityLabel,
  SECURITY_EVENT_LABELS,
} from '../lib/securityAudit';
import { downloadCsv, sanitizeCsvCell } from '../lib/csv';
import { formatISTDateTime, getTodayIST } from '../lib/ist';
import { isSupabaseConfigured } from '../lib/supabase';
import { Button, EmptyState, inputClass, Panel } from '../components/ui/Primitives';

export const SecurityLogPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
}> = ({ viewer, snapshot }) => {
  const [search, setSearch] = useState('');
  const [eventType, setEventType] = useState<'' | SecurityEventType>('');
  const [severity, setSeverity] = useState<'' | SecuritySeverity>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const allLogs = snapshot.securityLogs ?? [];

  const filteredLogs = useMemo(
    () => filterSecurityLogs(allLogs, { search, eventType, severity, dateFrom, dateTo }),
    [allLogs, search, eventType, severity, dateFrom, dateTo]
  );

  if (viewer.role === 'agent') {
    return (
      <EmptyState
        title="Access Restricted"
        description="The Security Activity Log is restricted to Master Admin and Development Officers."
      />
    );
  }

  const criticalCount = allLogs.filter((l) => l.severity === 'critical').length;
  const warningCount = allLogs.filter((l) => l.severity === 'warning').length;
  const accountEventsCount = allLogs.filter((l) =>
    l.event_type.startsWith('user_') || l.event_type.startsWith('auth_')
  ).length;

  const severityBadgeClass = (sev: SecuritySeverity) =>
    sev === 'critical'
      ? 'bg-red-50 text-red-800 border-red-200'
      : sev === 'warning'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  const handleExportCSV = () => {
    const headers = [
      'Timestamp (IST)',
      'Severity',
      'Event',
      'Actor',
      'Role',
      'Target',
      'Summary',
      'Details',
    ];
    const rows = filteredLogs.map((log) => [
      formatISTDateTime(log.created_at),
      getSecuritySeverityLabel(log.severity),
      SECURITY_EVENT_LABELS[log.event_type] ?? log.event_type,
      log.actor_name,
      log.actor_role ?? 'system',
      log.target_type,
      log.summary,
      formatAuditDetailsSummary(log.details),
    ]);
    const csvContent = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
    ].join('\r\n');
    downloadCsv(`leadtrack-security-log-${getTodayIST()}.csv`, csvContent);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-700" />
            Security Activity Log
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {viewer.role === 'master_admin'
              ? 'Read-only organization-wide audit log of account, access, archive, and governance events.'
              : 'Read-only audit log scoped to your team’s account, archive, and governance events.'}
          </p>
        </div>
        <Button size="sm" variant="secondary" disabled={filteredLogs.length === 0} onClick={handleExportCSV}>
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </Button>
      </div>

      {/* Immutable Protection Notice */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span>
            Append-only audit trail: records cannot be edited or deleted. Passwords, tokens, private notes, and full mobile numbers are automatically masked or excluded.
          </span>
        </div>
        <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
          {isSupabaseConfigured ? 'Source: PostgreSQL RLS' : 'Mode: Sandbox session log'}
        </span>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Total Events</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[#0F172A]">{allLogs.length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
            Critical
          </div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${criticalCount > 0 ? 'text-red-700' : 'text-[#0F172A]'}`}>
            {criticalCount}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
            Warnings
          </div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${warningCount > 0 ? 'text-amber-700' : 'text-[#0F172A]'}`}>
            {warningCount}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Account & Sign-In</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[#0F172A]">{accountEventsCount}</div>
        </Panel>
      </div>

      {/* Filters */}
      <Panel className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2">
            <label htmlFor="sec-search" className="block text-xs font-medium text-slate-600 mb-1">
              Search activity
            </label>
            <input
              id="sec-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="User, summary, target, lead code..."
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="sec-event" className="block text-xs font-medium text-slate-600 mb-1">
              Event Type
            </label>
            <select
              id="sec-event"
              value={eventType}
              onChange={(e) => setEventType(e.target.value as '' | SecurityEventType)}
              className={inputClass}
            >
              <option value="">All Events</option>
              {(Object.keys(SECURITY_EVENT_LABELS) as SecurityEventType[]).map((key) => (
                <option key={key} value={key}>
                  {SECURITY_EVENT_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sec-severity" className="block text-xs font-medium text-slate-600 mb-1">
              Severity
            </label>
            <select
              id="sec-severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as '' | SecuritySeverity)}
              className={inputClass}
            >
              <option value="">All</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
          </div>

          <div>
            <label htmlFor="sec-from" className="block text-xs font-medium text-slate-600 mb-1">
              From (IST)
            </label>
            <input
              id="sec-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="sec-to" className="block text-xs font-medium text-slate-600 mb-1">
              To (IST)
            </label>
            <input
              id="sec-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        {(search || eventType || severity || dateFrom || dateTo) && (
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="tabular-nums">
              Showing {filteredLogs.length} of {allLogs.length} recorded event(s)
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setSearch('');
                setEventType('');
                setSeverity('');
                setDateFrom('');
                setDateTo('');
              }}
            >
              Reset Filters
            </Button>
          </div>
        )}
      </Panel>

      {/* Log Table / Mobile List */}
      {filteredLogs.length === 0 ? (
        <EmptyState
          title="No security events found"
          description={
            allLogs.length === 0
              ? 'No audit records have been recorded yet. If using a live Supabase database, apply migration 0004_security_audit_log.sql.'
              : 'No events match your current search or date filters.'
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          {/* Mobile Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {filteredLogs.map((log) => (
              <div key={log.id} className="p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${severityBadgeClass(log.severity)}`}>
                    {getSecuritySeverityLabel(log.severity)} · {SECURITY_EVENT_LABELS[log.event_type] ?? log.event_type}
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                    {formatISTDateTime(log.created_at)}
                  </span>
                </div>
                <div className="text-sm font-semibold text-[#0F172A]">{log.summary}</div>
                <div className="text-xs text-slate-600">
                  By <strong className="text-slate-800">{log.actor_name}</strong>
                  {log.actor_role ? ` (${log.actor_role.toUpperCase()})` : ''}
                  {' · '}Target: {log.target_type}
                </div>
                <div className="text-[11px] text-slate-500 break-words">
                  {formatAuditDetailsSummary(log.details)}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Timestamp (IST)</th>
                  <th className="py-3 px-4">Severity</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Summary & Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap align-top">
                      {formatISTDateTime(log.created_at)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap align-top">
                      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${severityBadgeClass(log.severity)}`}>
                        {getSecuritySeverityLabel(log.severity)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-800 whitespace-nowrap align-top">
                      {SECURITY_EVENT_LABELS[log.event_type] ?? log.event_type}
                    </td>
                    <td className="py-3 px-4 text-xs align-top">
                      <div className="font-semibold text-[#0F172A]">{log.actor_name}</div>
                      <div className="text-[11px] text-slate-500 uppercase">{log.actor_role ?? 'system'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs align-top">
                      <div className="font-medium text-slate-900">{log.summary}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 break-words">
                        {formatAuditDetailsSummary(log.details)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
};
