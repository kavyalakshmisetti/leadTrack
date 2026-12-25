import type { EnrichedLead } from '../types/domain';
import { formatISTDate, formatISTDateTime } from './ist';

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection defense).
 * Cells starting with =, +, -, @, tab, or CR are prefixed with a leading single quote.
 */
export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const needsPrefix = /^[=+\-@\t\r]/.test(str);
  const safe = needsPrefix ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildLeadsCsv(leads: EnrichedLead[]): string {
  const headers = [
    'Lead Code',
    'Customer Name',
    'Mobile Number',
    'Area',
    'Occupation',
    'Lead Source',
    'Product Interest',
    'Stage',
    'Stage Type',
    'Expected Annual Premium (INR)',
    'Actual Annual Premium (INR)',
    'Assigned Agent',
    'DO / Team Owner',
    'Priority',
    'Priority Reason',
    'Days Inactive',
    'Stale',
    'Next Follow-up (IST)',
    'Last Activity (IST)',
    'Created Date (IST)',
  ];

  const rows = leads.map((lead) => [
    lead.lead_code,
    lead.customer_name,
    lead.mobile_number,
    lead.area,
    lead.occupation,
    lead.sourceName,
    lead.productName,
    lead.stageName,
    lead.stageCategory.toUpperCase(),
    lead.expected_annual_premium,
    lead.actual_annual_premium ?? '',
    lead.agentName,
    lead.teamOwnerName,
    lead.priority.tier.toUpperCase(),
    lead.priority.reason,
    lead.daysInactive,
    lead.isStale ? 'Yes' : 'No',
    lead.next_followup_date ? formatISTDate(lead.next_followup_date) : '',
    formatISTDateTime(lead.last_activity_at),
    formatISTDate(lead.created_at),
  ]);

  return [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ].join('\r\n');
}

export function downloadCsv(filename: string, csvContent: string): void {
  // Include UTF-8 BOM so Excel renders INR symbol and Unicode names properly
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
