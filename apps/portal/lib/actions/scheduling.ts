'use server';
import { lagosTime, lagosWeekdayDate } from '@ejo/utils/dates';
import { logFailure } from '@/lib/log';
import { claimed, lockRows } from '@/lib/integrity';
import { retryOnNumberClash } from '@/lib/integrity-core';
import { cache } from 'react';

import { prisma } from '@ejo/database';
import { requireUser } from './workshop';
import { writeAuditLog, getWorkshopBranchId } from '@/lib/workshop-core';
import { authorize, branchOwnedByMyOrganisation, getPrincipal, orgWhere, refuse } from '@/lib/authz/server';
import { decide, ROLE_GRANTS } from '@/lib/authz/catalogue';
import { routeAllowed } from '@/lib/authz/routes';
import { sendLoggedEmail, type Recipient } from '@/lib/logged-email';
import { sendDueMeetingReminders } from '@/lib/staff-appointment-reminders';
import { appointmentTests, computeSchedulingAnalytics, STATS_PERIOD, statsWindow } from '@/lib/scheduling-analytics';
import { lagosYear } from '@/lib/utils/format-date';

/**
 * Scheduling: every member of staff who keeps a calendar books appointments
 * (meetings with a customer, a supplier or colleagues, a vehicle handover…)
 * in a meeting room or anywhere else. An aide (PA, front desk) may book on an
 * official's calendar, the way a colleague may set a reminder for them. No
 * room and no host is ever double-booked. Separate from the workshop's
 * customer bookings (lib/actions/appointments.ts, model Appointment).
 * Audit entries: entityType "StaffAppointment", actions "meeting.*".
 */
class SchedulingError extends Error {}

const fmt = (d: Date) => `${lagosWeekdayDate(d, 'short')} ${lagosTime(d)}`;
const hm = (d: Date) => lagosTime(d);
const mins = (a: Date, b: Date) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
const ENTITY = 'StaffAppointment';

// ── Access ────────────────────────────────────────────────────────────

export type SchedulingAccess = {
  userId: string;
  isMaster: boolean;
  isAdmin: boolean;
  isCalendarUser: boolean;
  /** Calendars this person may book on (own, delegated, or all for admins). */
  owners: { id: string; fullName: string; mine: boolean }[];
  canUse: boolean;
};

/** Who keeps a calendar — anyone whose roles hold schedule.view in the
 * Authorization Catalogue (role defaults or a grant added on the Roles page). */
const CALENDAR_SLUGS = Object.entries(ROLE_GRANTS).filter(([, g]) => g['schedule.view']).map(([slug]) => slug);
function calendarHolders() {
  return { roles: { some: { role: { OR: [{ slug: { in: CALENDAR_SLUGS } }, { permissions: { some: { permission: { key: 'schedule.view' } } } }] } } } };
}

/** schedule.manage → manages rooms and aides and books on any calendar;
 * schedule.view → keeps their own calendar; an aide books for the officials
 * who added them. */
async function getSchedulingAccessUncached(): Promise<SchedulingAccess> {
  const user = await requireUser();
  const principal = await getPrincipal();
  const isMaster = principal.isSuperAdmin;
  const isAdmin = decide(principal, 'schedule.manage').allowed;
  const isCalendarUser = decide(principal, 'schedule.view').allowed;
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, fullName: true } });
  let owners: { id: string; fullName: string; mine: boolean }[] = [];
  if (isAdmin) {
    const all = await prisma.user.findMany({ where: { isActive: true, ...(await orgWhere()), ...calendarHolders() }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true } });
    owners = all.map((u: { id: string; fullName: string }) => ({ ...u, mine: u.id === user.id }));
  } else {
    const delegated = await prisma.calendarDelegate.findMany({ where: { delegateId: user.id, owner: { isActive: true } }, select: { owner: { select: { id: true, fullName: true } } } });
    owners = delegated.map((d: { owner: { id: string; fullName: string } }) => ({ ...d.owner, mine: false }));
  }
  if ((isCalendarUser || isAdmin) && me && !owners.some((o) => o.id === me.id)) owners.unshift({ ...me, mine: true });
  return { userId: user.id, isMaster, isAdmin, isCalendarUser, owners, canUse: owners.length > 0 };
}

async function requireBookFor(ownerId: string): Promise<SchedulingAccess> {
  const a = await getSchedulingAccess();
  if (!a.owners.some((o) => o.id === ownerId)) throw new SchedulingError('You cannot book on that calendar. Ask its owner to add you as an aide.');
  return a;
}

