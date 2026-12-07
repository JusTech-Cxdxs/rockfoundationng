/**
 * Wherever a person is picked, a few letters of the name filter the staff
 * list (phone and desktop): every person picker is a <select data-search="person">,
 * which the app-wide search (components/SelectSearch.tsx) always opens, however
 * short the list, asking for the name. Names are never typed freehand.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd());
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('a person picker always opens the name search, whatever its length', () => {
  const src = read('components/SelectSearch.tsx');
  assert.match(src, /const isPersonPicker = \(el: HTMLSelectElement\) => el\.dataset\.search === 'person';/);
  assert.match(src, /el\.options\.length >= \(isPersonPicker\(el\) \? 2 : MIN\)/);
  assert.match(src, /isPersonPicker\(target\) \? 'Type a few letters of the name…' : 'Type to search…'/);
  assert.match(read('app/(app)/layout.tsx'), /<SelectSearch \/>/, 'mounted for every signed-in page');
});

test('every staff picker is marked as a person picker', () => {
  const pickers: [string, string][] = [
    ['components/JobFlowPanel.tsx', 'id={`people-${name}`}'],
    ['components/CustomerVehiclePicker.tsx', 'supervisors.map('],
    ['components/AppointmentForm.tsx', 'owners.map('],
    ['components/reminders/ReminderForm.tsx', 'forChoices.map('],
    ['app/(app)/crm/support/[id]/page.tsx', 't.colleagues.map('],
    ['app/(app)/schedule/aides/page.tsx', 'officials.map('],
    ['app/(app)/schedule/calendar/page.tsx', 'access.owners.map('],
    ['app/(app)/workshop/job-cards/[id]/page.tsx', '{eligibleSupervisors.supervisors.map('],
    ['app/(app)/workshop/job-cards/[id]/page.tsx', 'eligibleSupervisors.supervisors.filter('],
    ['app/(app)/workshop/job-cards/[id]/page.tsx', '{technicians.map('],
  ];
  for (const [file, marker] of pickers) {
    const src = read(file);
    const at = src.indexOf(marker);
    assert.ok(at >= 0, `${marker} in ${file}`);
    const tag = src.slice(src.lastIndexOf('<select', at), at);
    assert.match(tag.slice(0, tag.indexOf('>') + 1) || tag, /data-search="person"/, `${file}: ${marker} is a name search`);
  }
});

test('no <select> that lists staff is left as a plain list', () => {
  // A select whose options come from a staff/people list must be a person picker.
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(join(root, dir))) {
      const p = join(dir, f);
      if (statSync(join(root, p)).isDirectory()) walk(p);
      else if (p.endsWith('.tsx')) files.push(p);
    }
  };
  walk('app'); walk('components');
  const offenders: string[] = [];
  for (const p of files) {
    const src = read(p);
    for (const m of src.matchAll(/<select\s[^>]*>([\s\S]*?)<\/select>/g)) {
      const body = m[1] ?? '';
      if (/\b(staff|technicians|supervisors|consultants|assignees|people|collectors|owners|officials|colleagues|forChoices)\.map\(/.test(body) && !/data-search="person"/.test(m[0].slice(0, 200))) offenders.push(p);
    }
  }
  assert.deepEqual(offenders, []);
});

test('opening the name search never moves the page, so the list does not shut itself at once', () => {
  const src = read('components/SelectSearch.tsx');
  assert.doesNotMatch(src, /scrollIntoView/, 'the highlighted name is kept in view by scrolling the list only');
  assert.doesNotMatch(src, /\bautoFocus\b/);
  assert.match(src, /search\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(src, /e\.type === 'scroll' && Date\.now\(\) - openedAt\.current < 400/);
});
