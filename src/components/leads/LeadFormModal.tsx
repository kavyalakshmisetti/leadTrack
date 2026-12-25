import React, { useEffect, useState } from 'react';
import { ShieldAlert, WifiOff } from 'lucide-react';
import type { Lead, LeadSource, LeadStage, Product, Profile } from '../../types/database';
import type { DuplicateCheckResult } from '../../types/domain';
import { dataClient } from '../../services/dataClient';
import { isValidIndianMobile, normalizeMobile, validateLeadForm, type LeadFormValues, type ValidationErrors } from '../../lib/validation';
import { saveOutboxLead } from '../../lib/offlineDb';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useToast } from '../../hooks/useToast';
import { Button, Field, inputClass, Modal } from '../ui/Primitives';

function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `off-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const LeadFormModal: React.FC<{
  open: boolean;
  viewer: Profile;
  editingLead: Lead | null;
  products: Product[];
  sources: LeadSource[];
  stages: LeadStage[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onOutboxChanged: () => Promise<void>;
}> = ({ open, viewer, editingLead, products, sources, stages, onClose, onSaved, onOutboxChanged }) => {
  const isOnline = useOnlineStatus();
  const { showToast } = useToast();

  const activeProducts = products.filter((p) => p.is_active || p.id === editingLead?.product_id);
  const activeSources = sources.filter((s) => s.is_active || s.id === editingLead?.source_id);
  const activeStages = stages.filter((s) => s.is_active || s.id === editingLead?.current_stage_id);
  const defaultStageId = activeStages.find((s) => s.category === 'open')?.id ?? activeStages[0]?.id ?? '';

  const [values, setValues] = useState<LeadFormValues>({
    customer_name: '',
    mobile_number: '',
    area: '',
    occupation: '',
    source_id: activeSources[0]?.id ?? '',
    product_id: activeProducts[0]?.id ?? '',
    expected_annual_premium: '',
    actual_annual_premium: '',
    current_stage_id: defaultStageId,
    initial_notes: '',
    next_followup_date: '',
  });
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [dupInfo, setDupInfo] = useState<DuplicateCheckResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingLead) {
      setValues({
        customer_name: editingLead.customer_name,
        mobile_number: editingLead.mobile_number,
        area: editingLead.area,
        occupation: editingLead.occupation,
        source_id: editingLead.source_id,
        product_id: editingLead.product_id,
        expected_annual_premium: String(editingLead.expected_annual_premium),
        actual_annual_premium: editingLead.actual_annual_premium !== null ? String(editingLead.actual_annual_premium) : '',
        current_stage_id: editingLead.current_stage_id,
        initial_notes: editingLead.initial_notes,
        next_followup_date: editingLead.next_followup_date ?? '',
      });
    } else {
      setValues({
        customer_name: '',
        mobile_number: '',
        area: '',
        occupation: '',
        source_id: activeSources[0]?.id ?? '',
        product_id: activeProducts[0]?.id ?? '',
        expected_annual_premium: '',
        actual_annual_premium: '',
        current_stage_id: defaultStageId,
        initial_notes: '',
        next_followup_date: '',
      });
    }
    setErrors({});
    setDupInfo(null);
  }, [open, editingLead]);

  // Privacy-safe duplicate mobile check within DO team
  useEffect(() => {
    if (!open || !isOnline || !isValidIndianMobile(values.mobile_number)) {
      setDupInfo(null);
      return;
    }
    let cancelled = false;
    void dataClient
      .checkDuplicateMobile(viewer, values.mobile_number, editingLead?.id)
      .then((res) => {
        if (!cancelled) setDupInfo(res.exists ? res : null);
      })
      .catch(() => {
        if (!cancelled) setDupInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isOnline, values.mobile_number, viewer, editingLead?.id]);

  const selectedStage = stages.find((s) => s.id === values.current_stage_id);
  const isWonStage = selectedStage?.category === 'won';

  const setField = <K extends keyof LeadFormValues>(key: K, value: LeadFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateLeadForm(values, selectedStage?.category ?? 'open');
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSubmitting(true);
    try {
      if (editingLead) {
        await dataClient.updateLead(viewer, editingLead.id, {
          customer_name: values.customer_name.trim(),
          mobile_number: values.mobile_number.trim(),
          area: values.area.trim(),
          occupation: values.occupation.trim(),
          source_id: values.source_id,
          product_id: values.product_id,
          expected_annual_premium: Number(values.expected_annual_premium),
          actual_annual_premium: isWonStage ? Number(values.actual_annual_premium) : null,
          current_stage_id: values.current_stage_id,
          initial_notes: values.initial_notes.trim(),
          next_followup_date: values.next_followup_date || null,
        });
        showToast('Lead updated successfully.', 'success');
        await onSaved();
        onClose();
        return;
      }

      const payload = {
        customer_name: values.customer_name.trim(),
        mobile_number: values.mobile_number.trim(),
        area: values.area.trim(),
        occupation: values.occupation.trim(),
        source_id: values.source_id,
        product_id: values.product_id,
        expected_annual_premium: Number(values.expected_annual_premium),
        current_stage_id: values.current_stage_id,
        initial_notes: values.initial_notes.trim(),
        next_followup_date: values.next_followup_date || null,
      };

      if (!isOnline) {
        await saveOutboxLead({
          client_request_id: newClientId(),
          owner_user_id: viewer.id,
          payload,
          created_at: new Date().toISOString(),
          sync_status: 'pending',
        });
        await onOutboxChanged();
        showToast('Saved offline to your device. Will sync automatically when online.', 'info');
        onClose();
        return;
      }

      if (dupInfo?.exists) {
        setErrors({ mobile_number: 'Duplicate mobile number exists inside your DO team.' });
        setSubmitting(false);
        return;
      }

      await dataClient.createLead(viewer, {
        ...payload,
        actual_annual_premium: isWonStage ? Number(values.actual_annual_premium) : null,
      });
      showToast('Lead added successfully.', 'success');
      await onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save lead.';
      showToast(msg, 'error');
      setErrors({ form: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={editingLead ? `Edit Lead · ${editingLead.lead_code}` : 'Add Customer Lead'}
      subtitle={editingLead ? 'Changes to stage automatically write permanent history.' : 'Duplicate mobile numbers are checked privately within your DO team.'}
      onClose={onClose}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!isOnline && !editingLead && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
            <span>You are offline. This lead will be stored with a unique sync ID and uploaded once connected.</span>
          </div>
        )}

        {errors.form && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
            {errors.form}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Customer Name" required error={errors.customer_name}>
            <input
              type="text"
              value={values.customer_name}
              onChange={(e) => setField('customer_name', e.target.value)}
              placeholder="e.g. Srinivas Rao"
              className={inputClass}
            />
          </Field>

          <Field label="Mobile Number" required error={errors.mobile_number} hint="10-digit Indian mobile (starts with 6–9)">
            <input
              type="tel"
              inputMode="numeric"
              value={values.mobile_number}
              onChange={(e) => setField('mobile_number', normalizeMobile(e.target.value))}
              placeholder="9848012345"
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
        </div>

        {dupInfo?.exists && (
          <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Duplicate detected in your DO team ({dupInfo.lead_code})</strong>
              <p className="mt-0.5 text-amber-900">
                {dupInfo.is_own_lead
                  ? `Already assigned to you in stage "${dupInfo.stage_name}".`
                  : `Currently handled by ${dupInfo.assigned_agent_name} · Stage: ${dupInfo.stage_name}. Private notes are hidden for confidentiality.`}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Area / Locality" required error={errors.area}>
            <input
              type="text"
              value={values.area}
              onChange={(e) => setField('area', e.target.value)}
              placeholder="e.g. Madhapur"
              className={inputClass}
            />
          </Field>

          <Field label="Occupation" required error={errors.occupation}>
            <input
              type="text"
              value={values.occupation}
              onChange={(e) => setField('occupation', e.target.value)}
              placeholder="e.g. Software Engineer"
              className={inputClass}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Lead Source" required error={errors.source_id}>
            <select value={values.source_id} onChange={(e) => setField('source_id', e.target.value)} className={inputClass}>
              {activeSources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Product Interest" required error={errors.product_id}>
            <select value={values.product_id} onChange={(e) => setField('product_id', e.target.value)} className={inputClass}>
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Expected Annual Premium (₹)" required error={errors.expected_annual_premium}>
            <input
              type="number"
              min="0"
              step="100"
              value={values.expected_annual_premium}
              onChange={(e) => setField('expected_annual_premium', e.target.value)}
              placeholder="50000"
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>

          <Field label="Current Stage" required error={errors.current_stage_id}>
            <select value={values.current_stage_id} onChange={(e) => setField('current_stage_id', e.target.value)} className={inputClass}>
              {activeStages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.category})
                </option>
              ))}
            </select>
          </Field>
        </div>

        {isWonStage && (
          <Field
            label="Actual Annual Premium (₹)"
            required
            error={errors.actual_annual_premium}
            hint="Required for won/issued policies. Monthly achievement counts actual premium only."
          >
            <input
              type="number"
              min="1"
              step="100"
              value={values.actual_annual_premium}
              onChange={(e) => setField('actual_annual_premium', e.target.value)}
              placeholder="Enter actual issued premium"
              className={`${inputClass} font-mono tabular-nums border-emerald-400`}
            />
          </Field>
        )}

        <Field label="Next Follow-up Date (IST)" hint="Optional — powers follow-up assistant & priority score">
          <input
            type="date"
            value={values.next_followup_date}
            onChange={(e) => setField('next_followup_date', e.target.value)}
            className={inputClass}
          />
        </Field>

        <Field label="Notes" hint="Private to your team — never exposed in duplicate checks">
          <textarea
            rows={3}
            value={values.initial_notes}
            onChange={(e) => setField('initial_notes', e.target.value)}
            placeholder="Context from initial conversation..."
            className={`${inputClass} min-h-[84px]`}
          />
        </Field>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting || (!editingLead && isOnline && Boolean(dupInfo?.exists))}>
            {submitting ? 'Saving...' : editingLead ? 'Save Changes' : !isOnline ? 'Save Offline' : 'Create Lead'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