// ── Numbering ─────────────────────────────────────────────────────────

/** MTG-2026-000001: the next meeting number this year. */
async function nextNumber(): Promise<string> {
  const start = `MTG-${lagosYear()}-`;
  const latest = (await prisma.staffAppointment.findFirst({ where: { number: { startsWith: start } }, orderBy: { number: 'desc' }, select: { number: true } }))?.number;
  const n = latest ? parseInt(latest.slice(start.length), 10) + 1 : 1;
  return `${start}${String(n).padStart(6, '0')}`;
}

// ── Appointments ──────────────────────────────────────────────────────

export type AppointmentInput = {
  ownerId: string;
  title: string;
  agenda?: string;
  startsAt: Date;
  endsAt: Date;
  roomId?: string;
  location?: string;
  participantIds: string[];
  /** Optional: the customer, and one of their vehicles, it is about. */
  customerId?: string;
  vehicleId?: string;
};

function clean(i: AppointmentInput) {
  if (!i.title.trim()) throw new SchedulingError('Give the appointment a title.');
  const s = new Date(i.startsAt), e = new Date(i.endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) throw new SchedulingError('Choose the date, start time and duration.');
  if (e.getTime() <= s.getTime()) throw new SchedulingError('The appointment must end after it starts.');
  if (mins(s, e) > 12 * 60) throw new SchedulingError('An appointment can last at most 12 hours.');
  if (!i.roomId && !i.location?.trim()) throw new SchedulingError('Choose a meeting room or say where it will hold.');
  if (i.title.trim().length > 200) throw new SchedulingError('Keep the title under 200 characters.');
  return {
    title: i.title.trim(), agenda: i.agenda?.trim().slice(0, 4000) || null, startsAt: s, endsAt: e, roomId: i.roomId || null, location: i.roomId ? null : i.location!.trim().slice(0, 200),
    participantIds: [...new Set(i.participantIds.filter((x) => x && x !== i.ownerId))],
    customerId: i.customerId?.trim() || null,
    vehicleId: i.vehicleId?.trim() || null,
  };
}

type Db = Pick<typeof prisma, 'meetingRoom' | 'staffAppointment'>;

/** No double-booking: the room, and the host's own time. Called once as a
 * quick check and again inside bookExclusively, under locks. */
async function assertNoClash(ownerId: string, roomId: string | null, s: Date, e: Date, excludeId?: string, db: Db = prisma) {
  const overlap = { status: 'SCHEDULED' as const, startsAt: { lt: e }, endsAt: { gt: s }, ...(excludeId ? { NOT: { id: excludeId } } : {}) };
  if (roomId) {
    const room = await db.meetingRoom.findUnique({ where: { id: roomId }, select: { name: true, isActive: true } });
    if (!room?.isActive) throw new SchedulingError('That meeting room is not available.');
    const clash = await db.staffAppointment.findFirst({ where: { ...overlap, roomId }, select: { number: true, startsAt: true, endsAt: true, title: true } });
    if (clash) throw new SchedulingError(`${room.name} is already booked ${fmt(clash.startsAt)} – ${hm(clash.endsAt)} (${clash.number}: ${clash.title}).`);
  }
  const busy = await db.staffAppointment.findFirst({ where: { ...overlap, ownerId }, select: { number: true, startsAt: true, title: true } });
  if (busy) throw new SchedulingError(`The host already has ${busy.number} (${busy.title}) at ${fmt(busy.startsAt)}.`);
}

/** Ids from the browser must be this organisation's: the room, the customer, and that customer's vehicle. */
async function assertMine(d: { roomId: string | null; customerId: string | null; vehicleId: string | null; participantIds: string[] }): Promise<void> {
  if (d.roomId && !(await prisma.meetingRoom.findFirst({ where: { id: d.roomId, ...(await branchOwnedByMyOrganisation()) }, select: { id: true } }))) throw new SchedulingError('That meeting room is not available.');
  if (d.vehicleId && !d.customerId) throw new SchedulingError('Choose the customer before the vehicle.');
  if (d.customerId && !(await prisma.customer.findFirst({ where: { id: d.customerId, ...(await orgWhere()) }, select: { id: true } }))) throw new SchedulingError('That customer was not found.');
  if (d.vehicleId && !(await prisma.customerVehicle.findFirst({ where: { id: d.vehicleId, customerId: d.customerId! }, select: { id: true } }))) throw new SchedulingError('That vehicle does not belong to the customer chosen.');
  if (d.participantIds.length) {
    const found = await prisma.user.count({ where: { id: { in: d.participantIds }, isActive: true, ...(await orgWhere()) } });
    if (found !== d.participantIds.length) throw new SchedulingError('Every colleague taking part must be an active member of staff.');
  }
}

