import React, { useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, UserPlus, Power, ArrowRightLeft } from 'lucide-react';
import type { LeadStage, Profile, StageCategory } from '../types/database';
import type { AppSnapshot } from '../types/domain';
import { dataClient } from '../services/dataClient';
import { validateUserForm } from '../lib/validation';
import { useToast } from '../hooks/useToast';
import { Button, ConfirmDialog, Field, inputClass, Modal, Panel } from '../components/ui/Primitives';

export const UsersManagementPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  onChanged: () => Promise<void>;
}> = ({ viewer, snapshot, onChanged }) => {
  const { showToast } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<{ full_name: string; email: string; phone: string; password: string; role: 'do' | 'agent'; manager_do_id: string }>({
    full_name: '',
    email: '',
    phone: '',
    password: '',
    role: 'agent',
    manager_do_id: viewer.role === 'do' ? viewer.id : snapshot.profiles.find((p) => p.role === 'do' && p.is_active)?.id ?? viewer.id,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [moveAgent, setMoveAgent] = useState<Profile | null>(null);
  const [moveToId, setMoveToId] = useState('');
  const [confirmToggle, setConfirmToggle] = useState<Profile | null>(null);

  const managers = snapshot.profiles.filter((p) => (p.role === 'do' || p.role === 'master_admin') && p.is_active);
  const managedUsers = snapshot.profiles.filter((p) =>
    viewer.role === 'master_admin' ? p.id !== viewer.id : p.manager_do_id === viewer.id
  );
  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p.full_name]));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateUserForm({ ...form, requirePassword: true });
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    try {
      await dataClient.createUser(viewer, {
        email: form.email,
        password: form.password,
        full_name: form.full_name,
        phone: form.phone,
        role: viewer.role === 'do' ? 'agent' : form.role,
        manager_do_id: form.role === 'agent' ? (viewer.role === 'do' ? viewer.id : form.manager_do_id) : null,
      });
      showToast('Account created successfully.', 'success');
      setCreateOpen(false);
      setForm({ ...form, full_name: '', email: '', phone: '', password: '' });
      setErrors({});
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create user.', 'error');
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle) return;
    try {
      await dataClient.toggleUserActive(viewer, confirmToggle.id, !confirmToggle.is_active);
      showToast(
        !confirmToggle.is_active ? `${confirmToggle.full_name} reactivated.` : `${confirmToggle.full_name} deactivated. Existing sessions blocked.`,
        'success'
      );
      setConfirmToggle(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Operation blocked.', 'error');
      setConfirmToggle(null);
    }
  };

  const handleMove = async () => {
    if (!moveAgent || !moveToId) return;
    try {
      await dataClient.moveAgentToDO(viewer, moveAgent.id, moveToId);
      showToast(`${moveAgent.full_name} moved to new DO team.`, 'success');
      setMoveAgent(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cannot move agent.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
            {viewer.role === 'master_admin' ? 'DOs & Agents Management' : 'My Team Agents'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Deactivating a DO is blocked until all active agents are moved. Deactivated users lose access immediately.
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Add User
        </Button>
      </div>

      <Panel className="overflow-hidden">
        <div className="divide-y divide-slate-100">
          {managedUsers.map((u) => {
            const leadCount = snapshot.leads.filter((l) => l.assigned_agent_id === u.id).length;
            const agentCount = snapshot.profiles.filter((p) => p.manager_do_id === u.id && p.is_active).length;
            return (
              <div key={u.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-sm font-bold text-[#0F172A]">{u.full_name}</span>
                    <span className={`text-[11px] font-semibold uppercase ${u.is_active ? 'text-emerald-700' : 'text-red-700'}`}>
                      {u.is_active ? 'Active' : 'Deactivated'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {u.role.toUpperCase()} · {u.email}
                    {u.manager_do_id && ` · Reports to ${profileMap.get(u.manager_do_id) ?? 'Manager'}`}
                    {u.role === 'agent' ? ` · ${leadCount} lead(s)` : ` · ${agentCount} active agent(s)`}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {viewer.role === 'master_admin' && u.role === 'agent' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setMoveAgent(u);
                        setMoveToId(managers.find((m) => m.id !== u.manager_do_id)?.id ?? '');
                      }}
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      Move DO
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={u.is_active ? 'danger' : 'secondary'}
                    onClick={() => setConfirmToggle(u)}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {u.is_active ? 'Deactivate' : 'Reactivate'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <Modal open={createOpen} title="Provision New Account" subtitle="Live Supabase uses /api/admin/users with server-side service role." onClose={() => setCreateOpen(false)} maxWidth="max-w-md">
        <form onSubmit={handleCreate} className="space-y-3.5">
          <Field label="Full Name" required error={errors.full_name}>
            <input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Email" required error={errors.email}>
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Mobile Number" error={errors.phone}>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="9848012345" className={inputClass} />
          </Field>
          <Field label="Temporary Password" required error={errors.password}>
            <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} />
          </Field>
          {viewer.role === 'master_admin' && (
            <>
              <Field label="Role">
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'do' | 'agent' })} className={inputClass}>
                  <option value="agent">Agent</option>
                  <option value="do">Development Officer (DO)</option>
                </select>
              </Field>
              {form.role === 'agent' && (
                <Field label="Reports To (DO or Master Admin)">
                  <select value={form.manager_do_id} onChange={(e) => setForm({ ...form, manager_do_id: e.target.value })} className={inputClass}>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>{m.full_name} ({m.role})</option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Create Account</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(moveAgent)} title={`Move ${moveAgent?.full_name ?? ''} to Another DO`} subtitle="Blocked automatically if any lead mobile number clashes in the target team." onClose={() => setMoveAgent(null)} maxWidth="max-w-md">
        <div className="space-y-4">
          <Field label="Target Manager (DO or Master Admin)">
            <select value={moveToId} onChange={(e) => setMoveToId(e.target.value)} className={inputClass}>
              {managers.filter((m) => m.id !== moveAgent?.manager_do_id).map((m) => (
                <option key={m.id} value={m.id}>{m.full_name} ({m.role})</option>
              ))}
            </select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setMoveAgent(null)}>Cancel</Button>
            <Button onClick={() => void handleMove()}>Move Agent</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        title={confirmToggle?.is_active ? `Deactivate ${confirmToggle.full_name}?` : `Reactivate ${confirmToggle?.full_name}?`}
        message={
          confirmToggle?.is_active
            ? 'Their access and active session will be blocked immediately while all leads and history remain intact for reassignment.'
            : 'This restores their login access and team visibility.'
        }
        confirmLabel={confirmToggle?.is_active ? 'Deactivate' : 'Reactivate'}
        tone={confirmToggle?.is_active ? 'danger' : 'primary'}
        onConfirm={() => void handleConfirmToggle()}
        onCancel={() => setConfirmToggle(null)}
      />
    </div>
  );
};

export const CatalogSettingsPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  onChanged: () => Promise<void>;
}> = ({ viewer, snapshot, onChanged }) => {
  const { showToast } = useToast();
  const [stageModal, setStageModal] = useState<{ id?: string; name: string; category: StageCategory; sort_order: number; is_active: boolean } | null>(null);
  const [productModal, setProductModal] = useState<{ id?: string; name: string; code: string; category: string; description: string; is_active: boolean } | null>(null);
  const [sourceModal, setSourceModal] = useState<{ id?: string; name: string; description: string; is_active: boolean } | null>(null);

  const saveStage = async () => {
    if (!stageModal || stageModal.name.trim().length < 2) {
      showToast('Stage name must be at least 2 characters.', 'error');
      return;
    }
    try {
      await dataClient.saveStage(viewer, stageModal);
      showToast('Stage saved.', 'success');
      setStageModal(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save stage.', 'error');
    }
  };

  const moveStage = async (stage: LeadStage, dir: -1 | 1) => {
    const idx = snapshot.stages.findIndex((s) => s.id === stage.id);
    const swap = snapshot.stages[idx + dir];
    if (!swap) return;
    try {
      await dataClient.saveStage(viewer, { ...stage, sort_order: swap.sort_order });
      await dataClient.saveStage(viewer, { ...swap, sort_order: stage.sort_order });
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reorder stage.', 'error');
    }
  };

  const deleteStage = async (stageId: string) => {
    try {
      await dataClient.deleteStage(viewer, stageId);
      showToast('Unused stage deleted.', 'success');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cannot delete stage.', 'error');
    }
  };

  const saveProduct = async () => {
    if (!productModal || productModal.name.trim().length < 2 || productModal.code.trim().length < 2) {
      showToast('Product name and code are required (min 2 characters).', 'error');
      return;
    }
    try {
      await dataClient.saveProduct(viewer, productModal);
      showToast(productModal.id ? 'Product updated.' : 'Product added.', 'success');
      setProductModal(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save product.', 'error');
    }
  };

  const toggleProductActive = async (p: AppSnapshot['products'][number]) => {
    try {
      await dataClient.saveProduct(viewer, { ...p, is_active: !p.is_active });
      showToast(`${p.name} ${p.is_active ? 'deactivated' : 'activated'}.`, 'success');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update product status.', 'error');
    }
  };

  const saveSource = async () => {
    if (!sourceModal || sourceModal.name.trim().length < 2) {
      showToast('Source name must be at least 2 characters.', 'error');
      return;
    }
    try {
      await dataClient.saveSource(viewer, sourceModal);
      showToast(sourceModal.id ? 'Lead source updated.' : 'Lead source added.', 'success');
      setSourceModal(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save lead source.', 'error');
    }
  };

  const toggleSourceActive = async (s: AppSnapshot['sources'][number]) => {
    try {
      await dataClient.saveSource(viewer, { ...s, is_active: !s.is_active });
      showToast(`${s.name} ${s.is_active ? 'deactivated' : 'activated'}.`, 'success');
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update lead source status.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Stages & Catalog Configuration</h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          Business logic uses stage type (open, won, lost), never stage names. Stages referenced by leads cannot be deleted.
        </p>
      </div>

      {/* Stages */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0F172A]">Lead Stages</h2>
          <Button
            size="sm"
            onClick={() => setStageModal({ name: '', category: 'open', sort_order: snapshot.stages.length + 1, is_active: true })}
          >
            <Plus className="h-3.5 w-3.5" /> Add Stage
          </Button>
        </div>
        <div className="divide-y divide-slate-100">
          {snapshot.stages.map((s, idx) => (
            <div key={s.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-sm font-semibold text-[#0F172A]">{s.name}</span>
                <span className="ml-2 text-xs text-slate-500">
                  {s.category.toUpperCase()} · {s.is_active ? 'Active' : 'Inactive'} · {snapshot.leads.filter((l) => l.current_stage_id === s.id).length} leads
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" disabled={idx === 0} onClick={() => void moveStage(s, -1)} aria-label="Move up">
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="ghost" disabled={idx === snapshot.stages.length - 1} onClick={() => void moveStage(s, 1)} aria-label="Move down">
                  <ArrowDown className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setStageModal({ ...s })}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => void deleteStage(s.id)} aria-label="Delete stage">
                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Products & Lead Sources */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0F172A]">Products</h2>
            <Button
              size="sm"
              onClick={() => setProductModal({ name: '', code: '', category: 'Term', description: '', is_active: true })}
            >
              <Plus className="h-3.5 w-3.5" /> Add Product
            </Button>
          </div>
          <div className="divide-y divide-slate-100">
            {snapshot.products.map((p) => (
              <div key={p.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-slate-500">
                    {p.code} · {p.category} ·{' '}
                    <span className={p.is_active ? 'text-emerald-700 font-medium' : 'text-slate-400 font-medium'}>
                      {p.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => setProductModal({ ...p })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void toggleProductActive(p)}>
                    {p.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0F172A]">Lead Sources</h2>
            <Button
              size="sm"
              onClick={() => setSourceModal({ name: '', description: '', is_active: true })}
            >
              <Plus className="h-3.5 w-3.5" /> Add Source
            </Button>
          </div>
          <div className="divide-y divide-slate-100">
            {snapshot.sources.map((s) => (
              <div key={s.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{s.name}</div>
                  <div className="text-slate-500">
                    {s.description || 'No description'} ·{' '}
                    <span className={s.is_active ? 'text-emerald-700 font-medium' : 'text-slate-400 font-medium'}>
                      {s.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => setSourceModal({ ...s })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void toggleSourceActive(s)}>
                    {s.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Modal open={Boolean(stageModal)} title={stageModal?.id ? 'Edit Lead Stage' : 'Add Lead Stage'} onClose={() => setStageModal(null)} maxWidth="max-w-md">
        {stageModal && (
          <div className="space-y-4">
            <Field label="Stage Name" required>
              <input value={stageModal.name} onChange={(e) => setStageModal({ ...stageModal, name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Stage Type">
              <select value={stageModal.category} onChange={(e) => setStageModal({ ...stageModal, category: e.target.value as StageCategory })} className={inputClass}>
                <option value="open">Open (active pipeline)</option>
                <option value="won">Won (policy issued)</option>
                <option value="lost">Lost (closed lost)</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={stageModal.is_active} onChange={(e) => setStageModal({ ...stageModal, is_active: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
              Active stage
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setStageModal(null)}>Cancel</Button>
              <Button onClick={() => void saveStage()}>Save Stage</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(productModal)} title={productModal?.id ? 'Edit Product' : 'Add Product'} onClose={() => setProductModal(null)} maxWidth="max-w-md">
        {productModal && (
          <div className="space-y-4">
            <Field label="Product Name" required>
              <input value={productModal.name} onChange={(e) => setProductModal({ ...productModal, name: e.target.value })} className={inputClass} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Code" required>
                <input value={productModal.code} onChange={(e) => setProductModal({ ...productModal, code: e.target.value })} placeholder="e.g. HP-01" className={inputClass} />
              </Field>
              <Field label="Category">
                <input value={productModal.category} onChange={(e) => setProductModal({ ...productModal, category: e.target.value })} placeholder="Term / Savings" className={inputClass} />
              </Field>
            </div>
            <Field label="Description">
              <textarea rows={2} value={productModal.description} onChange={(e) => setProductModal({ ...productModal, description: e.target.value })} className={inputClass} />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={productModal.is_active} onChange={(e) => setProductModal({ ...productModal, is_active: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
              Active product
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setProductModal(null)}>Cancel</Button>
              <Button onClick={() => void saveProduct()}>Save Product</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(sourceModal)} title={sourceModal?.id ? 'Edit Lead Source' : 'Add Lead Source'} onClose={() => setSourceModal(null)} maxWidth="max-w-md">
        {sourceModal && (
          <div className="space-y-4">
            <Field label="Source Name" required>
              <input value={sourceModal.name} onChange={(e) => setSourceModal({ ...sourceModal, name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Description">
              <textarea rows={2} value={sourceModal.description} onChange={(e) => setSourceModal({ ...sourceModal, description: e.target.value })} className={inputClass} />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={sourceModal.is_active} onChange={(e) => setSourceModal({ ...sourceModal, is_active: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
              Active lead source
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setSourceModal(null)}>Cancel</Button>
              <Button onClick={() => void saveSource()}>Save Source</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
