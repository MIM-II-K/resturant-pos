import crypto from 'node:crypto';
import {
  SYSTEM_ROLES,
  toUserPublicDto,
  type RoleDefinition,
  type RoleId,
  type UserEntity,
  type UserPublicDto,
} from '../../domain/auth.ts';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password.ts';

export class AuthStoreError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface RefreshTokenRecord {
  jti: string;
  familyId: string;
  userId: string;
  used: boolean;
  revoked: boolean;
  expiresAtMs: number;
}

export class UserAuthStore {
  private readonly roles = new Map<RoleId, RoleDefinition>();
  private readonly usersById = new Map<string, UserEntity>();
  private readonly userIdByEmail = new Map<string, string>();
  private readonly refreshTokensByJti = new Map<string, RefreshTokenRecord>();

  constructor() {
    this.roles.set('OWNER', SYSTEM_ROLES.OWNER);
    this.roles.set('KITCHEN_STAFF', SYSTEM_ROLES.KITCHEN_STAFF);
  }

  public listRoles(): RoleDefinition[] {
    return Array.from(this.roles.values());
  }

  public getRole(roleId: RoleId): RoleDefinition {
    const role = this.roles.get(roleId);
    if (!role) throw new AuthStoreError(`Unknown role: ${roleId}`, 400);
    return role;
  }

  public hasClaimedOwner(): boolean {
    for (const user of this.usersById.values()) {
      if (user.roleId === 'OWNER' && user.active) return true;
    }
    return false;
  }

  public getUserCount(): number {
    return this.usersById.size;
  }

  public getUserById(userId: string): UserPublicDto | null {
    const user = this.usersById.get(userId);
    return user ? toUserPublicDto(user) : null;
  }

  public registerRefreshToken(params: {
    jti: string;
    familyId: string;
    userId: string;
    expiresInSeconds: number;
  }): void {
    this.refreshTokensByJti.set(params.jti, {
      jti: params.jti,
      familyId: params.familyId,
      userId: params.userId,
      used: false,
      revoked: false,
      expiresAtMs: Date.now() + params.expiresInSeconds * 1000,
    });
  }

  public revokeRefreshFamily(familyId: string): void {
    for (const rec of this.refreshTokensByJti.values()) {
      if (rec.familyId === familyId) {
        rec.revoked = true;
      }
    }
  }

  public consumeRefreshToken(params: {
    jti: string;
    familyId: string;
    userId: string;
  }): { user: UserPublicDto; role: RoleDefinition } {
    const rec = this.refreshTokensByJti.get(params.jti);
    if (!rec || rec.familyId !== params.familyId || rec.userId !== params.userId) {
      throw new AuthStoreError('Invalid or unknown refresh token.', 401);
    }

    if (rec.used) {
      // Replay attack detected: revoke the entire token family immediately.
      this.revokeRefreshFamily(rec.familyId);
      throw new AuthStoreError('Refresh token reuse detected. Session revoked.', 401);
    }

    if (rec.revoked || rec.expiresAtMs <= Date.now()) {
      throw new AuthStoreError('Refresh token expired or revoked.', 401);
    }

    const user = this.usersById.get(rec.userId);
    if (!user || !user.active) {
      this.revokeRefreshFamily(rec.familyId);
      throw new AuthStoreError('Account is inactive or missing.', 401);
    }

    rec.used = true;
    return {
      user: toUserPublicDto(user),
      role: this.getRole(user.roleId),
    };
  }

  public async bootstrapOwner(params: {
    email: string;
    displayName: string;
    password: string;
  }): Promise<{ user: UserPublicDto; role: RoleDefinition }> {
    if (this.hasClaimedOwner()) {
      throw new AuthStoreError('Owner account is already initialized. Please sign in.', 409);
    }

    const normalizedEmail = params.email.trim().toLowerCase();
    if (this.userIdByEmail.has(normalizedEmail)) {
      throw new AuthStoreError('An account with that email already exists.', 409);
    }

    const passwordHash = await hashPassword(params.password);
    const nowIso = new Date().toISOString();
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;

    const entity: UserEntity = {
      id,
      email: normalizedEmail,
      displayName: params.displayName.trim(),
      roleId: 'OWNER',
      passwordHash,
      active: true,
      authProvider: 'LOCAL_JWT',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    this.usersById.set(id, entity);
    this.userIdByEmail.set(normalizedEmail, id);

    return {
      user: toUserPublicDto(entity),
      role: this.getRole('OWNER'),
    };
  }

  public async createStaffUser(
    params: {
      email: string;
      displayName: string;
      roleId: RoleId;
      password: string;
    },
    actorRole: RoleId,
  ): Promise<{ user: UserPublicDto; role: RoleDefinition }> {
    if (actorRole !== 'OWNER') {
      throw new AuthStoreError('Only restaurant owners can register new staff credentials.', 403);
    }

    const normalizedEmail = params.email.trim().toLowerCase();
    if (this.userIdByEmail.has(normalizedEmail)) {
      throw new AuthStoreError('A user with this email already exists.', 409);
    }

    const role = this.getRole(params.roleId);
    const passwordHash = await hashPassword(params.password);
    const nowIso = new Date().toISOString();
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;

    const entity: UserEntity = {
      id,
      email: normalizedEmail,
      displayName: params.displayName.trim(),
      roleId: role.id,
      passwordHash,
      active: true,
      authProvider: 'LOCAL_JWT',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    this.usersById.set(id, entity);
    this.userIdByEmail.set(normalizedEmail, id);

    return {
      user: toUserPublicDto(entity),
      role,
    };
  }

  public async authenticate(params: {
    email: string;
    password: string;
  }): Promise<{ user: UserPublicDto; role: RoleDefinition }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const userId = this.userIdByEmail.get(normalizedEmail);
    const entity = userId ? this.usersById.get(userId) : undefined;

    if (!entity) {
      await verifyDummyPassword(params.password);
      throw new AuthStoreError('Invalid email or password.', 401);
    }

    const valid = await verifyPassword(params.password, entity.passwordHash);
    if (!valid) {
      throw new AuthStoreError('Invalid email or password.', 401);
    }

    if (!entity.active) {
      throw new AuthStoreError('Account is deactivated. Contact the restaurant owner.', 403);
    }

    return {
      user: toUserPublicDto(entity),
      role: this.getRole(entity.roleId),
    };
  }
}

export const defaultUserAuthStore = new UserAuthStore();