/** Two people booking the same room (or the same host) at the same moment:
 * lock the room and the host — always in that order, so two bookings never
 * deadlock — re-check for a clash under the lock, then write. */
async function bookExclusively<T>(ownerIds: string[], roomIds: (string | null)[], check: (db: Db) => Promise<void>, write: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await lockRows(tx, 'meetingRoom', roomIds.filter((r): r is string => Boolean(r)));
    await lockRows(tx, 'user', ownerIds);
    await check(tx);
    return write(tx);
  });
}

async function recipientsFor(apptId: string, excludeId: string): Promise<Recipient[]> {
  const a = await prisma.staffAppointment.findUnique({ where: { id: apptId }, select: { owner: { select: { id: true, fullName: true, email: true } }, participants: { select: { user: { select: { id: true, fullName: true, email: true } } } } } });
  if (!a) return [];
  return [a.owner, ...a.participants.map((p: { user: { id: string; fullName: string; email: string } }) => p.user)].filter((u) => u.id !== excludeId);
}

function describe(d: { title: string; startsAt: Date; endsAt: Date; location: string | null }, room: string | null, ownerName: string, about: string | null) {
  return [d.title, `${fmt(d.startsAt)} – ${hm(d.endsAt)}`, `Where: ${room ?? d.location ?? '—'}`, `Host: ${ownerName}`, ...(about ? [`About: ${about}`] : [])];
}

async function aboutLabel(customerId: string | null, vehicleId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const [c, v] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { fullName: true } }),
    vehicleId ? prisma.customerVehicle.findUnique({ where: { id: vehicleId }, select: { plateNumber: true, make: true, model: true } }) : null,
  ]);
  const car = v ? [v.make, v.model].filter(Boolean).join(' ') + (v.plateNumber ? ` (${v.plateNumber})` : '') : null;
  return [c?.fullName, car].filter(Boolean).join(' — ') || null;
}

export async function createAppointment(input: AppointmentInput): Promise<{ id: string; number: string }> {
  const a = await requireBookFor(input.ownerId);
  const d = clean(input);
  if (d.startsAt.getTime() < Date.now() - 5 * 60000) throw new SchedulingError('That time has already passed.');
  await assertMine(d);
  await assertNoClash(input.ownerId, d.roomId, d.startsAt, d.endsAt);
  const branchId = await getWorkshopBranchId();
  // Two bookings at the same moment can pick the same number: the second takes the next one.
  let number = '';
  const appt = await retryOnNumberClash('number', async () => { number = await nextNumber(); return bookExclusively([input.ownerId], [d.roomId], (db) => assertNoClash(input.ownerId, d.roomId, d.startsAt, d.endsAt, undefined, db), (tx) => tx.staffAppointment.create({
    data: { number, branchId, title: d.title, agenda: d.agenda, ownerId: input.ownerId, createdById: a.userId, startsAt: d.startsAt, endsAt: d.endsAt, roomId: d.roomId, location: d.location, customerId: d.customerId, vehicleId: d.vehicleId, participants: { create: d.participantIds.map((userId) => ({ userId })) } },
    select: { id: true, owner: { select: { fullName: true } }, room: { select: { name: true } } },
  })); });
  await writeAuditLog({ userId: a.userId, action: 'meeting.created', entityType: ENTITY, entityId: appt.id, metadata: { number, title: d.title, startsAt: d.startsAt, onBehalfOf: input.ownerId !== a.userId ? appt.owner.fullName : undefined } });
  await sendLoggedEmail({ entityType: ENTITY, entityId: appt.id, recipients: await recipientsFor(appt.id, a.userId), subject: `New appointment: ${d.title} — ${fmt(d.startsAt)}`, heading: 'You have a new appointment', lines: describe(d, appt.room?.name ?? null, appt.owner.fullName, await aboutLabel(d.customerId, d.vehicleId)), path: `/schedule/${appt.id}`, actorId: a.userId });
  return { id: appt.id, number };
}

