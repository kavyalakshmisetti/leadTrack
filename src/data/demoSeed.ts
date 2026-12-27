import type { AppSnapshot } from '../types/domain';
import { getCurrentISTMonthKey, getRecentMonthKeys, getTodayIST } from '../lib/ist';

function daysAgoISO(days: number, hourOffset = 10): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hourOffset, 15, 0, 0);
  return d.toISOString();
}

function daysFromTodayIST(deltaDays: number): string {
  const today = getTodayIST();
  const d = new Date(`${today}T00:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export const DEMO_IDS = {
  masterAdmin: 'u-master-01',
  doA: 'u-do-a',
  doB: 'u-do-b',
  agentA1: 'u-agent-a1',
  agentA2: 'u-agent-a2',
  agentB1: 'u-agent-b1',
  agentDirect: 'u-agent-direct',
};

export function createDemoSeed(): AppSnapshot {
  const now = new Date().toISOString();
  const currentMonth = getCurrentISTMonthKey();
  const [m0, m1, m2] = getRecentMonthKeys(3);
  const prevMonth = m1 || currentMonth;
  const twoMonthsAgo = m2 || currentMonth;

  const profiles: AppSnapshot['profiles'] = [
    {
      id: DEMO_IDS.masterAdmin,
      email: 'admin@leadtrack.demo',
      full_name: 'Rajesh Nair',
      phone: '9849000001',
      role: 'master_admin',
      manager_do_id: null,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(120),
      updated_at: now,
    },
    {
      id: DEMO_IDS.doA,
      email: 'do.a@leadtrack.demo',
      full_name: 'Srinivas Rao (DO-A)',
      phone: '9849000011',
      role: 'do',
      manager_do_id: null,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(110),
      updated_at: now,
    },
    {
      id: DEMO_IDS.doB,
      email: 'do.b@leadtrack.demo',
      full_name: 'Anita Sharma (DO-B)',
      phone: '9849000012',
      role: 'do',
      manager_do_id: null,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(108),
      updated_at: now,
    },
    {
      id: DEMO_IDS.agentA1,
      email: 'a1@leadtrack.demo',
      full_name: 'Kavya Reddy (A1)',
      phone: '9849000101',
      role: 'agent',
      manager_do_id: DEMO_IDS.doA,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(100),
      updated_at: now,
    },
    {
      id: DEMO_IDS.agentA2,
      email: 'a2@leadtrack.demo',
      full_name: 'Kiran Kumar (A2)',
      phone: '9849000102',
      role: 'agent',
      manager_do_id: DEMO_IDS.doA,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(95),
      updated_at: now,
    },
    {
      id: DEMO_IDS.agentB1,
      email: 'b1@leadtrack.demo',
      full_name: 'Vikram Patel (B1)',
      phone: '9849000201',
      role: 'agent',
      manager_do_id: DEMO_IDS.doB,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(90),
      updated_at: now,
    },
    {
      id: DEMO_IDS.agentDirect,
      email: 'direct@leadtrack.demo',
      full_name: 'Meena Iyer (Direct)',
      phone: '9849000301',
      role: 'agent',
      manager_do_id: DEMO_IDS.masterAdmin,
      is_active: true,
      deactivated_at: null,
      created_at: daysAgoISO(80),
      updated_at: now,
    },
  ];

  const products: AppSnapshot['products'] = [
    { id: 'prod-1', name: 'Family Shield Term', code: 'FST-01', category: 'Term', description: 'Pure protection term coverage', is_active: true, sort_order: 1, created_at: daysAgoISO(120), updated_at: now },
    { id: 'prod-2', name: 'Future Secure Endowment', code: 'FSE-02', category: 'Savings', description: 'Disciplined savings plus life cover', is_active: true, sort_order: 2, created_at: daysAgoISO(120), updated_at: now },
    { id: 'prod-3', name: 'Bright Child Education', code: 'BCE-03', category: 'Child', description: 'Education corpus milestone plan', is_active: true, sort_order: 3, created_at: daysAgoISO(120), updated_at: now },
    { id: 'prod-4', name: 'Golden Years Pension', code: 'GYP-04', category: 'Retirement', description: 'Long-term retirement income plan', is_active: true, sort_order: 4, created_at: daysAgoISO(120), updated_at: now },
    { id: 'prod-5', name: 'Wealth Builder ULIP', code: 'WBU-05', category: 'Investment', description: 'Market-linked wealth plan', is_active: true, sort_order: 5, created_at: daysAgoISO(120), updated_at: now },
  ];

  const sources: AppSnapshot['sources'] = [
    { id: 'src-1', name: 'Referral', description: 'Existing customer referral', is_active: true, sort_order: 1, created_at: daysAgoISO(120), updated_at: now },
    { id: 'src-2', name: 'Cold Visit', description: 'Neighborhood field outreach', is_active: true, sort_order: 2, created_at: daysAgoISO(120), updated_at: now },
    { id: 'src-3', name: 'Community Event', description: 'Local association camp', is_active: true, sort_order: 3, created_at: daysAgoISO(120), updated_at: now },
    { id: 'src-4', name: 'Phone Inquiry', description: 'Inbound inquiry call', is_active: true, sort_order: 4, created_at: daysAgoISO(120), updated_at: now },
    { id: 'src-5', name: 'Corporate Workshop', description: 'Workplace literacy camp', is_active: true, sort_order: 5, created_at: daysAgoISO(120), updated_at: now },
  ];

  const stages: AppSnapshot['stages'] = [
    { id: 'stg-1', name: 'New', stage_key: 'new', category: 'open', sort_order: 1, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-2', name: 'Contacted', stage_key: 'contacted', category: 'open', sort_order: 2, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-3', name: 'Met', stage_key: 'met', category: 'open', sort_order: 3, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-4', name: 'Canvassing', stage_key: 'canvassing', category: 'open', sort_order: 4, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-5', name: 'DO Meeting', stage_key: 'do_meeting', category: 'open', sort_order: 5, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-6', name: 'Proposal Submitted', stage_key: 'proposal_submitted', category: 'open', sort_order: 6, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-7', name: 'Policy Issued', stage_key: 'policy_issued', category: 'won', sort_order: 7, is_active: true, created_at: daysAgoISO(120), updated_at: now },
    { id: 'stg-8', name: 'Lost', stage_key: 'lost', category: 'lost', sort_order: 8, is_active: true, created_at: daysAgoISO(120), updated_at: now },
  ];

  const prevMonthTs = `${prevMonth}-18T10:30:00+05:30`;
  const twoMonthsTs = `${twoMonthsAgo}-15T11:00:00+05:30`;

  const rawLeads: Array<Omit<AppSnapshot['leads'][number], 'archived_at' | 'archived_by' | 'archive_reason'>> = [
    // Agent A1 (DO-A team)
    {
      id: 'ld-101', lead_code: 'LT-2026-1001', client_request_id: null,
      customer_name: 'Ramesh Varma', mobile_number: '9848011001', area: 'Madhapur', occupation: 'Software Architect',
      source_id: 'src-1', product_id: 'prod-1', expected_annual_premium: 60000, actual_annual_premium: null,
      current_stage_id: 'stg-6', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Proposal documents submitted; waiting for final medical review.',
      next_followup_date: daysFromTodayIST(-3), last_activity_at: daysAgoISO(3), created_at: daysAgoISO(18), updated_at: daysAgoISO(3),
    },
    {
      id: 'ld-102', lead_code: 'LT-2026-1002', client_request_id: null,
      customer_name: 'Padma Lakshmi', mobile_number: '9848011002', area: 'Kukatpally', occupation: 'School Principal',
      source_id: 'src-3', product_id: 'prod-3', expected_annual_premium: 48000, actual_annual_premium: null,
      current_stage_id: 'stg-5', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Requested joint discussion with DO for child education options.',
      next_followup_date: daysFromTodayIST(0), last_activity_at: daysAgoISO(1), created_at: daysAgoISO(10), updated_at: daysAgoISO(1),
    },
    {
      id: 'ld-103', lead_code: 'LT-2026-1003', client_request_id: null,
      customer_name: 'Suresh Babu', mobile_number: '9848011003', area: 'Gachibowli', occupation: 'Clinic Owner',
      source_id: 'src-1', product_id: 'prod-2', expected_annual_premium: 75000, actual_annual_premium: 78000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: DEMO_IDS.agentA1, policy_issued_at: daysAgoISO(4), closed_at: daysAgoISO(4),
      initial_notes: 'Policy issued with annual mode payment.',
      next_followup_date: null, last_activity_at: daysAgoISO(4), created_at: daysAgoISO(22), updated_at: daysAgoISO(4),
    },
    {
      id: 'ld-104', lead_code: 'LT-2026-1004', client_request_id: null,
      customer_name: 'Lakshmi Narayana', mobile_number: '9848011004', area: 'Ameerpet', occupation: 'Retail Trader',
      source_id: 'src-2', product_id: 'prod-4', expected_annual_premium: 55000, actual_annual_premium: null,
      current_stage_id: 'stg-3', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'No response on last two calls — needs fresh visit.',
      next_followup_date: daysFromTodayIST(-5), last_activity_at: daysAgoISO(17), created_at: daysAgoISO(31), updated_at: daysAgoISO(17),
    },
    {
      id: 'ld-105', lead_code: 'LT-2026-1005', client_request_id: null,
      customer_name: 'Deepthi Chowdary', mobile_number: '9848011005', area: 'Kondapur', occupation: 'HR Manager',
      source_id: 'src-5', product_id: 'prod-5', expected_annual_premium: 85000, actual_annual_premium: null,
      current_stage_id: 'stg-4', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Comparing 15-year vs 20-year horizon.',
      next_followup_date: daysFromTodayIST(2), last_activity_at: daysAgoISO(12), created_at: daysAgoISO(19), updated_at: daysAgoISO(12),
    },
    {
      id: 'ld-106', lead_code: 'LT-2026-1006', client_request_id: null,
      customer_name: 'Praveen Joshi', mobile_number: '9848011006', area: 'Madhapur', occupation: 'Civil Engineer',
      source_id: 'src-4', product_id: 'prod-1', expected_annual_premium: 42000, actual_annual_premium: null,
      current_stage_id: 'stg-1', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Warm inbound inquiry about term cover for spouse.',
      next_followup_date: daysFromTodayIST(0), last_activity_at: daysAgoISO(0), created_at: daysAgoISO(1), updated_at: daysAgoISO(0),
    },
    {
      id: 'ld-107', lead_code: 'LT-2026-1007', client_request_id: null,
      customer_name: 'Harish Goud', mobile_number: '9848011007', area: 'Miyapur', occupation: 'Logistics Supervisor',
      source_id: 'src-2', product_id: 'prod-2', expected_annual_premium: 36000, actual_annual_premium: 36000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentA1, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA1,
      issued_by_agent_id: DEMO_IDS.agentA1, policy_issued_at: prevMonthTs, closed_at: prevMonthTs,
      initial_notes: 'Issued in previous IST month.',
      next_followup_date: null, last_activity_at: prevMonthTs, created_at: daysAgoISO(45), updated_at: prevMonthTs,
    },
    // Agent A2 (DO-A team)
    {
      id: 'ld-201', lead_code: 'LT-2026-1008', client_request_id: null,
      customer_name: 'Bhaskar Reddy', mobile_number: '9848022001', area: 'LB Nagar', occupation: 'Accountant',
      source_id: 'src-1', product_id: 'prod-2', expected_annual_premium: 50000, actual_annual_premium: null,
      current_stage_id: 'stg-4', assigned_agent_id: DEMO_IDS.agentA2, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA2,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Interested in endowment savings plan.',
      next_followup_date: daysFromTodayIST(-2), last_activity_at: daysAgoISO(16), created_at: daysAgoISO(29), updated_at: daysAgoISO(16),
    },
    {
      id: 'ld-202', lead_code: 'LT-2026-1009', client_request_id: null,
      customer_name: 'Swathi Menon', mobile_number: '9848022002', area: 'Uppal', occupation: 'Pharmacist',
      source_id: 'src-3', product_id: 'prod-3', expected_annual_premium: 40000, actual_annual_premium: null,
      current_stage_id: 'stg-2', assigned_agent_id: DEMO_IDS.agentA2, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA2,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Asked to call back after weekend.',
      next_followup_date: daysFromTodayIST(1), last_activity_at: daysAgoISO(2), created_at: daysAgoISO(5), updated_at: daysAgoISO(2),
    },
    {
      id: 'ld-203', lead_code: 'LT-2026-1010', client_request_id: null,
      customer_name: 'Nagaraju K', mobile_number: '9848022003', area: 'Dilsukhnagar', occupation: 'Auto Dealer',
      source_id: 'src-2', product_id: 'prod-4', expected_annual_premium: 65000, actual_annual_premium: null,
      current_stage_id: 'stg-8', assigned_agent_id: DEMO_IDS.agentA2, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA2,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: daysAgoISO(18),
      initial_notes: 'Postponed purchase indefinitely.',
      next_followup_date: null, last_activity_at: daysAgoISO(18), created_at: daysAgoISO(40), updated_at: daysAgoISO(18),
    },
    {
      id: 'ld-204', lead_code: 'LT-2026-1011', client_request_id: null,
      customer_name: 'Anjali Verma', mobile_number: '9848022004', area: 'Secunderabad', occupation: 'Bank Officer',
      source_id: 'src-5', product_id: 'prod-1', expected_annual_premium: 54000, actual_annual_premium: 54000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentA2, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA2,
      issued_by_agent_id: DEMO_IDS.agentA2, policy_issued_at: daysAgoISO(2), closed_at: daysAgoISO(2),
      initial_notes: 'Issued cleanly after workshop follow-up.',
      next_followup_date: null, last_activity_at: daysAgoISO(2), created_at: daysAgoISO(14), updated_at: daysAgoISO(2),
    },
    {
      id: 'ld-205', lead_code: 'LT-2026-1012', client_request_id: null,
      customer_name: 'Mohan Rao', mobile_number: '9848022005', area: 'LB Nagar', occupation: 'Contractor',
      source_id: 'src-1', product_id: 'prod-5', expected_annual_premium: 90000, actual_annual_premium: null,
      current_stage_id: 'stg-5', assigned_agent_id: DEMO_IDS.agentA2, team_owner_id: DEMO_IDS.doA, created_by: DEMO_IDS.agentA2,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Needs DO walkthrough of rider benefits.',
      next_followup_date: daysFromTodayIST(0), last_activity_at: daysAgoISO(2), created_at: daysAgoISO(11), updated_at: daysAgoISO(2),
    },
    // Agent B1 (DO-B team) — completely isolated from DO-A!
    {
      id: 'ld-301', lead_code: 'LT-2026-1013', client_request_id: null,
      customer_name: 'Siddharth Deshmukh', mobile_number: '9848033001', area: 'Banjara Hills', occupation: 'Cardiologist',
      source_id: 'src-1', product_id: 'prod-5', expected_annual_premium: 150000, actual_annual_premium: 150000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentB1, team_owner_id: DEMO_IDS.doB, created_by: DEMO_IDS.agentB1,
      issued_by_agent_id: DEMO_IDS.agentB1, policy_issued_at: daysAgoISO(3), closed_at: daysAgoISO(3),
      initial_notes: 'PRIVATE NOTE FOR DO-B: High-value referral closing.',
      next_followup_date: null, last_activity_at: daysAgoISO(3), created_at: daysAgoISO(16), updated_at: daysAgoISO(3),
    },
    {
      id: 'ld-302', lead_code: 'LT-2026-1014', client_request_id: null,
      customer_name: 'Priyanka Nair', mobile_number: '9848033002', area: 'Jubilee Hills', occupation: 'Interior Designer',
      source_id: 'src-3', product_id: 'prod-3', expected_annual_premium: 72000, actual_annual_premium: null,
      current_stage_id: 'stg-6', assigned_agent_id: DEMO_IDS.agentB1, team_owner_id: DEMO_IDS.doB, created_by: DEMO_IDS.agentB1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Proposal pending KYC copy.',
      next_followup_date: daysFromTodayIST(0), last_activity_at: daysAgoISO(1), created_at: daysAgoISO(9), updated_at: daysAgoISO(1),
    },
    {
      id: 'ld-303', lead_code: 'LT-2026-1015', client_request_id: null,
      customer_name: 'Arjun Kulkarni', mobile_number: '9848033003', area: 'Begumpet', occupation: 'CA Partner',
      source_id: 'src-4', product_id: 'prod-1', expected_annual_premium: 95000, actual_annual_premium: null,
      current_stage_id: 'stg-3', assigned_agent_id: DEMO_IDS.agentB1, team_owner_id: DEMO_IDS.doB, created_by: DEMO_IDS.agentB1,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Asked for comparison chart after tax filing.',
      next_followup_date: daysFromTodayIST(-1), last_activity_at: daysAgoISO(15), created_at: daysAgoISO(27), updated_at: daysAgoISO(15),
    },
    {
      id: 'ld-304', lead_code: 'LT-2026-1016', client_request_id: null,
      customer_name: 'Kavitha Subramanian', mobile_number: '9848033004', area: 'Somajiguda', occupation: 'Professor',
      source_id: 'src-1', product_id: 'prod-4', expected_annual_premium: 62000, actual_annual_premium: 62000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentB1, team_owner_id: DEMO_IDS.doB, created_by: DEMO_IDS.agentB1,
      issued_by_agent_id: DEMO_IDS.agentB1, policy_issued_at: prevMonthTs, closed_at: prevMonthTs,
      initial_notes: 'Issued in previous IST month.',
      next_followup_date: null, last_activity_at: prevMonthTs, created_at: daysAgoISO(50), updated_at: prevMonthTs,
    },
    // Direct Agent under Master Admin (design rule #6)
    {
      id: 'ld-401', lead_code: 'LT-2026-1017', client_request_id: null,
      customer_name: 'Vikash Gupta', mobile_number: '9848044001', area: 'Hitec City', occupation: 'Product Director',
      source_id: 'src-5', product_id: 'prod-1', expected_annual_premium: 110000, actual_annual_premium: 115000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentDirect, team_owner_id: DEMO_IDS.masterAdmin, created_by: DEMO_IDS.agentDirect,
      issued_by_agent_id: DEMO_IDS.agentDirect, policy_issued_at: daysAgoISO(1), closed_at: daysAgoISO(1),
      initial_notes: 'Direct Master Admin team closing.',
      next_followup_date: null, last_activity_at: daysAgoISO(1), created_at: daysAgoISO(12), updated_at: daysAgoISO(1),
    },
    {
      id: 'ld-402', lead_code: 'LT-2026-1018', client_request_id: null,
      customer_name: 'Neha Singh', mobile_number: '9848044002', area: 'Gachibowli', occupation: 'UX Lead',
      source_id: 'src-1', product_id: 'prod-2', expected_annual_premium: 58000, actual_annual_premium: null,
      current_stage_id: 'stg-2', assigned_agent_id: DEMO_IDS.agentDirect, team_owner_id: DEMO_IDS.masterAdmin, created_by: DEMO_IDS.agentDirect,
      issued_by_agent_id: null, policy_issued_at: null, closed_at: null,
      initial_notes: 'Follow up after Q4 sprint.',
      next_followup_date: daysFromTodayIST(3), last_activity_at: daysAgoISO(3), created_at: daysAgoISO(7), updated_at: daysAgoISO(3),
    },
    {
      id: 'ld-403', lead_code: 'LT-2026-1019', client_request_id: null,
      customer_name: 'Venkat Reddy', mobile_number: '9848044003', area: 'Kukatpally', occupation: 'Business Owner',
      source_id: 'src-1', product_id: 'prod-4', expected_annual_premium: 80000, actual_annual_premium: 82000,
      current_stage_id: 'stg-7', assigned_agent_id: DEMO_IDS.agentDirect, team_owner_id: DEMO_IDS.masterAdmin, created_by: DEMO_IDS.agentDirect,
      issued_by_agent_id: DEMO_IDS.agentDirect, policy_issued_at: twoMonthsTs, closed_at: twoMonthsTs,
      initial_notes: 'Historical closing for 3-month trend chart.',
      next_followup_date: null, last_activity_at: twoMonthsTs, created_at: daysAgoISO(75), updated_at: twoMonthsTs,
    },
  ];

  const leads: AppSnapshot['leads'] = rawLeads.map((l) => ({
    ...l,
    archived_at: null,
    archived_by: null,
    archive_reason: null,
  }));

  const stageHistory: AppSnapshot['stageHistory'] = leads.flatMap((l) => [
    {
      id: `sh-${l.id}-1`,
      lead_id: l.id,
      from_stage_id: null,
      to_stage_id: 'stg-1',
      changed_by: l.created_by,
      reason: 'Lead created',
      changed_at: l.created_at,
    },
    ...(l.current_stage_id !== 'stg-1'
      ? [{
          id: `sh-${l.id}-2`,
          lead_id: l.id,
          from_stage_id: 'stg-1',
          to_stage_id: l.current_stage_id,
          changed_by: l.assigned_agent_id,
          reason: 'Stage updated during follow-up',
          changed_at: l.last_activity_at,
        }]
      : []),
  ]);

  const notes: AppSnapshot['notes'] = [
    { id: 'nt-1', lead_id: 'ld-101', author_id: DEMO_IDS.agentA1, content: 'Shared policy illustration PDF via email.', created_at: daysAgoISO(6) },
    { id: 'nt-2', lead_id: 'ld-101', author_id: DEMO_IDS.agentA1, content: 'Customer confirmed nominee details.', created_at: daysAgoISO(3) },
    { id: 'nt-3', lead_id: 'ld-102', author_id: DEMO_IDS.agentA1, content: 'Spouse requested evening DO call.', created_at: daysAgoISO(1) },
    { id: 'nt-4', lead_id: 'ld-301', author_id: DEMO_IDS.agentB1, content: 'Confidential DO-B note: client plans top-up next year.', created_at: daysAgoISO(3) },
  ];

  const visits: AppSnapshot['visits'] = [
    { id: 'vs-1', lead_id: 'ld-101', agent_id: DEMO_IDS.agentA1, visited_at: daysAgoISO(5), location: 'Madhapur Office', summary: 'Collected proposal forms and ID proof.', outcome: 'Moved to Proposal Submitted', created_at: daysAgoISO(5) },
    { id: 'vs-2', lead_id: 'ld-102', agent_id: DEMO_IDS.agentA1, visited_at: daysAgoISO(2), location: 'Kukatpally Residence', summary: 'Explained Bright Child Education milestones.', outcome: 'Requested DO meeting', created_at: daysAgoISO(2) },
    { id: 'vs-3', lead_id: 'ld-103', agent_id: DEMO_IDS.agentA1, visited_at: daysAgoISO(4), location: 'Gachibowli Clinic', summary: 'Completed policy issuance formalities.', outcome: 'Policy Issued', created_at: daysAgoISO(4) },
    { id: 'vs-4', lead_id: 'ld-204', agent_id: DEMO_IDS.agentA2, visited_at: daysAgoISO(3), location: 'Secunderabad Branch', summary: 'Final review before issuance.', outcome: 'Approved', created_at: daysAgoISO(3) },
    { id: 'vs-5', lead_id: 'ld-301', agent_id: DEMO_IDS.agentB1, visited_at: daysAgoISO(3), location: 'Banjara Hills Hospital', summary: 'Final signature collected.', outcome: 'Policy Issued', created_at: daysAgoISO(3) },
    { id: 'vs-6', lead_id: 'ld-401', agent_id: DEMO_IDS.agentDirect, visited_at: daysAgoISO(1), location: 'Hitec City', summary: 'Signed annual term protection plan.', outcome: 'Policy Issued', created_at: daysAgoISO(1) },
  ];

  const followups: AppSnapshot['followups'] = [
    { id: 'fu-1', lead_id: 'ld-101', agent_id: DEMO_IDS.agentA1, scheduled_for: daysFromTodayIST(-3), note: 'Check underwriting status', status: 'pending', completed_at: null, created_at: daysAgoISO(5), updated_at: daysAgoISO(5) },
    { id: 'fu-2', lead_id: 'ld-102', agent_id: DEMO_IDS.agentA1, scheduled_for: daysFromTodayIST(0), note: 'Confirm 6 PM DO call', status: 'pending', completed_at: null, created_at: daysAgoISO(1), updated_at: daysAgoISO(1) },
    { id: 'fu-3', lead_id: 'ld-104', agent_id: DEMO_IDS.agentA1, scheduled_for: daysFromTodayIST(-5), note: 'Revisit Ameerpet shop', status: 'pending', completed_at: null, created_at: daysAgoISO(17), updated_at: daysAgoISO(17) },
    { id: 'fu-4', lead_id: 'ld-205', agent_id: DEMO_IDS.agentA2, scheduled_for: daysFromTodayIST(0), note: 'Walkthrough riders', status: 'pending', completed_at: null, created_at: daysAgoISO(2), updated_at: daysAgoISO(2) },
    { id: 'fu-5', lead_id: 'ld-302', agent_id: DEMO_IDS.agentB1, scheduled_for: daysFromTodayIST(0), note: 'Collect KYC PDF', status: 'pending', completed_at: null, created_at: daysAgoISO(1), updated_at: daysAgoISO(1) },
  ];

  const meetings: AppSnapshot['meetings'] = [
    {
      id: 'mt-1', lead_id: 'ld-102', requested_by: DEMO_IDS.agentA1, requested_with: DEMO_IDS.doA,
      scheduled_at: new Date(`${daysFromTodayIST(0)}T18:00:00+05:30`).toISOString(),
      purpose: 'Explain child education maturity table to both parents',
      status: 'pending', decline_reason: null, rescheduled_at: null, outcome: null, completed_at: null,
      created_at: daysAgoISO(1), updated_at: daysAgoISO(1),
    },
    {
      id: 'mt-2', lead_id: 'ld-103', requested_by: DEMO_IDS.agentA1, requested_with: DEMO_IDS.doA,
      scheduled_at: daysAgoISO(4), purpose: 'Close premium structuring discussion',
      status: 'completed', decline_reason: null, rescheduled_at: null, outcome: 'Customer agreed to ₹78,000 annual plan.', completed_at: daysAgoISO(4),
      created_at: daysAgoISO(6), updated_at: daysAgoISO(4),
    },
    {
      id: 'mt-3', lead_id: 'ld-205', requested_by: DEMO_IDS.agentA2, requested_with: DEMO_IDS.doA,
      scheduled_at: new Date(`${daysFromTodayIST(1)}T11:30:00+05:30`).toISOString(),
      purpose: 'Joint rider clarification with customer',
      status: 'accepted', decline_reason: null, rescheduled_at: null, outcome: null, completed_at: null,
      created_at: daysAgoISO(2), updated_at: daysAgoISO(1),
    },
    {
      id: 'mt-4', lead_id: 'ld-302', requested_by: DEMO_IDS.agentB1, requested_with: DEMO_IDS.doB,
      scheduled_at: new Date(`${daysFromTodayIST(0)}T16:00:00+05:30`).toISOString(),
      purpose: 'Review KYC requirements for proposal submission',
      status: 'rescheduled', decline_reason: null,
      rescheduled_at: new Date(`${daysFromTodayIST(1)}T17:00:00+05:30`).toISOString(),
      outcome: null, completed_at: null,
      created_at: daysAgoISO(2), updated_at: daysAgoISO(1),
    },
    {
      id: 'mt-5', lead_id: 'ld-101', requested_by: DEMO_IDS.agentA1, requested_with: DEMO_IDS.masterAdmin,
      scheduled_at: daysAgoISO(7), purpose: 'High-ticket underwriting escalation question',
      status: 'declined', decline_reason: 'Handled directly with DO-A first; resubmit if escalated.',
      rescheduled_at: null, outcome: null, completed_at: null,
      created_at: daysAgoISO(8), updated_at: daysAgoISO(7),
    },
  ];

  const targets: AppSnapshot['targets'] = [
    { id: 'tg-1', agent_id: DEMO_IDS.agentA1, month_key: currentMonth, target_leads: 8, target_meetings: 6, target_policies: 4, target_premium: 240000, set_by_id: DEMO_IDS.doA, created_at: daysAgoISO(20), updated_at: now },
    { id: 'tg-2', agent_id: DEMO_IDS.agentA2, month_key: currentMonth, target_leads: 8, target_meetings: 6, target_policies: 3, target_premium: 180000, set_by_id: DEMO_IDS.doA, created_at: daysAgoISO(20), updated_at: now },
    { id: 'tg-3', agent_id: DEMO_IDS.agentB1, month_key: currentMonth, target_leads: 6, target_meetings: 5, target_policies: 3, target_premium: 220000, set_by_id: DEMO_IDS.doB, created_at: daysAgoISO(20), updated_at: now },
    { id: 'tg-4', agent_id: DEMO_IDS.agentDirect, month_key: currentMonth, target_leads: 5, target_meetings: 4, target_policies: 2, target_premium: 150000, set_by_id: DEMO_IDS.masterAdmin, created_at: daysAgoISO(20), updated_at: now },
    { id: 'tg-5', agent_id: DEMO_IDS.agentA1, month_key: prevMonth, target_leads: 6, target_meetings: 5, target_policies: 2, target_premium: 120000, set_by_id: DEMO_IDS.doA, created_at: daysAgoISO(50), updated_at: prevMonthTs },
    { id: 'tg-6', agent_id: DEMO_IDS.agentB1, month_key: prevMonth, target_leads: 6, target_meetings: 5, target_policies: 2, target_premium: 120000, set_by_id: DEMO_IDS.doB, created_at: daysAgoISO(50), updated_at: prevMonthTs },
  ];

  const securityLogs: AppSnapshot['securityLogs'] = [
    {
      id: 'sec-seed-1',
      event_type: 'user_created',
      severity: 'info',
      actor_id: DEMO_IDS.masterAdmin,
      actor_name: 'Rajesh Nair',
      actor_role: 'master_admin',
      team_owner_id: DEMO_IDS.doA,
      target_type: 'user',
      target_id: DEMO_IDS.agentA1,
      summary: 'Created agent account for Karthik Verma (A1)',
      details: { role: 'agent', is_active: true },
      created_at: daysAgoISO(90),
    },
    {
      id: 'sec-seed-2',
      event_type: 'user_created',
      severity: 'info',
      actor_id: DEMO_IDS.masterAdmin,
      actor_name: 'Rajesh Nair',
      actor_role: 'master_admin',
      team_owner_id: DEMO_IDS.doB,
      target_type: 'user',
      target_id: DEMO_IDS.agentB1,
      summary: 'Created agent account for Vikram Shetty (B1)',
      details: { role: 'agent', is_active: true },
      created_at: daysAgoISO(85),
    },
    {
      id: 'sec-seed-3',
      event_type: 'target_updated',
      severity: 'info',
      actor_id: DEMO_IDS.doA,
      actor_name: 'Srinivas Rao (DO-A)',
      actor_role: 'do',
      team_owner_id: DEMO_IDS.doA,
      target_type: 'target',
      target_id: 'tg-1',
      summary: `Updated monthly target for ${currentMonth}`,
      details: { month_key: currentMonth, target_policies: 4, target_premium: 240000 },
      created_at: daysAgoISO(20),
    },
    {
      id: 'sec-seed-4',
      event_type: 'meeting_status_changed',
      severity: 'info',
      actor_id: DEMO_IDS.doB,
      actor_name: 'Meena Kulkarni (DO-B)',
      actor_role: 'do',
      team_owner_id: DEMO_IDS.doB,
      target_type: 'meeting',
      target_id: 'mt-4',
      summary: 'Meeting status updated: pending to rescheduled',
      details: { from_status: 'pending', to_status: 'rescheduled' },
      created_at: daysAgoISO(1),
    },
  ];

  return {
    profiles,
    products,
    sources,
    stages,
    leads,
    stageHistory,
    notes,
    visits,
    followups,
    meetings,
    targets,
    reassignments: [],
    securityLogs,
  };
}
