import { prisma } from '@ejo/database';
import { sendLoggedEmail } from '@/lib/logged-email';

/**
 * Scheduling reminders: about an hour before each appointment, its host and
 * the colleagues taking part are emailed (and told on WhatsApp where they
 * agreed). Server-only, never a callable action: run by the 10-minute
 * scheduled job (app/api/cron/reminders) and, as a safety net, when the
 * dashboard or Scheduling is opened. Each reminder goes out ONCE
 * (reminderSentAt, claimed before sending) and every email is logged.
 */
const time = (d: Date) => new Date(d).toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', hour: 'numeric', hourCycle: 'h12', minute: '2-digit' });

export async function sendDueMeetingReminders(now: Date = new Date()): Promise<number> {
  const due = await prisma.staffAppointment.findMany({
    where: { status: 'SCHEDULED', reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + 65 * 60000) } },
    take: 200,
    select: {
      id: true, branchId: true, title: true, startsAt: true, endsAt: true, location: true,
      room: { select: { name: true } }, owner: { select: { fullName: true, email: true } },
      customer: { select: { fullName: true } }, vehicle: { select: { plateNumber: true, make: true, model: true } },
      participants: { select: { user: { select: { fullName: true, email: true } } } },
      branch: { select: { businessUnit: { select: { organisationId: true } } } },
    },
  });
  let sent = 0;
  for (const a of due) {
    // Claim it first so two runs never both send.
    const claimed = await prisma.staffAppointment.updateMany({ where: { id: a.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count === 0) continue;
    const mins = Math.max(1, Math.round((new Date(a.startsAt).getTime() - now.getTime()) / 60000));
    const car = a.vehicle ? [a.vehicle.make, a.vehicle.model].filter(Boolean).join(' ') + (a.vehicle.plateNumber ? ` (${a.vehicle.plateNumber})` : '') : null;
    await sendLoggedEmail({
      entityType: 'StaffAppointment', entityId: a.id,
      recipients: [a.owner, ...a.participants.map((p: { user: { fullName: string; email: string } }) => p.user)],
      subject: `Reminder: ${a.title} at ${time(a.startsAt)}`,
      heading: `Your appointment starts in about ${mins} ${mins === 1 ? 'minute' : 'minutes'}`,
      lines: [a.title, `${time(a.startsAt)} – ${time(a.endsAt)}`, `Where: ${a.room?.name ?? a.location ?? '—'}`, `Host: ${a.owner.fullName}`, ...(a.customer ? [`About: ${[a.customer.fullName, car].filter(Boolean).join(' — ')}`] : [])],
      path: `/schedule/${a.id}`, actorId: null, branchId: a.branchId,
    });
    await prisma.auditLog.create({ data: { userId: null, organisationId: a.branch.businessUnit.organisationId, action: 'meeting.reminder_sent', entityType: 'StaffAppointment', entityId: a.id, metadata: { minutesBefore: mins } } });
    sent += 1;
  }
  return sent;
}