async function loadForChange(id: string) {
  const user = await requireUser();
  const appt = await prisma.staffAppointment.findFirst({ where: { id, ...(await branchOwnedByMyOrganisation()) }, select: { id: true, status: true, number: true, ownerId: true, createdById: true, startsAt: true, endsAt: true, title: true } });
  if (!appt) throw new SchedulingError('Appointment not found.');
  const access = await getSchedulingAccess();
  const allowed = access.isAdmin || appt.ownerId === user.id || appt.createdById === user.id || access.owners.some((o) => o.id === appt.ownerId);
  if (!allowed) throw new SchedulingError('Only the host, whoever booked it, their aides or a Scheduling Admin can change it.');
  return { user, appt, access };
}

export async function updateAppointment(id: string, input: AppointmentInput): Promise<void> {
  const { user, appt, access } = await loadForChange(id);
  if (appt.status !== 'SCHEDULED') throw new SchedulingError('Only a scheduled appointment can be changed.');
  if (new Date(input.startsAt).getTime() < Date.now() - 5 * 60000 && new Date(input.startsAt).getTime() !== new Date(appt.startsAt).getTime()) throw new SchedulingError('That time has already passed.');
  if (!access.owners.some((o) => o.id === input.ownerId) && input.ownerId !== appt.ownerId) throw new SchedulingError('You cannot move it onto that calendar.');
  const d = clean(input);
  await assertMine(d);
  await assertNoClash(input.ownerId, d.roomId, d.startsAt, d.endsAt, id);
  await bookExclusively([input.ownerId], [d.roomId], (db) => assertNoClash(input.ownerId, d.roomId, d.startsAt, d.endsAt, id, db), async (tx) => {
    // Only while still SCHEDULED — not cancelled or closed by someone else meanwhile.
    claimed(await tx.staffAppointment.updateMany({ where: { id, status: 'SCHEDULED' }, data: { title: d.title, agenda: d.agenda, ownerId: input.ownerId, startsAt: d.startsAt, endsAt: d.endsAt, roomId: d.roomId, location: d.location, customerId: d.customerId, vehicleId: d.vehicleId, ...(+new Date(appt.startsAt) !== +d.startsAt ? { reminderSentAt: null } : {}) } }),
      'This appointment was just cancelled or closed by someone else. Refresh the page.');
    await tx.staffAppointmentParticipant.deleteMany({ where: { appointmentId: id } });
    if (d.participantIds.length) await tx.staffAppointmentParticipant.createMany({ data: d.participantIds.map((userId) => ({ appointmentId: id, userId })) });
  });
  const fresh = await prisma.staffAppointment.findUnique({ where: { id }, select: { owner: { select: { fullName: true } }, room: { select: { name: true } } } });
  await writeAuditLog({ userId: user.id, action: 'meeting.changed', entityType: ENTITY, entityId: id, metadata: { number: appt.number, title: d.title, startsAt: d.startsAt } });
  await sendLoggedEmail({ entityType: ENTITY, entityId: id, recipients: await recipientsFor(id, user.id), subject: `Appointment changed: ${d.title} — ${fmt(d.startsAt)}`, heading: 'An appointment has changed', lines: describe(d, fresh?.room?.name ?? null, fresh?.owner.fullName ?? '', await aboutLabel(d.customerId, d.vehicleId)), path: `/schedule/${id}`, actorId: user.id });
}

export async function cancelAppointment(id: string, reason: string): Promise<void> {
  const { user, appt } = await loadForChange(id);
  if (appt.status !== 'SCHEDULED') throw new SchedulingError('Only a scheduled appointment can be cancelled.');
  if (!reason.trim()) throw new SchedulingError('Give a reason for cancelling.');
  const recipients = await recipientsFor(id, user.id);
  claimed(await prisma.staffAppointment.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', cancelReason: reason.trim().slice(0, 500), cancelledAt: new Date() } }), 'This appointment was just changed by someone else. Refresh the page.');
  await writeAuditLog({ userId: user.id, action: 'meeting.cancelled', entityType: ENTITY, entityId: id, metadata: { number: appt.number, reason: reason.trim() } });
  await sendLoggedEmail({ entityType: ENTITY, entityId: id, recipients, subject: `Cancelled: ${appt.title} — ${fmt(appt.startsAt)}`, heading: 'An appointment was cancelled', lines: [appt.title, fmt(appt.startsAt), `Reason: ${reason.trim()}`], path: `/schedule/${id}`, actorId: user.id });
}

export async function setAppointmentOutcome(id: string, outcome: 'COMPLETED' | 'NO_SHOW'): Promise<void> {
  const { user, appt } = await loadForChange(id);
  if (appt.status !== 'SCHEDULED') throw new SchedulingError('This appointment is already closed.');
  if (new Date(appt.startsAt).getTime() > Date.now()) throw new SchedulingError('It has not started yet.');
  claimed(await prisma.staffAppointment.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: outcome, completedAt: outcome === 'COMPLETED' ? new Date() : null } }), 'This appointment was just changed by someone else. Refresh the page.');
  await writeAuditLog({ userId: user.id, action: outcome === 'COMPLETED' ? 'meeting.completed' : 'meeting.no_show', entityType: ENTITY, entityId: id, metadata: { number: appt.number } });
}

