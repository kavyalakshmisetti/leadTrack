-- LeadTrack Fictional Demo Seed Data (Phase 1)
-- Safe to run multiple times (idempotent ON CONFLICT guards).
-- Prerequisite: run migrations 0001, 0002, 0003, 0004 first.

-- 1. Default Lead Stages (exact Bluconn journey with open / won / lost types)
INSERT INTO lead_stages (name, stage_key, category, sort_order, is_active) VALUES
  ('New', 'new', 'open', 1, true),
  ('Contacted', 'contacted', 'open', 2, true),
  ('Met', 'met', 'open', 3, true),
  ('Canvassing', 'canvassing', 'open', 4, true),
  ('DO Meeting', 'do_meeting', 'open', 5, true),
  ('Proposal Submitted', 'proposal_submitted', 'open', 6, true),
  ('Policy Issued', 'policy_issued', 'won', 7, true),
  ('Lost', 'lost', 'lost', 8, true)
ON CONFLICT (stage_key) DO NOTHING;

-- 2. Fictional Generic Insurance Products (NO LIC branding)
INSERT INTO products (name, code, category, description, sort_order, is_active) VALUES
  ('Family Shield Term', 'FST-01', 'Term', 'Pure protection term coverage for breadwinners', 1, true),
  ('Future Secure Endowment', 'FSE-02', 'Savings', 'Disciplined savings plus life cover', 2, true),
  ('Bright Child Education', 'BCE-03', 'Child', 'Milestone-linked education corpus plan', 3, true),
  ('Golden Years Pension', 'GYP-04', 'Retirement', 'Long-term retirement income annuity plan', 4, true),
  ('Wealth Builder ULIP', 'WBU-05', 'Investment', 'Market-linked long-horizon wealth plan', 5, true)
ON CONFLICT (code) DO NOTHING;

-- 3. Lead Sources
INSERT INTO lead_sources (name, description, sort_order, is_active) VALUES
  ('Referral', 'Warm referral from existing policyholder', 1, true),
  ('Cold Visit', 'Door-to-door neighborhood outreach', 2, true),
  ('Community Event', 'Local apartment or association camp', 3, true),
  ('Phone Inquiry', 'Inbound inquiry call', 4, true),
  ('Corporate Workshop', 'Workplace financial literacy session', 5, true)
ON CONFLICT (name) DO NOTHING;

