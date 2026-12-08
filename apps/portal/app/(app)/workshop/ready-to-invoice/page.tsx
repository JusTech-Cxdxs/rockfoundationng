import { guardPage, guardRoute } from '@/lib/authz/server';
import { listReadyToInvoice } from '@/lib/actions/job-card-ops';
import { ResponsiveTable } from '@/components/ui/ResponsiveTable';
import { EmptyState, PageHeader } from '@/components/ui';
import { LoadingLink } from '@/components/LoadingLink';
import { formatDateOnly } from '@/lib/utils/format-date';
import { pluralize } from '@/lib/utils/pluralize';

export const metadata = { title: 'Ready to invoice' };
export const dynamic = 'force-dynamic';

/** Where each job stands, in the same words as its Job Card's badge and stepper (lib/job-flow flowBadgeLabel): work finished but not yet ready reads "Work in progress: finished". */
const STATUS_LABEL: Record<string, string> = { COMPLETED: 'Work in progress: finished', READY_FOR_COLLECTION: 'Ready for collection', CLOSED: 'Closed: waiting to be collected', CHECKED_OUT: 'Collected and closed' };

/**
 * Accounts' list in the operations-only edition: Job Cards whose work is
 * finished and that have no QuickBooks invoice number yet. Open one, write
 * the invoice in QuickBooks (the Job Card number in its Memo field), then put
 * the invoice number on the Job Card: it leaves this list. Never an amount.
 */
export default async function ReadyToInvoicePage() {
  await guardRoute('/workshop/ready-to-invoice');
  await guardPage('workshop.quickbooks_ref.manage', '/workshop/ready-to-invoice');
  const rows = await listReadyToInvoice();
  return (
    <div className="w-full max-w-6xl p-4 sm:p-8" data-testid="ready-to-invoice">
      <PageHeader
        icon="clipboard"
        title="Ready to invoice"
        description="Job Cards whose work is finished and that have no QuickBooks invoice number yet. Write the invoice in QuickBooks with the Job Card number in its Memo field, then put the invoice number on the Job Card."
      />
      {rows.length === 0 ? (
        <EmptyState icon="check-circle" title="Nothing waiting">Every finished Job Card has its QuickBooks invoice number.</EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-[var(--ejo-text-muted)]">{pluralize(rows.length, 'Job Card')} to invoice, oldest first.</p>
          <ResponsiveTable label="Ready to invoice" className="rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--ejo-border)] text-left text-[var(--ejo-text-muted)]">
                  <th className="px-4 py-3 font-medium">Job Card no.</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Vehicle</th>
                  <th className="px-4 py-3 font-medium">Finished</th>
                  <th className="px-4 py-3 font-medium">Now</th>
                  <th className="px-4 py-3 font-medium">QuickBooks estimate no.</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-[var(--ejo-border)] last:border-0">
                    <td className="px-4 py-3 font-mono font-semibold">
                      <LoadingLink href={`/workshop/job-cards/${r.id}#operations-links`} className="text-[var(--ejo-primary)] hover:underline">{r.jobNumber}</LoadingLink>
                    </td>
                    <td data-label="Customer" className="px-4 py-3 text-[var(--ejo-text)]">{r.customer}</td>
                    <td data-label="Vehicle" className="px-4 py-3 text-[var(--ejo-text-muted)]">{r.vehicle}</td>
                    <td data-label="Finished" className="px-4 py-3 text-[var(--ejo-text-muted)]">{r.finishedAt ? formatDateOnly(r.finishedAt) : '—'}</td>
                    <td data-label="Now" className="px-4 py-3 text-[var(--ejo-text-muted)]">{STATUS_LABEL[r.status] ?? r.status}</td>
                    <td data-label="QuickBooks estimate no." className="px-4 py-3 font-mono text-[var(--ejo-text-muted)]">{r.quickbooksEstimateNo ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        </>
      )}
    </div>
  );
}