// ── Queries ───────────────────────────────────────────────────────────

const APPT_ROW = {
  id: true, number: true, status: true, title: true, startsAt: true, endsAt: true, location: true, ownerId: true,
  owner: { select: { fullName: true } }, createdBy: { select: { fullName: true } }, room: { select: { name: true } },
  customer: { select: { id: true, fullName: true } }, vehicle: { select: { id: true, plateNumber: true, make: true, model: true } },
  participants: { select: { user: { select: { id: true, fullName: true } } } },
} as const;

/** Appointments between two dates on the calendars this person may see
 * (their own, delegated, all for admins) plus any they take part in. */
export async function listCalendar(from: Date, to: Date, ownerId?: string) {
  const access = await getSchedulingAccess();
  const ids = access.owners.map((o) => o.id);
  const scope = ownerId && ids.includes(ownerId) ? [ownerId] : ids;
  return prisma.staffAppointment.findMany({
    where: { startsAt: { gte: from, lt: to }, ...(await branchOwnedByMyOrganisation()), OR: [{ ownerId: { in: scope } }, ...(ownerId ? [] : [{ participants: { some: { userId: access.userId } } }])] },
    orderBy: { startsAt: 'asc' },
    select: APPT_ROW,
  });
}

export async function getAppointment(id: string) {
  const access = await getSchedulingAccess();
  const a = await prisma.staffAppointment.findFirst({ where: { id, ...(await branchOwnedByMyOrganisation()) }, include: { owner: { select: { id: true, fullName: true } }, createdBy: { select: { fullName: true } }, room: true, customer: { select: { id: true, fullName: true, phone: true } }, vehicle: { select: { id: true, plateNumber: true, make: true, model: true, year: true } }, participants: { select: { user: { select: { id: true, fullName: true } } } } } });
  if (!a) return null;
  const visible = access.isAdmin || access.owners.some((o) => o.id === a.ownerId) || a.createdById === access.userId || a.participants.some((p: { user: { id: string } }) => p.user.id === access.userId);
  return visible ? a : null;
}

