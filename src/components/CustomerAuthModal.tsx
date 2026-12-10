import React, { useState, useEffect, useRef } from 'react';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import {
  getMaxDobForMinAge,
  normalizePhone10,
  validateDateOfBirth,
  validateEmailAddress,
  validateFirstName,
  validatePhone10Digits,
} from '../utils/validation';
import {
  X,
  ShieldCheck,
  AlertCircle,
  Loader2,
  User,
  Calendar,
  Phone,
  Mail,
  Lock,
  ArrowRight,
  Info,
} from 'lucide-react';

function formatDobDDMMYYYY(isoDate?: string): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export const CustomerAuthModal: React.FC = () => {
  const {
    customer,
    isAuthenticated,
    isProfileComplete,
    isAuthModalOpen,
    authModalTab,
    authModalStep,
    closeAuthModal,
    startGoogleOAuthLogin,
    registerWithGoogle,
    quickSignInWithDetails,
    logout,
  } = useCustomerAuth();

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [returningLoginMode, setReturningLoginMode] = useState(false);

  // 4 Required Registration Fields
  const [firstName, setFirstName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [emailId, setEmailId] = useState('');

  const firstNameInputRef = useRef<HTMLInputElement | null>(null);

  // Sync prefilled details when customer returns from Google OAuth or opens incomplete profile
  useEffect(() => {
    if (!isAuthModalOpen) return;

    setError(null);
    setInfoNotice(null);
    setReturningLoginMode(authModalTab === 'login' && !customer?.email);

    if (customer) {
      setEmailId(customer.email || '');
      setFirstName((prev) => prev || customer.full_name || '');
      const existingPhone = normalizePhone10(customer.whatsapp_number || customer.phone);
      setPhoneNumber((prev) => prev || existingPhone);
      setDateOfBirth((prev) => prev || customer.date_of_birth || '');
    } else if (authModalStep === 'choose_google') {
      setFirstName('');
      setDateOfBirth('');
      setPhoneNumber('');
      setEmailId('');
    }
  }, [isAuthModalOpen, authModalTab, authModalStep, customer]);

  // Auto-close modal if session finishes restoring and customer already has a complete profile
  useEffect(() => {
    if (isAuthModalOpen && isAuthenticated && isProfileComplete) {
      setError(null);
      setInfoNotice(null);
      setLoading(false);
      setGoogleLoading(false);
      closeAuthModal();
    }
  }, [isAuthModalOpen, isAuthenticated, isProfileComplete, closeAuthModal]);

  if (!isAuthModalOpen) return null;

  const isEmailLockedByGoogle = Boolean(customer?.email);
  const displayEmail = customer?.email || emailId;

  const resetAndClose = () => {
    setError(null);
    setInfoNotice(null);
    setReturningLoginMode(false);
    setLoading(false);
    setGoogleLoading(false);
    closeAuthModal();
  };

  const handleContinueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoNotice(null);

    const emailCheck = validateEmailAddress(customer?.email || emailId);
    const phoneCheck = validatePhone10Digits(phoneNumber);

    if (returningLoginMode && !isEmailLockedByGoogle) {
      if (!emailCheck.valid) {
        setError(emailCheck.error || 'Please enter your registered Email ID.');
        return;
      }
      if (!phoneCheck.valid) {
        setError(phoneCheck.error || 'Please enter your registered 10-digit phone number.');
        return;
      }

      setLoading(true);
      try {
        const res = await quickSignInWithDetails({
          email: emailCheck.value,
          whatsapp_number: phoneCheck.value,
        });
        if (!res.success) {
          setError(res.error || 'Account not found. Please fill your details to create an account.');
        } else {
          resetAndClose();
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to sign in. Please try again.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Validate all 4 required fields
    const nameCheck = validateFirstName(firstName);
    if (!nameCheck.valid) {
      setError(nameCheck.error || 'First Name is required (minimum 2 characters).');
      return;
    }

    const dobCheck = validateDateOfBirth(dateOfBirth);
    if (!dobCheck.valid) {
      setError(dobCheck.error || 'Please enter a valid Date of Birth.');
      return;
    }

    if (!phoneCheck.valid) {
      setError(phoneCheck.error || 'Please enter a valid 10-digit phone number.');
      return;
    }

    if (!emailCheck.valid) {
      setError(emailCheck.error || 'Please enter a valid Email ID (e.g. name@gmail.com).');
      return;
    }

    setLoading(true);
    try {
      const res = await registerWithGoogle({
        email: emailCheck.value,
        full_name: nameCheck.value,
        date_of_birth: dobCheck.value,
        whatsapp_number: phoneCheck.value,
        avatar_url: customer?.avatar_url,
      });

      if (!res.success) {
        setError(res.error || 'Could not save your account. Please verify your details and try again.');
      } else {
        resetAndClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to save your account. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignInClick = async () => {
    setError(null);
    setInfoNotice(null);
    setGoogleLoading(true);

    try {
      const res = await startGoogleOAuthLogin();

      if (!res.success) {
        setError(res.error || 'Unable to connect to Google Sign-In. Please complete the form above.');
        setGoogleLoading(false);
        return;
      }

      if (res.direct_registration_required) {
        setReturningLoginMode(false);
        setInfoNotice('Enter your First Name, Date of Birth, Phone Number, and Email ID above and click Continue.');
        setGoogleLoading(false);
        setTimeout(() => firstNameInputRef.current?.focus(), 60);
        return;
      }

      if (res.opened_external_tab) {
        setInfoNotice(
          'Google account chooser opened in a new tab. Select your Gmail account to prefill your email and continue.'
        );
        setGoogleLoading(false);
        return;
      }
    } catch (err: any) {
      setError(err?.message || 'Google Sign-In encountered an error.');
      setGoogleLoading(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setError(null);
    setInfoNotice(null);
    await logout();
    setFirstName('');
    setDateOfBirth('');
    setPhoneNumber('');
    setEmailId('');
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex justify-center items-start sm:items-center p-3 sm:p-4 py-6 bg-black/75 backdrop-blur-xs animate-fade-in font-sans overscroll-contain"
      onClick={(e) => {
        if (e.target === e.currentTarget) resetAndClose();
      }}
    >
      <div className="relative w-full max-w-[430px] bg-white rounded-[26px] border-[3px] border-[#F97316] shadow-[0_24px_60px_rgba(0,0,0,0.45)] text-[#0F2744] animate-scale-up my-auto px-5 pt-5 pb-6 sm:px-7 sm:pt-6 sm:pb-7">
        {/* Top-Right Close Button */}
        <button
          type="button"
          onClick={resetAndClose}
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-slate-400/75 hover:bg-slate-500 text-white flex items-center justify-center transition-colors cursor-pointer z-10"
          aria-label="Close registration popup"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>

        {/* Sri Sathya Sai Mess Brand Logo Header */}
        <div className="text-center space-y-1 pt-1">
          {/* Orange Cloche & Cutlery Dome Icon */}
          <div className="flex justify-center">
            <svg
              className="w-20 h-12"
              viewBox="0 0 120 68"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              {/* Steam lines */}
              <path
                d="M52 13C50 9 54 6 52 2M60 12C58 8 62 5 60 1M68 13C66 9 70 6 68 2"
                stroke="#F97316"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              {/* Cloche dome */}
              <path
                d="M22 56C22 35.0132 39.0132 18 60 18C80.9868 18 98 35.0132 98 56H22Z"
                fill="#F97316"
              />
              <path
                d="M27 56C27 37.7746 41.7746 23 60 23C78.2254 23 93 37.7746 93 56"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeOpacity="0.85"
              />
              {/* Fork & Spoon cutouts inside dome */}
              <path
                d="M50 32V40M47 32V37C47 38.6569 48.3431 40 50 40C51.6569 40 53 38.6569 53 37V32M50 40V52"
                stroke="#FFFFFF"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <ellipse cx="69" cy="36" rx="4" ry="5.5" fill="#FFFFFF" />
              <path
                d="M69 41.5V52"
                stroke="#FFFFFF"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              {/* Base plate */}
              <rect x="14" y="57" width="92" height="5" rx="2.5" fill="#EA580C" />
            </svg>
          </div>

          <div className="font-serif font-extrabold italic text-2xl sm:text-[26px] text-[#0F2744] tracking-tight leading-none">
            Sri Sathya Sai Mess
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-semibold italic text-[#15803D] pt-0.5">
            <span className="inline-block w-3 h-1.5 rounded-tl-full rounded-br-full bg-[#16A34A]" />
            <span>Fresh Meals, Biryani &amp; Curries</span>
            <span className="inline-block w-3 h-1.5 rounded-tr-full rounded-bl-full bg-[#16A34A]" />
          </div>
        </div>

        {/* Mode Switcher Tabs for Unauthenticated Users (Sign In vs Create Account) */}
        {!isEmailLockedByGoogle && (
          <div className="grid grid-cols-2 gap-1.5 p-1 mt-4 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setInfoNotice(null);
                setReturningLoginMode(true);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                returningLoginMode
                  ? 'bg-white text-[#0F2744] shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-[#0F2744]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setInfoNotice(null);
                setReturningLoginMode(false);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                !returningLoginMode
                  ? 'bg-white text-[#0F2744] shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-[#0F2744]'
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        {/* Heading & Subtitle */}
        <div className="text-center mt-3.5 mb-4">
          <h2 className="text-xl sm:text-2xl font-extrabold text-[#0F2744] tracking-tight">
            {returningLoginMode ? 'Welcome Back' : 'Create Your Account'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            {isEmailLockedByGoogle
              ? 'Google email retrieved! Complete the details below to continue.'
              : returningLoginMode
              ? 'Enter your registered Email ID and Mobile Number to restore your profile'
              : 'Enter your details once — you will stay signed in permanently'}
          </p>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mb-3.5 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Info Notice */}
        {infoNotice && !error && (
          <div className="mb-3.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>{infoNotice}</span>
          </div>
        )}

        {/* Registration Form */}
        <form onSubmit={handleContinueSubmit} noValidate className="space-y-3">
          {/* 1. First Name */}
          {!returningLoginMode && (
            <div className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-slate-300 focus-within:border-[#F97316] focus-within:ring-2 focus-within:ring-orange-100 rounded-xl transition-all">
              <User className="w-5 h-5 text-slate-600 shrink-0" />
              <div className="flex-1 min-w-0">
                <label
                  htmlFor="reg-first-name"
                  className="block text-xs font-bold text-[#0F2744] leading-tight"
                >
                  First Name <span className="text-red-500">*</span>
                </label>
                <input
                  ref={firstNameInputRef}
                  id="reg-first-name"
                  type="text"
                  required
                  autoComplete="given-name"
                  placeholder="Enter your first name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full text-sm text-slate-900 placeholder:text-slate-400 bg-transparent outline-hidden pt-0.5"
                />
              </div>
            </div>
          )}

          {/* 2. Date of Birth (DOB) */}
          {!returningLoginMode && (
            <div className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-slate-300 focus-within:border-[#F97316] focus-within:ring-2 focus-within:ring-orange-100 rounded-xl transition-all">
              <Calendar className="w-5 h-5 text-slate-600 shrink-0" />
              <div className="flex-1 min-w-0">
                <label
                  htmlFor="reg-dob"
                  className="flex items-center justify-between text-xs font-bold text-[#0F2744] leading-tight"
                >
                  <span>
                    Date of Birth <span className="text-red-500">*</span>
                  </span>
                  {dateOfBirth && (
                    <span className="text-[11px] font-mono text-[#EA580C]">
                      {formatDobDDMMYYYY(dateOfBirth)}
                    </span>
                  )}
                </label>
                <input
                  id="reg-dob"
                  type="date"
                  required
                  value={dateOfBirth}
                  max={new Date().toISOString().split('T')[0]}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full text-sm text-slate-900 bg-transparent outline-hidden pt-0.5 cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* 3. Phone Number (+91 10-digit) */}
          <div className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-slate-300 focus-within:border-[#F97316] focus-within:ring-2 focus-within:ring-orange-100 rounded-xl transition-all">
            <Phone className="w-5 h-5 text-slate-600 shrink-0" />
            <div className="flex-1 min-w-0">
              <label
                htmlFor="reg-phone"
                className="block text-xs font-bold text-[#0F2744] leading-tight"
              >
                Phone Number <span className="text-red-500">*</span>
              </label>
              <div className="flex items-center gap-2 pt-0.5">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-xs font-bold text-[#0F2744] shrink-0">
                  +91
                </span>
                <input
                  id="reg-phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={10}
                  autoComplete="tel-national"
                  placeholder="Enter your phone number"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="w-full text-sm text-slate-900 placeholder:text-slate-400 bg-transparent outline-hidden font-mono"
                />
              </div>
            </div>
          </div>

          {/* 4. Email ID */}
          <div className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-slate-300 focus-within:border-[#F97316] focus-within:ring-2 focus-within:ring-orange-100 rounded-xl transition-all">
            <Mail className="w-5 h-5 text-slate-600 shrink-0" />
            <div className="flex-1 min-w-0">
              <label
                htmlFor="reg-email"
                className="flex items-center justify-between text-xs font-bold text-[#0F2744] leading-tight"
              >
                <span>
                  Email ID <span className="text-red-500">*</span>
                </span>
                {isEmailLockedByGoogle && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600">
                    <ShieldCheck className="w-3 h-3" />
                    <span>Google Verified</span>
                  </span>
                )}
              </label>
              <div className="relative pt-0.5">
                <input
                  id="reg-email"
                  type="email"
                  required
                  readOnly={isEmailLockedByGoogle}
                  autoComplete="email"
                  placeholder="Enter your email address"
                  value={displayEmail}
                  onChange={(e) => {
                    if (!isEmailLockedByGoogle) setEmailId(e.target.value);
                  }}
                  className={`w-full text-sm bg-transparent outline-hidden ${
                    isEmailLockedByGoogle
                      ? 'text-slate-600 pr-5 cursor-not-allowed'
                      : 'text-slate-900 placeholder:text-slate-400'
                  }`}
                />
                {isEmailLockedByGoogle && (
                  <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-0 top-1/2 -translate-y-1/2" />
                )}
              </div>
            </div>
          </div>

          {/* Orange Continue Button */}
          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] py-3 px-5 mt-1 rounded-xl bg-gradient-to-r from-[#FF7A00] to-[#EA580C] hover:from-[#F97316] hover:to-[#C2410C] text-white font-bold text-base shadow-md shadow-orange-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.99]"
          >
            {loading ? (
              <Loader2 className="w-5 h-5 animate-spin text-white" />
            ) : (
              <>
                <span>{returningLoginMode ? 'Sign In' : 'Continue'}</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </>
            )}
          </button>
        </form>

        {/* Divider + Sign in with Google / Switch Account */}
        {!isEmailLockedByGoogle ? (
          <>
            <div className="relative flex items-center justify-center my-4">
              <div className="border-t border-slate-200 w-full" />
              <span className="px-2.5 py-0.5 bg-white border border-slate-200 rounded-full text-xs text-slate-500 font-medium absolute">
                or
              </span>
            </div>

            <button
              type="button"
              onClick={handleGoogleSignInClick}
              disabled={googleLoading || loading}
              className="w-full min-h-[46px] py-2.5 px-4 bg-white hover:bg-slate-50 text-[#0F2744] font-semibold text-sm rounded-xl border border-slate-300 hover:border-blue-500 shadow-xs transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 active:scale-[0.99]"
            >
              {googleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              ) : (
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
              )}
              <span>Sign in with Google</span>
            </button>

            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setInfoNotice(null);
                  setReturningLoginMode((prev) => !prev);
                }}
                className="text-xs font-semibold text-blue-700 hover:text-[#EA580C] hover:underline cursor-pointer transition-colors"
              >
                {returningLoginMode
                  ? 'New customer? Create Your Account'
                  : 'Already registered? Quick Sign In'}
              </button>
            </div>
          </>
        ) : (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={handleSwitchGoogleAccount}
              className="text-xs font-semibold text-blue-700 hover:text-[#EA580C] hover:underline cursor-pointer transition-colors"
            >
              Use a different Google account
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
