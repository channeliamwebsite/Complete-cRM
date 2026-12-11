import React, { useState } from 'react';
import { Lock, Mail, ArrowRight, ShieldCheck } from 'lucide-react';
import { authService, ROLE_LABELS } from '../../services/authService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { UserAccount } from '../../types/crm';

export function LoginScreen({ onAuthenticated }: { onAuthenticated: (user: UserAccount) => void }) {
  const { users } = useCrmStore();
  const [email, setEmail] = useState('nisha@channeliam.com');
  const [password, setPassword] = useState('shepower2027');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = authService.login(email, password);
    if (!res.success || !res.user) {
      setError(res.error || 'Authentication failed.');
      return;
    }
    onAuthenticated(res.user);
  };

  const handlePresetSignIn = (u: UserAccount) => {
    setEmail(u.email);
    setPassword(u.passwordHashOrPin);
    const res = authService.login(u.email, u.passwordHashOrPin);
    if (res.success && res.user) {
      onAuthenticated(res.user);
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
              Preview authentication is local. Connect Firebase Auth in Integrations for production SSO.
            </p>
          </div>
        </div>

        <div className="lg:col-span-7 p-8">
          <h1 className="text-xl font-semibold text-slate-900 font-display">Sign in to workspace</h1>
          <p className="text-xs text-slate-500 mt-1">
            Enter your team credentials or choose a role account below to preview permissions.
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
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Password / Access PIN</label>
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

            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0F2544] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#16325B] transition-colors"
            >
              Sign In
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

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
        </div>
      </div>
    </div>
  );
}
