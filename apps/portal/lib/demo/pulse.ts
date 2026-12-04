/**
 * The daily demo pulse — a working day at the Ota Workshop,
 * dated today (Lagos), added at most once per Lagos day to the demo
 * organisation, so the demo looks alive whenever someone signs in (the
 * workshop demo, lib/workshop/demo, is the four months before):
 *
 *   Workshop   3 vehicles checked in this morning (1 on Saturday), two
 *              accepted by their supervisor; earlier pulse job cards move on
 *              one safe step a day — the technician accepts and writes the
 *              estimate, the supervisor approves it two days later — and wait
 *              there for the Owner's approval; one nobody moved for a
 *              week is cancelled (the customer did not come back). A vehicle
 *              the Service Tracker shows as due soon or overdue never comes
 *              in on its own: it is the front desk's to remind
 *   Services   one service Job Card (Service ticked) checked in today
 *   Support    two new requests from demo customers with the automatic
 *              acknowledgement; yesterday's answered; a week-old one resolved
 *   Broadcast  on Mondays, "This week in the workshop" (never emailed)
 *   Scheduling on working days, the GMD's stand-up (booked by the
 *              Administrator) and the Front Desk's afternoon estimate
 *              walk-through with the first customer in that morning
 *
 * Operations-only edition (finance off, lib/modules.ts financeOn()): there
 * is no estimate step. An earlier pulse Job Card's technician accepts and
 * starts the work the next day (IN_PROGRESS) and lists the 1–3 parts it
 * needs, and Accounts enters the QuickBooks estimate number; on later days it
 * goes to quality check, is completed, is ready for collection (on Accounts'
 * Ready to invoice list meanwhile) and is collected: the close request
 * approved, checked out through the gate, with the QuickBooks invoice number.
 * One step a day, each a compare-and-set on the status. A check-in nobody
 * started for a week is still closed off (nothing was paid in EJO).
 *
 * Never money: nothing here writes a payment, an invoice, a refund or any
 * amount, and nothing is ever emailed.
 *
 * Only for an organisation marked as a demo (organisations.isDemo) that has
 * its workshop demo loaded, and only while DEMO_DAILY_ACTIVITY is not "off".
 * Once a day: the run's first write, inside its one transaction, claims the
 * day's marker row in demo_records (model DemoPulse, "<org>:<YYYY-MM-DD>",
 * unique). A second run — another server at the same moment, or later the
 * same day — finds it taken and adds nothing; a failed run rolls the claim
 * back with everything else, so the next try runs again. A fresh demo load
 * claims its own day (today is already in the story).
 *
 * Every record it makes is listed in demo_records, so a reset removes it with
 * the rest of the demo. Called by the deploy (scripts/demo-ensure.ts), the
 * daily 07:00 UTC job (app/api/cron/pricing-alerts) and lazily after a
 * dashboard is shown (ensureDemoPulse: never blocks or fails the page).
 */
import { randomUUID } from 'node:crypto';
import { Prisma, prisma, setAuditActor } from '@ejo/database';
import { DEMO_CUSTOMERS, DEMO_STAFF } from './people';
import { REAL_ORG_SLUG } from './organisation';
import { loadServiceTracking } from '../vehicle-service-cycle';
import { COMMERCIAL_COMPLAINTS, JOB_LINES, PARTS_NEEDED, PASSENGER_COMPLAINTS, SERVICE_TEXTS } from '../workshop/demo/catalogue';
import { Numbers, demoWorkshopBranch, highestInUse } from '../workshop/demo/load';
import { DEMO_QUICKBOOKS_FIRST } from '../workshop/demo/plan';
import { financeOn } from '../modules';
import { DEFAULT_WARRANTY, guaranteeAtCheckout, type JobTypeKey } from '../money/warranty';
import {
  PULSE_AGENT_REPLY, PULSE_AGE_OUT_DAYS, PULSE_AI_ACK, PULSE_JOB, PULSE_MODEL, PULSE_OPERATIONS_OPEN, PULSE_SERVICE, PULSE_TICKET,
  dayRandom, happenedAt, highestQuickbooksNo, lagosAt, nextWorkingDay, pulseDay, pulseDayId, pulseEnabled, pulseOperationsStep, pulseTickets,
} from './pulse-core';

type Tx = Prisma.TransactionClient;
export type PulseResult = { ran: boolean; reason: 'added' | 'already' | 'off' | 'not-demo' | 'not-loaded'; dayKey: string; counts: Record<string, number> };

const DAY = 86_400_000;
const staff = (prefix: string) => DEMO_STAFF.find((s) => s.email.startsWith(`${prefix}@`))!.email;
const OPEN_JOB = ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION'] as const;

/** Whether the pulse already ran (or the demo was loaded) on this Lagos day. */
export async function pulseRanOn(organisationId: string, dayKey: string): Promise<boolean> {
  return Boolean(await prisma.demoRecord.findUnique({ where: { model_recordId: { model: PULSE_MODEL, recordId: pulseDayId(organisationId, dayKey) } }, select: { id: true } }));
}

