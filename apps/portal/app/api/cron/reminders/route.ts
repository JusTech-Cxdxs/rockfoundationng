import { logFailure } from '@/lib/log';
import { NextRequest, NextResponse } from 'next/server';
import { deliverDueBroadcastEmails } from '@/lib/broadcast-delivery';
import { recordJobRun } from '@/lib/job-runs';
import { setAuditActor } from '@ejo/database';
import { isCronRequest } from '@/lib/cron-auth';
import { deliverRoleAccessNotices } from '@/lib/access-notices';
import { deliverDueReminders } from '@/lib/reminders';
import { handleLowRatings } from '@/lib/customer-care/server';
import { runBookingReminders } from '@/lib/appointments/server';
import { syncDueMailboxes } from '@/lib/mail/sync';
import { sendDueMeetingReminders } from '@/lib/staff-appointment-reminders';
import { mailFeatureReady } from '@/lib/mail/config';

// Room for a batch of access-changed emails (a role with many holders).
export const maxDuration = 60;

/**
 * The 10-minute run (Supabase scheduler; protected by CRON_SECRET like every
 * cron route): scheduled notices go out by email at their start time, role
 * permission changes become one access-changed email per holder, and
 * personal reminders that are due reach the person's bell (and email when
 * they asked), and low "How did we do?" ratings become a complaint and a
 * callback, and workshop bookings get their day-before reminder (missed ones
 * are marked), each staff appointment (Scheduling) is reminded about an hour
 * before, and the connected work mailboxes (Mail) of people active this
 * week fetch their new mail. Each part is recorded on the scheduler log page.
 */
export async function GET(request: NextRequest) {
  if (!isCronRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  setAuditActor(null, 'cron:reminders');
  const started = Date.now();
  const broadcastEmails = await deliverDueBroadcastEmails().catch((err) => { logFailure('Scheduled notices failed', err); return null; });
  if (broadcastEmails !== null) await recordJobRun('scheduled-notices', { broadcastEmailsSent: broadcastEmails });
  const notices = await deliverRoleAccessNotices().catch((err) => { logFailure('Access notices failed', err); return null; });
  if (notices) await recordJobRun('access-notices', { rolesChanged: notices.roles, upTo: notices.upTo });
  const personal = await deliverDueReminders().catch((err) => { logFailure('Reminder delivery failed', err); return null; });
  if (personal) await recordJobRun('reminders', { remindersDelivered: personal.delivered, remindersEmailed: personal.emailed });
  const lowRatings = await handleLowRatings().catch((err) => { logFailure('Low ratings run failed', err); return null; });
  if (lowRatings !== null) await recordJobRun('low-ratings', { complaintsOpened: lowRatings });
  const bookings = await runBookingReminders().catch((err) => { logFailure('Booking reminders failed', err); return null; });
  if (bookings) await recordJobRun('appointment-reminders', { reminded: bookings.reminded, noShows: bookings.noShows });
  const meetings = await sendDueMeetingReminders().catch((err) => { logFailure('Meeting reminders failed', err); return null; });
  if (meetings !== null) await recordJobRun('meeting-reminders', { remindersSent: meetings });
  // Connected work mailboxes: new mail, within what is left of the run.
  const left = 50_000 - (Date.now() - started);
  let mailboxesSynced = 0;
  if (mailFeatureReady() && left > 8_000) {
    const mail = await syncDueMailboxes({ budgetMs: Math.min(30_000, left - 3_000) }).catch((err) => { logFailure('Mailbox sync job failed', err); return null; });
    if (mail) { mailboxesSynced = mail.synced; await recordJobRun('mail-sync', { mailboxesSynced: mail.synced, mailboxesFailed: mail.failed, mailboxesSkipped: mail.skipped, messagesAdded: mail.added }); }
  }
  return NextResponse.json({ ok: true, meetingRemindersSent: meetings ?? 0, mailboxesSynced, bookingsReminded: bookings?.reminded ?? 0, lowRatingsHandled: lowRatings ?? 0, broadcastEmailsSent: broadcastEmails ?? 0, personalRemindersDelivered: personal?.delivered ?? 0 });
}
