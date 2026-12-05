import { test, expect } from '@playwright/test';
import type { Principal } from '../lib/authz/catalogue';
import { ROUTE_RULES, routeAllowed } from '../lib/authz/routes';
import { E2E_PASSWORD, MASTER, PEOPLE, SUPERMANAGER, SWITCHABLE } from './people';
import { expectHealthy, gotoSettled, menuLinks, signIn, watchServerErrors } from './helpers';

/**
 * Every role × EVERY page (lib/authz/routes.ts, the one list the menu, the
 * pages and the guide all read): each page is either open to the role or
 * refused with "You don't have access to this page", exactly as the rules
 * say. Typing the address never gets round it, and the menu only offers
 * pages the role may open.
 *
 * Who sees what (operations-only edition, one workshop):
 *  - Owner / GMD: everything, analytics and the IT control room included.
 *  - Administrator: workshop, customers, vehicles, staff records, broadcasts.
 *  - Front Desk: check-in, Job Cards, customers, vehicles, appointments, customer messages.
 *  - Accounts: Ready to invoice, Parts needed (and the QuickBooks numbers on the Job Card).
 *  - Supervisor, Technician, Security (off by default): their own work.
 *  - The platform account (JusTech): the IT control room and system settings only.
 */

const X = 'e2e-not-a-real-id';
/** A real address for each rule: a made-up id where the page takes one (an allowed page may then say "not found", never "no access"). */
const urlOf = (pattern: string) => pattern.replace(/\[[^\]]+\]/g, X);

const principalFor = (roles: string[], superAdmin = false): Principal => ({ userId: 'x', isSuperAdmin: superAdmin, roleSlugs: roles, branchId: 'b', departmentId: null });

// Each role is independent — spread them over the workers.
test.describe.configure({ mode: 'parallel' });

const ACCOUNTS = [
  ...PEOPLE.filter((p) => p !== SWITCHABLE).map((p) => ({ label: p === SUPERMANAGER ? 'workshop-supervisor + owner' : p.role, email: p.email, password: E2E_PASSWORD, principal: principalFor([p.role, ...(p.extraRoles ?? [])]) })),
  { label: 'platform account', email: MASTER.email, password: MASTER.password, principal: principalFor([], true) },
];

const DENIED_HEADING = "You don't have access to this page";

for (const acct of ACCOUNTS) {
  test(`every page — ${acct.label}`, async ({ page }) => {
    test.setTimeout(300_000);
    const serverErrors = watchServerErrors(page);
    await signIn(page, acct.email, acct.password);

    const pages = ROUTE_RULES.filter((r) => r.pattern !== '/access-denied').map((r) => ({ pattern: r.pattern, url: urlOf(r.pattern), allowed: routeAllowed(acct.principal, r.pattern) }));

    await test.step('the menu offers only pages the role may open, and each opens cleanly', async () => {
      const menu = menuLinks(page);
      await expect(menu.first()).toBeVisible();
      const hrefs = [...new Set(await menu.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href') ?? '')))];
      const problems: string[] = [];
      for (const href of hrefs) {
        const path = href.split(/[?#]/)[0]!;
        if (!routeAllowed(acct.principal, path)) problems.push(`${href}: in the menu, but the rules block it`);
        const res = await gotoSettled(page, href);
        if ((res?.status() ?? 0) >= 500) { problems.push(`${href}: HTTP ${res?.status()}`); continue; }
        if (/\/access-denied/.test(page.url())) problems.push(`${href}: in the menu, but refused when opened`);
        else await expectHealthy(page, href);
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });

    const blocked = pages.filter((p) => !p.allowed);
    await test.step(`a blocked page typed in shows "${DENIED_HEADING}", never the page`, async () => {
      test.skip(blocked.length === 0, 'Nothing is blocked for this role');
      await gotoSettled(page, blocked[0]!.url);
      await expect(page, blocked[0]!.url).toHaveURL(/\/access-denied/);
      await expect(page.getByRole('heading', { level: 1, name: DENIED_HEADING })).toBeVisible();
    });

    await test.step(`all ${pages.length} pages: ${pages.length - blocked.length} open, ${blocked.length} blocked`, async () => {
      // Over HTTP with the same session (fast): a blocked page answers with the
      // way to "access denied" and never the page; an open one never does.
      const problems: string[] = [];
      for (const p of pages) {
        const res = await page.request.get(p.url);
        if (res.status() >= 500) { problems.push(`${p.pattern}: HTTP ${res.status()}`); continue; }
        if (/\/login(\?|$)/.test(new URL(res.url()).pathname + new URL(res.url()).search)) { problems.push(`${p.pattern}: sent to sign in (session lost?)`); continue; }
        const denied = /\/access-denied/.test(res.url()) || (await res.text()).includes('/access-denied');
        if (p.allowed && denied) problems.push(`${p.pattern}: should open, but was refused`);
        if (!p.allowed && !denied) problems.push(`${p.pattern}: should be refused, but opened`);
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });

    expect(serverErrors(), 'document responses ≥ 500').toEqual([]);
  });
}
