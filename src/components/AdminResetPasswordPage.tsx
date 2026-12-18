import React, { useEffect, useState, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Key,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { getOwnerSupabaseClient, isSupabaseConfigured, getSupabaseConfigError } from '../lib/supabaseClient';
import { useAuth } from '../context/AuthContext';

interface AdminResetPasswordPageProps {
  onGoToAdminLogin: (postResetNotice?: string) => void;
  onReturnHome: () => void;
}

type RecoveryPageState = 'verifying' | 'ready' | 'invalid' | 'success';

function parseUrlParams(): {
  error: string;
  errorCode: string;
  errorDescription: string;
  hasRecoveryHint: boolean;
  pkceCode: string;
  tokenHash: string;
} {
  if (typeof window === 'undefined') {
    return { error: '', errorCode: '', errorDescription: '', hasRecoveryHint: false, pkceCode: '', tokenHash: '' };
  }

  const searchParams = new URLSearchParams(window.location.search || '');
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);

  const error = hashParams.get('error') || searchParams.get('error') || '';
  const errorCode = hashParams.get('error_code') || searchParams.get('error_code') || '';
  const errorDescription =
    hashParams.get('error_description') || searchParams.get('error_description') || '';
  const pkceCode = searchParams.get('code') || '';
  const tokenHash = searchParams.get('token_hash') || hashParams.get('token_hash') || '';

  const type = hashParams.get('type') || searchParams.get('type') || '';
  const hasAccessToken = Boolean(hashParams.get('access_token'));
  const hasRecoveryHint = type === 'recovery' || hasAccessToken || Boolean(pkceCode) || Boolean(tokenHash);

  return {
    error,
    errorCode,
    errorDescription,
    hasRecoveryHint,
    pkceCode,
    tokenHash,
  };
}

