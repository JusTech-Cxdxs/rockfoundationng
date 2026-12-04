import type { PlatformModuleDescriptor } from '@ejo/types';
import { EDITION } from '@ejo/utils/edition';

/**
 * Module registry and the module switches: the in-code mirror of the
 * PlatformModule / OrganisationModule tables. The sidebar, route guards,
 * search, Enyo and the customer portal read it, so switching a module off
 * (status DISABLED) takes it off every one of them; no routing or sidebar
 * code changes. This edition is operations only: Money (estimates,
 * invoices, payments, refunds, credit notes, statements, the QuickBooks
 * export, business analytics) and the parts store are DISABLED, because the
 * client keeps finance and stock in QuickBooks Desktop. Later upgrades (payroll and HR, vehicle sales, more branches)
 * arrive as new modules here.
 */
export const platformModules: PlatformModuleDescriptor[] = [
  { key: 'dashboard', name: 'Dashboard', status: 'LIVE', href: '/dashboard', icon: 'layout-dashboard' },
  { key: 'workshop', name: 'Workshop', status: 'LIVE', href: '/workshop', icon: 'wrench' },
  { key: 'crm', name: 'Customers', status: 'LIVE', href: '/crm', icon: 'users' },
  // Operations-only edition: the parts store and money live in QuickBooks Desktop (docs/QUICKBOOKS_IMPORT.md).
  // Switched in packages/utils/src/edition.ts (both apps read it); nothing was deleted.
  { key: 'inventory', name: 'Parts store', status: EDITION.inventory ? 'LIVE' : 'DISABLED', href: '/inventory', icon: 'boxes' },
  { key: 'money', name: 'Money', status: EDITION.money ? 'LIVE' : 'DISABLED', href: '/money/statements', icon: 'money' },
  { key: 'security', name: 'Gate', status: 'LIVE', href: '/security', icon: 'shield' },
  { key: 'analytics', name: EDITION.money ? 'Business Analytics' : 'Analytics', status: 'LIVE', href: '/analytics', icon: 'bar-chart' },
  { key: 'notifications', name: 'Notifications', status: 'LIVE', href: '/notifications', icon: 'bell' },
  { key: 'scheduling', name: 'Scheduling', status: 'LIVE', href: '/schedule', icon: 'calendar' },
  { key: 'organisation', name: 'Business details', status: 'LIVE', href: '/organisation', icon: 'building' },
  { key: 'structure', name: 'Departments', status: 'LIVE', href: '/structure', icon: 'sitemap' },
  { key: 'users', name: 'Staff', status: 'LIVE', href: '/users', icon: 'user' },
  { key: 'roles', name: 'Roles', status: 'LIVE', href: '/roles', icon: 'shield' },
  { key: 'permissions', name: 'Permissions', status: 'LIVE', href: '/permissions', icon: 'key' },
  { key: 'audit-logs', name: 'Audit Logs', status: 'LIVE', href: '/audit-logs', icon: 'history' },
  { key: 'recycle-bin', name: 'Recycle bin', status: 'LIVE', href: '/recycle-bin', icon: 'trash' },
  { key: 'settings', name: 'Settings', status: 'LIVE', href: '/settings', icon: 'settings' },
];

/** Whether finance (estimates, invoices, payments, amounts) is part of this edition. */
export function financeOn(): boolean {
  return moduleIsOn('money');
}

/** Whether a module is switched on: a DISABLED module stays in code but is off the menu, the dashboard, search, Enyo and the customer portal. */
export function moduleIsOn(key: string): boolean {
  return platformModules.find((m) => m.key === key)?.status !== 'DISABLED';
}