-- 4. Demo Team Hierarchy, Leads, Visits, Notes, Meetings & IST Monthly Targets
-- HOW TO USE:
--   a) Create 6 Auth users in Supabase Dashboard -> Authentication -> Users
--      (DO-A, DO-B, Agent A1, Agent A2, Agent B1, Direct Agent under Master Admin).
--   b) Paste their real UUIDs below (replace the placeholder UUIDs).
--   c) Uncomment the DO block and click Run in Supabase SQL Editor.
/*
DO $$
DECLARE
  v_admin uuid := '00000000-0000-0000-0000-000000000001'; -- Master Admin
  v_do_a  uuid := '00000000-0000-0000-0000-000000000011'; -- DO-A
  v_do_b  uuid := '00000000-0000-0000-0000-000000000012'; -- DO-B
  v_a1    uuid := '00000000-0000-0000-0000-000000000101'; -- Agent A1 (DO-A)
  v_a2    uuid := '00000000-0000-0000-0000-000000000102'; -- Agent A2 (DO-A)
  v_b1    uuid := '00000000-0000-0000-0000-000000000201'; -- Agent B1 (DO-B)
  v_d1    uuid := '00000000-0000-0000-0000-000000000301'; -- Direct Agent (Master Admin)

  v_stg_new uuid;
  v_stg_met uuid;
  v_stg_prop uuid;
  v_stg_won uuid;
  v_stg_lost uuid;
  v_prod_term uuid;
  v_prod_child uuid;
  v_src_ref uuid;
  v_src_visit uuid;
  v_month text := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM');
  v_lead_a1_open uuid;
BEGIN
  SELECT id INTO v_stg_new FROM lead_stages WHERE stage_key = 'new';
  SELECT id INTO v_stg_met FROM lead_stages WHERE stage_key = 'met';
  SELECT id INTO v_stg_prop FROM lead_stages WHERE stage_key = 'proposal_submitted';
  SELECT id INTO v_stg_won FROM lead_stages WHERE stage_key = 'policy_issued';
  SELECT id INTO v_stg_lost FROM lead_stages WHERE stage_key = 'lost';
  SELECT id INTO v_prod_term FROM products WHERE code = 'FST-01';
  SELECT id INTO v_prod_child FROM products WHERE code = 'BCE-03';
  SELECT id INTO v_src_ref FROM lead_sources WHERE name = 'Referral';
  SELECT id INTO v_src_visit FROM lead_sources WHERE name = 'Cold Visit';

  -- Profiles (DO-A with A1 & A2; DO-B with B1; Direct Agent D1 under Master Admin)
  INSERT INTO profiles (id, email, full_name, phone, role, manager_do_id, is_active) VALUES
    (v_do_a, 'do.a@leadtrack.demo', 'Srinivas Rao (DO-A)', '9849000011', 'do', NULL, true),
    (v_do_b, 'do.b@leadtrack.demo', 'Anita Sharma (DO-B)', '9849000012', 'do', NULL, true),
    (v_a1,   'a1@leadtrack.demo',   'Kavya Reddy (A1)',    '9849000101', 'agent', v_do_a, true),
    (v_a2,   'a2@leadtrack.demo',   'Kiran Kumar (A2)',    '9849000102', 'agent', v_do_a, true),
    (v_b1,   'b1@leadtrack.demo',   'Vikram Patel (B1)',   '9849000201', 'agent', v_do_b, true),
    (v_d1,   'direct@leadtrack.demo','Meena Iyer (Direct)','9849000301', 'agent', v_admin, true)
  ON CONFLICT (id) DO NOTHING;

  -- Sample leads demonstrating team isolation, won/lost, and stale (>14 days idle)
  INSERT INTO leads (customer_name, mobile_number, area, occupation, source_id, product_id, expected_annual_premium, actual_annual_premium, current_stage_id, assigned_agent_id, team_owner_id, created_by, initial_notes, next_followup_date, last_activity_at)
  VALUES
    ('Ramesh Varma', '9848011001', 'Madhapur', 'Software Architect', v_src_ref, v_prod_term, 60000, NULL, v_stg_prop, v_a1, v_do_a, v_a1, 'Proposal awaiting medical clearance.', (now() AT TIME ZONE 'Asia/Kolkata')::date - 2, now() - interval '3 days'),
    ('Suresh Babu', '9848011003', 'Gachibowli', 'Clinic Owner', v_src_ref, v_prod_term, 75000, 78000, v_stg_won, v_a1, v_do_a, v_a1, 'Issued annual plan.', NULL, now() - interval '4 days'),
    ('Lakshmi Narayana', '9848011004', 'Ameerpet', 'Retail Trader', v_src_visit, v_prod_child, 55000, NULL, v_stg_met, v_a1, v_do_a, v_a1, 'Needs re-visit (stale lead test).', (now() AT TIME ZONE 'Asia/Kolkata')::date - 5, now() - interval '17 days'),
    ('Swathi Menon', '9848022002', 'Uppal', 'Pharmacist', v_src_ref, v_prod_child, 40000, NULL, v_stg_new, v_a2, v_do_a, v_a2, 'Private note for A2 only.', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, now() - interval '1 day'),
    ('Siddharth Deshmukh', '9848033001', 'Banjara Hills', 'Cardiologist', v_src_ref, v_prod_term, 150000, 150000, v_stg_won, v_b1, v_do_b, v_b1, 'CONFIDENTIAL DO-B note.', NULL, now() - interval '3 days'),
    ('Nagaraju K', '9848022003', 'Dilsukhnagar', 'Auto Dealer', v_src_visit, v_prod_term, 65000, NULL, v_stg_lost, v_a2, v_do_a, v_a2, 'Lost — postponed.', NULL, now() - interval '18 days')
  ON CONFLICT (team_owner_id, mobile_number) WHERE archived_at IS NULL DO NOTHING;

  SELECT id INTO v_lead_a1_open FROM leads WHERE team_owner_id = v_do_a AND mobile_number = '9848011001';

  IF v_lead_a1_open IS NOT NULL THEN
    INSERT INTO lead_visits (lead_id, agent_id, visited_at, location, summary, outcome)
    VALUES (v_lead_a1_open, v_a1, now() - interval '3 days', 'Madhapur Office', 'Collected signed proposal forms.', 'Moved to Proposal Submitted');

    INSERT INTO meetings (lead_id, requested_by, requested_with, scheduled_at, purpose, status)
    VALUES (v_lead_a1_open, v_a1, v_do_a, now() + interval '1 day', 'DO review before underwriting approval', 'pending');
  END IF;

  INSERT INTO monthly_targets (agent_id, month_key, target_leads, target_meetings, target_policies, target_premium, set_by_id) VALUES
    (v_a1, v_month, 8, 6, 4, 240000, v_do_a),
    (v_a2, v_month, 8, 6, 3, 180000, v_do_a),
    (v_b1, v_month, 6, 5, 3, 220000, v_do_b),
    (v_d1, v_month, 5, 4, 2, 150000, v_admin)
  ON CONFLICT (agent_id, month_key) DO NOTHING;
END $$;
*/
