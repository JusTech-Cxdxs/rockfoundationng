import Link from 'next/link';

/**
 * A customer's name, linking to their Customers (CRM) 360 page
 * (/crm/customers/<id>). Permission-aware without a query per row: the PAGE
 * decides once (allows('crm.view')) and passes `canView`; without it the
 * name is plain text. Never used on printed documents.
 *
 * A linked name has its own colour (--ejo-customer-name: brand blue on light,
 * light lavender on dark) and turns red on hover, so it never blends into the
 * page or the text around it; the caller's text colour is set aside for it.
 */
export function CustomerLink({ id, name, canView, className }: { id: string | null | undefined; name: string | null | undefined; canView: boolean; className?: string }) {
  const label = name?.trim() || 'Customer';
  if (!canView || !id) return <span className={className}>{label}</span>;
  const kept = (className ?? '').split(/\s+/).filter((c) => c && !/^text-\[var\(--ejo-text(-muted)?\)\]$/.test(c));
  const weight = kept.some((c) => c.startsWith('font-')) ? '' : 'font-medium';
  return (
    <Link
      href={`/crm/customers/${encodeURIComponent(id)}`}
      prefetch={false}
      data-customer-link=""
      className={`${kept.join(' ')} ${weight} text-[var(--ejo-customer-name)] underline decoration-[var(--ejo-customer-name)]/40 decoration-1 underline-offset-2 transition-colors hover:text-[var(--ejo-customer-name-hover)] hover:decoration-[var(--ejo-customer-name-hover)] hover:decoration-2 focus-visible:text-[var(--ejo-customer-name-hover)]`}
      title={`Open ${label}'s customer page`}
    >
      {label}
    </Link>
  );
}
