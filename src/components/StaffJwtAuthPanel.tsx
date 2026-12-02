import React, { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldCheck, UserPlus } from 'lucide-react';
import type { RoleDefinition, RoleId, UserPublicDto } from '../domain/auth';

interface JwtSessionState {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: UserPublicDto;
  role: RoleDefinition;
}

export const StaffJwtAuthPanel: React.FC = () => {
  const [ownerClaimed, setOwnerClaimed] = useState<boolean | null>(null);
  const [session, setSession] = useState<JwtSessionState | null>(null);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<RoleId>('KITCHEN_STAFF');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  const loadStatus = async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as { ownerClaimed: boolean };
        setOwnerClaimed(Boolean(data.ownerClaimed));
      }
    } catch {
      setOwnerClaimed(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleBootstrapOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, displayName, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to claim owner credentials.');
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresInSeconds: data.expiresInSeconds,
        user: data.user,
        role: data.role,
      });
      setOwnerClaimed(true);
      setPassword('');
      setFeedback({ type: 'ok', msg: 'Owner credentials claimed and signed JWT pair issued.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Bootstrap failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed.');
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresInSeconds: data.expiresInSeconds,
        user: data.user,
        role: data.role,
      });
      setPassword('');
      setFeedback({ type: 'ok', msg: 'Authenticated via scrypt password check & HS256 JWT pair.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Login failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyMe = async () => {
    if (!session) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Session verification failed.');
      setFeedback({
        type: 'ok',
        msg: `Verified Bearer JWT for ${data.user.email} (${data.role.displayName}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({
          email: staffEmail,
          displayName: staffName,
          roleId: staffRole,
          password: staffPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to register staff.');
      setStaffEmail('');
      setStaffName('');
      setStaffPassword('');
      setFeedback({ type: 'ok', msg: `Created ${data.role.displayName} account for ${data.user.email}.` });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Staff creation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshToken = async () => {
    if (!session?.refreshToken) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/refresh-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Token refresh failed.');
      setSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresInSeconds: data.expiresInSeconds,
        user: data.user,
        role: data.role,
      });
      setFeedback({
        type: 'ok',
        msg: 'Rotated access & refresh tokens cleanly.',
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Refresh failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSignOutJwt = async () => {
    const refreshToken = session?.refreshToken;
    setSession(null);
    setFeedback(null);
    if (refreshToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
      } catch {
        // ignore network errors on logout
      }
    }
    void loadStatus();
  };

  if (ownerClaimed === null) {
    return <p className="text-xs text-slate-500 py-4 text-center">Checking credential status…</p>;
  }

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {session ? (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-[#0F6E56]" />
                <span>{session.user.displayName}</span>
              </div>
              <span className="text-xs font-mono font-semibold text-[#0F6E56]">{session.role.name}</span>
            </div>
            <div className="text-xs text-slate-600">{session.user.email}</div>
            <div className="text-[11px] text-slate-500">
              JWT Bearer session active in memory ({Math.round(session.expiresInSeconds / 3600)}h TTL ·{' '}
              {session.role.permissions.length} permissions)
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVerifyMe()}
                className="flex-1 min-h-[40px] rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 px-2.5"
              >
                Verify JWT (/me)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRefreshToken()}
                className="flex-1 min-h-[40px] rounded-xl border border-[#0F6E56]/30 bg-emerald-50/50 text-xs font-semibold text-[#0F6E56] hover:bg-emerald-50 px-2.5"
              >
                Refresh Token
              </button>
              <button
                type="button"
                onClick={() => void handleSignOutJwt()}
                className="min-h-[40px] px-3 rounded-xl border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>

          {session.role.name === 'OWNER' && (
            <form onSubmit={handleCreateStaff} className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <UserPlus className="w-3.5 h-3.5 text-[#0F6E56]" />
                <span>Create Staff Login Account</span>
              </div>
              <input
                type="text"
                required
                placeholder="Staff Name (e.g. Ram Cook)"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
              />
              <input
                type="email"
                required
                placeholder="Staff Email (e.g. cook@bhatti.np)"
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as RoleId)}
                  aria-label="Staff role"
                  className="min-h-[40px] rounded-xl border border-slate-300 px-2.5 text-xs bg-white"
                >
                  <option value="KITCHEN_STAFF">KITCHEN_STAFF</option>
                  <option value="OWNER">OWNER</option>
                </select>
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Password (8+ chars)"
                  value={staffPassword}
                  onChange={(e) => setStaffPassword(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[42px] rounded-xl bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945] disabled:opacity-50"
              >
                Register Staff Account
              </button>
            </form>
          )}
        </div>
      ) : !ownerClaimed ? (
        <form onSubmit={handleBootstrapOwner} className="space-y-3">
          <div className="text-xs text-slate-600 leading-relaxed">
            First-run setup: claim your restaurant owner credentials. Passwords are hashed server-side with salted
            scrypt and verified via HS256 JWT.
          </div>
          <div>
            <label htmlFor="jwt-claim-name" className="block text-xs font-medium text-slate-700 mb-1">
              Owner Display Name
            </label>
            <input
              id="jwt-claim-name"
              type="text"
              required
              placeholder="Bhatti Owner"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="jwt-claim-email" className="block text-xs font-medium text-slate-700 mb-1">
              Owner Email
            </label>
            <input
              id="jwt-claim-email"
              type="email"
              required
              placeholder="maeyrung@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="jwt-claim-pass" className="block text-xs font-medium text-slate-700 mb-1">
              Password (minimum 8 characters)
            </label>
            <input
              id="jwt-claim-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
          >
            <KeyRound className="w-4 h-4" />
            {busy ? 'Creating Owner Account…' : 'Claim Owner Credentials & Sign In'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleLogin} className="space-y-3">
          <div>
            <label htmlFor="jwt-login-email" className="block text-xs font-medium text-slate-700 mb-1">
              Staff Email
            </label>
            <input
              id="jwt-login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@bhatti.np"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="jwt-login-pass" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              id="jwt-login-pass"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
          >
            <KeyRound className="w-4 h-4" />
            {busy ? 'Verifying…' : 'Sign In with Password (JWT)'}
          </button>
        </form>
      )}
    </div>
  );
};
