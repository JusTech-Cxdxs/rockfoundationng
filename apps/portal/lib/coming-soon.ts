/**
 * Modules on the way: shown in the menu as "Coming soon" so nobody mistakes
 * "not yet" for "never". Each has its own page saying what it will do and
 * what it builds on. Nothing here runs yet: no data, no permissions.
 */
import type { IconName } from '../components/ui/Icon';

export type ComingSoonModule = {
  key: 'hr' | 'payroll';
  name: string;
  icon: IconName;
  tagline: string;
  description: string;
  phases: { name: string; items: string[] }[];
  /** What it will build on, already in EJO. */
  buildsOn: { label: string; href: string }[];
};

export const COMING_SOON: ComingSoonModule[] = [
  {
    key: 'hr',
    name: 'HR & People',
    icon: 'users',
    tagline: 'Every staff member, from the gate to the payslip.',
    description: 'One record per person: who they are, where they work, when they arrive and leave, and how they perform. It feeds Payroll directly, so nothing is typed twice.',
    phases: [
      { name: 'Staff records', items: [
        'Full staff file: personal details, next of kin, CV, education, certificates and documents',
        'Date joined, contract type (permanent, contract, intern, casual), probation and contract-end reminders',
        'Job title, line manager and department, from the structure you already keep',
        'Self-service on My profile: view your own record and ask for corrections',
      ] },
      { name: 'Clock in, clock out and attendance', items: [
        'Clock in and out at the workshop (QR code at the gate or on a phone)',
        'Working-day rules, e.g. start 8:00, 8 working hours, grace to 8:30; lateness counted automatically',
        'Leaving during working hours needs the Owner’s or supervisor’s approval; overtime approved and counted separately',
        'Daily, weekly and monthly attendance per person and department',
      ] },
      { name: 'Staff ID cards', items: [
        'ID card from the staff record, with photo, staff number and a QR code',
        'A virtual ID card on each person’s own profile',
      ] },
      { name: 'Leave and performance', items: [
        'Leave types, balances and approvals; who is away, at a glance',
        'Performance reviews that start from each person’s work in EJO (jobs finished, comebacks, ratings)',
      ] },
    ],
    buildsOn: [{ label: 'Staff', href: '/users' }, { label: 'Departments', href: '/structure' }, { label: 'Gate', href: '/security' }],
  },
  {
    key: 'payroll',
    name: 'Payroll',
    icon: 'money',
    tagline: 'Pay worked out from attendance, accurate to the hour.',
    description: 'Salaries computed from HR attendance with Nigerian statutory deductions, approvals, payslips and bank-ready payment files, posted to QuickBooks.',
    phases: [
      { name: 'Calculation', items: [
        'Daily rate from the working-day rules; hours worked from clock-in and clock-out',
        'Lateness and unapproved absence deducted; approved leave paid',
        'Overtime at your own rates; allowances, bonuses and one-off adjustments',
      ] },
      { name: 'Statutory deductions', items: [
        'PAYE income tax, pension (employee and employer contributions) and NHF',
        'Salary advances and staff loans, repaid automatically',
      ] },
      { name: 'Payment and records', items: [
        'Payroll runs with review and approval: prepared, checked, approved by the Owner',
        'Payslips on each person’s profile and by email',
        'Bank payment schedule, and the payroll journal in the QuickBooks export',
      ] },
    ],
    buildsOn: [{ label: 'HR & People (coming soon)', href: '/coming-soon/hr' }, { label: 'QuickBooks export', href: '/money/quickbooks' }],
  },
];

export const comingSoonModule = (key: string): ComingSoonModule | undefined => COMING_SOON.find((m) => m.key === key);
