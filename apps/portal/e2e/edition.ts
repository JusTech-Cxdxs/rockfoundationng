import { EDITION } from '../../../packages/utils/src/edition';

/**
 * What the browser tests need to know about the edition, read by the specs.
 *
 * The demo people and records (lib/demo, docs/DEMO.md) live in their own
 * organisation, rock-foundation-demo, made only when the platform owner asks
 * (DEMO_STAFF_PASSWORD, `npm run demo:reset`). The demo specs need it loaded
 * first, so they only run with E2E_DEMO=1.
 */
export const DEMO_ENABLED = process.env.E2E_DEMO === '1';
export const DEMO_OFF = 'The demo organisation (rock-foundation-demo) is loaded only on request: run npm run demo:reset and set E2E_DEMO=1';

/** The edition's switches (packages/utils/src/edition.ts): specs about money or the parts store skip themselves when it is off. */
export const FINANCE_ON = EDITION.money;
export const STORE_ON = EDITION.inventory;
/** Several branches on screen (off: one workshop, every record in it, no branch field anywhere). */
export const MULTI_BRANCH = EDITION.multiBranch;
export const FINANCE_OFF = 'Money is switched off in this edition (operations only: finance is kept in QuickBooks)';
export const STORE_OFF = 'The parts store is switched off in this edition (operations only: stock is kept in QuickBooks)';
