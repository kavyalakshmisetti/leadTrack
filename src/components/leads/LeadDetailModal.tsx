import React, { useEffect, useState } from 'react';
import { Phone, Edit3, CheckCircle2, CalendarClock, ArrowRightLeft, Archive, RotateCcw } from 'lucide-react';
import type { Profile } from '../../types/database';
import type { AppSnapshot, EnrichedLead } from '../../types/domain';
import { dataClient } from '../../services/dataClient';
import { buildCustomerActivityStory, filterActivityTimeline, type StoryFilterKind } from '../../lib/activityStory';
import { formatINR, formatISTDate, formatISTDateTime, getTodayIST } from '../../lib/ist';
import { useToast } from '../../hooks/useToast';
import { Button, Field, inputClass, Modal } from '../ui/Primitives';

export const LeadDetailModal: React.FC<{
  lead: EnrichedLead | null;
  viewer: Profile;
  snapshot: AppSnapshot;
  onClose: () => void;
  onEdit: (lead: EnrichedLead) => void;
  onChanged: () => Promise<void>;
}> = ({ lead, viewer, snapshot, onClose, onEdit, onChanged }) => {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'timeline' | 'stage' | 'log' | 'meeting' | 'reassign'>('timeline');
  const [noteText, setNoteText] = useState('');
  const [visitLocation, setVisitLocation] = useState('');
  const [visitSummary, setVisitSummary] = useState('');
  const [visitOutcome, setVisitOutcome] = useState('');
  const [followupDate, setFollowupDate] = useState(getTodayIST());
  const [followupNote, setFollowupNote] = useState('');
  const [stageId, setStageId] = useState(lead?.current_stage_id ?? '');
  const [actualPremium, setActualPremium] = useState(lead?.actual_annual_premium ? String(lead.actual_annual_premium) : '');
  const [meetingWith, setMeetingWith] = useState('');
  const [meetingAt, setMeetingAt] = useState('');
  const [meetingPurpose, setMeetingPurpose] = useState('');
  const [reassignAgentId, setReassignAgentId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [timelineFilter, setTimelineFilter] = useState<StoryFilterKind>('all');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!lead) return;
    setTab('timeline');
    setTimelineFilter('all');
    setStageId(lead.current_stage_id);
    setActualPremium(lead.actual_annual_premium !== null ? String(lead.actual_annual_premium) : '');
    setNoteText('');
    setVisitLocation('');
    setVisitSummary('');
    setVisitOutcome('');
    setFollowupDate(getTodayIST());
    setFollowupNote('');
    setMeetingWith('');
    setMeetingAt('');
    setMeetingPurpose('');
    setReassignAgentId('');
    setReassignReason('');
    setArchiveOpen(false);
    setArchiveReason('');
  }, [lead?.id, lead?.current_stage_id, lead?.actual_annual_premium]);

  if (!lead) return null;

  const activeStages = snapshot.stages.filter((s) => s.is_active || s.id === lead.current_stage_id);
  const selectedStageObj = snapshot.stages.find((s) => s.id === (stageId || lead.current_stage_id));
  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p.full_name]));

  // Eligible meeting recipients: DO manager + Master Admin
  const meetingRecipients = snapshot.profiles.filter(
    (p) =>
      p.is_active &&
      p.id !== viewer.id &&
      (p.role === 'master_admin' || (viewer.role === 'agent' && p.id === viewer.manager_do_id))
  );

  // Eligible reassignment agents
  const reassignTargets = snapshot.profiles.filter(
    (p) =>
      p.is_active &&
      p.id !== lead.assigned_agent_id &&
      (viewer.role === 'master_admin'
        ? p.role === 'agent' || p.role === 'do'
        : p.role === 'agent' && p.manager_do_id === viewer.id)
  );

  const leadFollowups = snapshot.followups
    .filter((f) => f.lead_id === lead.id)
    .sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for));

  // Build unified Customer Activity Story & timeline
  const story = buildCustomerActivityStory(lead, snapshot);
  const { timeline, summary, countsByFilter } = story;
  const visibleTimeline = filterActivityTimeline(timeline, timelineFilter);

  const storyFilters: { key: StoryFilterKind; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'stage', label: 'Stages' },
    { key: 'visit', label: 'Visits' },
    { key: 'note', label: 'Notes' },
    { key: 'followup', label: 'Follow-ups' },
    { key: 'meeting', label: 'Meetings' },
    { key: 'reassignment', label: 'Reassignments' },
    ...(lead.archived_at ? [{ key: 'archived' as const, label: 'Archive' }] : []),
  ];

  const runAction = async (fn: () => Promise<void>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      showToast(successMsg, 'success');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const canReassign = (viewer.role === 'master_admin' || viewer.role === 'do') && !lead.archived_at;
  const canManageArchive = viewer.role === 'master_admin' || (viewer.role === 'do' && lead.team_owner_id === viewer.id);
  const isArchived = Boolean(lead.archived_at);

  return (
    <>
    <Modal
      open={Boolean(lead)}
      title={lead.customer_name}
      subtitle={`${lead.lead_code} · ${lead.stageName} · ${lead.area}${isArchived ? ' · Archived' : ''}`}
      onClose={onClose}
      maxWidth="max-w-3xl"
    >
      {isArchived && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Archived lead</strong> — hidden from active lists and target counts. Complete history is preserved below.
            {lead.archived_at && (
              <div className="mt-0.5 text-amber-900">
                Archived {formatISTDateTime(lead.archived_at)} by {profileMap.get(lead.archived_by ?? '') ?? 'Admin'}
                {lead.archive_reason ? ` · Reason: ${lead.archive_reason}` : ''}
              </div>
            )}
          </div>
          {canManageArchive && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await dataClient.restoreLead(viewer, lead.id);
                }, 'Lead restored to active pipeline.')
              }
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Lead
            </Button>
          )}
        </div>
      )}

      {/* Quick Summary & Tap-to-Call */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono tabular-nums text-slate-900 font-semibold">{lead.mobile_number}</span>
            <span>·</span>
            <span>{lead.occupation}</span>
            <span>·</span>
            <span>{lead.productName}</span>
            <span>·</span>
            <span>{lead.sourceName}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Expected: <strong className="tabular-nums text-slate-900">{formatINR(lead.expected_annual_premium)}</strong></span>
            {lead.actual_annual_premium !== null && (
              <>
                <span>·</span>
                <span className="text-emerald-700 font-semibold tabular-nums">Actual Issued: {formatINR(lead.actual_annual_premium)}</span>
              </>
            )}
            <span>·</span>
            <span>Agent: {lead.agentName}</span>
          </div>
          <div className={`text-xs font-medium ${lead.priority.tier === 'high' ? 'text-red-700' : lead.priority.tier === 'medium' ? 'text-amber-700' : 'text-slate-600'}`}>
            {isArchived ? 'Archived — excluded from follow-ups, stale alerts, and monthly targets.' : lead.priority.reason}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`tel:${lead.mobile_number}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-3 py-2 text-xs font-medium text-white hover:bg-[#047857] min-h-[38px]"
          >
            <Phone className="h-3.5 w-3.5" />
            Call
          </a>
          {!isArchived && (
            <Button variant="secondary" size="sm" onClick={() => onEdit(lead)}>
              <Edit3 className="h-3.5 w-3.5" />
              Edit
            </Button>
          )}
          {canManageArchive && !isArchived && (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => setArchiveOpen(true)}>
              <Archive className="h-3.5 w-3.5" />
              Archive
            </Button>
          )}
        </div>
      </div>

      {/* Section tabs */}
      <div className="flex gap-1 overflow-x-auto py-3 border-b border-slate-200">
        {[
          { k: 'timeline', label: `Timeline (${timeline.length})` },
          ...(!isArchived
            ? [
                { k: 'stage', label: 'Stage' },
                { k: 'log', label: 'Visit / Note / Follow-up' },
                { k: 'meeting', label: 'Request Meeting' },
              ]
            : []),
          ...(canReassign ? [{ k: 'reassign', label: 'Reassign' }] : []),
        ].map((item) => (
          <button
            key={item.k}
            type="button"
            onClick={() => {
              setTab(item.k as typeof tab);
              if (item.k === 'stage') {
                setStageId(lead.current_stage_id);
                setActualPremium(lead.actual_annual_premium !== null ? String(lead.actual_annual_premium) : '');
              }
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.k ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="pt-4">
        {tab === 'timeline' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#0F172A]">Customer Activity Story</h3>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  Last touch: {summary.lastTouchLabel}
                </span>
              </div>
              <p className="text-xs text-slate-700">{summary.narrative}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                <span><strong className="text-slate-900">{summary.daysInPipeline}d</strong> in pipeline</span>
                <span><strong className="text-slate-900">{summary.stageChanges}</strong> stage moves</span>
                <span><strong className="text-slate-900">{summary.visitsCount}</strong> visits</span>
                <span><strong className="text-slate-900">{summary.notesCount}</strong> notes</span>
                <span><strong className="text-slate-900">{summary.meetingsCount}</strong> meetings</span>
                {summary.reassignmentsCount > 0 && (
                  <span><strong className="text-slate-900">{summary.reassignmentsCount}</strong> reassignments</span>
                )}
              </div>
              <div className="text-[11px] font-medium text-slate-600">
                Next step: <span className="text-slate-900">{summary.nextActionLabel}</span>
              </div>
            </div>

            {lead.initial_notes && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Lead Notes: </span>
                {lead.initial_notes}
              </div>
            )}

            {leadFollowups.filter((f) => f.status === 'pending').length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-800">Pending Follow-ups</h3>
                {leadFollowups
                  .filter((f) => f.status === 'pending')
                  .map((fu) => (
                    <div key={fu.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <CalendarClock className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="font-medium text-slate-900 tabular-nums">{formatISTDate(fu.scheduled_for)}</span>
                        <span className="text-slate-500 truncate">{fu.note}</span>
                      </div>
                      {!isArchived && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => void runAction(() => dataClient.completeFollowup(viewer, lead.id, fu.id), 'Follow-up marked complete.')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          Done
                        </Button>
                      )}
                    </div>
                  ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter timeline events">
              {storyFilters.map((f) => {
                const active = timelineFilter === f.key;
                const count = countsByFilter[f.key];
                return (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTimelineFilter(f.key)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      active
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {f.label} <span className={`tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}`}>({count})</span>
                  </button>
                );
              })}
            </div>

            {visibleTimeline.length === 0 ? (
              <p className="py-4 text-xs text-slate-500">No events recorded for this filter yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleTimeline.map((ev) => (
                  <div key={ev.id} className="py-3 first:pt-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`text-sm font-medium ${ev.kind === 'archived' ? 'text-amber-800' : 'text-slate-900'}`}>
                        {ev.title}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{formatISTDateTime(ev.timestamp)}</span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">{ev.detail}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">By {ev.actorName}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'stage' && (
          <div className="space-y-4">
            <Field label="Move to Stage" required>
              <select value={stageId || lead.current_stage_id} onChange={(e) => setStageId(e.target.value)} className={inputClass}>
                {activeStages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.category})
                  </option>
                ))}
              </select>
            </Field>

            {selectedStageObj?.category === 'won' && (
              <Field label="Actual Annual Premium (₹)" required hint="Monthly policy achievement counts actual premium only.">
                <input
                  type="number"
                  min="1"
                  value={actualPremium}
                  onChange={(e) => setActualPremium(e.target.value)}
                  className={`${inputClass} font-mono tabular-nums`}
                  placeholder="Enter issued annual premium"
                />
              </Field>
            )}

            <p className="text-xs text-slate-500">
              Moving an issued policy back to Open or Lost clears its issued credit so monthly target actuals recalculate automatically.
            </p>

            <Button
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    dataClient.updateLead(viewer, lead.id, {
                      current_stage_id: stageId || lead.current_stage_id,
                      actual_annual_premium: selectedStageObj?.category === 'won' ? Number(actualPremium) : null,
                    }),
                  'Stage updated and permanent history recorded.'
                )
              }
            >
              Update Stage
            </Button>
          </div>
        )}

        {tab === 'log' && (
          <div className="space-y-6">
            <div className="space-y-3 pb-5 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">Record Customer Visit (counts toward Meetings Held)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Location">
                  <input value={visitLocation} onChange={(e) => setVisitLocation(e.target.value)} placeholder="Customer office / home" className={inputClass} />
                </Field>
                <Field label="Outcome">
                  <input value={visitOutcome} onChange={(e) => setVisitOutcome(e.target.value)} placeholder="e.g. Requested proposal" className={inputClass} />
                </Field>
              </div>
              <Field label="Visit Summary" required>
                <textarea rows={2} value={visitSummary} onChange={(e) => setVisitSummary(e.target.value)} placeholder="What was discussed?" className={inputClass} />
              </Field>
              <Button
                size="sm"
                disabled={busy || visitSummary.trim().length < 2}
                onClick={() =>
                  void runAction(async () => {
                    await dataClient.logVisit(viewer, lead.id, { location: visitLocation, summary: visitSummary, outcome: visitOutcome });
                    setVisitLocation('');
                    setVisitSummary('');
                    setVisitOutcome('');
                  }, 'Customer visit logged.')
                }
              >
                Log Visit
              </Button>
            </div>

            <div className="space-y-3 pb-5 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">Add Private Note</h3>
              <textarea rows={2} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Add call note or customer preference..." className={inputClass} />
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !noteText.trim()}
                onClick={() =>
                  void runAction(async () => {
                    await dataClient.addNote(viewer, lead.id, noteText);
                    setNoteText('');
                  }, 'Note added.')
                }
              >
                Save Note
              </Button>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">Schedule Follow-up (IST)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Date (IST)" required>
                  <input type="date" value={followupDate} onChange={(e) => setFollowupDate(e.target.value)} className={inputClass} />
                </Field>
                <Field label="Reminder Note">
                  <input value={followupNote} onChange={(e) => setFollowupNote(e.target.value)} placeholder="Collect KYC documents" className={inputClass} />
                </Field>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !followupDate}
                onClick={() =>
                  void runAction(async () => {
                    await dataClient.scheduleFollowup(viewer, lead.id, followupDate, followupNote);
                    setFollowupNote('');
                  }, 'Follow-up scheduled.')
                }
              >
                Schedule Follow-up
              </Button>
            </div>
          </div>
        )}

        {tab === 'meeting' && (
          <div className="space-y-4">
            <Field label="Request Meeting With" required>
              <select value={meetingWith || meetingRecipients[0]?.id || ''} onChange={(e) => setMeetingWith(e.target.value)} className={inputClass}>
                {meetingRecipients.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name} ({r.role === 'master_admin' ? 'Master Admin' : 'DO'})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Preferred Date & Time (IST)" required>
              <input type="datetime-local" value={meetingAt} onChange={(e) => setMeetingAt(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Purpose" required>
              <textarea rows={2} value={meetingPurpose} onChange={(e) => setMeetingPurpose(e.target.value)} placeholder="Explain policy options jointly with customer..." className={inputClass} />
            </Field>
            <Button
              disabled={busy || !meetingAt || meetingPurpose.trim().length < 3 || meetingRecipients.length === 0}
              onClick={() =>
                void runAction(async () => {
                  const target = meetingWith || meetingRecipients[0].id;
                  await dataClient.requestMeeting(viewer, {
                    lead_id: lead.id,
                    requested_with: target,
                    scheduled_at: new Date(`${meetingAt}:00+05:30`).toISOString(),
                    purpose: meetingPurpose,
                  });
                  setMeetingAt('');
                  setMeetingPurpose('');
                  setTab('timeline');
                }, 'Meeting request sent.')
              }
            >
              Send Meeting Request
            </Button>
          </div>
        )}

        {tab === 'reassign' && canReassign && (
          <div className="space-y-4">
            <Field label="Assign To" required hint="Reassigning preserves last activity date (stale timer) and past target credit.">
              <select value={reassignAgentId || reassignTargets[0]?.id || ''} onChange={(e) => setReassignAgentId(e.target.value)} className={inputClass}>
                {reassignTargets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.full_name} ({a.role.toUpperCase()})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reason">
              <input value={reassignReason} onChange={(e) => setReassignReason(e.target.value)} placeholder="e.g. Agent deactivated or territory change" className={inputClass} />
            </Field>
            <Button
              disabled={busy || reassignTargets.length === 0}
              onClick={() =>
                void runAction(async () => {
                  await dataClient.reassignLead(viewer, lead.id, reassignAgentId || reassignTargets[0].id, reassignReason);
                  setReassignReason('');
                  onClose();
                }, 'Lead reassigned with full history preserved.')
              }
            >
              <ArrowRightLeft className="h-4 w-4" />
              Reassign Lead
            </Button>
          </div>
        )}
      </div>
    </Modal>

    <Modal
      open={archiveOpen}
      title={`Archive ${lead.customer_name}?`}
      subtitle="Archived leads are hidden from normal lists and targets while preserving complete history."
      onClose={() => {
        setArchiveOpen(false);
        setArchiveReason('');
      }}
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <Field label="Reason for Archiving" hint="Optional — recorded for audit visibility">
          <textarea
            rows={2}
            value={archiveReason}
            onChange={(e) => setArchiveReason(e.target.value)}
            placeholder="e.g. Duplicate entry or entered by mistake"
            className={inputClass}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setArchiveOpen(false);
              setArchiveReason('');
            }}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void runAction(async () => {
                await dataClient.archiveLead(viewer, lead.id, archiveReason);
                setArchiveOpen(false);
                setArchiveReason('');
                onClose();
              }, 'Lead archived. Full history preserved.')
            }
          >
            <Archive className="h-4 w-4" />
            Archive Lead
          </Button>
        </div>
      </div>
    </Modal>
    </>
  );
};
