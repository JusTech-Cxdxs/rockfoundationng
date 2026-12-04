/**
 * The edition switches both apps read (the staff portal's lib/modules.ts and
 * the customer portal), so one change switches an area on or off everywhere.
 *
 * This is the operations-only edition: the client keeps all finance and all
 * stock in QuickBooks Desktop, so Money (estimates, invoices, payments,
 * refunds, credit notes, statements, every amount) and the parts store are
 * off. Nothing is deleted: set either back to true to switch it on again.
 */
export const EDITION = {
  /** Estimates, invoices, payments, receipts, refunds, credit notes, statements and every amount. */
  money: false,
  /** The parts store: stock, prices, suppliers, goods received, stock counts, counter sales. */
  inventory: false,
} as const;

/** Whether finance (and so any amount) is part of this edition. */
export function financeInEdition(): boolean {
  return EDITION.money;
}
