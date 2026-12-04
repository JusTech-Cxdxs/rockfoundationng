import { guardAnyPage, allows, guardRoute } from '@/lib/authz/server';
import { JobRef } from '@/components/JobRef';
import { listVehicleExits } from '@/lib/actions/security';
import { LoadingLink } from '@/components/LoadingLink';
import { SecurityNav } from '@/components/SecurityNav';
import { SecurityTable } from '@/components/SecurityTable';
import { formatDateOnly, formatDateTimeCompact } from '@/lib/utils/format-date';
import { LiveSearchInput } from '@/components/LiveSearchInput';
import { PageHeader } from '@/components/ui';
import { CustomerLink } from '@/components/CustomerLink';

export default async function VehicleExitsPage({ searchParams }: { searchParams: Promise<{ q?: string; day?: string }> }) {
  await guardRoute('/security/vehicles/exits');
  await guardAnyPage(['security.view'], '/security/vehicles');
  const { q, day: rawDay } = await searchParams;
  // ?day=YYYY-MM-DD (a Lagos day): the gate passes behind the Gate page's "Left today".
  const day = rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : undefined;
  // Customer names link to their Customers (CRM) page for those who may open it.
  const canSeeCustomers = await allows('crm.view');
  const rows = await listVehicleExits(q, { day });
  const link = 'text-[var(--ejo-primary)] hover:underline';
  return (
    <div className="p-4 sm:p-8">
      <PageHeader
        icon="car"
        title="Gate passes"
        description="Every vehicle recorded leaving through the gate, newest first."
      />
      <SecurityNav active="/security/vehicles/exits" />
      {day ? (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="exits-day-filter">
          <span className="rounded-full bg-[var(--ejo-primary)]/10 px-3 py-1 font-medium text-[var(--ejo-primary)]">Left on {formatDateOnly(new Date(`${day}T12:00:00+01:00`))} · {rows.length}</span>
          <LoadingLink href={`/security/vehicles/exits${q ? `?q=${encodeURIComponent(q)}` : ''}`} className="text-[var(--ejo-primary)] hover:underline">Every day</LoadingLink>
        </p>
      ) : null}
      <form className="mb-4 flex max-w-xl gap-2">
        {day ? <input type="hidden" name="day" value={day} /> : null}
        <LiveSearchInput name="q" defaultValue={q ?? ''} placeholder="Search gate pass number, plate, Job Card, collector" className="w-full rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2 text-sm text-[var(--ejo-text)]" />
        <button type="submit" className="rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] px-4 py-2 text-sm text-[var(--ejo-text)]">Search</button>
      </form>
      <SecurityTable headers={['Gate pass', 'Left', 'Vehicle', 'Plate', 'Job Card', 'Customer', 'Collected by', '']} widths={['13%', '12%', '15%', '10%', '12%', '15%', '14%', '9%']} empty={rows.length ? null : q ? 'Nothing matches.' : day ? 'No vehicles left that day.' : 'No vehicles have left yet.'}>
        {rows.map((x) => (
          <tr key={x.id}>
            <td className="font-medium">{x.exitNumber}</td>
            <td className="text-xs">{formatDateTimeCompact(x.exitedAt)}</td>
            <td><LoadingLink href={`/workshop/vehicles/${x.vehicle.id}/edit`} className={link}>{[x.vehicle.make, x.vehicle.model].filter(Boolean).join(' ') || 'Vehicle'}</LoadingLink></td>
            <td className="font-medium">{x.vehicle.plateNumber ?? '—'}</td>
            <td>{x.jobCard ? <JobRef kind="JOB_CARD" id={x.jobCard.id} number={x.jobCard.jobNumber} className={link} /> : '—'}</td>
            <td>{x.jobCard ? <CustomerLink id={x.jobCard.customer.id} name={x.jobCard.customer.fullName} canView={canSeeCustomers} /> : '—'}</td>
            <td className="text-xs">{x.driverName ?? '—'}</td>
            <td><LoadingLink href={`/security/vehicles/exits/${x.id}`} className={`text-xs ${link}`}>Open</LoadingLink></td>
          </tr>
        ))}
      </SecurityTable>
    </div>
  );
}