/** The appointment's trail and its emails — only for those who may see it. */
export async function getAppointmentHistory(id: string) {
  await requireUser();
  const visible = await getAppointment(id);
  const key = visible ? id : '__no_access__';
  const [entries, emails] = await Promise.all([
    prisma.auditLog.findMany({ where: { entityType: ENTITY, entityId: key }, orderBy: { createdAt: 'desc' }, select: { id: true, action: true, createdAt: true, metadata: true, userId: true } }),
    prisma.securityEmailLog.findMany({ where: { entityType: ENTITY, entityId: key }, orderBy: { createdAt: 'desc' } }),
  ]);
  const ids = [...new Set(entries.map((e: { userId: string | null }) => e.userId).filter((v: string | null): v is string => Boolean(v)))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const name = new Map(users.map((u: { id: string; fullName: string }) => [u.id, u.fullName]));
  return { entries: entries.map((e: (typeof entries)[number]) => ({ ...e, userName: e.userId ? name.get(e.userId) ?? null : null })), emails };
}

// ── Rooms ─────────────────────────────────────────────────────────────

export async function listRooms(includeInactive = false) {
  await requireUser();
  return prisma.meetingRoom.findMany({ where: { ...(includeInactive ? {} : { isActive: true }), ...(await branchOwnedByMyOrganisation()) }, orderBy: { name: 'asc' } });
}

export async function saveRoom(input: { id?: string; name: string; location?: string; capacity?: number | null }): Promise<void> {
  const a = await getSchedulingAccess();
  if (!a.isAdmin) await authorize('schedule.manage', undefined, 'schedule.rooms', 'Only a Scheduling Admin can manage meeting rooms.');
  const name = input.name.trim();
  if (!name) throw new SchedulingError('Give the room a name.');
  if (input.capacity !== undefined && input.capacity !== null && (!Number.isInteger(input.capacity) || input.capacity < 1)) throw new SchedulingError('Seats must be a whole number of people.');
  const branchId = await getWorkshopBranchId();
  const dup = await prisma.meetingRoom.findFirst({ where: { branchId, name: { equals: name, mode: 'insensitive' }, ...(input.id ? { NOT: { id: input.id } } : {}) }, select: { id: true } });
  if (dup) throw new SchedulingError('There is already a room with that name.');
  const data = { name: name.slice(0, 120), location: input.location?.trim().slice(0, 200) || null, capacity: input.capacity ?? null };
  if (input.id && !(await prisma.meetingRoom.findFirst({ where: { id: input.id, ...(await branchOwnedByMyOrganisation()) }, select: { id: true } }))) throw new SchedulingError('That room no longer exists. Refresh the page.');
  const room = input.id ? await prisma.meetingRoom.update({ where: { id: input.id }, data }) : await prisma.meetingRoom.create({ data: { ...data, branchId } });
  await writeAuditLog({ userId: a.userId, action: input.id ? 'meeting_room.updated' : 'meeting_room.created', entityType: 'MeetingRoom', entityId: room.id, metadata: { name } });
}

export async function setRoomActive(id: string, active: boolean): Promise<void> {
  const a = await getSchedulingAccess();
  if (!a.isAdmin) await authorize('schedule.manage', undefined, 'schedule.rooms', 'Only a Scheduling Admin can manage meeting rooms.');
  if (!(await prisma.meetingRoom.findFirst({ where: { id, ...(await branchOwnedByMyOrganisation()) }, select: { id: true } }))) throw new SchedulingError('That room no longer exists. Refresh the page.');
  const room = await prisma.meetingRoom.update({ where: { id }, data: { isActive: active } });
  await writeAuditLog({ userId: a.userId, action: active ? 'meeting_room.reopened' : 'meeting_room.closed', entityType: 'MeetingRoom', entityId: id, metadata: { name: room.name } });
}

// ── Aides (delegates) ─────────────────────────────────────────────────

export async function listDelegations() {
  const a = await getSchedulingAccess();
  return prisma.calendarDelegate.findMany({
    where: a.isAdmin ? { owner: await orgWhere() } : { OR: [{ ownerId: a.userId }, { delegateId: a.userId }] },
    orderBy: { createdAt: 'desc' },
    select: { id: true, owner: { select: { id: true, fullName: true } }, delegate: { select: { id: true, fullName: true } }, createdBy: { select: { fullName: true } }, createdAt: true },
  });
}

/** Let an aide book on an official's calendar. The official may add their
 * own aides; a Scheduling Admin may add any. */
export async function addDelegate(ownerId: string, delegateId: string): Promise<void> {
  const a = await getSchedulingAccess();
  if (!ownerId || !delegateId) throw new SchedulingError('Choose the official and the aide.');
  if (ownerId === delegateId) throw new SchedulingError('Someone cannot be their own aide.');
  if (!a.isAdmin && !(a.isCalendarUser && ownerId === a.userId)) return refuse('schedule.manage', 'addDelegate', 'Only the official or a Scheduling Admin can add aides.');
  const owner = await prisma.user.findFirst({ where: { id: ownerId, isActive: true, ...(await orgWhere()), ...calendarHolders() }, select: { fullName: true, isActive: true } });
  if (!owner?.isActive) throw new SchedulingError('The official must be an active member of staff who keeps a calendar.');
  const aide = await prisma.user.findFirst({ where: { id: delegateId, ...(await orgWhere()) }, select: { fullName: true, email: true, isActive: true } });
  if (!aide?.isActive) throw new SchedulingError('The aide must be an active member of staff.');
  const exists = await prisma.calendarDelegate.findUnique({ where: { ownerId_delegateId: { ownerId, delegateId } }, select: { id: true } });
  if (exists) throw new SchedulingError(`${aide.fullName} can already book for ${owner.fullName}.`);
  const d = await prisma.calendarDelegate.create({ data: { ownerId, delegateId, createdById: a.userId } });
  await writeAuditLog({ userId: a.userId, action: 'calendar_delegate.added', entityType: 'CalendarDelegate', entityId: d.id, metadata: { owner: owner.fullName, aide: aide.fullName } });
  await sendLoggedEmail({ entityType: 'CalendarDelegate', entityId: d.id, recipients: [aide], subject: `You can now book appointments for ${owner.fullName}`, heading: 'You have been added as an aide', lines: [`You can now book, change and cancel appointments on ${owner.fullName}'s calendar.`], path: '/schedule', actorId: a.userId });
}

export async function removeDelegate(id: string): Promise<void> {
  const a = await getSchedulingAccess();
  const d = await prisma.calendarDelegate.findUnique({ where: { id }, select: { ownerId: true, owner: { select: { fullName: true } }, delegate: { select: { fullName: true } } } });
  if (!d) throw new SchedulingError('Not found.');
  if (a.isAdmin && d.ownerId !== a.userId && !(await prisma.user.findFirst({ where: { id: d.ownerId, ...(await orgWhere()) }, select: { id: true } }))) throw new SchedulingError('Not found.');
  if (!a.isAdmin && d.ownerId !== a.userId) return refuse('schedule.manage', 'removeDelegate', 'Only the official or a Scheduling Admin can remove aides.');
  await prisma.calendarDelegate.delete({ where: { id } });
  await writeAuditLog({ userId: a.userId, action: 'calendar_delegate.removed', entityType: 'CalendarDelegate', entityId: id, metadata: { owner: d.owner.fullName, aide: d.delegate.fullName } });
}

let lastSafetyNet = 0;
function reminderSafetyNet() {
  if (Date.now() - lastSafetyNet < 5 * 60_000) return;
  lastSafetyNet = Date.now();
  // The 10-minute scheduled run is the real sender; this only covers a missed run.
  void sendDueMeetingReminders().then(() => undefined).catch((err) => logFailure('Meeting reminder safety net failed', err));
}

/** Dashboard items: this person's appointments today (host or taking part),
 * still to happen, and any cancelled in the last day. */
export async function getSchedulingDashboardItems(): Promise<{ id: string; title: string; detail: string; url: string; createdAt: Date }[]> {
  const user = await requireUser();
  // No dashboard item that opens a page this person is refused (the Administrator has no Scheduling).
  if (!routeAllowed(await getPrincipal(), '/schedule')) return [];
  reminderSafetyNet();
  const now = new Date();
  const end = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) + 'T23:59:59+01:00');
  const mine = { OR: [{ ownerId: user.id }, { participants: { some: { userId: user.id } } }] };
  const [cancelled, rows] = await Promise.all([
    prisma.staffAppointment.findMany({ where: { status: 'CANCELLED', cancelledAt: { gte: new Date(now.getTime() - 86400000) }, ...mine }, select: { id: true, title: true, startsAt: true, cancelReason: true, cancelledAt: true } }),
    prisma.staffAppointment.findMany({ where: { status: 'SCHEDULED', endsAt: { gt: now }, startsAt: { lte: end }, ...mine }, orderBy: { startsAt: 'asc' }, select: { id: true, title: true, startsAt: true, location: true, room: { select: { name: true } } } }),
  ]);
  return [
    ...rows.map((r: (typeof rows)[number]) => ({ id: `appt-${r.id}`, title: `Today ${hm(r.startsAt)} — ${r.title}`, detail: r.room?.name ?? r.location ?? '', url: `/schedule/${r.id}`, createdAt: r.startsAt })),
    ...cancelled.map((c: (typeof cancelled)[number]) => ({ id: `appt-x-${c.id}`, title: `Cancelled: ${c.title} (${fmt(c.startsAt)})`, detail: c.cancelReason ?? '', url: `/schedule/${c.id}`, createdAt: c.cancelledAt as Date })),
  ];
}

