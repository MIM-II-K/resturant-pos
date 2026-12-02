import type { NextFunction, Request, Response } from 'express';
import type { JwtClaims, Permission, RoleId } from '../../domain/auth.ts';
import { verifyAccessToken } from './jwt.ts';
import type { UserAuthStore } from './userStore.ts';

export interface AuthenticatedRequest extends Request {
  authClaims?: JwtClaims;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) return null;
  return parts[1].trim();
}

export function authSecurityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}

export function createAuthRateLimiter(options?: { windowMs?: number; maxRequests?: number }) {
  const windowMs = options?.windowMs ?? 60_000;
  const maxRequests = options?.maxRequests ?? 30;
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: 'Too many authentication attempts. Please wait a moment and try again.' });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 1000) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => ts <= cutoff)) hits.delete(k);
      }
    }
    next();
  };
}

export function createAuthMiddleware(store: UserAuthStore) {
  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }
    try {
      const claims = await verifyAccessToken(token);
      const activeUser = store.getUserById(claims.sub);
      if (!activeUser || !activeUser.active) {
        res.status(401).json({ error: 'Session is no longer active.' });
        return;
      }
      req.authClaims = claims;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired access token.' });
    }
  };

  const requireRole = (...allowedRoles: RoleId[]) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      const claims = req.authClaims;
      if (!claims || !allowedRoles.includes(claims.role)) {
        res.status(403).json({ error: 'Insufficient role privileges for this operation.' });
        return;
      }
      next();
    };
  };

  const requirePermission = (...requiredPermissions: Permission[]) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      const claims = req.authClaims;
      if (!claims || !requiredPermissions.every((p) => claims.permissions.includes(p))) {
        res.status(403).json({ error: 'Missing required permission.' });
        return;
      }
      next();
    };
  };

  return {
    requireAuth,
    requireRole,
    requirePermission,
  };
}
