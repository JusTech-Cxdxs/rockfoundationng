import Link from 'next/link';
import { guardRoute } from '@/lib/authz/server';

/**
 * Where every refused page lands (lib/authz/server.ts guards), pasted links
 * included. ?off=1: the area is switched off in this edition for everyone
 * (money and stock are kept in QuickBooks), not missing from the person's role.
 */
export default async function AccessDenied({ searchParams }: { searchParams: Promise<{ area?: string; off?: string; page?: string }> }) {
  await guardRoute('/access-denied');
  const { area, off } = await searchParams;
  const switchedOff = off === '1';
  return (
    <div className="mx-auto max-w-lg p-8 text-center" data-testid="access-denied">
      <h1 className="text-xl font-semibold text-[var(--ejo-text)]">You don&apos;t have access to this page</h1>
      <p className="mt-2 text-sm text-[var(--ejo-text-muted)]">
        {switchedOff
          ? `${area ? `“${area.slice(0, 120)}” is` : 'This is'} not used in this edition of EJO: money and stock are kept in QuickBooks Desktop. EJO is for the workshop's operations.`
          : `${area ? `It needs permission to “${area.slice(0, 120)}”. ` : ''}Your role doesn't include it. If you need it for your work, ask the Owner / GMD.`}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href="/dashboard" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90">Back to the dashboard</Link>
      </div>
    </div>
  );
}
