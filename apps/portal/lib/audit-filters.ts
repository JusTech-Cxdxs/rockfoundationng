/**
 * Filters the IT figures open: an event (sign-ins, failed sign-ins, refused
 * access) and a rolling window (the last 24 hours or 7 days). The IT pulse
 * counts with these and the Audit Logs and Error log filter with them
 * (?event=…&within=…), so a figure always equals the list it opens.
 * Plain values only: no database, no framework.
 */

export const AUDIT_EVENTS = {
  signed_in: { action: 'user.signed_in', label: 'Sign-ins' },
  sign_in_failed: { action: 'user.sign_in_failed', label: 'Failed sign-ins' },
  access_denied: { action: 'access.denied', label: 'Refused access' },
} as const;
export type AuditEvent = keyof typeof AUDIT_EVENTS;

export function auditEvent(v: unknown): AuditEvent | null {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(AUDIT_EVENTS, v) ? (v as AuditEvent) : null;
}

export const ROLLING_WINDOWS = {
  '24h': { ms: 86_400_000, label: 'the last 24 hours' },
  '7d': { ms: 7 * 86_400_000, label: 'the last 7 days' },
} as const;
export type RollingWindow = keyof typeof ROLLING_WINDOWS;

export function rollingWindow(v: unknown): RollingWindow | null {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(ROLLING_WINDOWS, v) ? (v as RollingWindow) : null;
}

/** The start of a rolling window ending now. */
export function rollingSince(w: RollingWindow, now: number = Date.now()): Date {
  return new Date(now - ROLLING_WINDOWS[w].ms);
}
