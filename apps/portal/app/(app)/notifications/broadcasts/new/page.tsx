import { guardPage, guardRoute } from '@/lib/authz/server';
import { listAudienceOptions, canBroadcast } from '@/lib/actions/notifications';
import { createBroadcastFormAction } from '@/lib/actions/notification-form-handlers';
import { BroadcastForm } from '@/components/BroadcastForm';
import { FormFeedbackBanner } from '@/components/FormFeedbackBanner';
import { PageHeader } from '@/components/ui';
import { getCustomerNames } from '@/lib/actions/crm';

export default async function NewBroadcastPage({ searchParams }: { searchParams: Promise<{ error?: string; for?: string; customerId?: string }> }) {
  await guardRoute('/notifications/broadcasts/new');
  await guardPage('notifications.broadcast.send', '/notifications/broadcasts');
  const { error, for: forWhom, customerId } = await searchParams;
  const [options, allowed] = await Promise.all([listAudienceOptions(), canBroadcast()]);
  // Opened from the Customers pages: start with customers (one, or all) already chosen.
  const initialCustomers = allowed && forWhom === 'customers' && customerId ? await getCustomerNames([customerId]) : [];
  // "Message all staff" / "Message a department": an announcement to staff, now, by email.
  const staffMessage = forWhom === 'staff' || forWhom === 'department';
  const initialAudience = forWhom === 'customers' ? (initialCustomers.length ? 'CUSTOMERS_SELECTED' : 'CUSTOMERS_ALL') : forWhom === 'staff' ? 'ALL' : forWhom === 'department' ? 'DEPARTMENT' : undefined;
  return (
    <div className="w-full p-4 sm:p-8">
      <PageHeader
        icon="megaphone"
        back={{ href: "/notifications/broadcasts", label: "Back to Broadcasts" }}
        title={forWhom === 'staff' ? 'Message all staff' : forWhom === 'department' ? 'Message a department' : 'New broadcast'}
        description={staffMessage ? 'An announcement on everyone\'s dashboard and notifications, and by email to each person it is for who has a login. Staff without a login are not emailed.' : undefined}
      />
      {error ? <div className="mb-6 max-w-2xl"><FormFeedbackBanner kind="error" message={error} /></div> : null}
      {!allowed ? <p className="text-sm text-[var(--ejo-text-muted)]">Only a Broadcaster or an administrator can publish broadcasts.</p> : (
        <div className="rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] p-4 sm:p-6">
          <BroadcastForm options={options} action={createBroadcastFormAction} initialAudience={initialAudience} initialCustomers={initialCustomers} staffMessage={staffMessage} />
        </div>
      )}
    </div>
  );
}
