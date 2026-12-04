/**
 * The one way people see dates and times, in both portals, emails, WhatsApp
 * texts and PDFs: DD/MM/YYYY and HH:mm (24-hour), always in Lagos time
 * (Africa/Lagos). The servers run in UTC, so every helper names the time zone.
 * Machine formats (ISO strings, YYYY-MM-DD day keys) are not for these.
 */
const TZ = 'Africa/Lagos';

type DateLike = Date | string | number;

const DATE = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const WEEKDAY_LONG = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long' });
const WEEKDAY_SHORT = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' });

function parts(f: Intl.DateTimeFormat, d: DateLike): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(d))) out[p.type] = p.value;
  return out;
}

/** "04/12/2026" in Lagos. */
export function lagosDate(d: DateLike): string {
  const p = parts(DATE, d);
  return `${p.day}/${p.month}/${p.year}`;
}

/** "04/12" in Lagos: for chart axes and other very tight spaces only. */
export function lagosDayMonth(d: DateLike): string {
  const p = parts(DATE, d);
  return `${p.day}/${p.month}`;
}

/** "14:05" in Lagos (24-hour). */
export function lagosTime(d: DateLike): string {
  const p = parts(TIME, d);
  // Some engines write midnight as "24" even with h23; keep it "00".
  return `${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/** "04/12/2026 14:05" in Lagos. */
export function lagosDateTime(d: DateLike): string {
  return `${lagosDate(d)} ${lagosTime(d)}`;
}

/** "Friday" (or "Fri" with short) in Lagos. */
export function lagosWeekday(d: DateLike, style: 'long' | 'short' = 'long'): string {
  return (style === 'short' ? WEEKDAY_SHORT : WEEKDAY_LONG).format(new Date(d));
}

/** "Friday 04/12/2026" (or "Fri 04/12/2026") in Lagos, for a sentence such as "collect by …". */
export function lagosWeekdayDate(d: DateLike, style: 'long' | 'short' = 'long'): string {
  return `${lagosWeekday(d, style)} ${lagosDate(d)}`;
}

/** "04/12/2026" from a "2026-12-04" day key; anything else comes back as it was. */
export function dayKeyDate(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : day;
}
