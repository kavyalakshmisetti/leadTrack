import React, { useState } from 'react';
import { CalendarClock, Check, X, Clock, CheckCircle2 } from 'lucide-react';
import type { Meeting, Profile } from '../types/database';
import type { AppSnapshot } from '../types/domain';
import { dataClient } from '../services/dataClient';
import { formatISTDateTime } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, EmptyState, Field, inputClass, Modal, Panel } from '../components/ui/Primitives';

export const MeetingsPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  onChanged: () => Promise<void>;
  onSelectLeadId: (leadId: string) => void;
}> = ({ viewer, snapshot, onChanged, onSelectLeadId }) => {
  const { showToast } = useToast();
  const [statusFilter, setStatusFilter] = useState<'all' | Meeting['status']>('all');
  const [activeMeeting, setActiveMeeting] = useState<{ meeting: Meeting; mode: 'reschedule' | 'decline' | 'complete' } | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [busy, setBusy] = useState(false);

  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p.full_name]));
  const leadMap = new Map(snapshot.leads.map((l) => [l.id, l]));

  const filtered = snapshot.meetings
    .filter((m) => (statusFilter === 'all' ? true : m.status === statusFilter))
    .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));

  const handleAccept = async (m: Meeting) => {
    setBusy(true);
    try {
      await dataClient.updateMeeting(viewer, m.id, { status: 'accepted' });
      showToast('Meeting accepted.', 'success');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to accept meeting.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitModal = async () => {
    if (!activeMeeting) return;
    setBusy(true);
    try {
      if (activeMeeting.mode === 'decline') {
        if (inputValue.trim().length < 3) {
          showToast('Please enter a reason (at least 3 characters).', 'error');
          setBusy(false);
          return;
        }
        await dataClient.updateMeeting(viewer, activeMeeting.meeting.id, { status: 'declined', decline_reason: inputValue.trim() });
        showToast('Meeting declined with reason.', 'info');
      } else if (activeMeeting.mode === 'reschedule') {
        if (!inputValue) {
          showToast('Select a new date and time.', 'error');
          setBusy(false);
          return;
        }
        await dataClient.updateMeeting(viewer, activeMeeting.meeting.id, {
          status: 'rescheduled',
          rescheduled_at: new Date(`${inputValue}:00+05:30`).toISOString(),
        });
        showToast('Meeting rescheduled.', 'success');
      } else {
        await dataClient.updateMeeting(viewer, activeMeeting.meeting.id, {
          status: 'completed',
          outcome: inputValue.trim() || 'Meeting completed.',
        });
        showToast('Meeting outcome recorded — counted toward Meetings Held.', 'success');
      }
      setActiveMeeting(null);
      setInputValue('');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Meeting Requests</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Visible only to the requesting agent, selected recipient, and Master Admin. Completed meetings count toward monthly targets.
          </p>
        </div>

        <div className="flex gap-1 overflow-x-auto bg-slate-100 p-1 rounded-lg">
          {(['all', 'pending', 'accepted', 'rescheduled', 'completed', 'declined'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No meetings found"
          description="Open any lead to request a joint meeting with your DO or Master Admin."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((m) => {
            const lead = leadMap.get(m.lead_id);
            const canManage = viewer.role === 'master_admin' || m.requested_with === viewer.id;
            const statusColor =
              m.status === 'completed' || m.status === 'accepted'
                ? 'text-emerald-700'
                : m.status === 'declined'
                ? 'text-red-700'
                : 'text-amber-700';

            return (
              <Panel key={m.id} className="p-4 sm:p-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={`font-bold uppercase ${statusColor}`}>{m.status}</span>
                      <span className="text-slate-300">·</span>
                      <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                        <CalendarClock className="h-3.5 w-3.5" />
                        {formatISTDateTime(m.status === 'rescheduled' && m.rescheduled_at ? m.rescheduled_at : m.scheduled_at)} IST
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => lead && onSelectLeadId(lead.id)}
                      className="text-base font-bold text-[#0F172A] hover:text-emerald-700 text-left cursor-pointer"
                    >
                      {lead?.customer_name ?? 'Customer Lead'} {lead ? `(${lead.lead_code})` : ''}
                    </button>
                    <p className="text-sm text-slate-700">{m.purpose}</p>
                    <div className="text-xs text-slate-500">
                      Requested by <strong className="text-slate-700">{profileMap.get(m.requested_by) ?? 'Agent'}</strong> with{' '}
                      <strong className="text-slate-700">{profileMap.get(m.requested_with) ?? 'Manager'}</strong>
                    </div>
                    {m.decline_reason && (
                      <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-1.5 inline-block mt-1">
                        Decline reason: {m.decline_reason}
                      </div>
                    )}
                    {m.outcome && (
                      <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5 inline-block mt-1">
                        Outcome: {m.outcome}
                      </div>
                    )}
                  </div>

                  {canManage && (m.status === 'pending' || m.status === 'accepted' || m.status === 'rescheduled') && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {m.status === 'pending' && (
                        <Button size="sm" disabled={busy} onClick={() => void handleAccept(m)}>
                          <Check className="h-3.5 w-3.5" />
                          Accept
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          setActiveMeeting({ meeting: m, mode: 'reschedule' });
                          setInputValue('');
                        }}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Reschedule
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          setActiveMeeting({ meeting: m, mode: 'complete' });
                          setInputValue('');
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                        Outcome
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => {
                          setActiveMeeting({ meeting: m, mode: 'decline' });
                          setInputValue('');
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                        Decline
                      </Button>
                    </div>
                  )}
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(activeMeeting)}
        title={
          activeMeeting?.mode === 'decline'
            ? 'Decline Meeting Request'
            : activeMeeting?.mode === 'reschedule'
            ? 'Reschedule Meeting (IST)'
            : 'Record Meeting Outcome'
        }
        onClose={() => setActiveMeeting(null)}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {activeMeeting?.mode === 'reschedule' ? (
            <Field label="New Date & Time (IST)" required>
              <input type="datetime-local" value={inputValue} onChange={(e) => setInputValue(e.target.value)} className={inputClass} />
            </Field>
          ) : (
            <Field label={activeMeeting?.mode === 'decline' ? 'Reason for Declining' : 'Meeting Outcome'} required>
              <textarea
                rows={3}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={activeMeeting?.mode === 'decline' ? 'Explain why meeting is declined...' : 'Key decisions and next steps...'}
                className={inputClass}
              />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setActiveMeeting(null)}>Cancel</Button>
            <Button disabled={busy} variant={activeMeeting?.mode === 'decline' ? 'danger' : 'primary'} onClick={() => void handleSubmitModal()}>
              Save
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
