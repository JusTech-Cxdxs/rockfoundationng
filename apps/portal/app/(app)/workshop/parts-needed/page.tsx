import { guardRoute } from '@/lib/authz/server';
import { listPartsNeeded } from '@/lib/actions/job-card-ops';
import { EmptyState, PageHeader } from '@/components/ui';
import { LoadingLink } from '@/components/LoadingLink';
import { formatDateOnly } from '@/lib/utils/format-date';
import { pluralize } from '@/lib/utils/pluralize';
import { currentStep, FLOW_STEPS } from '@/lib/job-flow';

export const metadata = { title: 'Parts needed' };
export const dynamic = 'force-dynamic';

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''));

/**
 * The parts each job still in the workshop needs, as listed on its Job Card
 * (names and quantities, never a price). Accounts writes the QuickBooks
 * estimate and buys from it; the stock itself is kept in QuickBooks.
 */
export default async function PartsNeededPage() {
  await guardRoute('/workshop/parts-needed');
  const rows = await listPartsNeeded();
  const lines = rows.reduce((n, r) => n + r.parts.length, 0);
  return (
    <div className="w-full max-w-6xl p-4 sm:p-8" data-testid="parts-needed">
      <PageHeader
        icon="wrench"
        title="Parts needed"
        description="What each job in the workshop needs, as listed on its Job Card. Write the QuickBooks estimate from it, then put the estimate number on the Job Card. No prices here: they are in QuickBooks."
      />
      {rows.length === 0 ? (
        <EmptyState icon="check-circle" title="No parts waiting">No job in the workshop has parts listed.</EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-[var(--ejo-text-muted)]" data-testid="parts-needed-total">{pluralize(rows.length, 'Job Card')}, {pluralize(lines, 'part line')}, oldest first.</p>
          <ul className="space-y-3">
            {rows.map((r) => {
              const step = currentStep(r);
              return (
                <li key={r.id} className="rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] p-4" data-testid="parts-needed-job">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <LoadingLink href={`/workshop/job-cards/${r.id}#operations-links`} className="font-mono font-semibold text-[var(--ejo-primary)] hover:underline">{r.jobNumber}</LoadingLink>
                    <span className="text-xs text-[var(--ejo-text-muted)]">{FLOW_STEPS.find((s) => s.key === step)?.label ?? r.status}{r.quickbooksEstimateNo ? ` · QuickBooks estimate ${r.quickbooksEstimateNo}` : ' · no QuickBooks estimate yet'}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-[var(--ejo-text-muted)]">{r.customer} · {r.vehicle}</p>
                  <table className="mt-3 w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--ejo-border)] text-left text-xs text-[var(--ejo-text-muted)]">
                        <th className="py-1.5 pr-3 font-medium">Part</th>
                        <th className="py-1.5 pr-3 font-medium">Qty</th>
                        <th className="hidden py-1.5 pr-3 font-medium sm:table-cell">Note</th>
                        <th className="py-1.5 font-medium">Listed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.parts.map((p) => (
                        <tr key={p.id} className="border-b border-[var(--ejo-border)] last:border-0 align-top">
                          <td className="py-1.5 pr-3 text-[var(--ejo-text)]">{p.name}{p.note ? <span className="block text-xs text-[var(--ejo-text-muted)] sm:hidden">{p.note}</span> : null}</td>
                          <td className="py-1.5 pr-3 font-mono">{qty(p.quantity)}</td>
                          <td className="hidden py-1.5 pr-3 text-[var(--ejo-text-muted)] sm:table-cell">{p.note ?? '—'}</td>
                          <td className="py-1.5 text-[var(--ejo-text-muted)]">{formatDateOnly(p.addedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