export const AdminResetPasswordPage: React.FC<AdminResetPasswordPageProps> = ({
  onGoToAdminLogin,
  onReturnHome,
}) => {
  const { isPasswordRecoveryMode, clearPasswordRecoveryMode, logout } = useAuth();

  const [pageState, setPageState] = useState<RecoveryPageState>('verifying');
  const [linkErrorMessage, setLinkErrorMessage] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const recoveryVerifiedRef = useRef(false);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const markInvalid = (msg: string) => {
      if (!active || recoveryVerifiedRef.current) return;
      setLinkErrorMessage(msg);
      setPageState('invalid');
    };

    const markReady = () => {
      if (!active) return;
      recoveryVerifiedRef.current = true;
      setLinkErrorMessage('');
      setPageState('ready');
      // Strip sensitive recovery tokens from URL once session is established
      if (typeof window !== 'undefined' && (window.location.hash || window.location.search)) {
        window.history.replaceState(null, '', '/reset-password');
      }
    };

    const initRecovery = async () => {
      const urlInfo = parseUrlParams();

      if (urlInfo.error || urlInfo.errorCode || urlInfo.errorDescription) {
        const isExpiredOrUsed =
          urlInfo.errorCode === 'otp_expired' ||
          urlInfo.error === 'access_denied' ||
          /expired|invalid|already been used|used/i.test(urlInfo.errorDescription);

        markInvalid(
          isExpiredOrUsed
            ? 'This password reset link has expired or has already been used. Please request a new reset link from Admin Login.'
            : urlInfo.errorDescription || 'Unable to verify your password reset link.'
        );
        return;
      }

      if (!isSupabaseConfigured()) {
        markInvalid(getSupabaseConfigError() || 'Supabase authentication is not configured.');
        return;
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        markInvalid('Authentication service is currently unavailable.');
        return;
      }

      const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
        if (!active) return;
        if (event === 'PASSWORD_RECOVERY' && session?.user) {
          markReady();
        }
      });
      subscription = listener?.subscription || null;

      // Support token_hash recovery links (?token_hash=...&type=recovery)
      if (urlInfo.tokenHash) {
        try {
          const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
            token_hash: urlInfo.tokenHash,
            type: 'recovery',
          });
          if (otpErr) {
            markInvalid(
              'This password reset link has expired or has already been used. Please request a new reset link.'
            );
            return;
          }
          if (otpData?.session?.user) {
            markReady();
            return;
          }
        } catch {
          markInvalid('This password reset link has expired or has already been used.');
          return;
        }
      }

      // Support PKCE code exchange if Supabase returns ?code=...
      if (urlInfo.pkceCode) {
        try {
          const { data: exchangeData, error: exchangeErr } =
            await supabase.auth.exchangeCodeForSession(urlInfo.pkceCode);
          if (exchangeErr) {
            markInvalid(
              'This password reset link has expired or has already been used. Please request a new reset link.'
            );
            return;
          }
          if (exchangeData?.session?.user) {
            markReady();
            return;
          }
        } catch {
          markInvalid('This password reset link has expired or has already been used.');
          return;
        }
      }

      // If detectSessionInUrl already processed PASSWORD_RECOVERY during module load
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user && (isPasswordRecoveryMode || urlInfo.hasRecoveryHint)) {
        markReady();
        return;
      }

      // Wait briefly for Supabase's async URL hash parsing to fire PASSWORD_RECOVERY
      const waitMs = urlInfo.hasRecoveryHint ? 3500 : 1200;
      fallbackTimer = setTimeout(async () => {
        if (!active || recoveryVerifiedRef.current) return;
        const { data: latestSession } = await supabase.auth.getSession();
        if (latestSession?.session?.user && (isPasswordRecoveryMode || urlInfo.hasRecoveryHint)) {
          markReady();
        } else {
          markInvalid(
            'This password reset link is invalid, expired, or has already been used. Please request a new reset link from Admin Login.'
          );
        }
      }, waitMs);
    };

    initRecovery();

    return () => {
      active = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      subscription?.unsubscribe();
    };
  }, [isPasswordRecoveryMode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!newPassword || newPassword.length < 8) {
      setFormError('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setFormError('New Password and Confirm Password do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        setFormError('Authentication service is unavailable.');
        setIsSubmitting(false);
        return;
      }

      const { data: currentSession } = await supabase.auth.getSession();
      if (!currentSession?.session) {
        setIsSubmitting(false);
        setLinkErrorMessage(
          'Your reset session has expired or already been used. Please request a new reset link.'
        );
        setPageState('invalid');
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        setIsSubmitting(false);
        const msg = error.message || 'Could not update password.';
        if (/expired|invalid|session|jwt|token|not authenticated/i.test(msg)) {
          setLinkErrorMessage(
            'This password reset link has expired or has already been used. Please request a new reset link.'
          );
          setPageState('invalid');
          return;
        }
        setFormError(msg);
        return;
      }

      // Sign out immediately after updating password and return to Admin Login
      try {
        await supabase.auth.signOut();
      } catch {
        // Continue cleanup even if network signOut had a transient glitch
      }
      await logout();
      clearPasswordRecoveryMode();

      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }

      setIsSubmitting(false);
      setPageState('success');

      setTimeout(() => {
        onGoToAdminLogin('Password updated successfully! Please sign in with your new password.');
      }, 1500);
    } catch (err: any) {
      setIsSubmitting(false);
      setFormError(err?.message || 'Unexpected error while updating password. Please try again.');
    }
  };

  return (
    <div className="min-h-[100dvh] bg-stone-950 text-stone-100 flex flex-col justify-between p-4 sm:p-6 md:p-8 font-sans selection:bg-amber-500 selection:text-stone-950">
      {/* BACKGROUND AMBIENCE */}
      <div className="fixed inset-0 pointer-events-none opacity-25">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[560px] bg-gradient-to-br from-amber-600/20 via-amber-700/10 to-transparent rounded-full blur-3xl" />
      </div>

      {/* TOP BAR */}
      <header className="relative z-10 max-w-4xl mx-auto w-full flex items-center justify-between gap-2 pb-4 sm:pb-6 border-b border-stone-800/80">
        <button
          type="button"
          onClick={() => {
            clearPasswordRecoveryMode();
            onReturnHome();
          }}
          className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl text-xs font-semibold text-stone-300 hover:text-amber-400 bg-stone-900/70 hover:bg-stone-900 border border-stone-800 hover:border-amber-500/40 transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span className="truncate">Back to Website</span>
        </button>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-amber-500/10 border border-amber-500/30 text-amber-400 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Admin Reset</span>
        </span>
      </header>

      {/* MAIN CARD */}
      <main className="relative z-10 w-full max-w-md mx-auto my-auto py-6 sm:py-8">
        <div className="rounded-2xl bg-stone-900/95 border border-amber-500/40 shadow-[0_0_50px_-15px_rgba(245,158,11,0.25)] overflow-hidden backdrop-blur-xl">
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600" />

          <div className="p-5 sm:p-8 text-center pb-4">
            <div className="w-14 h-14 sm:w-16 sm:h-16 mx-auto rounded-full bg-gradient-to-br from-amber-500/20 via-amber-500/10 to-stone-900 border-2 border-amber-500/50 flex items-center justify-center text-amber-400 mb-3.5">
              <Crown className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>

            <span className="text-[10px] sm:text-[11px] uppercase tracking-widest font-bold text-amber-400 block mb-1">
              SRI SATHYA SAI MESS • ADMIN RECOVERY
            </span>

            <h1 className="text-xl sm:text-2xl font-serif font-bold text-white tracking-tight">
              {pageState === 'invalid'
                ? 'Reset Link Expired or Used'
                : pageState === 'success'
                ? 'Password Updated'
                : 'Reset Admin Password'}
            </h1>
            <p className="text-xs sm:text-sm text-stone-400 mt-1.5 leading-relaxed">
              {pageState === 'invalid'
                ? 'For your security, password reset links are single-use and time-limited.'
                : pageState === 'success'
                ? 'You have been signed out. Redirecting you to Admin Login...'
                : 'Choose a strong new password for your administrator account.'}
            </p>
          </div>

          <div className="p-5 sm:p-8 pt-2">
            {/* VERIFYING STATE */}
            {pageState === 'verifying' && (
              <div className="py-8 text-center space-y-3">
                <Loader2 className="w-8 h-8 animate-spin text-amber-400 mx-auto" />
                <p className="text-sm text-stone-300 font-medium">
                  Verifying your password reset link...
                </p>
              </div>
            )}

            {/* INVALID / EXPIRED / USED LINK STATE */}
            {pageState === 'invalid' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{linkErrorMessage}</p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    clearPasswordRecoveryMode();
                    onGoToAdminLogin();
                  }}
                  className="w-full min-h-[48px] py-3 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_20px_rgba(245,158,11,0.3)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Go to Admin Login</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* READY TO ENTER NEW PASSWORD */}
            {pageState === 'ready' && (
              <form onSubmit={handleSubmit} className="space-y-4">
                {formError && (
                  <div className="p-3.5 bg-red-950/80 border border-red-500/40 rounded-xl text-xs sm:text-sm text-red-200 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{formError}</span>
                  </div>
                )}

                <div className="space-y-1.5 text-left">
                  <label
                    htmlFor="admin-new-password"
                    className="block text-xs font-bold text-stone-300 uppercase tracking-wider"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                    <input
                      id="admin-new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      autoFocus
                      placeholder="Minimum 8 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      disabled={isSubmitting}
                      className="w-full min-h-[48px] pl-10 pr-12 py-3 text-base sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-stone-400 hover:text-stone-200 cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 text-left">
                  <label
                    htmlFor="admin-confirm-password"
                    className="block text-xs font-bold text-stone-300 uppercase tracking-wider"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                    <input
                      id="admin-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="Re-enter new password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      disabled={isSubmitting}
                      className="w-full min-h-[48px] pl-10 pr-12 py-3 text-base sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-stone-400 hover:text-stone-200 cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || !newPassword || !confirmPassword}
                  className="w-full min-h-[48px] py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                      <span>Updating Password...</span>
                    </>
                  ) : (
                    <>
                      <span>Update Password</span>
                      <ArrowRight className="w-4 h-4 text-stone-950" />
                    </>
                  )}
                </button>

                <div className="pt-3 border-t border-stone-800/80 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      clearPasswordRecoveryMode();
                      onGoToAdminLogin();
                    }}
                    className="text-xs text-stone-400 hover:text-amber-400 transition-colors py-2 cursor-pointer"
                  >
                    &larr; Back to Admin Login
                  </button>
                </div>
              </form>
            )}

            {/* SUCCESS STATE */}
            {pageState === 'success' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-emerald-950/75 border border-emerald-500/40 text-xs sm:text-sm text-emerald-200 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed font-medium">
                    Your admin password has been updated and your recovery session has been signed out.
                    Taking you to Admin Login...
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onGoToAdminLogin('Password updated successfully! Please sign in with your new password.')
                  }
                  className="w-full min-h-[48px] py-3 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Continue to Admin Login</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="relative z-10 max-w-4xl mx-auto w-full text-center pt-4 border-t border-stone-800/80 text-[11px] text-stone-500">
        Sri Sathya Sai Mess &bull; Secure Admin Recovery
      </footer>
    </div>
  );
};
