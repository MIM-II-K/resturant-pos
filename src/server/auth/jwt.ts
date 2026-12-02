import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import {
  JwtClaimsSchema,
  RefreshJwtClaimsSchema,
  type JwtClaims,
  type RefreshJwtClaims,
  type RoleDefinition,
  type UserPublicDto,
} from '../../domain/auth.ts';

const JWT_ISSUER = 'bhatti-hearth-ops';
const JWT_AUDIENCE = 'bhatti-hearth-clients';
const DEFAULT_ACCESS_TTL_SECONDS = 8 * 60 * 60; // 8 hours (covers full evening dinner shift)
const DEFAULT_REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

// Ephemeral in-memory fallback signing key generated at boot if JWT_SECRET is not set.
let ephemeralSecretKey: Uint8Array | null = null;

function getJwtSecretKey(): Uint8Array {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return new TextEncoder().encode(configured);
  }
  if (!ephemeralSecretKey) {
    ephemeralSecretKey = crypto.randomBytes(32);
  }
  return ephemeralSecretKey;
}

export interface IssuedJwtToken {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  jti: string;
}

export interface IssuedTokenPair extends IssuedJwtToken {
  refreshToken: string;
  refreshExpiresInSeconds: number;
  refreshJti: string;
  familyId: string;
}

export async function generateAccessToken(params: {
  user: UserPublicDto;
  role: RoleDefinition;
  expiresInSeconds?: number;
}): Promise<IssuedJwtToken> {
  const ttl = Math.max(60, Math.min(86400, Math.trunc(params.expiresInSeconds ?? DEFAULT_ACCESS_TTL_SECONDS)));
  const jti = crypto.randomUUID();
  const secretKey = getJwtSecretKey();

  const accessToken = await new SignJWT({
    email: params.user.email,
    role: params.role.name,
    permissions: params.role.permissions,
    tokenUse: 'access',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(params.user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${ttl}s`)
    .sign(secretKey);

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresInSeconds: ttl,
    jti,
  };
}

export async function generateRefreshToken(params: {
  user: UserPublicDto;
  familyId?: string;
  expiresInSeconds?: number;
}): Promise<{ refreshToken: string; refreshExpiresInSeconds: number; refreshJti: string; familyId: string }> {
  const ttl = Math.max(300, Math.min(30 * 86400, Math.trunc(params.expiresInSeconds ?? DEFAULT_REFRESH_TTL_SECONDS)));
  const refreshJti = crypto.randomUUID();
  const familyId = params.familyId || `fam_${crypto.randomUUID()}`;
  const secretKey = getJwtSecretKey();

  const refreshToken = await new SignJWT({
    email: params.user.email,
    role: params.user.roleId,
    tokenUse: 'refresh',
    familyId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(params.user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setJti(refreshJti)
    .setIssuedAt()
    .setExpirationTime(`${ttl}s`)
    .sign(secretKey);

  return {
    refreshToken,
    refreshExpiresInSeconds: ttl,
    refreshJti,
    familyId,
  };
}

export async function generateTokenPair(params: {
  user: UserPublicDto;
  role: RoleDefinition;
  familyId?: string;
  accessTtlSeconds?: number;
  refreshTtlSeconds?: number;
}): Promise<IssuedTokenPair> {
  const access = await generateAccessToken({
    user: params.user,
    role: params.role,
    expiresInSeconds: params.accessTtlSeconds,
  });
  const refresh = await generateRefreshToken({
    user: params.user,
    familyId: params.familyId,
    expiresInSeconds: params.refreshTtlSeconds,
  });

  return {
    ...access,
    ...refresh,
  };
}

export async function verifyAccessToken(token: string): Promise<JwtClaims> {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing bearer token.');
  }
  const secretKey = getJwtSecretKey();
  const { payload } = await jwtVerify(token, secretKey, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    algorithms: ['HS256'],
  });

  const parsed = JwtClaimsSchema.parse(payload);
  if (parsed.tokenUse !== 'access') {
    throw new Error('Token is not an access token.');
  }
  return parsed;
}

export async function verifyRefreshToken(token: string): Promise<RefreshJwtClaims> {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing refresh token.');
  }
  const secretKey = getJwtSecretKey();
  const { payload } = await jwtVerify(token, secretKey, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    algorithms: ['HS256'],
  });

  return RefreshJwtClaimsSchema.parse(payload);
}
