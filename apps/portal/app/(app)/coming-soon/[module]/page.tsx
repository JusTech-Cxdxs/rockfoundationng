import Link from 'next/link';
import { notFound } from 'next/navigation';
import { allows, guardRoute } from '@/lib/authz/server';
import { requireUser } from '@/lib/actions/workshop';
import { AREAS } from '@/lib/authz/page-areas';
import { COMING_SOON_SHOWN, comingSoonModule } from '@/lib/coming-soon';
import { PageHeader, SectionCard } from '@/components/ui';
import { Icon } from '@/components/ui/Icon';

export function generateStaticParams() {
  return COMING_SOON_SHOWN.map((m) => ({ module: m.key }));
}

/** A page a person may open: everyone's, or one of its area's permissions. */
async function mayOpen(href: string): Promise<boolean> {
  if (href.startsWith('/coming-soon/')) return true;
  const area = AREAS.filter((a) => href === a.url || href.startsWith(`${a.url}/`)).sort((a, b) => b.url.length - a.url.length)[0];
  if (!area) return true;
  return (await Promise.all(area.needs.map((k) => allows(k)))).some(Boolean);
}

/** A module on the way (HR & People, Payroll): what it will do, in phases, and what it builds on. Signed-in staff only. */
export default async function ComingSoonPage({ params }: { params: Promise<{ module: string }> }) {
  await guardRoute('/coming-soon/[module]');
  await requireUser();
  const { module } = await params;
  const m = comingSoonModule(module);
  if (!m) notFound();
  const links = await Promise.all(m.buildsOn.map(async (l) => ({ ...l, open: await mayOpen(l.href) })));
  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-8">
      <PageHeader
        icon={m.icon}
        eyebrow="Coming soon"
        title={m.name}
        description={<>{m.tagline} {m.description}</>}
        meta={<span data-testid="coming-soon-badge" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ejo-warning)]/40 bg-[var(--ejo-warning)]/10 px-3 py-1 text-xs font-semibold text-[var(--ejo-warning-text)]"><Icon name="clock" size={13} /> Not available yet: planned as a later upgrade</span>}
      />
      <div className="grid gap-4 md:grid-cols-2">
        {m.phases.map((p, i) => (
          <SectionCard key={p.name} icon="check-circle" title={`${i + 1}. ${p.name}`}>
            <ul className="space-y-2 text-sm text-[var(--ejo-text)]">
              {p.items.map((item) => (
                <li key={item} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand-red)]" aria-hidden="true" /><span>{item}</span></li>
              ))}
            </ul>
          </SectionCard>
        ))}
      </div>
      <SectionCard icon="layers" title="What it builds on" className="mt-4">
        <ul className="flex flex-wrap gap-2 text-sm">
          {links.map((l) => (
            <li key={l.href}>
              {l.open
                ? <Link href={l.href} className="inline-flex min-h-10 items-center rounded-full border border-[var(--ejo-border)] px-4 font-medium text-[var(--ejo-primary)] underline-offset-2 hover:border-[var(--ejo-primary)] hover:underline">{l.label}</Link>
                : <span className="inline-flex min-h-10 items-center rounded-full border border-[var(--ejo-border)] px-4 text-[var(--ejo-text-muted)]">{l.label}</span>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-[var(--ejo-text-muted)]">Want it sooner, or something different in it? Tell JusTech through Get help.</p>
      </SectionCard>
    </div>
  );
}
