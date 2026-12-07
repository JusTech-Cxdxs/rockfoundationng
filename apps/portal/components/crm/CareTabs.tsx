import { SubNav } from '@/components/ui';
import { getPrincipal } from '@/lib/authz/server';
import { routeAllowed } from '@/lib/authz/routes';

const TABS = [
  { href: '/crm', label: 'Customers', icon: 'users' },
  { href: '/crm/callbacks', label: 'Callbacks', icon: 'phone' },
  { href: '/crm/complaints', label: 'Complaints', icon: 'alert' },
  { href: '/crm/ratings', label: 'Ratings', icon: 'star' },
] as const;

/** The Customers area's tabs: the customer list and the customer-care desks. Only the desks this person may open are shown. */
export async function CareTabs({ active }: { active: '/crm' | '/crm/callbacks' | '/crm/complaints' | '/crm/ratings' }) {
  const principal = await getPrincipal();
  const tabs = TABS.filter((t) => t.href === active || routeAllowed(principal, t.href));
  if (tabs.length < 2) return null;
  return <SubNav label="Customer care" active={active} tabs={[...tabs]} />;
}
