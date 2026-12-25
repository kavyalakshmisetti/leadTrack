-- Secure First Master Admin Bootstrap Script
-- Instructions:
-- 1. In Supabase Dashboard -> Authentication -> Providers -> Email: DISABLE "Enable new user signups".
-- 2. In Supabase Dashboard -> Authentication -> Users: Create ONE user manually with your chosen email & strong password.
-- 3. Copy that user's UUID from Authentication -> Users and replace <MASTER_ADMIN_UUID> below.
-- 4. Run this script ONCE in Supabase SQL Editor.

INSERT INTO profiles (id, email, full_name, phone, role, manager_do_id, is_active)
VALUES (
  '<MASTER_ADMIN_UUID>'::uuid,
  '<MASTER_ADMIN_EMAIL>',
  'Rajesh Nair',
  '9849000001',
  'master_admin',
  NULL,
  true
)
ON CONFLICT (id) DO UPDATE
SET role = 'master_admin',
    manager_do_id = NULL,
    is_active = true,
    deactivated_at = NULL;