// ── Overview (the Scheduling dashboard) and the register ──────────────

/** Everything the Scheduling dashboard shows, for the calendars this
 * person can see; the room grid covers every room. */
export async function getSchedulingOverview(gridDate?: string) {
  const access = await getSchedulingAccess();
  reminderSafetyNet();
  const ids = access.owners.map((o) => o.id);
  const org = await branchOwnedByMyOrganisation();
  const since = new Date(Date.now() - 95 * 86400000);
  const until = new Date(Date.now() + 60 * 86400000);
  const sel = { id: true, number: true, title: true, status: true, startsAt: true, endsAt: true, roomId: true, location: true, ownerId: true, room: { select: { name: true } }, owner: { select: { fullName: true } }, customerId: true } as const;
  const [appts, rooms, roomBookings] = await Promise.all([
    prisma.staffAppointment.findMany({ where: { startsAt: { gte: since, lte: until }, ...org, OR: [{ ownerId: { in: ids } }, { participants: { some: { userId: access.userId } } }, ...(access.isAdmin ? [{}] : [])] }, select: sel }),
    prisma.meetingRoom.findMany({ where: org, orderBy: { name: 'asc' }, select: { id: true, name: true, capacity: true, isActive: true } }),
    // The room grid must see every booking of every room, not only my calendars.
    prisma.staffAppointment.findMany({ where: { roomId: { not: null }, ...org, status: { not: 'CANCELLED' }, startsAt: { gte: new Date(Date.now() - 2 * 86400000), lte: until } }, select: sel }),
  ]);
  const map = (a: (typeof appts)[number]) => ({ id: a.id, number: a.number, title: a.title, status: a.status, startsAt: a.startsAt, endsAt: a.endsAt, roomId: a.roomId, roomName: a.room?.name ?? null, location: a.location, ownerId: a.ownerId, ownerName: a.owner.fullName, withCustomer: Boolean(a.customerId) });
  const mine = appts.map(map);
  const seen = new Set(mine.map((a) => a.id));
  const all = [...mine, ...roomBookings.map(map).filter((a) => !seen.has(a.id))];
  const grid = computeSchedulingAnalytics({ appts: all, rooms, gridDate }).grid;
  // Glance and statistics are about MY calendars; the grid is about every room.
  const b = computeSchedulingAnalytics({ appts: mine, rooms, gridDate });
  return { ...b, grid, access };
}

