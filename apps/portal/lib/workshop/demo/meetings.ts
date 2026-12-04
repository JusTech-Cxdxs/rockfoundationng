/**
 * Scheduling in the demo (pure): two meeting rooms, the GMD's aides (the
 * Administrator and the Front Desk book on the GMD's calendar), and the
 * appointments of the fortnight before and after the anchor day — the GMD
 * and the Chairman meeting a fleet customer, a supplier meeting, a vehicle
 * handover with the individual customer, the Monday management meeting,
 * the Accountant's month-end review — some held, one a no-show, one
 * cancelled, today's around the time of day, and the coming days booked.
 * Times are Lagos working hours; nothing falls on a weekend. With finance
 * off (the operations-only edition) the agendas speak of the work and the
 * QuickBooks numbers, not of money.
 */
import { DEMO_STAFF } from '../../demo/people';
import { financeOn } from '../../modules';

export type DemoRoom = { key: string; name: string; location: string; capacity: number };
export type DemoDelegate = { ownerKey: string; aideKey: string; createdByKey: string; at: Date };
export type DemoMeeting = {
  key: string; ownerKey: string; createdByKey: string; title: string; agenda: string | null;
  startsAt: Date; endsAt: Date; roomKey: string | null; location: string | null; participantKeys: string[];
  customerKey: string | null; vehicleKey: string | null;
  status: 'SCHEDULED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED'; completedAt: Date | null; cancelledAt: Date | null; cancelReason: string | null; createdAt: Date;
};
export type DemoScheduling = { rooms: DemoRoom[]; delegates: DemoDelegate[]; meetings: DemoMeeting[] };

const staff = (prefix: string) => DEMO_STAFF.find((s) => s.email.startsWith(`${prefix}@`))!.email;
const DAY = 86_400_000;
const ymdLagos = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const weekday = (ymd: string) => new Date(`${ymd}T12:00:00+01:00`).getUTCDay();

