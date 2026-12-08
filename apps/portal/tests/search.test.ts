/**
 * The header search's query planner: every reference prefix is searchable
 * on its own, by full number and by its running number; names, plates and
 * phones go to the right fields; and nothing is skipped because a query has
 * no digits ("VX", "JC", "PRS").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REFERENCE_PATTERN, REFERENCE_PREFIXES, REFERENCE_TYPES, groupRank, matchRanges, numberFilters, planSearch, referenceUrl } from '../lib/search-plan';

const ROOT = join(__dirname, '..', '..');

test('"VX" is a prefix: the newest vehicle exits, plus names', () => {
  const p = planSearch('VX');
  assert.equal(p.kind, 'prefix');
  assert.deepEqual(p.prefixes, ['VX']);
  assert.equal(p.textScope, 'all');
  assert.deepEqual(numberFilters(p, 'VX'), [{ startsWith: 'VX-' }]);
  assert.deepEqual(numberFilters(p, 'JC'), [], 'other tables are not asked by number');
  assert.equal(p.take, 5);
});

test('"vx-2026" is that year’s vehicle exits, in any case', () => {
  const p = planSearch('vx-2026');
  assert.equal(p.kind, 'reference');
  assert.deepEqual(p.prefixes, ['VX']);
  assert.deepEqual(numberFilters(p, 'VX'), [{ startsWith: 'VX-2026' }, { startsWith: 'VX-', endsWith: '-002026' }]);
  assert.deepEqual(numberFilters(planSearch('VX 2026'), 'VX'), numberFilters(p, 'VX'));
});

test('"I" (one letter) reaches every I-prefixed type, with fewer results', () => {
  const p = planSearch('I');
  assert.equal(p.kind, 'prefix');
  assert.deepEqual([...p.prefixes].sort(), ['IMP', 'INV']);
  assert.equal(p.short, true);
  assert.equal(p.take, 3);
  for (const x of ['IMP', 'INV'] as const) assert.deepEqual(numberFilters(p, x), [{ startsWith: `${x}-` }]);
  assert.deepEqual(numberFilters(p, 'JC'), []);
});

test('"JC-2026-000003" is exactly that Job Card, typed any way', () => {
  for (const q of ['JC-2026-000003', 'jc-2026-000003', 'JC2026000003', 'jc 2026 000003', ' JC-2026-000003 ']) {
    const p = planSearch(q);
    assert.equal(p.kind, 'reference', q);
    assert.deepEqual(p.prefixes, ['JC'], q);
    assert.equal(p.textScope, 'none', `${q}: a complete number needs no name search`);
    assert.deepEqual(numberFilters(p, 'JC'), [{ equals: 'JC-2026-000003' }], q);
    assert.deepEqual(numberFilters(p, 'INV'), [], q);
  }
});

test('a number being typed still finds it: "INV-2026-0000", "JC-2026-12"', () => {
  assert.deepEqual(numberFilters(planSearch('INV-2026-0000'), 'INV'), [{ startsWith: 'INV-2026-0000' }, { equals: 'INV-2026-000000' }]);
  assert.deepEqual(numberFilters(planSearch('JC-2026-12'), 'JC'), [{ startsWith: 'JC-2026-12' }, { equals: 'JC-2026-000012' }]);
  assert.deepEqual(numberFilters(planSearch('VX-20'), 'VX'), [{ startsWith: 'VX-20' }, { startsWith: 'VX-', endsWith: '-000020' }]);
});

test('"000003" searches the running number of every type', () => {
  const p = planSearch('000003');
  assert.equal(p.kind, 'number');
  assert.deepEqual(p.prefixes, REFERENCE_PREFIXES);
  assert.equal(p.textScope, 'codes');
  for (const x of REFERENCE_PREFIXES) assert.deepEqual(numberFilters(p, x), [{ startsWith: `${x}-`, endsWith: '-000003' }]);
  assert.deepEqual(numberFilters(planSearch('12'), 'GRN'), [{ startsWith: 'GRN-', endsWith: '-000012' }]);
  assert.deepEqual(numberFilters(planSearch('2026-000003'), 'INV'), [{ equals: 'INV-2026-000003' }]);
});

test('"KJA-219" is a plate, not a reference: names and codes, no number columns', () => {
  const p = planSearch('KJA-219');
  assert.equal(p.kind, 'text');
  assert.equal(p.textScope, 'all');
  assert.equal(p.compact, 'KJA219');
  assert.deepEqual(p.codeForms, ['KJA-219', 'KJA219']);
  assert.deepEqual(planSearch('kja219gx').codeForms, ['kja219gx', 'KJA-219GX', 'KJA 219 GX', 'KJA-219-GX'], 'typed without the dash or spaces still finds KJA-219GX or KJA 219 GX');
  for (const x of REFERENCE_PREFIXES) assert.deepEqual(numberFilters(p, x), []);
});

test('"Ada" is a name', () => {
  const p = planSearch('Ada');
  assert.equal(p.kind, 'text');
  assert.deepEqual(p.prefixes, []);
  assert.deepEqual(p.phones, []);
  assert.equal(p.take, 5);
});

test('"08031234567" is a phone (both local and international forms) and asks no name fields', () => {
  const p = planSearch('08031234567');
  assert.equal(p.kind, 'number');
  assert.equal(p.textScope, 'codes');
  assert.ok(p.phones.includes('08031234567'));
  assert.ok(p.phones.includes('8031234567'), '+234 803… matches too');
  for (const x of REFERENCE_PREFIXES) assert.deepEqual(numberFilters(p, x), [], 'too long to be a running number');
  assert.ok(planSearch('+2348031234567').phones.includes('08031234567'));
});

test('"PRS" is a prefix; "r" reaches RF and RCT', () => {
  const prs = planSearch('PRS');
  assert.equal(prs.kind, 'prefix');
  assert.deepEqual(prs.prefixes, ['PRS']);
  assert.deepEqual(planSearch('r').prefixes, ['RF', 'RCT']);
  assert.deepEqual(planSearch('jc-').prefixes, ['JC']);
});

test('"inv 12" is invoice number …-000012 of any year', () => {
  const p = planSearch('inv 12');
  assert.equal(p.kind, 'reference');
  assert.deepEqual(p.prefixes, ['INV']);
  assert.deepEqual(numberFilters(p, 'INV'), [{ startsWith: 'INV-', endsWith: '-000012' }]);
  assert.deepEqual(numberFilters(p, 'IMP'), []);
});

test('empty and hostile input', () => {
  assert.equal(planSearch('').kind, 'empty');
  assert.equal(planSearch('   ').kind, 'empty');
  assert.equal(planSearch('a'.repeat(300)).q.length, 60);
  assert.equal(planSearch(`'%_\\`).kind, 'text');
});

test('the groups the query points at come first', () => {
  const p = planSearch('VX');
  assert.ok(groupRank(p, 'Vehicle exits') < groupRank(p, 'Pages'));
  assert.equal(groupRank(planSearch('Ada'), 'Vehicle exits'), groupRank(planSearch('Ada'), 'Pages'));
});

test('one list of prefixes: the pattern, the URLs and every generator agree', () => {
  assert.equal(new Set(REFERENCE_PREFIXES).size, REFERENCE_PREFIXES.length);
  for (const x of REFERENCE_PREFIXES) assert.ok(`${x}-2026-000001`.match(new RegExp(`^${REFERENCE_PATTERN.source}$`)), x);
  // Every prefix a generator writes (`XX-${year}-` or nextNumber('XX')) is in the list.
  const src = readdirSync(join(ROOT, 'lib', 'actions')).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(ROOT, 'lib', 'actions', f), 'utf8')).join('\n');
  const generated = new Set([...src.matchAll(/`([A-Z]{2,3})-\$\{(?:year|lagosYear\(\))\}-`/g)].map((m) => m[1]!));
  for (const m of src.matchAll(/nextNumber\('([A-Z]{2,3})'\)/g)) generated.add(m[1]!);
  assert.ok(generated.size >= 8, `found ${generated.size} generators`);
  for (const g of generated) assert.ok((REFERENCE_PREFIXES as string[]).includes(g), `${g} is generated but not searchable`);
});

test('every record link points at a real page', () => {
  const app = join(ROOT, 'app', '(app)');
  for (const t of REFERENCE_TYPES) {
    if (t.prefix === 'RF' || t.prefix === 'INV' || t.prefix === 'RCT' || t.prefix === 'CN') continue; // opens on its Job Card
    const dir = join(app, referenceUrl(t.prefix, '[id]'));
    assert.ok(statSync(join(dir, 'page.tsx')).isFile(), `${t.prefix} → ${dir}`);
  }
});

test('highlighting finds the query however it was typed', () => {
  assert.deepEqual(matchRanges('VX-2026-000012', 'vx'), [[0, 2]]);
  assert.deepEqual(matchRanges('VX-2026-000012', 'vx2026'), [[0, 7]]);
  assert.deepEqual(matchRanges('JC-2026-000003', 'jc 3'), [[0, 2], [8, 14]]);
  assert.deepEqual(matchRanges('Ada Customer', 'cust'), [[4, 8]]);
  assert.deepEqual(matchRanges('Ada Customer', 'zzz'), []);
});

test('the search hint offers only the references of areas that are on (no invoices, receipts or QuickBooks exports without money)', async () => {
  const { searchablePrefixes } = await import('../lib/search-plan');
  const off = searchablePrefixes(() => false);
  for (const x of ['INV', 'RCT', 'CN', 'RF', 'QBX', 'GRN', 'PRS', 'CS', 'SC', 'CLM']) assert.ok(!(off as string[]).includes(x), x);
  for (const x of ['JC', 'VX', 'BC', 'SUP', 'IMP', 'EXP', 'MTG']) assert.ok((off as string[]).includes(x), x);
  assert.deepEqual(searchablePrefixes(() => true), REFERENCE_PREFIXES);
});

test('a plate or phone typed without spaces still finds the one kept with spaces', () => {
  const plate = planSearch('LND455TE');
  assert.ok(plate.codeForms.includes('LND 455 TE'), plate.codeForms.join(' | '));
  assert.ok(plate.codeForms.includes('LND-455-TE'));
  assert.ok(planSearch('ota150ne').codeForms.includes('OTA 150 NE'));
  const phone = planSearch('08000000203');
  assert.ok(phone.phones.includes('0800 000 0203'), phone.phones.join(' | '));
  assert.ok(phone.phones.includes('+234 800 000 0203'));
  assert.ok(planSearch('2348000000203').phones.includes('0800 000 0203'));
  // Names are untouched.
  assert.deepEqual(planSearch('Emeka').codeForms, ['Emeka']);
});

test('technicians see no customer phone in search, the same rule as the Job Card', () => {
  const src = readFileSync(join(process.cwd(), 'lib', 'actions', 'search.ts'), 'utf8');
  assert.match(src, /const hideContact = await hidesCustomerContact\(\);/);
  assert.match(src, /phones: customerPhones\(\['customer\.phone'\]\)/, 'a phone typed finds no Job Card through its customer');
  assert.match(src, /phones: customerPhones\(\['phone', 'altPhone'\]\)/, 'nor the customer');
  assert.match(src, /sub: dot\(hideContact \? null : r\.phone, `On \$\{job\.jobNumber\}`\)/);
});
