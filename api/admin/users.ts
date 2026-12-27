import { getAdminClient, verifyCaller } from './_supabaseAdmin';

interface ApiRequest {
  method?: string;
  headers: { authorization?: string };
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => void;
}

interface CreateUserBody {
  action: 'create';
  email: string;
  password: string;
  full_name: string;
  phone?: string;
  role: 'do' | 'agent';
  manager_do_id?: string | null;
}

interface ToggleActiveBody {
  action: 'deactivate' | 'reactivate';
  user_id: string;
}

interface UpdateUserBody {
  action: 'update';
  user_id: string;
  full_name?: string;
  phone?: string | null;
  manager_do_id?: string | null;
}

type RequestBody = CreateUserBody | ToggleActiveBody | UpdateUserBody;

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const admin = getAdminClient();
    const auth = await verifyCaller(req.headers.authorization, admin);
    if ('error' in auth) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const { caller } = auth;
    if (caller.role === 'agent') {
      res.status(403).json({ error: 'Agents are not permitted to manage user accounts.' });
      return;
    }

    let body: RequestBody;
    try {
      body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as RequestBody;
    } catch {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (!body || !('action' in body)) {
      res.status(400).json({ error: 'Missing action field.' });
      return;
    }

    if (body.action === 'create') {
      const email = String(body.email || '').trim().toLowerCase();
      const fullName = String(body.full_name || '').trim();
      const password = String(body.password || '');
      const role = body.role;

      if (!email || !fullName || password.length < 8) {
        res.status(400).json({ error: 'Valid email, full name, and password (8+ chars) are required.' });
        return;
      }

      if (role !== 'do' && role !== 'agent') {
        res.status(400).json({ error: 'Role must be do or agent.' });
        return;
      }

      if (caller.role === 'do' && role !== 'agent') {
        res.status(403).json({ error: 'DOs can only create agent accounts under their own team.' });
        return;
      }

      const managerId = role === 'agent'
        ? (caller.role === 'do' ? caller.id : (body.manager_do_id || caller.id))
        : null;

      if (body.phone && !/^[6-9][0-9]{9}$/.test(body.phone)) {
        res.status(400).json({ error: 'Phone must be a valid 10-digit Indian mobile number.' });
        return;
      }

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (createErr || !created.user) {
        res.status(400).json({ error: createErr?.message || 'Failed to create Auth user.' });
        return;
      }

      const { error: profErr } = await admin.from('profiles').insert({
        id: created.user.id,
        email,
        full_name: fullName,
        phone: body.phone || null,
        role,
        manager_do_id: managerId,
        is_active: true,
      });

      if (profErr) {
        await admin.auth.admin.deleteUser(created.user.id);
        res.status(400).json({ error: profErr.message });
        return;
      }

      res.status(201).json({ success: true, user_id: created.user.id });
      return;
    }

    if (body.action === 'deactivate' || body.action === 'reactivate') {
      const targetId = String(body.user_id || '');
      if (!targetId) {
        res.status(400).json({ error: 'user_id is required.' });
        return;
      }
      if (targetId === caller.id) {
        res.status(400).json({ error: 'You cannot deactivate your own account.' });
        return;
      }

      const { data: target, error: tErr } = await admin
        .from('profiles')
        .select('id, role, manager_do_id, is_active')
        .eq('id', targetId)
        .single();

      if (tErr || !target) {
        res.status(404).json({ error: 'Target user not found.' });
        return;
      }

      if (caller.role === 'do' && (target.role !== 'agent' || target.manager_do_id !== caller.id)) {
        res.status(403).json({ error: 'DOs can only manage agents in their own team.' });
        return;
      }

      const nextActive = body.action === 'reactivate';

      // Database trigger trg_prevent_manager_deactivation also enforces this rule.
      const { error: updErr } = await admin
        .from('profiles')
        .update({ is_active: nextActive })
        .eq('id', targetId);

      if (updErr) {
        res.status(409).json({ error: updErr.message });
        return;
      }

      await admin.auth.admin.updateUserById(targetId, {
        ban_duration: nextActive ? 'none' : '876000h',
      });

      res.status(200).json({ success: true, user_id: targetId, is_active: nextActive });
      return;
    }

    if (body.action === 'update') {
      if (caller.role !== 'master_admin') {
        res.status(403).json({ error: 'Only Master Admin can edit user profile assignments.' });
        return;
      }
      const targetId = String(body.user_id || '').trim();
      if (!targetId) {
        res.status(400).json({ error: 'user_id is required.' });
        return;
      }
      const updates: Record<string, string | null> = {};
      if (body.full_name !== undefined) {
        const cleanName = String(body.full_name).trim();
        if (cleanName.length < 2) {
          res.status(400).json({ error: 'Full name must be at least 2 characters.' });
          return;
        }
        updates.full_name = cleanName;
      }
      if (body.phone !== undefined) {
        const cleanPhone = body.phone ? String(body.phone).trim() : '';
        if (cleanPhone && !/^[6-9][0-9]{9}$/.test(cleanPhone)) {
          res.status(400).json({ error: 'Phone must be a valid 10-digit Indian mobile number.' });
          return;
        }
        updates.phone = cleanPhone || null;
      }
      if (body.manager_do_id !== undefined) {
        if (body.manager_do_id !== null) {
          const { data: mgr, error: mgrErr } = await admin
            .from('profiles')
            .select('id, role, is_active')
            .eq('id', body.manager_do_id)
            .single();
          if (mgrErr || !mgr || !mgr.is_active || (mgr.role !== 'do' && mgr.role !== 'master_admin')) {
            res.status(400).json({ error: 'Target manager must be an active DO or Master Admin.' });
            return;
          }
        }
        updates.manager_do_id = body.manager_do_id;
      }
      if (Object.keys(updates).length === 0) {
        res.status(400).json({ error: 'No valid update fields provided.' });
        return;
      }

      // Database trigger trg_cascade_agent_team_move enforces mobile clash check and cascades leads.team_owner_id atomically.
      const { error: updErr } = await admin.from('profiles').update(updates).eq('id', targetId);
      if (updErr) {
        const statusCode = /clash|cannot move/i.test(updErr.message) ? 409 : 400;
        res.status(statusCode).json({ error: updErr.message });
        return;
      }

      res.status(200).json({ success: true });
      return;
    }

    res.status(400).json({ error: 'Unsupported action.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({ error: message });
  }
}
