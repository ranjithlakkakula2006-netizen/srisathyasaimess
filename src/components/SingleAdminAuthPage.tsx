import React, { useState, useEffect } from 'react';
import {
  Lock,
  Mail,
  Key,
  ShieldCheck,
  ShieldAlert,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Eye,
  EyeOff,
  Crown,
  CheckCircle2,
  KeyRound,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface SingleAdminAuthPageProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: () => void;
  allowSetup?: boolean;
  isRecoveryMode?: boolean;
}

type AuthViewMode = 'login' | 'register' | 'change' | 'forgot' | 'recovery';

export const SingleAdminAuthPage: React.FC<SingleAdminAuthPageProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
  allowSetup = false,
  isRecoveryMode = false,
}) => {
  const {
    login,
    registerSingleAdmin,
    sendAdminPasswordReset,
    completeAdminPasswordRecovery,
    changeAdminCredentials,
    isSlotClaimed,
    claimedAdminEmail,
    isPasswordRecoveryMode,
    clearPasswordRecoveryMode,
    checkSlotStatus,
  } = useAuth();

  const [mode, setMode] = useState<AuthViewMode>('login');
  const [isCheckingSlot, setIsCheckingSlot] = useState(false);

  // Login / Register / Forgot Fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Change Credentials Fields
  const [currentEmail, setCurrentEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');

  // Password visibility toggles
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);

  // Feedback & Loading
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const effectiveRecovery = isRecoveryMode || isPasswordRecoveryMode;

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage('');
    setSuccessMessage('');
    setPassword('');
    setConfirmPassword('');
    setCurrentPassword('');
    setNewEmail('');

    if (effectiveRecovery) {
      setMode('recovery');
      return;
    }

    // Default to Admin-Only Login unless explicit one-time setup URL param was used
    setMode('login');

    let active = true;
    if (allowSetup) {
      setIsCheckingSlot(true);
    }

    checkSlotStatus()
      .then((status) => {
        if (!active) return;
        if (status.claimed_email) {
          setCurrentEmail(status.claimed_email);
        }
        if (allowSetup && !status.is_claimed) {
          setMode('register');
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsCheckingSlot(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, allowSetup, effectiveRecovery]);

  if (!isOpen) return null;

  const resetMessages = () => {
    setErrorMessage('');
    setSuccessMessage('');
  };

  const switchMode = (nextMode: AuthViewMode) => {
    resetMessages();
    setPassword('');
    setConfirmPassword('');
    setCurrentPassword('');
    if (nextMode === 'change' && claimedAdminEmail && !currentEmail) {
      setCurrentEmail(claimedAdminEmail);
    }
    setMode(nextMode);
  };

  // MODE: Register New Admin Gmail & Password (when single slot is not yet claimed)
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage('Please enter a new Admin Gmail address.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setErrorMessage('Please enter a valid Gmail / email address format.');
      return;
    }

    if (!password || password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please re-enter identical passwords.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await registerSingleAdmin(cleanEmail, password, confirmPassword);
      setIsLoading(false);

      if (res.success) {
        if (res.requiresEmailVerification) {
          setSuccessMessage(
            res.message ||
              'New Admin Gmail and password created! Please verify the link in your Gmail inbox and then Sign In.'
          );
          setPassword('');
          setConfirmPassword('');
          setMode('login');
        } else {
          setSuccessMessage(res.message || 'New Admin account created! Opening Admin Dashboard...');
          setTimeout(() => {
            onLoginSuccess();
          }, 1000);
        }
      } else {
        setErrorMessage(res.error || 'Failed to create admin account. Please try again.');
      }
    } catch {
      setIsLoading(false);
      setErrorMessage('Network connection error. Please try again.');
    }
  };

  // MODE: Admin Sign In
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage('Please enter your Admin Gmail address.');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await login(cleanEmail, password);
      setIsLoading(false);

      if (res.success) {
        setSuccessMessage('Authenticated successfully! Opening Admin Dashboard...');
        setTimeout(() => {
          onLoginSuccess();
        }, 900);
      } else {
        setErrorMessage(res.error || 'Invalid admin credentials. Please verify your Gmail and password.');
      }
    } catch {
      setIsLoading(false);
      setErrorMessage('Connection error. Please check your network and try again.');
    }
  };

  // MODE: Forgot Password (Send Reset Email)
  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage('Please enter your registered Admin Gmail address.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await sendAdminPasswordReset(cleanEmail);
      setIsLoading(false);

      if (res.success) {
        setSuccessMessage(
          res.message || 'Password reset link sent to your Gmail. Open your inbox to reset your password.'
        );
      } else {
        setErrorMessage(res.error || 'Failed to send reset link.');
      }
    } catch {
      setIsLoading(false);
      setErrorMessage('Connection error while sending reset email.');
    }
  };

  // MODE: Complete Password Recovery (from email reset link)
  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (!password || password.length < 6) {
      setErrorMessage('New password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await completeAdminPasswordRecovery(password, confirmPassword);
      setIsLoading(false);

      if (res.success) {
        setSuccessMessage(res.message || 'Password updated! Opening Admin Dashboard...');
        setTimeout(() => {
          onLoginSuccess();
        }, 1000);
      } else {
        setErrorMessage(res.error || 'Could not reset password.');
      }
    } catch {
      setIsLoading(false);
      setErrorMessage('Connection error while updating password.');
    }
  };

  // MODE: Change Existing Admin Gmail & Password (requires verifying current credentials)
  const handleChangeCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanCurrent = currentEmail.trim().toLowerCase();
    const cleanNew = newEmail.trim().toLowerCase();

    if (!cleanCurrent) {
      setErrorMessage('Enter your current Admin Gmail address.');
      return;
    }
    if (!currentPassword) {
      setErrorMessage('Enter your current Admin password.');
      return;
    }
    if (!cleanNew && !password) {
      setErrorMessage('Enter a New Admin Gmail and/or a New Password to update.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await changeAdminCredentials({
        currentEmail: cleanCurrent,
        currentPassword,
        newEmail: cleanNew || undefined,
        newPassword: password || undefined,
        confirmPassword: confirmPassword || undefined,
      });
      setIsLoading(false);

      if (res.success) {
        setSuccessMessage(res.message || 'Admin Gmail & password updated successfully!');
        setCurrentPassword('');
        setPassword('');
        setConfirmPassword('');
        if (!res.emailChangePending) {
          setTimeout(() => {
            onLoginSuccess();
          }, 1200);
        }
      } else {
        setErrorMessage(res.error || 'Failed to update Admin Gmail & password.');
      }
    } catch {
      setIsLoading(false);
      setErrorMessage('Connection error while updating admin credentials.');
    }
  };

  const getHeaderMeta = () => {
    switch (mode) {
      case 'register':
        return {
          badge: 'New Admin Setup',
          title: 'Create Admin Gmail & Password',
          subtitle:
            'Create a new Admin Gmail and password in Supabase. Once set up, sign in anytime from Admin Login.',
        };
      case 'change':
        return {
          badge: 'Update Admin Credentials',
          title: 'Change Admin Gmail / Password',
          subtitle:
            'Verify your current Admin Gmail and password to switch to a new Gmail address or update your password.',
        };
      case 'forgot':
        return {
          badge: 'Password Recovery',
          title: 'Reset Admin Password',
          subtitle: 'Enter your registered Admin Gmail to receive a secure password reset link.',
        };
      case 'recovery':
        return {
          badge: 'Set New Password',
          title: 'Create New Admin Password',
          subtitle: 'Enter and confirm your new Admin password to regain access to the dashboard.',
        };
      default:
        return {
          badge: 'Admin Only Login',
          title: 'Admin Login',
          subtitle:
            'Authorized administrator access only. Sign in with your registered Admin Gmail and password.',
        };
    }
  };

  const headerMeta = getHeaderMeta();

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950 text-stone-100 flex flex-col justify-between p-4 sm:p-6 md:p-8 animate-fade-in font-sans selection:bg-amber-500 selection:text-stone-950">
      {/* BACKGROUND LUXURY AMBIENCE */}
      <div className="fixed inset-0 pointer-events-none opacity-25">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[650px] h-[650px] bg-gradient-to-br from-amber-600/20 via-amber-700/10 to-transparent rounded-full blur-3xl" />
        <div className="absolute -bottom-20 right-10 w-[450px] h-[450px] bg-amber-500/10 rounded-full blur-3xl" />
      </div>

      {/* TOP BAR / NAVIGATION */}
      <header className="relative z-10 max-w-5xl mx-auto w-full flex items-center justify-between pb-6 border-b border-stone-800/80">
        <button
          type="button"
          onClick={() => {
            if (effectiveRecovery) clearPasswordRecoveryMode();
            onClose();
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-stone-400 hover:text-amber-400 bg-stone-900/60 hover:bg-stone-900 border border-stone-800 hover:border-amber-500/40 transition-all cursor-pointer shadow-sm group"
        >
          <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
          <span>Return to Public Website</span>
        </button>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-amber-500/10 border border-amber-500/30 text-amber-400 shadow-sm">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>{headerMeta.badge}</span>
          </span>
        </div>
      </header>

      {/* MAIN CARD CONTAINER */}
      <main className="relative z-10 max-w-md mx-auto w-full my-auto py-8">
        <div className="relative rounded-2xl bg-stone-900/95 border border-amber-500/40 shadow-[0_0_60px_-15px_rgba(245,158,11,0.25)] overflow-hidden backdrop-blur-xl">
          {/* TOP GOLD ACCENT BAR */}
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600" />

          {/* HEADER SECTION */}
          <div className="p-6 sm:p-8 text-center pb-4">
            <div className="w-16 h-16 mx-auto rounded-full bg-gradient-to-br from-amber-500/20 via-amber-500/10 to-stone-900 border-2 border-amber-500/50 flex items-center justify-center text-amber-400 mb-4 shadow-[0_0_25px_rgba(245,158,11,0.3)]">
              <Crown className="w-8 h-8" />
            </div>

            <span className="text-[10px] sm:text-[11px] uppercase tracking-widest font-bold text-amber-400 block mb-1">
              SRI SATHYA SAI MESS • OWNER AUTHORITY
            </span>

            <h1 className="text-2xl sm:text-3xl font-serif font-bold text-white tracking-tight">
              {headerMeta.title}
            </h1>

            <p className="text-xs text-stone-400 mt-2 max-w-sm mx-auto leading-relaxed">
              {headerMeta.subtitle}
            </p>
          </div>

          {isCheckingSlot && (
            <div className="px-6 sm:px-8 pb-6 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Verifying admin database status...</span>
            </div>
          )}

          {/* ERROR ALERT */}
          {errorMessage && (
            <div className="mx-6 sm:mx-8 mb-4 p-3.5 bg-red-950/80 border border-red-500/40 rounded-xl text-xs text-red-200 flex items-start gap-2.5 animate-shake">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span className="font-medium leading-relaxed block">{errorMessage}</span>
                {mode === 'register' && isSlotClaimed && (
                  <button
                    type="button"
                    onClick={() => switchMode('change')}
                    className="text-amber-400 hover:text-amber-300 font-bold underline cursor-pointer text-[11px] block mt-1"
                  >
                    Switch to Change Admin Gmail / Password &rarr;
                  </button>
                )}
              </div>
            </div>
          )}

          {/* SUCCESS ALERT */}
          {successMessage && (
            <div className="mx-6 sm:mx-8 mb-4 p-3.5 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-200 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span className="font-semibold leading-relaxed">{successMessage}</span>
            </div>
          )}

          {/* ============================================================ */}
          {/* MODE 1: CREATE NEW ADMIN GMAIL & PASSWORD (WHEN UNCLAIMED)   */}
          {/* ============================================================ */}
          {!isCheckingSlot && mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="p-6 sm:p-8 pt-0 space-y-4">
              {isSlotClaimed && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300">
                  <p className="font-semibold mb-1">Admin Account Already Exists</p>
                  <p className="text-[11px] text-stone-300">
                    The registered admin is {claimedAdminEmail || 'Authorized Admin'}. Verify your current password to change it.
                  </p>
                  <button
                    type="button"
                    onClick={() => switchMode('change')}
                    className="mt-2 text-xs font-bold text-amber-400 hover:underline cursor-pointer"
                  >
                    Change Admin Gmail / Password &rarr;
                  </button>
                </div>
              )}

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  New Admin Gmail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type="email"
                    required
                    autoFocus
                    placeholder="yournewadmin@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isLoading || isSlotClaimed}
                    className="w-full pl-10 pr-3.5 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isLoading || isSlotClaimed}
                    className="w-full pl-10 pr-10 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isLoading || isSlotClaimed}
                    className="w-full pl-10 pr-10 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || isSlotClaimed || !email || !password || !confirmPassword}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2 active:scale-[0.99]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                    <span>Creating Admin Account...</span>
                  </>
                ) : (
                  <>
                    <span>Create Admin Gmail &amp; Password</span>
                    <ArrowRight className="w-4 h-4 text-stone-950" />
                  </>
                )}
              </button>

              <div className="pt-4 border-t border-stone-800/80 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs text-stone-400 hover:text-amber-400 transition-colors cursor-pointer"
                >
                  Already have an Admin login? <span className="font-bold text-amber-400 underline">Back to Admin Login</span>
                </button>
              </div>
            </form>
          )}

          {/* ============================================================ */}
          {/* MODE 2: ADMIN ONLY LOGIN (DEFAULT FOR ALL USERS)             */}
          {/* ============================================================ */}
          {!isCheckingSlot && mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="p-6 sm:p-8 pt-0 space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Admin Gmail / Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type="email"
                    required
                    autoFocus
                    placeholder="Enter admin Gmail address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-3.5 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all"
                  />
                </div>
              </div>

              <div className="space-y-1.5 text-left">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 underline cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="Enter admin password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-10 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || !email || !password}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2 active:scale-[0.99]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                    <span>Signing In...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In to Admin Dashboard</span>
                    <ArrowRight className="w-4 h-4 text-stone-950" />
                  </>
                )}
              </button>

              {/* Owner credential management options */}
              <div className="pt-4 border-t border-stone-800/80 space-y-2.5 text-center">
                {!isSlotClaimed ? (
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="w-full py-2.5 px-3 rounded-xl bg-stone-950 hover:bg-stone-800/80 border border-stone-800 hover:border-amber-500/40 text-xs font-semibold text-amber-300 transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                    <span>Create New Admin Gmail &amp; Password</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode('change')}
                    className="w-full py-2.5 px-3 rounded-xl bg-stone-950 hover:bg-stone-800/80 border border-stone-800 hover:border-amber-500/40 text-xs font-semibold text-amber-300 transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    <span>Change Admin Gmail / Password</span>
                  </button>
                )}

                <span className="text-[11px] text-stone-500 flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-500/70" />
                  Admin login only. Unauthorized access is restricted.
                </span>
              </div>
            </form>
          )}

          {/* ============================================================ */}
          {/* MODE 3: CHANGE EXISTING ADMIN GMAIL & PASSWORD               */}
          {/* ============================================================ */}
          {!isCheckingSlot && mode === 'change' && (
            <form onSubmit={handleChangeCredentialsSubmit} className="p-6 sm:p-8 pt-0 space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Current Admin Gmail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type="email"
                    required
                    placeholder="Current admin Gmail"
                    value={currentEmail}
                    onChange={(e) => setCurrentEmail(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                  />
                </div>
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Current Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    required
                    placeholder="Enter current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-stone-800 space-y-3">
                <div className="space-y-1.5 text-left">
                  <label className="block text-xs font-bold text-amber-300 uppercase tracking-wider">
                    New Admin Gmail (Optional)
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                    <input
                      type="email"
                      placeholder="newadmin@gmail.com (leave blank to keep Gmail)"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      disabled={isLoading}
                      className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                    />
                  </div>
                </div>

                <div className="space-y-1.5 text-left">
                  <label className="block text-xs font-bold text-amber-300 uppercase tracking-wider">
                    New Password (Optional)
                  </label>
                  <div className="relative">
                    <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      placeholder="At least 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={isLoading}
                      className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {password && (
                  <div className="space-y-1.5 text-left">
                    <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        placeholder="Re-enter new password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        disabled={isLoading}
                        className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isLoading || !currentEmail || !currentPassword || (!newEmail && !password)}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                    <span>Updating Credentials...</span>
                  </>
                ) : (
                  <>
                    <span>Save New Gmail / Password</span>
                    <ArrowRight className="w-4 h-4 text-stone-950" />
                  </>
                )}
              </button>

              <div className="pt-3 border-t border-stone-800/80 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs text-stone-400 hover:text-amber-400 transition-colors cursor-pointer"
                >
                  &larr; Back to Admin Login
                </button>
              </div>
            </form>
          )}

          {/* ============================================================ */}
          {/* MODE 4: FORGOT PASSWORD (EMAIL RESET LINK)                   */}
          {/* ============================================================ */}
          {!isCheckingSlot && mode === 'forgot' && (
            <form onSubmit={handleForgotSubmit} className="p-6 sm:p-8 pt-0 space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Registered Admin Gmail
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type="email"
                    required
                    autoFocus
                    placeholder="Enter your admin Gmail"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-3.5 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || !email}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                    <span>Sending Reset Link...</span>
                  </>
                ) : (
                  <>
                    <span>Send Password Reset Email</span>
                    <ArrowRight className="w-4 h-4 text-stone-950" />
                  </>
                )}
              </button>

              <div className="pt-3 border-t border-stone-800/80 text-center space-y-2">
                {!isSlotClaimed && (
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="block w-full text-xs font-semibold text-amber-400 hover:text-amber-300 underline cursor-pointer"
                  >
                    Want a brand-new Gmail instead? Create New Admin Gmail &rarr;
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs text-stone-400 hover:text-amber-400 transition-colors cursor-pointer"
                >
                  &larr; Back to Admin Login
                </button>
              </div>
            </form>
          )}

          {/* ============================================================ */}
          {/* MODE 5: PASSWORD RECOVERY (FROM RESET EMAIL LINK)            */}
          {/* ============================================================ */}
          {!isCheckingSlot && mode === 'recovery' && (
            <form onSubmit={handleRecoverySubmit} className="p-6 sm:p-8 pt-0 space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  New Admin Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-10 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-bold text-stone-300 uppercase tracking-wider">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400/70" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isLoading}
                    className="w-full pl-10 pr-10 py-3 text-xs sm:text-sm bg-stone-950/90 border border-stone-800 rounded-xl text-white placeholder:text-stone-600 focus:bg-stone-900 focus:border-amber-500 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || !password || !confirmPassword}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-stone-950 font-bold uppercase tracking-wider text-xs sm:text-sm rounded-xl shadow-[0_4px_25px_rgba(245,158,11,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-stone-950" />
                    <span>Saving New Password...</span>
                  </>
                ) : (
                  <>
                    <span>Update Password &amp; Sign In</span>
                    <ArrowRight className="w-4 h-4 text-stone-950" />
                  </>
                )}
              </button>

              <div className="pt-3 border-t border-stone-800/80 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearPasswordRecoveryMode();
                    switchMode('login');
                  }}
                  className="text-xs text-stone-400 hover:text-amber-400 transition-colors cursor-pointer"
                >
                  &larr; Back to Admin Login
                </button>
              </div>
            </form>
          )}

          {/* FOOTER OF CARD */}
          <div className="p-4 bg-stone-950/80 border-t border-stone-800/60 text-center flex items-center justify-center gap-4 text-[10px] text-stone-500 font-mono">
            <span>SINGLE-TENANT RBAC</span>
            <span>•</span>
            <span>SUPABASE ENCRYPTED</span>
            <span>•</span>
            <span>ADMIN PROTECTED</span>
          </div>
        </div>

        {/* BOTTOM RETURN LINK */}
        <div className="text-center mt-6">
          <button
            type="button"
            onClick={() => {
              if (effectiveRecovery) clearPasswordRecoveryMode();
              onClose();
            }}
            className="text-xs text-stone-400 hover:text-amber-400 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to Public Website (Order Food)</span>
          </button>
        </div>
      </main>

      {/* FOOTER */}
      <footer className="relative z-10 max-w-5xl mx-auto w-full text-center pt-6 border-t border-stone-800/80 text-xs text-stone-500">
        Sri Sathya Sai Mess &bull; Authentic Traditional South Indian Cuisine &bull; Secure Administrator Gateway
      </footer>
    </div>
  );
};
