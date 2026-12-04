/**
 * Pure rules for the operations-only edition's Job Card links to QuickBooks
 * (lib/actions/job-card-ops.ts): what a QuickBooks number may be, what a
 * part-needed line may hold, and which Job Cards are ready to invoice.
 * Unit-tested directly.
 */

/** Work finished: ready for Accounts to invoice in QuickBooks. */
export const READY_TO_INVOICE_STATUSES = ['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'] as const;

/** The most parts one Job Card lists. */
export const PART_NEED_LIMIT = 60;

/** A QuickBooks estimate or invoice number: trimmed, at most 40 characters, letters, digits and - / . # only; blank clears it. */
export function cleanQuickbooksNo(raw: unknown): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (v.length > 40) throw new Error('A QuickBooks number has at most 40 characters.');
  if (!/^[A-Za-z0-9][A-Za-z0-9 \-/.#]*$/.test(v)) throw new Error('A QuickBooks number uses letters, digits and - / . # only.');
  return v;
}

/** One line of the parts a job needs: a name (2–120 characters), a quantity above 0 (up to 2 decimals, at most 9,999), an optional note. No price. */
export function cleanPartNeed(input: { name: unknown; quantity: unknown; note?: unknown }): { name: string; quantity: number; note: string | null } {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2) throw new Error('Name the part (at least 2 characters).');
  if (name.length > 120) throw new Error('A part name has at most 120 characters.');
  const quantity = Number(String(input.quantity ?? '1').trim().replace(/,/g, '') || '1');
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('The quantity must be more than 0.');
  if (quantity > 9999) throw new Error('The quantity is at most 9,999.');
  const note = String(input.note ?? '').trim();
  if (note.length > 300) throw new Error('A note has at most 300 characters.');
  return { name, quantity: Math.round(quantity * 100) / 100, note: note || null };
}

/** 2 → "2", 1.5 → "1.5", 2.25 → "2.25". */
export function quantityText(q: number | string | { toString(): string }): string {
  const n = Number(q.toString());
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
