import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface CallerProfile {
  id: string;
  email: string;
  full_name: string;
  role: 'master_admin' | 'do' | 'agent';
  manager_do_id: string | null;
  is_active: boolean;
}

export function getAdminClient(): SupabaseClient {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error('Server is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }

  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function verifyCaller(
  authHeader: string | undefined,
  admin: SupabaseClient
): Promise<{ caller: CallerProfile } | { error: string; status: number }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { error: 'Missing Authorization Bearer token.', status: 401 };
  }

  const token = authHeader.slice(7).trim();
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) {
    return { error: 'Invalid or expired session token.', status: 401 };
  }

  const { data: profile, error: profErr } = await admin
    .from('profiles')
    .select('id, email, full_name, role, manager_do_id, is_active')
    .eq('id', userData.user.id)
    .single();

  if (profErr || !profile) {
    return { error: 'Caller profile not found.', status: 403 };
  }

  if (!profile.is_active) {
    return { error: 'Account is deactivated.', status: 403 };
  }

  return { caller: profile as CallerProfile };
}
