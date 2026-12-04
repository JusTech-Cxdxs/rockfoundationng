/**
 * Employee IDs — short, memorable, and they say where the person belongs.
 *
 * Format:  ORG-BRANCH-NNNN   e.g.  DPA-VI-0007
 *   ORG     the organisation's initials (2–3 letters: "Rock Foundation Automobile" → RFA)
 *   BRANCH  the branch's code (its own short code when set, otherwise
 *           letters from its name: "Ota Workshop" → OTA, "Ikeja Branch" → IKE)
 *   NNNN    a running number within that branch prefix, never reused
 *
 * Common practice for staff numbers: a fixed company/location prefix plus a
 * sequential, zero-padded number; no personal data (no birth dates, no
 * initials of the person) so the ID never has to change and reveals nothing.
 * Issued by the server only — nobody types or chooses one.
 */
const FILLER = new Set(['branch', 'the', 'of', 'and', 'office', 'workshop', 'ltd', 'limited', 'plc', 'nigeria', 'group', 'hq', 'head']);

function lettersOf(v: string): string {
  return v.normalize('NFKD').replace(/[^A-Za-z0-9 ]/g, ' ').trim();
}

/** "Rock Foundation Automobile" → "RFA"; one-word names give their first three letters. */
export function organisationCode(name: string): string {
  const words = lettersOf(name).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'EJO';
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w.charAt(0)).join('').toUpperCase();
}

/** The branch part: its own code when set ("KWL-WS" → "KWLWS" → first 4), otherwise from its name. */
export function branchCode(name: string, code?: string | null): string {
  const own = (code ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (own.length >= 2) return own.slice(0, 4);
  const words = lettersOf(name).split(/\s+/).filter(Boolean);
  const meaningful = words.filter((w) => !FILLER.has(w.toLowerCase()));
  const pick = meaningful.length ? meaningful : words;
  if (pick.length === 0) return 'BR';
  if (pick.length === 1) return pick[0]!.slice(0, 3).toUpperCase().padEnd(3, 'X');
  return pick.slice(0, 3).map((w) => w.charAt(0)).join('').toUpperCase();
}

export function employeeIdPrefix(organisationName: string, branchName: string, branchOwnCode?: string | null): string {
  return `${organisationCode(organisationName)}-${branchCode(branchName, branchOwnCode)}`;
}

export function formatEmployeeId(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, '0')}`;
}

/** The running number at the end of an ID with this prefix (null when it is not one of ours). */
export function sequenceOf(prefix: string, employeeId: string): number | null {
  if (!employeeId.startsWith(`${prefix}-`)) return null;
  const rest = employeeId.slice(prefix.length + 1);
  return /^\d{1,9}$/.test(rest) ? Number(rest) : null;
}

/**
 * The prefix of every branch of one organisation, branches given oldest
 * first. Codes that would repeat get a digit (KN-ISO, KN-ISO2, KN-ISO3), so a
 * branch's prefix depends only on the branches created before it — adding a
 * branch never changes the prefix of an existing one.
 */
export function uniqueBranchPrefixes(organisationName: string, branchesOldestFirst: { id: string; name: string; code?: string | null }[]): Map<string, string> {
  const org = organisationCode(organisationName);
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const b of branchesOldestFirst) {
    const base = branchCode(b.name, b.code);
    let code = base;
    for (let n = 2; used.has(code); n += 1) code = `${base}${n}`;
    used.add(code);
    out.set(b.id, `${org}-${code}`);
  }
  return out;
}

/**
 * A person with no branch (a headquarters role such as the Owner or the
 * Administrator) gets the organisation's own running number: ORG-NNNN, e.g.
 * RFA-0001. It never looks like a branch ID (those have three parts).
 */
export function organisationEmployeeIdPrefix(organisationName: string): string {
  return organisationCode(organisationName);
}

/**
 * The next ID after the highest one already issued with this prefix (IDs
 * that are not ours, or that were typed by hand in another shape, are
 * ignored). The same "latest + 1" rule as Job Card numbers; the unique
 * column and a retry settle two people asking at the same moment.
 */
export function nextEmployeeIdAfter(prefix: string, existing: readonly (string | null | undefined)[]): string {
  let top = 0;
  for (const id of existing) {
    const n = id ? sequenceOf(prefix, id) : null;
    if (n !== null && n > top) top = n;
  }
  return formatEmployeeId(prefix, top + 1);
}

export const EMPLOYEE_ID_MIN = 2;
export const EMPLOYEE_ID_MAX = 40;

/**
 * An employee ID typed by the Owner or an Administrator: trimmed, in capitals,
 * letters and digits with - _ / . between them (the same shape the staff
 * import accepts), 2 to 40 characters. Every staff member keeps one, so an
 * empty value is refused rather than clearing it.
 */
export function cleanEmployeeId(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!value) return { ok: false, message: 'Enter the employee ID. Every staff member keeps one.' };
  if (value.length < EMPLOYEE_ID_MIN || value.length > EMPLOYEE_ID_MAX) return { ok: false, message: `An employee ID is ${EMPLOYEE_ID_MIN} to ${EMPLOYEE_ID_MAX} characters.` };
  if (!/^[A-Z0-9](?:[A-Z0-9\-_/.]*[A-Z0-9])?$/.test(value)) return { ok: false, message: `“${value.slice(0, EMPLOYEE_ID_MAX)}” is not an employee ID: use letters and digits, with - _ / or . between them (no spaces).` };
  return { ok: true, value };
}
