import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../server/auth/password';
import {
  generateAccessToken,
  generateTokenPair,
  verifyAccessToken,
  verifyRefreshToken,
} from '../server/auth/jwt';
import { UserAuthStore } from '../server/auth/userStore';
import { SYSTEM_ROLES, toUserPublicDto } from './auth';

test('scrypt password hashing produces unique salted hashes and verifies correctly', async () => {
  const hash1 = await hashPassword('BhattiPeak#2026');
  const hash2 = await hashPassword('BhattiPeak#2026');

  assert.notEqual(hash1, hash2);
  assert.ok(hash1.startsWith('$scrypt$N=16384,r=8,p=1$'));
  assert.equal(await verifyPassword('BhattiPeak#2026', hash1), true);
  assert.equal(await verifyPassword('WrongPass!99', hash1), false);
  assert.equal(await verifyPassword('BhattiPeak#2026', 'malformed-hash'), false);
});

test('JWT token service mints verifiable HS256 tokens, isolates access vs refresh, and rejects tampered tokens', async () => {
  const user = toUserPublicDto({
    id: 'usr_owner_1',
    email: 'owner@bhatti.np',
    displayName: 'Owner Dai',
    roleId: 'OWNER',
    passwordHash: '$scrypt$N=16384,r=8,p=1$placeholder',
    active: true,
    authProvider: 'LOCAL_JWT',
    createdAtIso: '2026-11-26T00:00:00.000Z',
    updatedAtIso: '2026-11-26T00:00:00.000Z',
  });

  const issued = await generateAccessToken({
    user,
    role: SYSTEM_ROLES.OWNER,
    expiresInSeconds: 3600,
  });

  assert.equal(issued.tokenType, 'Bearer');
  assert.equal(issued.expiresInSeconds, 3600);

  const claims = await verifyAccessToken(issued.accessToken);
  assert.equal(claims.sub, 'usr_owner_1');
  assert.equal(claims.email, 'owner@bhatti.np');
  assert.equal(claims.role, 'OWNER');
  assert.equal(claims.tokenUse, 'access');
  assert.ok(claims.permissions.includes('billing:manage'));

  // Access token cannot verify as refresh token
  await assert.rejects(() => verifyRefreshToken(issued.accessToken));

  const pair = await generateTokenPair({ user, role: SYSTEM_ROLES.OWNER });
  const refreshClaims = await verifyRefreshToken(pair.refreshToken);
  assert.equal(refreshClaims.tokenUse, 'refresh');
  assert.equal(refreshClaims.sub, 'usr_owner_1');
  // Refresh token cannot verify as access token
  await assert.rejects(() => verifyAccessToken(pair.refreshToken));

  // Tamper with payload segment
  const parts = issued.accessToken.split('.');
  const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
  await assert.rejects(() => verifyAccessToken(tampered));
});

test('UserAuthStore enforces single owner bootstrap, RBAC staff registration, login, and refresh rotation with replay protection', async () => {
  const store = new UserAuthStore();
  assert.equal(store.hasClaimedOwner(), false);
  assert.equal(store.listRoles().length, 2);

  // 1. Bootstrap owner once
  const ownerRes = await store.bootstrapOwner({
    email: 'maeyrung@gmail.com',
    displayName: 'Bhatti Owner',
    password: 'StrongOwnerPassword1',
  });
  assert.equal(ownerRes.user.roleId, 'OWNER');
  assert.equal(store.hasClaimedOwner(), true);
  assert.equal('passwordHash' in ownerRes.user, false);

  // 2. Second bootstrap attempt must fail
  await assert.rejects(
    () =>
      store.bootstrapOwner({
        email: 'attacker@example.com',
        displayName: 'Attacker',
        password: 'AnotherPassword123',
      }),
    /already initialized/,
  );

  // 3. Kitchen staff cannot create accounts
  await assert.rejects(
    () =>
      store.createStaffUser(
        {
          email: 'helper@bhatti.np',
          displayName: 'Helper',
          roleId: 'KITCHEN_STAFF',
          password: 'CookPassword123',
        },
        'KITCHEN_STAFF',
      ),
    /Only restaurant owners/,
  );

  // 4. Owner creates cook account & cook logs in cleanly
  await store.createStaffUser(
    {
      email: 'cook@bhatti.np',
      displayName: 'Ram Cook',
      roleId: 'KITCHEN_STAFF',
      password: 'CookPassword123',
    },
    'OWNER',
  );

  const loginRes = await store.authenticate({
    email: 'COOK@bhatti.np',
    password: 'CookPassword123',
  });
  assert.equal(loginRes.user.roleId, 'KITCHEN_STAFF');
  assert.equal(loginRes.role.permissions.includes('billing:manage'), false);
  assert.equal(loginRes.role.permissions.includes('orders:prepare'), true);

  // 5. Refresh token rotation and replay detection
  const pair1 = await generateTokenPair({ user: loginRes.user, role: loginRes.role });
  store.registerRefreshToken({
    jti: pair1.refreshJti,
    familyId: pair1.familyId,
    userId: loginRes.user.id,
    expiresInSeconds: pair1.refreshExpiresInSeconds,
  });

  const rotatedCtx = store.consumeRefreshToken({
    jti: pair1.refreshJti,
    familyId: pair1.familyId,
    userId: loginRes.user.id,
  });
  assert.equal(rotatedCtx.user.id, loginRes.user.id);

  const pair2 = await generateTokenPair({
    user: rotatedCtx.user,
    role: rotatedCtx.role,
    familyId: pair1.familyId,
  });
  store.registerRefreshToken({
    jti: pair2.refreshJti,
    familyId: pair2.familyId,
    userId: rotatedCtx.user.id,
    expiresInSeconds: pair2.refreshExpiresInSeconds,
  });

  // Replaying pair1 must revoke the entire family (including pair2)
  assert.throws(
    () =>
      store.consumeRefreshToken({
        jti: pair1.refreshJti,
        familyId: pair1.familyId,
        userId: loginRes.user.id,
      }),
    /reuse detected/,
  );
  assert.throws(
    () =>
      store.consumeRefreshToken({
        jti: pair2.refreshJti,
        familyId: pair2.familyId,
        userId: loginRes.user.id,
      }),
    /expired or revoked/,
  );

  // 6. Wrong password fails with generic error
  await assert.rejects(
    () => store.authenticate({ email: 'cook@bhatti.np', password: 'BadPassword999' }),
    /Invalid email or password/,
  );
});
