import { z } from 'zod';
import type { UserRole } from './types';

export const RoleIdSchema = z.enum(['OWNER', 'KITCHEN_STAFF']);
export type RoleId = z.infer<typeof RoleIdSchema>;

export const PermissionSchema = z.enum([
  'tables:manage',
  'orders:create',
  'orders:prepare',
  'menu:manage',
  'menu:toggle_86',
  'billing:manage',
  'payments:record',
  'inventory:manage',
  'inventory:wastage',
  'reports:view',
  'settings:manage',
  'staff:manage',
  'kitchen:view',
]);
export type Permission = z.infer<typeof PermissionSchema>;

export const RoleDefinitionSchema = z.object({
  id: RoleIdSchema,
  name: RoleIdSchema,
  displayName: z.string().min(2).max(60),
  description: z.string().max(200),
  permissions: z.array(PermissionSchema).max(30),
  isSystem: z.boolean(),
});
export type RoleDefinition = z.infer<typeof RoleDefinitionSchema>;

export const UserEntitySchema = z.object({
  id: z.string().min(1).max(128),
  email: z.string().email().max(160),
  displayName: z.string().min(1).max(100),
  roleId: RoleIdSchema,
  passwordHash: z.string().min(20).max(512),
  active: z.boolean(),
  authProvider: z.enum(['LOCAL_JWT', 'GOOGLE']),
  defaultRestaurantId: z.string().max(128).optional(),
  createdAtIso: z.string(),
  updatedAtIso: z.string(),
});
export type UserEntity = z.infer<typeof UserEntitySchema>;

export const UserPublicDtoSchema = UserEntitySchema.omit({ passwordHash: true });
export type UserPublicDto = z.infer<typeof UserPublicDtoSchema>;

export const OwnerBootstrapSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(160),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(100),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const UserRegistrationSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(160),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(100),
  roleId: RoleIdSchema,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const UserLoginSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(160),
  password: z.string().min(1, 'Password is required').max(128),
});

export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().trim().min(20, 'Valid refresh token is required').max(4096),
});

export const LogoutRequestSchema = z.object({
  refreshToken: z.string().trim().min(20).max(4096).optional(),
});

export const JwtClaimsSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  role: RoleIdSchema,
  permissions: z.array(PermissionSchema),
  tokenUse: z.literal('access').default('access'),
  jti: z.string().min(1),
  iss: z.string(),
  aud: z.string(),
  iat: z.number().optional(),
  exp: z.number().optional(),
});
export type JwtClaims = z.infer<typeof JwtClaimsSchema>;

export const RefreshJwtClaimsSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  role: RoleIdSchema,
  tokenUse: z.literal('refresh'),
  familyId: z.string().min(1),
  jti: z.string().min(1),
  iss: z.string(),
  aud: z.string(),
  iat: z.number().optional(),
  exp: z.number().optional(),
});
export type RefreshJwtClaims = z.infer<typeof RefreshJwtClaimsSchema>;

export const SYSTEM_ROLES: Record<UserRole, RoleDefinition> = {
  OWNER: {
    id: 'OWNER',
    name: 'OWNER',
    displayName: 'Restaurant Owner',
    description: 'Full operational, menu, billing, inventory, staff, and financial reporting access.',
    permissions: [
      'tables:manage',
      'orders:create',
      'orders:prepare',
      'menu:manage',
      'menu:toggle_86',
      'billing:manage',
      'payments:record',
      'inventory:manage',
      'inventory:wastage',
      'reports:view',
      'settings:manage',
      'staff:manage',
      'kitchen:view',
    ],
    isSystem: true,
  },
  KITCHEN_STAFF: {
    id: 'KITCHEN_STAFF',
    name: 'KITCHEN_STAFF',
    displayName: 'Kitchen Staff (Cook)',
    description: 'Live kitchen order preparation, 86 availability toggle, and authorized wastage.',
    permissions: ['kitchen:view', 'orders:prepare', 'menu:toggle_86', 'inventory:wastage'],
    isSystem: true,
  },
};

export function toUserPublicDto(user: UserEntity): UserPublicDto {
  const { passwordHash: _omitted, ...safeUser } = user;
  void _omitted;
  return safeUser;
}
