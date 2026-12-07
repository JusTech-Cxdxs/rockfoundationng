import Link from 'next/link';
import { guardRoute } from '@/lib/authz/server';

/**
 * Where every refused page lands (lib/authz/server.ts guards), pasted links
 * included. ?off=1: the area is switched off in this edition for everyone
 * (money and stock are kept in QuickBooks), not missing from the person's role.
 */
/** The permission named in plain words: its first sentence, never cut off in the middle of a word. */
function areaText(area: string): string {
  const first = area.trim().split(/(?<=[.!?])\s+/)[0] ?? '';
  const clean = first.replace(/[.!?]+$/, '');
  if (clean.length <= 160) return clean;
  return `${clean.slice(0, 160).replace(/\s+\S*$/, '')}…`;
}

export default async function AccessDenied({ searchParams }: { searchParams: Promise<{ area?: string; off?: string; page?: string }> }) {
  await guardRoute('/access-denied');
  const { area, off } = await searchParams;
  const switchedOff = off === '1';
  return (
    <div className="mx-auto max-w-lg p-8 text-center" data-testid="access-denied">
      <h1 className="text-xl font-semibold text-[var(--ejo-text)]">You don&apos;t have access to this page</h1>
      <p className="mt-2 text-sm text-[var(--ejo-text-muted)]">
        {/* A switched-off area is not named (its name speaks of money or stock): the same words for every one. */}
        {switchedOff
          ? 'This part of EJO is not used here: money and stock are kept in QuickBooks Desktop. EJO is for the workshop\'s operations.'
          : `${area ? `It needs permission to “${areaText(area)}”. ` : ''}Your role doesn't include it. If you need it for your work, ask the Owner / GMD.`}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href="/dashboard" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90">Back to the dashboard</Link>
      </div>
    </div>
  );
}
