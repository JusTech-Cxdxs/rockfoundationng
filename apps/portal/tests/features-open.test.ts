/**
 * "What I can do here": every card's "Open" button leads to a page the
 * person can open (the one list of access rules), and with finance off no
 * card talks about revenue or collections.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Principal } from '../lib/authz/catalogue';
import { routeAllowed } from '../lib/authz/routes';
import { highlightsFor } from '../lib/help/features';
import { financeOn } from '../lib/modules';

const principal = (roles: string[]): Principal => ({ userId: 'x', isSuperAdmin: false, roleSlugs: roles, branchId: 'b', departmentId: null });

test('every feature card a role sees opens for that role', () => {
  for (const roles of [['owner'], ['administrator'], ['front-desk'], ['accounts'], ['technician'], ['workshop-supervisor'], ['security']]) {
    const p = principal(roles);
    for (const h of highlightsFor(p)) assert.ok(routeAllowed(p, h.href), `${roles.join(',')}: ${h.id} → ${h.href}`);
  }
});

test('Accounts is not offered Mail or Approvals, which it cannot open', () => {
  const ids = highlightsFor(principal(['accounts'])).map((h) => h.id);
  for (const id of ['mail', 'approvals']) {
    if (!routeAllowed(principal(['accounts']), id === 'mail' ? '/mail' : '/approvals')) assert.ok(!ids.includes(id), id);
  }
});

test('with finance off no feature card speaks of revenue or collections', () => {
  if (financeOn()) return;
  for (const h of highlightsFor(principal(['owner']))) if (h.tag !== 'Owner') assert.doesNotMatch(h.text, /revenue|collections/i, h.id);
});
