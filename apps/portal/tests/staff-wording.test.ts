/**
 * Staff screens in the operations-only edition carry no money or branch
 * wording, and every downloadable PDF prints the business name whole. The
 * old wording stays in the code behind EDITION.money / inventory / multiBranch.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDITION } from '@ejo/utils/edition';
import { JOBS } from '../lib/job-runs';
import { RULES } from '../lib/integrity/core';
import { renderVehicleCheckedOutStaffEmail } from '../lib/email-templates/vehicle-checked-out-staff';

const read = (f: string) => readFileSync(join(__dirname, '..', '..', f), 'utf8');

test('scheduled jobs: no pricing digest, refunds or totals while money and the store are off', () => {
  if (EDITION.money || EDITION.inventory) return;
  const text = JOBS.map((j) => `${j.name} ${j.when} ${j.does}`).join('\n');
  assert.doesNotMatch(text, /pricing|refund|money out of hours|totals/i);
  assert.equal(JOBS.find((j) => j.key === 'pricing-alerts')?.name, 'Morning run');
});

test('integrity, approvals, staff, structure and data exchange keep money words behind the switch', () => {
  if (!EDITION.money) assert.doesNotMatch(RULES.activity_spike.why, /refund/i);
  assert.match(read('app/(app)/approvals/page.tsx'), /EDITION\.money \? 'Estimates, discounts/);
  assert.match(read('app/(app)/users/[id]/page.tsx'), /\$\{EDITION\.money \? 'payments, ' : ''\}/);
  assert.match(read('app/(app)/structure/page.tsx'), /EDITION\.money \? ', hotlines and bank account are'/);
  assert.match(read('app/(app)/data-exchange/page.tsx'), /moduleIsOn\('money'\) \? ' — and Finance has confirmed the totals/);
});

test('the checked-out email says the workshop when there is one workshop', () => {
  if (EDITION.multiBranch) return;
  const html = renderVehicleCheckedOutStaffEmail({ jobNumber: 'JC-1', customerName: 'Demo Customer' } as never);
  assert.match(html, /has left the workshop/);
  assert.doesNotMatch(html, /left the branch/);
});

test('a job ready for collection, closed or gone offers no "Start or skip the inspection"', () => {
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /const inspectionTooLate = jobFinished \|\| jobCard\.status === 'READY_FOR_COLLECTION' \|\| jobCard\.status === 'CLOSED';/);
  assert.match(page, /\(inspection \|\| !inspectionTooLate\)/);
});

test('every PDF letterhead prints the business name in one piece', () => {
  for (const f of ['estimate', 'inspection', 'invoice', 'receipt']) {
    const s = read(`lib/pdf/${f}-pdf.tsx`);
    assert.doesNotMatch(s, /nameWords|wordmarkTop|wordmarkBottom/, f);
    assert.match(s, /<Text style=\{styles\.wordmark\}>\{wordmark\}<\/Text>/, f);
  }
});

test('PDF letterheads say the workshop, not branch or HQ, with one workshop', () => {
  for (const f of ['estimate', 'inspection', 'invoice', 'receipt']) {
    const s = read(`lib/pdf/${f}-pdf.tsx`);
    assert.doesNotMatch(s, /<Text style=\{styles\.eyebrow\}>(BRANCH|EXECUTING FACILITY \/ BRANCH|LEGAL OPERATIONAL LEDGER \/ CORPORATE HQ)<\/Text>/, f);
    assert.doesNotMatch(s, />Facility Hotlines:/, f);
  }
});
