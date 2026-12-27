import type { SecurityAuditLog, SecurityEventType, SecuritySeverity } from '../types/database';
import { toISTDateString } from './ist';

export const SECURITY_EVENT_LABELS: Record<SecurityEventType, string> = {
  auth_sign_in: 'Sign In',
  auth_sign_out: 'Sign Out',
  auth_failed: 'Sign-In Blocked',
  user_created: 'User Created',
  user_deactivated: 'User Deactivated',
  user_reactivated: 'User Reactivated',
  user_team_changed: 'Team Changed',
  user_role_changed: 'Role Changed',
  lead_archived: 'Lead Archived',
  lead_restored: 'Lead Restored',
  lead_reassigned: 'Lead Reassigned',
  meeting_status_changed: 'Meeting Updated',
  target_updated: 'Target Updated',
  stage_updated: 'Stage Updated',
  product_updated: 'Product Updated',
  source_updated: 'Source Updated',
  access_denied: 'Access Denied',
};

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|token|secret|authorization|cookie|apikey|api_key|service_role|initial_notes|private_note|notes|content|session)/i;

const INDIAN_MOBILE_REGEX = /\b([6-9]\d{5})(\d{4})\b/g;
const EMAIL_REGEX = /\b([a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]*)(@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;

/** Masks 10-digit Indian mobile numbers and email local-parts so sensitive PII is never exposed in logs. */
export function maskSensitiveText(value: string): string {
  return value
    .replace(INDIAN_MOBILE_REGEX, 'XXXXXX$2')
    .replace(EMAIL_REGEX, '$1***$3');
}

/** Strips sensitive keys and masks mobile/email strings inside audit detail objects. */
export function sanitizeAuditDetails(
  raw: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (val === null || val === undefined) {
      clean[key] = null;
    } else if (typeof val === 'boolean' || typeof val === 'number') {
      clean[key] = Number.isNaN(val) ? null : val;
    } else if (typeof val === 'string') {
      clean[key] = maskSensitiveText(val.slice(0, 180));
    }
  }
  return clean;
}

export function formatAuditDetailsSummary(
  details: Record<string, string | number | boolean | null> | null | undefined
): string {
  if (!details) return '—';
  const entries = Object.entries(details).filter(([, v]) => v !== null && v !== '');
  if (entries.length === 0) return '—';
  return entries
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? maskSensitiveText(v) : String(v)}`)
    .join(' · ');
}

export interface SecurityLogFilters {
  search: string;
  eventType: '' | SecurityEventType;
  severity: '' | SecuritySeverity;
  dateFrom: string;
  dateTo: string;
}

export function filterSecurityLogs(
  logs: SecurityAuditLog[],
  filters: SecurityLogFilters
): SecurityAuditLog[] {
  const q = filters.search.trim().toLowerCase();
  return logs.filter((log) => {
    if (filters.eventType && log.event_type !== filters.eventType) return false;
    if (filters.severity && log.severity !== filters.severity) return false;

    if (filters.dateFrom || filters.dateTo) {
      const dateIST = toISTDateString(log.created_at);
      if (!dateIST) return false;
      if (filters.dateFrom && dateIST < filters.dateFrom) return false;
      if (filters.dateTo && dateIST > filters.dateTo) return false;
    }

    if (q) {
      const label = SECURITY_EVENT_LABELS[log.event_type] ?? log.event_type;
      const detailsText = formatAuditDetailsSummary(log.details);
      const haystack = [
        log.summary,
        log.actor_name,
        log.actor_role ?? '',
        log.target_type,
        log.target_id ?? '',
        label,
        detailsText,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function getSecuritySeverityLabel(severity: SecuritySeverity): string {
  if (severity === 'critical') return 'Critical';
  if (severity === 'warning') return 'Warning';
  return 'Info';
}