/**
 * A vehicle the Service Tracker shows as due soon or overdue is the front
 * desk's to remind, so the demo's own daily check-ins never keep one in the
 * workshop: any still only checked in is closed off (the customer did not
 * come back), and the tracker offers its reminder again. Only the pulse's own
 * job cards are touched, only while checked in, each with its approved
 * cancellation and audit entries, listed in demo_records. Returns how many.
 */
export async function releaseDueVehicles(organisationId: string, now: Date = new Date()): Promise<number> {
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { isDemo: true, slug: true } });
  if (!org?.isDemo || org.slug === REAL_ORG_SLUG) return 0;
  const workshop = await demoWorkshopBranch(organisationId);
  if (!workshop) return 0;
  const due = new Set((await loadServiceTracking({ branchId: workshop.id })).filter((t) => t.status !== 'ON_TRACK').map((t) => t.vehicleId));
  if (!due.size) return 0;
  const pulseJobs = (await prisma.demoRecord.findMany({ where: { organisationId, model: PULSE_JOB }, select: { recordId: true } })).map((r) => r.recordId);
  const held = await prisma.jobCard.findMany({ where: { id: { in: pulseJobs }, status: 'CHECKED_IN', vehicleId: { in: [...due] } }, select: { id: true } });
  if (!held.length) return 0;
  const people = new Map((await prisma.user.findMany({ where: { organisationId, email: { in: [staff('frontdesk'), staff('gmd')] } }, select: { id: true, email: true } })).map((u) => [u.email, u.id]));
  const frontdesk = people.get(staff('frontdesk'));
  const manager = people.get(staff('gmd'));
  if (!frontdesk || !manager) return 0;
  setAuditActor(null, 'demo:pulse', organisationId);
  let released = 0;
  await prisma.$transaction(async (tx) => {
    const registry: { organisationId: string; model: string; recordId: string }[] = [];
    for (const j of held) {
      if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'CHECKED_IN' }, data: { status: 'CANCELLED' } })).count !== 1) continue;
      const requestId = randomUUID();
      await tx.cancellationRequest.create({ data: { id: requestId, jobCardId: j.id, reason: 'The customer did not come back to approve the work.', requestedById: frontdesk, requestedAt: now, status: 'APPROVED', decidedById: manager, decidedAt: now, decisionNotes: 'Closed off; the customer can book again.', createdAt: now } });
      const audits = [randomUUID(), randomUUID()];
      await tx.auditLog.createMany({ data: [
        { id: audits[0]!, organisationId, userId: frontdesk, action: 'cancellation.requested', entityType: 'JobCard', entityId: j.id, createdAt: now },
        { id: audits[1]!, organisationId, userId: manager, action: 'cancellation.approved', entityType: 'JobCard', entityId: j.id, createdAt: now },
      ] });
      registry.push({ organisationId, model: 'CancellationRequest', recordId: requestId }, ...audits.map((id) => ({ organisationId, model: 'AuditLog', recordId: id })));
      released += 1;
    }
    if (registry.length) await tx.demoRecord.createMany({ data: registry });
  }, { timeout: 60_000, maxWait: 20_000 });
  return released;
}