/** The working day `n` working days from the anchor's Lagos day (negative = before). */
export function workingDayFrom(anchor: Date, n: number): string {
  let d = new Date(`${ymdLagos(anchor)}T12:00:00+01:00`);
  let left = Math.abs(n);
  const step = n < 0 ? -DAY : DAY;
  while (left > 0) {
    d = new Date(d.getTime() + step);
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}
const at = (ymd: string, hh: number, mm = 0) => new Date(`${ymd}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+01:00`);

export function planStaffMeetings(anchor: Date, keys: { individualCustomer: string; individualVehicle: string | null; fleetCustomer: string; fleetVehicle: string | null }): DemoScheduling {
  const gmd = staff('gmd'), chairman = staff('chairman'), admin = staff('admin'), frontdesk = staff('frontdesk'), accounts = staff('accounts'), advisor = staff('advisor'), store = staff('store');
  const rooms: DemoRoom[] = [
    { key: 'boardroom', name: 'Boardroom', location: 'Admin block, first floor', capacity: 10 },
    { key: 'lounge', name: 'Customer lounge', location: 'Workshop reception', capacity: 6 },
  ];
  const delegates: DemoDelegate[] = [
    { ownerKey: gmd, aideKey: admin, createdByKey: gmd, at: new Date(anchor.getTime() - 40 * DAY) },
    { ownerKey: gmd, aideKey: frontdesk, createdByKey: gmd, at: new Date(anchor.getTime() - 40 * DAY) },
  ];
  // The anchor's own day: if it is a weekend, today's meetings fall on the next working day.
  const todayYmd = ymdLagos(anchor);
  const today = weekday(todayYmd) === 0 || weekday(todayYmd) === 6 ? workingDayFrom(anchor, 1) : todayYmd;
  const day = (n: number) => (n === 0 ? today : workingDayFrom(anchor, n));
  const meetings: DemoMeeting[] = [];
  const add = (m: Omit<DemoMeeting, 'key' | 'completedAt' | 'cancelledAt' | 'cancelReason' | 'createdAt' | 'status'> & { status?: DemoMeeting['status']; cancelReason?: string; bookedDaysBefore?: number }) => {
    const ended = m.endsAt.getTime() <= anchor.getTime();
    const status = m.status ?? (ended ? 'COMPLETED' : 'SCHEDULED');
    const createdAt = new Date(m.startsAt.getTime() - (m.bookedDaysBefore ?? 5) * DAY);
    meetings.push({
      key: `mtg${meetings.length + 1}`, ownerKey: m.ownerKey, createdByKey: m.createdByKey, title: m.title, agenda: m.agenda, startsAt: m.startsAt, endsAt: m.endsAt,
      roomKey: m.roomKey, location: m.location, participantKeys: m.participantKeys, customerKey: m.customerKey, vehicleKey: m.vehicleKey,
      status, completedAt: status === 'COMPLETED' ? new Date(m.endsAt.getTime() + 10 * 60_000) : null,
      cancelledAt: status === 'CANCELLED' ? new Date(m.startsAt.getTime() - 2 * DAY) : null, cancelReason: status === 'CANCELLED' ? m.cancelReason ?? 'Moved to another day.' : null,
      createdAt: createdAt.getTime() > anchor.getTime() ? new Date(anchor.getTime() - DAY) : createdAt,
    });
  };
  const none = { customerKey: null, vehicleKey: null };
  const money = financeOn();
  const weekly = money ? 'Last week in the workshop, estimates waiting for approval, what customers owe, the week ahead.' : 'Last week in the workshop, jobs waiting for parts, what is ready to invoice, the week ahead.';
  // ── The fortnight before ──
  add({ ownerKey: gmd, createdByKey: admin, title: 'Weekly management meeting', agenda: weekly, startsAt: at(day(-10), 8, 30), endsAt: at(day(-10), 9, 30), roomKey: 'boardroom', location: null, participantKeys: [chairman, admin, advisor, accounts], ...none });
  add({ ownerKey: gmd, createdByKey: gmd, title: 'Fleet review with Bolaji Haulage', agenda: 'Their Hiace and Hilux visits this quarter, the credit account, and December preventive maintenance.', startsAt: at(day(-7), 11, 0), endsAt: at(day(-7), 12, 0), roomKey: 'boardroom', location: null, participantKeys: [chairman, frontdesk], customerKey: keys.fleetCustomer, vehicleKey: null });
  add({ ownerKey: accounts, createdByKey: accounts, title: 'Month-end review with the Owner', agenda: money ? 'Takings, what customers owe by age, credit notes, the QuickBooks export.' : 'Job cards ready to invoice, the QuickBooks numbers entered this month, the parts lists.', startsAt: at(day(-6), 14, 0), endsAt: at(day(-6), 15, 0), roomKey: 'boardroom', location: null, participantKeys: [gmd], ...none });
  add({ ownerKey: gmd, createdByKey: admin, title: 'Supplier meeting: brake parts and filters', agenda: 'Prices for the new year, delivery days, and the faulty pads claim.', startsAt: at(day(-5), 10, 0), endsAt: at(day(-5), 11, 0), roomKey: 'boardroom', location: null, participantKeys: [store], ...none });
  add({ ownerKey: frontdesk, createdByKey: frontdesk, title: 'Vehicle handover: Adaeze Okonkwo', agenda: 'Walk the customer through the service done and the next service due.', startsAt: at(day(-3), 16, 0), endsAt: at(day(-3), 16, 30), roomKey: 'lounge', location: null, participantKeys: [advisor], customerKey: keys.individualCustomer, vehicleKey: keys.individualVehicle, status: 'NO_SHOW' });
  add({ ownerKey: gmd, createdByKey: frontdesk, title: 'Bank relationship manager', agenda: 'POS terminals and the business account.', startsAt: at(day(-2), 12, 0), endsAt: at(day(-2), 12, 45), roomKey: null, location: "Host's office", participantKeys: [], ...none, status: 'CANCELLED', cancelReason: 'The bank asked to move it to next week.' });
  add({ ownerKey: gmd, createdByKey: admin, title: 'Weekly management meeting', agenda: weekly, startsAt: at(day(-5), 8, 30), endsAt: at(day(-5), 8, 45), roomKey: null, location: 'Video call', participantKeys: [chairman], ...none, status: 'CANCELLED', cancelReason: 'Joined to the supplier meeting the same morning.' });
  // ── Today ──
  add({ ownerKey: gmd, createdByKey: admin, title: 'Daily workshop stand-up', agenda: 'Vehicles in, jobs waiting for parts, what is ready for collection.', startsAt: at(today, 8, 15), endsAt: at(today, 8, 45), roomKey: 'boardroom', location: null, participantKeys: [advisor, frontdesk], ...none, bookedDaysBefore: 1 });
  add({ ownerKey: chairman, createdByKey: admin, title: 'Chairman with Bolaji Haulage: fleet contract renewal', agenda: 'The year in figures, response times, and the renewal terms.', startsAt: at(today, 11, 0), endsAt: at(today, 12, 0), roomKey: 'boardroom', location: null, participantKeys: [gmd, accounts], customerKey: keys.fleetCustomer, vehicleKey: null, bookedDaysBefore: 3 });
  add({ ownerKey: frontdesk, createdByKey: frontdesk, title: 'Vehicle handover: Bolaji Haulage Hiace', agenda: money ? 'Hand back the van after the cooling repair; show the old parts and the invoice.' : 'Hand back the van after the cooling repair; show the old parts.', startsAt: at(today, 15, 30), endsAt: at(today, 16, 0), roomKey: 'lounge', location: null, participantKeys: [advisor], customerKey: keys.fleetCustomer, vehicleKey: keys.fleetVehicle, bookedDaysBefore: 1 });
  // ── The days ahead ──
  add({ ownerKey: gmd, createdByKey: admin, title: 'Weekly management meeting', agenda: weekly, startsAt: at(day(2), 8, 30), endsAt: at(day(2), 9, 30), roomKey: 'boardroom', location: null, participantKeys: [chairman, admin, advisor, accounts], ...none });
  add({ ownerKey: gmd, createdByKey: frontdesk, title: 'Bank relationship manager', agenda: 'POS terminals and the business account.', startsAt: at(day(3), 12, 0), endsAt: at(day(3), 12, 45), roomKey: null, location: "Host's office", participantKeys: [accounts], ...none });
  add({ ownerKey: advisor, createdByKey: advisor, title: 'Technicians: new diagnostic scanner training', agenda: 'How to read and save fault codes to the Job Card.', startsAt: at(day(4), 14, 0), endsAt: at(day(4), 16, 0), roomKey: 'boardroom', location: null, participantKeys: [staff('tech.1'), staff('tech.2'), staff('tech.3')], ...none });
  add({ ownerKey: frontdesk, createdByKey: frontdesk, title: 'Service booking: Adaeze Okonkwo', agenda: money ? 'Talk through the brake estimate and book the work.' : 'Talk through the brake work and book it in.', startsAt: at(day(5), 10, 0), endsAt: at(day(5), 10, 30), roomKey: 'lounge', location: null, participantKeys: [], customerKey: keys.individualCustomer, vehicleKey: keys.individualVehicle });
  add({ ownerKey: chairman, createdByKey: admin, title: 'Board meeting: quarterly results', agenda: 'Revenue, profit, the workshop and the parts store, next quarter.', startsAt: at(day(8), 10, 0), endsAt: at(day(8), 13, 0), roomKey: 'boardroom', location: null, participantKeys: [gmd, accounts, admin], ...none, bookedDaysBefore: 20 });
  return { rooms, delegates, meetings };
}
