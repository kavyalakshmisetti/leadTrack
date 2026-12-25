import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, ArrowRight, RotateCcw } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { isSupabaseConfigured } from '../lib/supabase';
import { resetSandboxDemoData } from '../services/dataClient';
import { useToast } from '../hooks/useToast';
import { Button, Field, inputClass } from '../components/ui/Primitives';

const SANDBOX_ACCOUNTS = [
  { label: 'Master Admin', email: 'admin@leadtrack.demo', note: 'Rajesh Nair — full platform' },
  { label: 'DO-A Manager', email: 'do.a@leadtrack.demo', note: 'Srinivas Rao — A1 & A2 team' },
  { label: 'DO-B Manager', email: 'do.b@leadtrack.demo', note: 'Anita Sharma — B1 team' },
  { label: 'Agent A1', email: 'a1@leadtrack.demo', note: 'Kavya Reddy — under DO-A' },
  { label: 'Agent A2', email: 'a2@leadtrack.demo', note: 'Kiran Kumar — under DO-A' },
  { label: 'Agent B1', email: 'b1@leadtrack.demo', note: 'Vikram Patel — under DO-B' },
  { label: 'Direct Agent', email: 'direct@leadtrack.demo', note: 'Meena Iyer — under Admin' },
];

export const LoginPage: React.FC = () => {
  const { signIn } = useAuth();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password.trim()) {
      setError('Enter both email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickFill = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('demo1234');
    setError('');
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 bg-[#F8FAFC]">
      {/* Brand architectural column */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-[#0F172A] p-12 text-white">
        <div>
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="LeadTrack mark" className="h-9 w-9 rounded-lg" />
            <span className="text-xl font-bold tracking-tight font-display">LeadTrack</span>
          </div>
          <h1 className="mt-14 text-4xl font-bold leading-tight tracking-tight text-balance">
            Structured lead management for high-accountability field teams.
          </h1>
          <p className="mt-5 text-sm text-slate-300 leading-relaxed max-w-md">
            Track every prospect from initial contact to issued policy with immutable stage history,
            rule-based follow-up priority, IST monthly target pacing, and strict team-level data isolation.
          </p>
        </div>

        <div className="space-y-4 border-t border-slate-800 pt-6 text-xs text-slate-300">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>Private invitation-only workspace. No public registration is enabled.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>Fictional demonstration dataset only. Not affiliated with or connected to LIC systems.</span>
          </div>
        </div>
      </aside>

      {/* Sign-in form column */}
      <main className="lg:col-span-7 flex flex-col items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-md">
          <div className="flex items-center gap-2.5 mb-8 lg:hidden">
            <img src="/icon.svg" alt="LeadTrack mark" className="h-8 w-8 rounded-lg" />
            <span className="text-lg font-bold tracking-tight text-[#0F172A]">LeadTrack</span>
          </div>

          <h2 className="text-2xl font-bold text-[#0F172A] tracking-tight">Sign in to LeadTrack</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Access is provisioned by your Master Admin or Development Officer.
          </p>

          <div className="mt-4 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-600 flex items-center justify-between gap-2">
            <span>
              Mode:{' '}
              <strong className="text-slate-900">
                {isSupabaseConfigured ? 'Live Supabase (Auth + RLS)' : 'Local Preview Sandbox'}
              </strong>
            </span>
            {!isSupabaseConfigured && (
              <button
                type="button"
                onClick={() => {
                  resetSandboxDemoData();
                  showToast('Sandbox demo dataset reset to defaults.', 'info');
                }}
                className="inline-flex items-center gap-1 text-slate-700 hover:text-emerald-700 font-medium cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" /> Reset Demo
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4 rounded-xl border border-slate-200 bg-white p-6">
            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            <Field label="Work Email" required>
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@leadtrack.demo"
                className={inputClass}
              />
            </Field>

            <Field label="Password" required>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className={`${inputClass} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? 'Signing in...' : 'Sign In'}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </Button>
          </form>

          {!isSupabaseConfigured && (
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-semibold text-slate-800">Preview Sandbox Accounts</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Click any role below to fill credentials, then click Sign In. Live deployments use Supabase Auth and hide this panel.
              </p>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SANDBOX_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => handleQuickFill(acc.email)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900">{acc.label}</div>
                    <div className="text-[11px] text-slate-500 truncate">{acc.note}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="mt-6 text-center text-xs text-slate-500">
            Demo environment uses fictional records only. No public sign-up.
          </p>
        </div>
      </main>
    </div>
  );
};
