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
  /**
   * Simple departments: a new workshop gets Workshop, Front Office and
   * Accounts (each staff record is in one) and every Job Card is filed under
   * the Workshop. Off: the specialist workshop departments (Mechanical,
   * Electrical and diagnostics, Body and spraying, Car wash) as before.
   */
  simpleDepartments: true,
  /**
   * Several branches. Off: one workshop. Every record belongs to the one
   * branch automatically; headquarters, regions, branch pages, the branch
   * switcher, branch filters and branch fields are left out of every screen.
   * The tables and code stay: set true to manage several branches again.
   */
  multiBranch: false,
  /**
   * The platform support account (the Platform Administrator role) reaches
   * the IT control room and the system settings only, never the business's
   * own records. Set false to let it reach everything, as before.
   */
  platformSupportLimited: true,
} as const;

/**
 * The optional roles a new organisation starts with switched on. For the
 * trial: Owner/GMD, Administrator and Front Desk (always on) plus Accounts.
 * Workshop Supervisor, Technician, Store Keeper and Security start off; the
 * Owner switches them on in Settings → Roles when there are people for them.
 */
export const DEFAULT_OPTIONAL_ROLES: readonly string[] = ['accounts'];

/** Whether finance (and so any amount) is part of this edition. */
export function financeInEdition(): boolean {
  return EDITION.money;
}
