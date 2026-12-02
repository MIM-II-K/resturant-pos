import type { UserRole } from './types';

export type Permission =
  | 'VIEW_DASHBOARD'
  | 'MANAGE_SETTINGS'
  | 'MANAGE_STAFF'
  | 'MANAGE_TABLES'
  | 'MANAGE_MENU_FULL'
  | 'TOGGLE_MENU_AVAILABILITY'
  | 'CREATE_ORDER'
  | 'UPDATE_KITCHEN_ORDER'
  | 'CANCEL_ORDER'
  | 'ACCESS_BILLING'
  | 'RECORD_PAYMENT'
  | 'ISSUE_REFUND'
  | 'REOPEN_SESSION'
  | 'MANAGE_INVENTORY'
  | 'VIEW_INGREDIENTS'
  | 'RECORD_WASTAGE'
  | 'VIEW_REPORTS'
  | 'VIEW_AUDIT_LOGS';

const OWNER_PERMISSIONS = new Set<Permission>([
  'VIEW_DASHBOARD',
  'MANAGE_SETTINGS',
  'MANAGE_STAFF',
  'MANAGE_TABLES',
  'MANAGE_MENU_FULL',
  'TOGGLE_MENU_AVAILABILITY',
  'CREATE_ORDER',
  'UPDATE_KITCHEN_ORDER',
  'CANCEL_ORDER',
  'ACCESS_BILLING',
  'RECORD_PAYMENT',
  'ISSUE_REFUND',
  'REOPEN_SESSION',
  'MANAGE_INVENTORY',
  'VIEW_INGREDIENTS',
  'RECORD_WASTAGE',
  'VIEW_REPORTS',
  'VIEW_AUDIT_LOGS',
]);

const KITCHEN_PERMISSIONS = new Set<Permission>([
  'TOGGLE_MENU_AVAILABILITY',
  'UPDATE_KITCHEN_ORDER',
  'VIEW_INGREDIENTS',
  'RECORD_WASTAGE',
]);

export function hasPermission(role: UserRole | null | undefined, permission: Permission): boolean {
  if (role === 'OWNER') return OWNER_PERMISSIONS.has(permission);
  if (role === 'KITCHEN_STAFF') return KITCHEN_PERMISSIONS.has(permission);
  return false;
}

export function assertTenantAccess(
  memberRestaurantId: string | null | undefined,
  targetRestaurantId: string,
): void {
  if (!memberRestaurantId || memberRestaurantId !== targetRestaurantId) {
    throw new Error('Forbidden: cross-tenant restaurant access denied');
  }
}

export function assertPermission(role: UserRole | null | undefined, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new Error(`Forbidden: role ${role ?? 'NONE'} lacks permission ${permission}`);
  }
}