/** Adds today's working day to one demo organisation, once per Lagos day. Throws only on a database failure (then nothing is left half-written). */
export async function runDemoPulse(organisationId: string, now: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<PulseResult> {
  const day = pulseDay(now);
  const result = (reason: PulseResult['reason'], counts: Record<string, number> = {}): PulseResult => ({ ran: reason === 'added', reason, dayKey: day.dayKey, counts });
  if (!pulseEnabled(env)) return result('off');
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { isDemo: true, slug: true } });
  if (!org?.isDemo || org.slug === REAL_ORG_SLUG) return result('not-demo');
  if (await pulseRanOn(organisationId, day.dayKey)) return result('already');
  if (!(await prisma.demoRecord.count({ where: { organisationId, model: 'JobCard' } }))) return result('not-loaded');
  const workshop = await demoWorkshopBranch(organisationId);
  if (!workshop) return result('not-loaded');
  const people = new Map((await prisma.user.findMany({ where: { organisationId, email: { in: DEMO_STAFF.map((s) => s.email) } }, select: { id: true, email: true } })).map((u) => [u.email, u.id]));
  const by = (email: string) => { const id = people.get(email); if (!id) throw new Error(`Demo pulse: no demo person ${email}`); return id; };
  const dept = (slug: string) => workshop.departments.find((d) => d.slug === slug)?.id ?? null;
  /** With finance off there is no estimate step and no amount anywhere (see the header). */
  const finance = financeOn();
  const tickets = pulseTickets(finance);
  setAuditActor(null, 'demo:pulse', organisationId);

  // Earlier check-ins holding a vehicle that is now due go first (releaseDueVehicles).
  await releaseDueVehicles(organisationId, now).catch((e) => console.error('Demo pulse: releasing due vehicles failed:', e instanceof Error ? e.message : e));
  // What is free to come in today: demo vehicles with no open job card, and
  // never one the Service Tracker shows as due soon or overdue: those stay out
  // in the compound's records so the front desk always has someone to remind.
  const reserved = (await loadServiceTracking({ branchId: workshop.id }).catch(() => [])).filter((t) => t.status !== 'ON_TRACK').map((t) => t.vehicleId);
  const vehicles = await prisma.customerVehicle.findMany({
    where: { externalSource: 'EJO-DEMO', id: { notIn: reserved }, customer: { organisationId, isActive: true }, jobCards: { none: { status: { in: [...OPEN_JOB] } } } },
    orderBy: { id: 'asc' }, select: { id: true, customerId: true, vehicleType: true, mileage: true, make: true, model: true, plateNumber: true },
  });
  const rnd = dayRandom(day.dayKey, organisationId);
  const take = <T,>(xs: T[], n: number): T[] => { const pool = [...xs]; const out: T[] = []; while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]!); return out; };
  const chosen = take(vehicles, day.jobCards + day.servicesToday);
  const numbers = new Numbers(highestInUse);
  const counts: Record<string, number> = {};
  const add = (k: string, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };
  const frontdesk = by(staff('frontdesk'));
  const manager = by(staff('gmd'));
  const care = by(staff('frontdesk'));

  // Numbers are worked out before the transaction (reads only); the writes are all in it.
  // Today's check-ins: repairs, then the services (a Job Card with Service ticked).
  const arrivals = day.jobCards + day.servicesToday;
  const jobPlans = await Promise.all(chosen.slice(0, arrivals).map(async (v, i) => ({ v, at: happenedAt(day.dayKey, now, i, arrivals), service: i >= day.jobCards, number: '' })));
  for (const p of jobPlans) p.number = await numbers.take('JC', p.at);
  const ticketCustomers = await prisma.customer.findMany({ where: { organisationId, externalSource: 'EJO-DEMO', isActive: true }, orderBy: { id: 'asc' }, select: { id: true, fullName: true, email: true, phone: true } });
  const ticketPlans: { c: (typeof ticketCustomers)[number]; t: (typeof tickets)[number]; at: Date; number: string }[] = [];
  for (let i = 0; i < day.tickets; i += 1) {
    const portal = DEMO_CUSTOMERS[Math.floor(rnd() * DEMO_CUSTOMERS.length)]!;
    const c = (i === 0 ? ticketCustomers.find((x) => x.email === portal.email) : null) ?? take(ticketCustomers, 1)[0];
    if (!c) continue;
    const at = happenedAt(day.dayKey, now, i, day.tickets);
    ticketPlans.push({ c, t: tickets[Math.floor(rnd() * tickets.length)]!, at, number: await numbers.take('SUP', at) });
  }
  const broadcastNumber = day.broadcast ? await numbers.take('BC', now) : null;
  // Scheduling, on working days: the GMD's stand-up (booked by the Administrator, the GMD's aide) and,
  // for the first vehicle in this morning, the Front Desk walking its customer through the estimate (with finance off, through the work).
  const meetingPlans: { number: string; title: string; agenda: string; ownerKey: string; byKey: string; startsAt: Date; endsAt: Date; roomId: string | null; location: string | null; participantKeys: string[]; customerId: string | null; vehicleId: string | null }[] = [];
  if (day.weekday >= 1 && day.weekday <= 5) {
    const rooms = new Map((await prisma.meetingRoom.findMany({ where: { branchId: workshop.id, isActive: true }, select: { id: true, name: true } })).map((r) => [r.name, r.id]));
    meetingPlans.push({ number: await numbers.take('MTG', now), title: 'Daily workshop stand-up', agenda: 'Vehicles in, jobs waiting for parts, what is ready for collection.', ownerKey: staff('gmd'), byKey: staff('admin'), startsAt: lagosAt(day.dayKey, 8, 15), endsAt: lagosAt(day.dayKey, 8, 45), roomId: rooms.get('Boardroom') ?? null, location: rooms.has('Boardroom') ? null : "Host's office", participantKeys: [staff('advisor'), staff('frontdesk')], customerId: null, vehicleId: null });
    const first = jobPlans[0];
    if (first) {
      const who = await prisma.customer.findUnique({ where: { id: first.v.customerId }, select: { fullName: true } });
      const car = [first.v.make, first.v.model].filter(Boolean).join(' ') || 'vehicle';
      meetingPlans.push({ number: await numbers.take('MTG', now), title: `${finance ? 'Estimate' : 'Job'} walk-through: ${who?.fullName ?? 'customer'}`, agenda: finance ? `Talk the customer through the estimate for the ${car} that came in this morning.` : `Talk the customer through the work and the parts needed on the ${car} that came in this morning.`, ownerKey: staff('frontdesk'), byKey: staff('frontdesk'), startsAt: lagosAt(day.dayKey, 15, 30), endsAt: lagosAt(day.dayKey, 16, 0), roomId: rooms.get('Customer lounge') ?? null, location: rooms.has('Customer lounge') ? null : 'Workshop reception', participantKeys: [staff('advisor')], customerId: first.v.customerId, vehicleId: first.v.id });
    }
  }
  const queue = await prisma.supportQueue.findFirst({ where: { organisationId, isDefault: true }, select: { id: true } }) ?? await prisma.supportQueue.findFirst({ where: { organisationId }, select: { id: true } });

  // Earlier pulse records to move on (the ones the pulse itself made, before today).
  const earlier = async (model: string) => (await prisma.demoRecord.findMany({ where: { organisationId, model }, select: { recordId: true } })).map((r) => r.recordId);
  const todayStart = lagosAt(day.dayKey, 0);
  const [oldJobIds, oldTicketIds] = await Promise.all([earlier(PULSE_JOB), earlier(PULSE_TICKET)]);
  const [oldJobs, oldTickets] = await Promise.all([
    prisma.jobCard.findMany({ where: { id: { in: oldJobIds }, createdAt: { lt: todayStart }, status: finance ? 'CHECKED_IN' : { in: [...PULSE_OPERATIONS_OPEN] } }, orderBy: { createdAt: 'asc' }, select: { id: true, jobNumber: true, status: true, createdAt: true, isService: true, jobType: true, complaint: true, technicianAcceptanceStatus: true, assignedTechnicianId: true, supervisorId: true, departmentId: true, mileageAtCheckIn: true, vehicleId: true, quickbooksEstimateNo: true, vehicle: { select: { vehicleType: true } }, customer: { select: { fullName: true, customerType: true } }, estimate: { select: { id: true, status: true } } } }),
    prisma.supportTicket.findMany({ where: { id: { in: oldTicketIds }, createdAt: { lt: todayStart }, status: { in: ['OPEN', 'WAITING_ON_CUSTOMER'] } }, select: { id: true, status: true, createdAt: true, firstResponseAt: true } }),
  ]);

  // With finance off: what today's steps need from outside the transaction (reads only) — the next QuickBooks numbers and a gate exit number for each vehicle collected.
  const opsSteps = finance ? [] : oldJobs.map((j) => ({ j, step: pulseOperationsStep({ status: j.status, ageDays: (now.getTime() - j.createdAt.getTime()) / DAY, technicianAssigned: Boolean(j.assignedTechnicianId) }) }));
  const quickbooksRefs = finance ? [] : await prisma.jobCard.findMany({ where: { branchId: workshop.id, OR: [{ quickbooksEstimateNo: { startsWith: 'EST-' } }, { quickbooksInvoiceNo: { startsWith: 'INV-' } }] }, select: { quickbooksEstimateNo: true, quickbooksInvoiceNo: true } });
  let estimateSeq = highestQuickbooksNo(quickbooksRefs.map((x) => x.quickbooksEstimateNo), 'EST', DEMO_QUICKBOOKS_FIRST.estimate - 1);
  let invoiceSeq = highestQuickbooksNo(quickbooksRefs.map((x) => x.quickbooksInvoiceNo), 'INV', DEMO_QUICKBOOKS_FIRST.invoice - 1);
  const exitNumbers = new Map<string, string>();
  for (const { j, step } of opsSteps) if (step === 'collect') exitNumbers.set(j.id, await numbers.take('VX', happenedAt(day.dayKey, now, 1, 3)));
  const accounts = finance ? null : by(staff('accounts'));
  const gate = finance ? null : by(staff('gate'));

  const registry: { model: string; recordId: string }[] = [];
  const reg = (model: string, id: string) => { registry.push({ model, recordId: id }); return id; };
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const audit = (userId: string, action: string, entityType: string, entityId: string, at: Date, metadata?: Record<string, unknown>) => audits.push({ id: reg('AuditLog', randomUUID()), organisationId, userId, action, entityType, entityId, metadata: metadata as Prisma.InputJsonValue | undefined, createdAt: at });

  try {
    await prisma.$transaction(async (tx: Tx) => {
      // The claim first: a second run finds the row taken (unique) and stops here.
      await tx.demoRecord.create({ data: { organisationId, model: PULSE_MODEL, recordId: pulseDayId(organisationId, day.dayKey) } });

      // ── Today's check-ins ──
      for (const [i, p] of jobPlans.entries()) {
        const commercial = p.v.vehicleType === 'COMMERCIAL';
        const service = p.service || rnd() < 0.25;
        const row = (commercial ? COMMERCIAL_COMPLAINTS : PASSENGER_COMPLAINTS)[Math.floor(rnd() * 10)]!;
        const complaint = service ? SERVICE_TEXTS[Math.floor(rnd() * SERVICE_TEXTS.length)]! : row[0];
        const sup = by(staff('advisor'));
        const tech = by(staff(commercial ? 'tech.3' : i % 2 ? 'tech.2' : 'tech.1'));
        const accepted = i < 2 && p.at.getTime() + 40 * 60_000 <= now.getTime();
        const id = reg('JobCard', randomUUID());
        await tx.jobCard.create({ data: {
          id, jobNumber: p.number, branchId: workshop.id, customerId: p.v.customerId, vehicleId: p.v.id, departmentId: dept(commercial ? 'mechanical' : i % 2 ? 'electrical' : 'mechanical'), complaint, isService: service, mileageAtCheckIn: (p.v.mileage ?? 0) + 400 + Math.floor(rnd() * 2_000),
          assignedTechnicianId: tech, technicianAcceptanceStatus: 'PENDING', supervisorId: sup, createdById: frontdesk, status: 'CHECKED_IN', notes: service ? null : `Customer reports: ${row[0].toLowerCase()}.`,
          approvalStatus: accepted ? 'APPROVED' : 'PENDING', approvedById: accepted ? sup : null, approvedAt: accepted ? new Date(p.at.getTime() + 35 * 60_000) : null, createdAt: p.at,
          complaints: { create: [{ id: reg('JobCardComplaint', randomUUID()), sequenceNumber: 1, description: complaint, createdAt: p.at }] },
        } });
        registry.push({ model: service ? PULSE_SERVICE : PULSE_JOB, recordId: id });
        if (service) registry.push({ model: PULSE_JOB, recordId: id });
        audit(frontdesk, 'job_card.created', 'JobCard', id, p.at, { jobNumber: p.number, isService: service });
        if (accepted) audit(sup, 'job_card.approved', 'JobCard', id, new Date(p.at.getTime() + 35 * 60_000), { jobNumber: p.number });
        add(p.service ? 'servicesToday' : 'jobCards');
      }
      // ── Earlier pulse job cards move on one safe step ──
      for (const j of finance ? oldJobs : []) {
        const ageDays = (now.getTime() - j.createdAt.getTime()) / DAY;
        const at = happenedAt(day.dayKey, now, 0, 3);
        if (ageDays >= PULSE_AGE_OUT_DAYS && (!j.estimate || ['DRAFT', 'SUBMITTED', 'APPROVED'].includes(j.estimate.status))) {
          // Compare-and-set: only a job card still checked in is cancelled (someone may have moved it today).
          if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'CHECKED_IN' }, data: { status: 'CANCELLED' } })).count !== 1) continue;
          await tx.cancellationRequest.create({ data: { id: reg('CancellationRequest', randomUUID()), jobCardId: j.id, reason: 'The customer did not come back to approve the work within the week.', requestedById: frontdesk, requestedAt: at, status: 'APPROVED', decidedById: manager, decidedAt: new Date(at.getTime() + 20 * 60_000), decisionNotes: 'Closed off; the customer can book again.', createdAt: at } });
          audit(frontdesk, 'cancellation.requested', 'JobCard', j.id, at); audit(manager, 'cancellation.approved', 'JobCard', j.id, new Date(at.getTime() + 20 * 60_000));
          add('cancelled');
          continue;
        }
        if (j.technicianAcceptanceStatus !== 'ACCEPTED' && j.assignedTechnicianId) {
          const kind = j.vehicle.vehicleType === 'COMMERCIAL' ? COMMERCIAL_COMPLAINTS[Math.floor(rnd() * 10)]! : PASSENGER_COMPLAINTS[Math.floor(rnd() * 10)]!;
          const lines = j.isService ? JOB_LINES[j.vehicle.vehicleType === 'COMMERCIAL' ? 'service-diesel' : 'service']! : JOB_LINES[kind[2]] ?? JOB_LINES.service!;
          const accepted = await tx.jobCard.updateMany({ where: { id: j.id, status: 'CHECKED_IN', technicianAcceptanceStatus: { not: 'ACCEPTED' }, estimate: null }, data: { technicianAcceptanceStatus: 'ACCEPTED', technicianRespondedAt: at, diagnosis: j.isService ? 'Service per schedule; no further faults found on the check.' : kind[1], approvalStatus: 'APPROVED', approvedById: j.supervisorId, approvedAt: j.createdAt } });
          if (accepted.count !== 1) continue;
          const estimateId = reg('Estimate', randomUUID());
          await tx.estimate.create({ data: {
            id: estimateId, jobCardId: j.id, status: 'SUBMITTED', submittedAt: new Date(at.getTime() + 60 * 60_000), createdById: j.assignedTechnicianId, createdAt: at,
            lineItems: { create: lines.map((l) => ({ id: reg('EstimateLineItem', randomUUID()), type: l.type, description: l.description, quantity: l.qty ?? 1, unitPrice: l.price, amount: (l.qty ?? 1) * l.price, unitOfMeasure: l.uom ?? null, enteredById: j.assignedTechnicianId!, createdAt: at })) },
          } });
          audit(j.assignedTechnicianId, 'assignment.accepted', 'JobCard', j.id, at); audit(j.assignedTechnicianId, 'estimate.submitted', 'JobCard', j.id, new Date(at.getTime() + 60 * 60_000));
          add('estimatesWritten');
        } else if (j.estimate?.status === 'SUBMITTED' && ageDays >= 2 && j.supervisorId) {
          if ((await tx.estimate.updateMany({ where: { id: j.estimate.id, status: 'SUBMITTED' }, data: { status: 'APPROVED', approvedAt: at, approvedById: j.supervisorId } })).count !== 1) continue;
          audit(j.supervisorId, 'estimate.approved', 'JobCard', j.id, at);
          add('estimatesApproved');
        }
      }
      // ── Finance off: one step a day, from the technician starting the work to the vehicle collected (no money step) ──
      for (const { j, step } of opsSteps) {
        const at = happenedAt(day.dayKey, now, 0, 3);
        /** A moment after `at`, never after now. */
        const soon = (minutes: number) => new Date(Math.max(at.getTime(), Math.min(at.getTime() + minutes * 60_000, now.getTime() - 60_000)));
        const tech = j.assignedTechnicianId;
        const sup = j.supervisorId ?? manager;
        if (step === 'cancel') {
          // Compare-and-set: only a job card still checked in is cancelled (someone may have moved it today).
          if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'CHECKED_IN' }, data: { status: 'CANCELLED' } })).count !== 1) continue;
          await tx.cancellationRequest.create({ data: { id: reg('CancellationRequest', randomUUID()), jobCardId: j.id, reason: 'The customer did not come back to give the go-ahead within the week.', requestedById: frontdesk, requestedAt: at, status: 'APPROVED', decidedById: manager, decidedAt: soon(20), decisionNotes: 'Closed off; the customer can book again.', createdAt: at } });
          audit(frontdesk, 'cancellation.requested', 'JobCard', j.id, at); audit(manager, 'cancellation.approved', 'JobCard', j.id, soon(20));
          add('cancelled');
        } else if (step === 'start' && tech) {
          // The technician accepts, inspects and lists the parts; Accounts enters the QuickBooks estimate number; the work starts.
          const commercial = j.vehicle.vehicleType === 'COMMERCIAL';
          const row = [...COMMERCIAL_COMPLAINTS, ...PASSENGER_COMPLAINTS].find((x) => x[0] === j.complaint) ?? (commercial ? COMMERCIAL_COMPLAINTS : PASSENGER_COMPLAINTS)[Math.floor(rnd() * 10)]!;
          const specs = PARTS_NEEDED[j.isService ? (commercial ? 'service-diesel' : 'service') : row[2]] ?? PARTS_NEEDED.service!;
          const parts = specs.slice(0, Math.min(specs.length, 1 + Math.floor(rnd() * 3)));
          const estimateNo = `EST-${(estimateSeq += 1)}`;
          const started = await tx.jobCard.updateMany({ where: { id: j.id, status: 'CHECKED_IN' }, data: {
            status: 'IN_PROGRESS', workStartedAt: soon(90), technicianAcceptanceStatus: 'ACCEPTED', technicianRespondedAt: at, diagnosis: j.isService ? 'Service per schedule; no further faults found on the check.' : row[1],
            approvalStatus: 'APPROVED', approvedById: sup, approvedAt: j.createdAt, quickbooksEstimateNo: estimateNo, quickbooksUpdatedAt: soon(60), quickbooksUpdatedById: accounts,
          } });
          if (started.count !== 1) { estimateSeq -= 1; continue; }
          for (const [i, [name, quantity, note]] of parts.entries()) {
            await tx.jobCardPartNeed.create({ data: { id: reg('JobCardPartNeed', randomUUID()), jobCardId: j.id, name, quantity, note: note ?? null, createdById: tech, createdAt: soon(20 + i * 3) } });
            audit(tech, 'job_card.part_needed_added', 'JobCard', j.id, soon(20 + i * 3), { jobNumber: j.jobNumber, part: name, quantity });
          }
          audit(tech, 'assignment.accepted', 'JobCard', j.id, at);
          audit(accounts!, 'job_card.quickbooks_numbers_set', 'JobCard', j.id, soon(60), { jobNumber: j.jobNumber, estimate: { from: j.quickbooksEstimateNo, to: estimateNo }, invoice: { from: null, to: null } });
          audit(tech, 'job_card.status_updated', 'JobCard', j.id, soon(90), { status: 'IN_PROGRESS' });
          add('workStarted'); add('partsListed', parts.length);
        } else if (step === 'quality-check') {
          if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'IN_PROGRESS' }, data: { status: 'QUALITY_CHECK' } })).count !== 1) continue;
          audit(tech ?? sup, 'job_card.status_updated', 'JobCard', j.id, at, { status: 'QUALITY_CHECK' });
          add('qualityChecks');
        } else if (step === 'complete') {
          if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'QUALITY_CHECK' }, data: { status: 'COMPLETED', completedAt: at } })).count !== 1) continue;
          audit(sup, 'job_card.status_updated', 'JobCard', j.id, at, { status: 'COMPLETED' });
          add('completed');
        } else if (step === 'ready') {
          if ((await tx.jobCard.updateMany({ where: { id: j.id, status: 'COMPLETED' }, data: { status: 'READY_FOR_COLLECTION', readyForCollectionAt: at } })).count !== 1) continue;
          audit(sup, 'job_card.status_updated', 'JobCard', j.id, at, { status: 'READY_FOR_COLLECTION' });
          add('readyForCollection');
        } else if (step === 'collect') {
          // The customer collects: the close request approved, checked out through the gate; Accounts enters the QuickBooks invoice number.
          const out = happenedAt(day.dayKey, now, 1, 3);
          const later = (minutes: number) => new Date(Math.max(out.getTime(), Math.min(out.getTime() + minutes * 60_000, now.getTime() - 60_000)));
          const invoiceNo = `INV-${(invoiceSeq += 1)}`;
          const g = guaranteeAtCheckout(DEFAULT_WARRANTY[(j.jobType ?? 'REPAIR') as JobTypeKey] ?? { days: null, km: null }, later(30), j.mileageAtCheckIn);
          const collectedBy = j.customer.customerType === 'ORGANIZATION' ? `${j.customer.fullName} driver` : j.customer.fullName;
          const moved = await tx.jobCard.updateMany({ where: { id: j.id, status: 'READY_FOR_COLLECTION' }, data: {
            status: 'CHECKED_OUT', closedAt: later(15), checkedOutAt: later(30), collectedByName: collectedBy, warrantyUntil: g.until, warrantyUntilKm: g.untilKm,
            quickbooksInvoiceNo: invoiceNo, quickbooksUpdatedAt: out, quickbooksUpdatedById: accounts,
          } });
          if (moved.count !== 1) { invoiceSeq -= 1; continue; }
          await tx.closeRequest.create({ data: { id: reg('CloseRequest', randomUUID()), jobCardId: j.id, requestedById: frontdesk, requestedAt: later(5), status: 'APPROVED', decidedById: manager, decidedAt: later(15), createdAt: later(5) } });
          await tx.vehicleGateExit.create({ data: { id: reg('VehicleGateExit', randomUUID()), exitNumber: exitNumbers.get(j.id)!, branchId: workshop.id, jobCardId: j.id, vehicleId: j.vehicleId, exitedAt: later(40), exitedById: gate!, driverName: collectedBy, createdAt: later(40) } });
          audit(accounts!, 'job_card.quickbooks_numbers_set', 'JobCard', j.id, out, { jobNumber: j.jobNumber, estimate: { from: j.quickbooksEstimateNo, to: j.quickbooksEstimateNo }, invoice: { from: null, to: invoiceNo } });
          audit(frontdesk, 'close.requested', 'JobCard', j.id, later(5));
          audit(manager, 'job_card.status_updated', 'JobCard', j.id, later(15), { status: 'CLOSED' });
          audit(frontdesk, 'job_card.status_updated', 'JobCard', j.id, later(30), { status: 'CHECKED_OUT' });
          add('checkedOut');
        }
      }
      // ── Support ──
      for (const p of ticketPlans) {
        const id = reg('SupportTicket', randomUUID());
        const portal = Boolean(p.c.email);
        await tx.supportTicket.create({ data: {
          id, organisationId, branchId: workshop.id, number: p.number, channel: portal ? 'CUSTOMER_PORTAL' : 'WEBSITE', customerId: p.c.id, contactName: p.c.fullName, contactPhone: p.c.phone, contactEmail: p.c.email, subject: p.t.subject, summary: p.t.summary,
          status: 'OPEN', priority: p.t.priority, queueId: queue?.id ?? null, senderKind: portal ? 'customer' : 'public', lastCustomerAt: p.at, dueFirstResponseAt: new Date(p.at.getTime() + 4 * 3_600_000), dueResolutionAt: new Date(p.at.getTime() + 48 * 3_600_000), tags: ['demo'], createdAt: p.at,
          replies: { create: [{ id: reg('SupportReply', randomUUID()), body: PULSE_AI_ACK, kind: 'AI', aiDrafted: true, createdAt: new Date(p.at.getTime() + 60_000) }] },
        } });
        registry.push({ model: PULSE_TICKET, recordId: id });
        add('tickets');
      }
      for (const t of oldTickets) {
        const at = happenedAt(day.dayKey, now, 2, 3);
        if ((now.getTime() - t.createdAt.getTime()) / DAY >= PULSE_AGE_OUT_DAYS) { if ((await tx.supportTicket.updateMany({ where: { id: t.id, status: t.status }, data: { status: 'RESOLVED', resolvedAt: at } })).count === 1) add('ticketsResolved'); continue; }
        if (t.status === 'OPEN' && !t.firstResponseAt) {
          if ((await tx.supportTicket.updateMany({ where: { id: t.id, status: 'OPEN', firstResponseAt: null }, data: { status: 'WAITING_ON_CUSTOMER', firstResponseAt: at, lastAgentAt: at, assignedToId: care, pendingSince: at } })).count !== 1) continue;
          await tx.supportReply.create({ data: { id: reg('SupportReply', randomUUID()), ticketId: t.id, authorUserId: care, body: PULSE_AGENT_REPLY, kind: 'AGENT', createdAt: at } });
          add('ticketsAnswered');
        }
      }

      // ── Scheduling: today's appointments (a slot already over is marked held) ──
      for (const m of meetingPlans) {
        const held = m.endsAt.getTime() <= now.getTime();
        const mid = reg('StaffAppointment', randomUUID());
        const bookedAt = new Date(Math.min(now.getTime(), m.startsAt.getTime()) - 60 * 60_000);
        await tx.staffAppointment.create({ data: {
          id: mid, number: m.number, branchId: workshop.id, status: held ? 'COMPLETED' : 'SCHEDULED', title: m.title, agenda: m.agenda, ownerId: by(m.ownerKey), createdById: by(m.byKey),
          startsAt: m.startsAt, endsAt: m.endsAt, roomId: m.roomId, location: m.location, customerId: m.customerId, vehicleId: m.vehicleId,
          completedAt: held ? new Date(m.endsAt.getTime() + 10 * 60_000) : null, reminderSentAt: m.startsAt.getTime() <= now.getTime() ? new Date(m.startsAt.getTime() - 60 * 60_000) : null, createdAt: bookedAt,
          participants: { create: m.participantKeys.map((k) => ({ id: reg('StaffAppointmentParticipant', randomUUID()), userId: by(k) })) },
        } });
        audit(by(m.byKey), 'meeting.created', 'StaffAppointment', mid, bookedAt, { number: m.number, title: m.title, startsAt: m.startsAt });
        add('meetings');
      }

      // ── Monday's notice (never emailed) ──
      if (broadcastNumber) {
        const open = await tx.jobCard.count({ where: { branchId: workshop.id, status: { in: [...OPEN_JOB] } } });
        await tx.broadcast.create({ data: {
          id: reg('Broadcast', randomUUID()), broadcastNumber, organisationId, category: 'ANNOUNCEMENT', title: 'This week in the workshop', message: finance ? `${open} job cards are open in the workshop this Monday. Supervisors: clear the estimates waiting for approval before Wednesday; front desk: confirm this week’s service bookings with the customers.` : `${open} job cards are open in the workshop this Monday. Technicians: list the parts each job needs on its Job Card; Accounts: enter the QuickBooks numbers on the finished ones; front desk: confirm this week’s service bookings with the customers.`,
          audience: 'BRANCH', audienceIds: [workshop.id], startsAt: lagosAt(day.dayKey, 7, 30), endsAt: lagosAt(nextWorkingDay(nextWorkingDay(nextWorkingDay(nextWorkingDay(day.dayKey)))), 18), sendEmail: false, createdById: by(staff('gmd')), createdAt: lagosAt(day.dayKey, 7, 30),
        } });
        add('broadcasts');
      }

      audit(by(staff('gmd')), 'demo.pulse', 'Organisation', organisationId, now, { day: day.dayKey, counts });
      if (audits.length) await tx.auditLog.createMany({ data: audits });
      await tx.demoRecord.createMany({ data: registry.map((x) => ({ organisationId, model: x.model, recordId: x.recordId })) });
    }, { timeout: 120_000, maxWait: 20_000 });
  } catch (e) {
    // Someone else claimed today first (unique marker): that run added the day.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return result('already');
    throw e;
  }
  return result('added', counts);
}

/** Every demo organisation's day (the daily job and the deploy). */
export async function runDemoPulseForAll(now: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<PulseResult[]> {
  if (!pulseEnabled(env)) return [];
  const orgs = await prisma.organisation.findMany({ where: { isDemo: true }, select: { id: true } });
  const out: PulseResult[] = [];
  for (const o of orgs) out.push(await runDemoPulse(o.id, now, env));
  return out;
}

/** After a dashboard is shown: today's day, if it is not there yet. Never throws (the page must not care). */
export async function ensureDemoPulse(organisationId: string | null | undefined): Promise<void> {
  if (!organisationId || !pulseEnabled()) return;
  try {
    const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { isDemo: true } });
    if (!org?.isDemo) return;
    await runDemoPulse(organisationId);
  } catch (e) {
    console.error('Demo pulse failed (the page was not affected):', e instanceof Error ? e.message : e);
  }
}
