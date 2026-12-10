import React, { useState } from 'react';
import {
  X,
  Lock,
  Mail,
  ShieldAlert,
  ArrowRight,
  Loader2,
  Key,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: () => void;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
}) => {
  const { login } = useAuth();

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [isLoginLoading, setIsLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  if (!isOpen) return null;

  // Handle Owner Login submission
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setLoginError('Please enter the registered owner email address.');
      return;
    }

    if (!password) {
      setLoginError('Please enter your password.');
      return;
    }

    setIsLoginLoading(true);

    try {
      const res = await login(cleanEmail, password);
      setIsLoginLoading(false);

      if (res.success) {
        setEmail('');
        setPassword('');
        setLoginError('');
        onLoginSuccess();
        onClose();
      } else {
        setLoginError(res.error || 'Authentication failed. Please verify your email and password.');
      }
    } catch {
      setIsLoginLoading(false);
      setLoginError('Network connection issue. Please check your connection and try again.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950/80 backdrop-blur-xs flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 overscroll-contain">
      <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden my-auto sm:my-6">
        
        {/* HEADER */}
        <div className="p-6 bg-stone-900 text-stone-100 border-b border-stone-800 text-center relative">
          <button
            onClick={onClose}
            className="absolute right-4 top-4 p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="w-12 h-12 mx-auto rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-2">
            <Lock className="w-6 h-6" />
          </div>
          <span className="text-[11px] uppercase tracking-wider font-semibold text-amber-400 block">
            Authorized Personnel Only
          </span>
          <h2 className="text-xl font-serif font-bold text-white">Owner Admin Login</h2>
          <p className="text-xs text-stone-400 mt-1">
            Sign in with your registered owner email and password to access the Owner Dashboard.
          </p>
        </div>

        {/* LOGIN FORM */}
        <form onSubmit={handleLoginSubmit} className="p-6 space-y-4">
          {loginError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Owner Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="email"
                required
                autoFocus
                placeholder="owner@srisathyasaimess.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 focus:bg-white focus:outline-hidden focus:border-amber-600 font-medium"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Password
            </label>
            <div className="relative">
              <Key className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type={showLoginPassword ? 'text' : 'password'}
                required
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-10 py-2.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 focus:bg-white focus:outline-hidden focus:border-amber-600 font-medium"
              />
              <button
                type="button"
                onClick={() => setShowLoginPassword(!showLoginPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
              >
                {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoginLoading || !email || !password}
            className="w-full py-3 bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-stone-950 font-bold text-xs sm:text-sm rounded-lg shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2"
          >
            {isLoginLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Authenticating with Supabase...</span>
              </>
            ) : (
              <>
                <span>Access Admin Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

      </div>
    </div>
  );
};
