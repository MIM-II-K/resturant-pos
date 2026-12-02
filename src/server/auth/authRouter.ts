import express, { type Response } from 'express';
import {
  LogoutRequestSchema,
  OwnerBootstrapSchema,
  RefreshTokenRequestSchema,
  UserLoginSchema,
  UserRegistrationSchema,
} from '../../domain/auth.ts';
import { generateTokenPair, verifyRefreshToken } from './jwt.ts';
import {
  authSecurityHeaders,
  createAuthMiddleware,
  createAuthRateLimiter,
  type AuthenticatedRequest,
} from './middleware.ts';
import { AuthStoreError, defaultUserAuthStore, type UserAuthStore } from './userStore.ts';

export function createAuthRouter(store: UserAuthStore = defaultUserAuthStore) {
  const router = express.Router();
  router.use(authSecurityHeaders);
  router.use(express.json({ limit: '16kb' }));

  const authRateLimiter = createAuthRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const { requireAuth, requireRole, requirePermission } = createAuthMiddleware(store);

  router.get('/roles', (_req, res) => {
    res.status(200).json({ roles: store.listRoles() });
  });

  router.get('/status', (_req, res) => {
    res.status(200).json({
      ownerClaimed: store.hasClaimedOwner(),
      roleCount: store.listRoles().length,
      userCount: store.getUserCount(),
    });
  });

  router.post('/bootstrap-owner', authRateLimiter, async (req, res) => {
    const parsed = OwnerBootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input.' });
      return;
    }

    try {
      const { user, role } = await store.bootstrapOwner(parsed.data);
      const issued = await generateTokenPair({ user, role });
      store.registerRefreshToken({
        jti: issued.refreshJti,
        familyId: issued.familyId,
        userId: user.id,
        expiresInSeconds: issued.refreshExpiresInSeconds,
      });
      res.status(201).json({
        ...issued,
        user,
        role,
      });
    } catch (err) {
      if (err instanceof AuthStoreError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to initialize owner account.' });
    }
  });

  router.post('/login', authRateLimiter, async (req, res) => {
    const parsed = UserLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials payload.' });
      return;
    }

    try {
      const { user, role } = await store.authenticate(parsed.data);
      const issued = await generateTokenPair({ user, role });
      store.registerRefreshToken({
        jti: issued.refreshJti,
        familyId: issued.familyId,
        userId: user.id,
        expiresInSeconds: issued.refreshExpiresInSeconds,
      });
      res.status(200).json({
        ...issued,
        user,
        role,
      });
    } catch (err) {
      if (err instanceof AuthStoreError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Authentication service error.' });
    }
  });

  router.post('/refresh-token', authRateLimiter, async (req, res) => {
    const parsed = RefreshTokenRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid refresh token payload.' });
      return;
    }

    try {
      const claims = await verifyRefreshToken(parsed.data.refreshToken);
      const { user, role } = store.consumeRefreshToken({
        jti: claims.jti,
        familyId: claims.familyId,
        userId: claims.sub,
      });
      const rotated = await generateTokenPair({
        user,
        role,
        familyId: claims.familyId,
      });
      store.registerRefreshToken({
        jti: rotated.refreshJti,
        familyId: rotated.familyId,
        userId: user.id,
        expiresInSeconds: rotated.refreshExpiresInSeconds,
      });
      res.status(200).json({
        ...rotated,
        user,
        role,
      });
    } catch (err) {
      if (err instanceof AuthStoreError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(401).json({ error: 'Invalid or expired refresh token.' });
    }
  });

  router.post('/logout', async (req, res) => {
    const parsed = LogoutRequestSchema.safeParse(req.body ?? {});
    if (parsed.success && parsed.data.refreshToken) {
      try {
        const claims = await verifyRefreshToken(parsed.data.refreshToken);
        store.revokeRefreshFamily(claims.familyId);
      } catch {
        // Ignore invalid/expired token on logout to avoid leaking token state
      }
    }
    res.status(200).json({ ok: true });
  });

  router.post(
    '/register',
    requireAuth,
    requireRole('OWNER'),
    requirePermission('staff:manage'),
    async (req: AuthenticatedRequest, res: Response) => {
      const claims = req.authClaims!;
      const parsed = UserRegistrationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration payload.' });
        return;
      }

      try {
        const { user, role } = await store.createStaffUser(parsed.data, claims.role);
        res.status(201).json({ user, role });
      } catch (err) {
        if (err instanceof AuthStoreError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create staff user.' });
      }
    },
  );

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const claims = req.authClaims!;
    const user = store.getUserById(claims.sub);
    if (!user) {
      res.status(401).json({ error: 'User not found.' });
      return;
    }
    const role = store.getRole(user.roleId);
    res.status(200).json({ user, role, claims });
  });

  return router;
}
