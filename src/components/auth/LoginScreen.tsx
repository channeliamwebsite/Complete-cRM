import React, { useEffect, useState } from 'react';
import { Lock, Mail, ArrowRight, ShieldCheck } from 'lucide-react';
import { authService, ROLE_LABELS } from '../../services/authService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { UserAccount } from '../../types/crm';

export function LoginScreen({ onAuthenticated }: { onAuthenticated: (user: UserAccount) => void }) {
  const { users } = useCrmStore();
  const preview = authService.isPreviewMode();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(() => authService.getProfileError());
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  // A signed-in account without an Active staff profile is sent back here: say why.
  useEffect(() => authService.onAuthChange(() => setError(authService.getProfileError())), []);

  const doLogin = async (em: string, pw: string) => {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      const res = await authService.login(em, pw);
      if (!res.success) {
        setError(res.error || 'Authentication failed.');
        return;
      }
      // Supabase mode: App reacts to the auth listener once the staff profile loads.
      if (res.user) onAuthenticated(res.user);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void doLogin(email, password);
  };

  const handlePresetSignIn = (u: UserAccount) => {
    if (!preview || !u.passwordHashOrPin) return;
    setEmail(u.email);
    setPassword(u.passwordHashOrPin);
    void doLogin(u.email, u.passwordHashOrPin);
  };

  const handleReset = async () => {
    setError('');
    setInfo('');
    if (!email.trim()) {
      setError('Enter your work email first.');
      return;
    }
    try {
      await authService.sendPasswordReset(email);
      setInfo('If that email belongs to a staff account, a reset link has been sent.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div className="lg:col-span-5 bg-[#0F2544] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded bg-[#B4235A] flex items-center justify-center font-display font-bold text-sm">
                S
              </div>
              <span className="font-display text-lg font-semibold tracking-tight">ShePower 360</span>
            </div>
            <p className="mt-6 text-sm text-slate-300 leading-relaxed">
              Centralized Event Management, Lead CRM, Registration, QR Ticketing, and Badge Studio
              for ShePower Summit and Channeliam Business Events.
            </p>
          </div>

          <div className="mt-8 border-t border-white/15 pt-5 space-y-2 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-rose-300 shrink-0" />
              <span>Role-based access control across 5 operational teams</span>
            </div>
            <p className="text-slate-400">
              {preview
                ? 'PREVIEW MODE: demo data stored in this browser only. Configure Supabase (see DEPLOYMENT.md) for production.'
                : 'Secured by Supabase Authentication.'}
            </p>
          </div>
        </div>

        <div className="lg:col-span-7 p-8">
          <h1 className="text-xl font-semibold text-slate-900 font-display">Sign in to workspace</h1>
          <p className="text-xs text-slate-500 mt-1">
            {preview
              ? 'Enter your team credentials or choose a demo role account below.'
              : 'Sign in with the staff account issued by your Super Admin.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Work Email</label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-[#0F2544] focus:outline-none focus:ring-1 focus:ring-[#0F2544]"
                  placeholder="name@channeliam.com"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-[#0F2544] focus:outline-none focus:ring-1 focus:ring-[#0F2544]"
                />
              </div>
            </div>

            {info && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {info}
              </div>
            )}
            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full disabled:opacity-60 inline-flex items-center justify-center gap-2 rounded-md bg-[#0F2544] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#16325B] transition-colors"
            >
              {busy ? 'Signing in…' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
            {!preview && (
              <button
                type="button"
                onClick={() => void handleReset()}
                className="w-full text-center text-xs text-slate-500 hover:text-slate-800"
              >
                Forgot password?
              </button>
            )}
          </form>

          {preview && (
          <div className="mt-7 border-t border-slate-200 pt-5">
            <p className="text-xs font-medium text-slate-600 mb-3">Quick Role Preview Accounts</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {users
                .filter((u) => u.status === 'Active')
                .map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => handlePresetSignIn(u)}
                    className="text-left rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 hover:bg-slate-100 hover:border-slate-300 transition-colors"
                  >
                    <div className="text-xs font-semibold text-slate-900 truncate">{u.fullName}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {ROLE_LABELS[u.role]} · {u.email}
                    </div>
                  </button>
                ))}
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Shown after an invite or password-recovery link: the staff member chooses their password. */
export function SetPasswordScreen({ user }: { user: UserAccount }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    try {
      await authService.updatePassword(password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-sm p-8 space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Set your password</h1>
          <p className="text-xs text-slate-500 mt-1">{user.fullName} · {user.email}</p>
        </div>
        <input type="password" autoComplete="new-password" required minLength={8} placeholder="New password (min 8 characters)"
          value={password} onChange={(e) => setPassword(e.target.value)}
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
        <input type="password" autoComplete="new-password" required placeholder="Confirm password"
          value={confirm} onChange={(e) => setConfirm(e.target.value)}
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
        {error && <p className="text-xs text-rose-600">{error}</p>}
        <button type="submit" disabled={busy}
          className="w-full bg-[#0F2544] text-white rounded-lg py-2 text-sm font-semibold disabled:opacity-60">
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </div>
  );
}