// The last four are not tabs: they are what the Scheduling figures open (lib/scheduling-analytics appointmentTests).
const REGISTER_SHOW = ['upcoming', 'today', 'awaiting', 'completed', 'no_show', 'cancelled', 'all', 'in_progress', 'this_week', 'next_7_days', 'with_customer_today'] as const;
export type RegisterShow = (typeof REGISTER_SHOW)[number];

/**
 * The appointments register: searchable, with a count for every tab.
 * `period: '90d'` keeps appointments that started in the 90 days up to now,
 * the window of the Scheduling page's "Last 90 days" figures.
 */
export async function listAppointments(q?: string, show?: string, period?: string) {
  const access = await getSchedulingAccess();
  const t = q?.trim().slice(0, 100);
  const now = new Date();
  const ninety = period === STATS_PERIOD ? statsWindow(now) : null;
  const ci = (v: string) => ({ contains: v, mode: 'insensitive' as const });
  const rows = await prisma.staffAppointment.findMany({
    where: {
      ...(await branchOwnedByMyOrganisation()),
      OR: [{ ownerId: { in: access.owners.map((o) => o.id) } }, { participants: { some: { userId: access.userId } } }, ...(access.isAdmin ? [{}] : [])],
      ...(ninety ? { startsAt: { gte: ninety.from, lte: ninety.to } } : {}),
      ...(t ? { AND: [{ OR: [{ number: ci(t) }, { title: ci(t) }, { location: ci(t) }, { owner: { fullName: ci(t) } }, { room: { name: ci(t) } }, { customer: { fullName: ci(t) } }, { vehicle: { plateNumber: ci(t) } }] }] } : {}),
    },
    orderBy: { startsAt: 'desc' },
    take: ninety ? 5000 : 500,
    select: APPT_ROW,
  });
  const test = appointmentTests(now);
  type Row = (typeof rows)[number];
  const is: Record<RegisterShow, (a: Row) => boolean> = {
    upcoming: test.upcoming,
    today: test.today,
    awaiting: test.awaiting,
    completed: (a) => a.status === 'COMPLETED',
    no_show: (a) => a.status === 'NO_SHOW',
    cancelled: (a) => a.status === 'CANCELLED',
    all: () => true,
    in_progress: test.inProgress,
    this_week: test.thisWeek,
    next_7_days: test.next7,
    with_customer_today: (a) => test.today(a) && Boolean(a.customer),
  };
  const tab: RegisterShow = (REGISTER_SHOW as readonly string[]).includes(show ?? '') ? (show as RegisterShow) : 'upcoming';
  const counts = Object.fromEntries(REGISTER_SHOW.map((k) => [k, rows.filter(is[k]).length])) as Record<RegisterShow, number>;
  const list = rows.filter(is[tab]);
  if (tab === 'upcoming' || tab === 'today' || tab === 'in_progress' || tab === 'this_week' || tab === 'next_7_days' || tab === 'with_customer_today') list.sort((x, y) => +x.startsAt - +y.startsAt);
  return { tab, counts, rows: list, period: ninety ? STATS_PERIOD : null };
}

// Cached per request.
const getSchedulingAccessCached = cache(getSchedulingAccessUncached);
export async function getSchedulingAccess(): Promise<SchedulingAccess> {
  return getSchedulingAccessCached();
}
