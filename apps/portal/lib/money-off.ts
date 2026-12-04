import { financeOn } from './modules';

/**
 * The operations-only edition's last line of defence for amounts: a server
 * action or loader that also serves the money edition (a customer's page,
 * the Customers list, search) passes its result through withoutMoney, so
 * while Money is switched off (lib/modules.ts) no amount ever leaves the
 * server, even to someone calling the action directly. The pages hide the
 * same sections; this makes sure there is nothing to hide.
 *
 * Every field whose name says it holds money is blanked: a number becomes 0,
 * a list (payments, refunds, the ledger, monthly spend) becomes empty, and an
 * object has its numbers blanked the same way. Names, dates, counts of
 * visits and statuses are left alone. Pure: unit-tested directly.
 */
export const MONEY_FIELD = /^(amount|amounts|total|totals|subtotal|grandTotal|vat|vatAmount|vatRate|balance|balanceDue|owed|owing|owedTotal|overdue|overdueAmount|paid|unpaid|netPaid|netYear|spend|spendThisYear|lifetimeSpend|customerBilled|billed|invoiced|collected|revenue|profit|margin|cost|costPrice|sellingPrice|unitPrice|price|discount|discountAmount|deposit|depositAmount|depositDue|creditLimit|creditUsed|credited|refunded|payments|refunds|ledger|months|monthly|money|takings|outstanding|estimateTotal|invoiceTotal)$/i;

function blank(v: unknown): unknown {
  if (typeof v === 'number') return 0;
  if (Array.isArray(v)) return [];
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = typeof x === 'number' || Array.isArray(x) || (x && typeof x === 'object' && !(x instanceof Date)) ? blank(x) : x;
    return out;
  }
  if (v && typeof v === 'object' && 'toNumber' in (v as object)) return 0;
  return v;
}

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (!v || typeof v !== 'object' || v instanceof Date) return v;
  // A Prisma Decimal on its own is an amount only when its field name says so (handled by the caller).
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = MONEY_FIELD.test(k) ? blank(x) : strip(x);
  return out;
}

/** The value with every money field blanked, while Money is switched off; unchanged when it is on. */
export function withoutMoney<T>(value: T, on: boolean = financeOn()): T {
  return on ? value : (strip(value) as T);
}
