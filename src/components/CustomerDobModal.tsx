import React, { useState } from 'react';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { isSyntheticPhoneEmail, validateDateOfBirth, validatePhone10Digits } from '../utils/validation';
import { handleImgError, PLACEHOLDER_IMAGE } from '../utils/imageUrl';
import {
  Calendar,
  ShieldCheck,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Phone,
  X,
  Sparkles,
} from 'lucide-react';

export const CustomerDobModal: React.FC = () => {
  const {
    customer,
    isDobModalOpen,
    closeDobModal,
    saveCustomerDob,
  } = useCustomerAuth();

  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phoneNumber, setPhoneNumber] = useState(
    customer?.phone || (customer as any)?.whatsapp_number || ''
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  if (!isDobModalOpen || !customer) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const dobCheck = validateDateOfBirth(dateOfBirth);
    if (!dobCheck.valid) {
      setError(dobCheck.error || 'Please select a valid Date of Birth.');
      return;
    }

    let cleanPhone: string | undefined = undefined;
    if (phoneNumber.trim()) {
      const phoneCheck = validatePhone10Digits(phoneNumber);
      if (!phoneCheck.valid) {
        setError(phoneCheck.error || 'Please enter a valid 10-digit phone number.');
        return;
      }
      cleanPhone = phoneCheck.value;
    }

    setLoading(true);

    try {
      const res = await saveCustomerDob(dobCheck.value, cleanPhone);
      if (!res.success) {
        setError(res.error || 'Failed to save Date of Birth. Please try again.');
      } else {
        setSuccess(true);
        setTimeout(() => {
          closeDobModal();
          setSuccess(false);
        }, 1200);
      }
    } catch (err: any) {
      setError(err.message || 'Unable to save Date of Birth.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex justify-center items-start sm:items-center p-3 sm:p-4 py-6 sm:py-8 bg-stone-950/85 backdrop-blur-sm animate-fade-in font-sans overscroll-contain">
      <div className="relative w-full max-w-md bg-[#3F3021] border border-[#C8792C]/40 rounded-2xl shadow-2xl overflow-hidden text-stone-100 animate-scale-up my-auto">
        
        {/* Top Accent Gradient Bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#C8792C] via-[#F4D9A0] to-[#C8792C]" />

        {/* Close Button */}
        <button
          onClick={closeDobModal}
          className="absolute top-4 right-4 p-2 text-stone-400 hover:text-white rounded-full hover:bg-[#5B4632] transition-colors cursor-pointer"
          aria-label="Close"
          title="Close (Browsing mode only)"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="p-6 sm:p-7 space-y-5 text-left">
          {/* Header & Icon */}
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-[#C8792C]/20 border border-[#C8792C]/40 flex items-center justify-center text-2xl shrink-0 shadow-inner">
              🎂
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[#F4D9A0] tracking-widest block">
                MANDATORY TO ORDER FOOD
              </span>
              <h2 className="text-xl font-serif font-bold text-white tracking-tight">
                Enter Your Date of Birth
              </h2>
              <p className="text-xs text-[#DFCFC0] mt-0.5 leading-relaxed">
                We need your Date of Birth to activate ordering and send you exclusive birthday dishes and discounts!
              </p>
            </div>
          </div>

          {/* Logged In Google Account Confirmation */}
          <div className="p-3 bg-[#2A1F15] rounded-xl border border-[#5B4632] flex items-center gap-3">
            <img
              src={customer.avatar_url || PLACEHOLDER_IMAGE}
              alt={customer.full_name}
              loading="lazy"
              onError={handleImgError}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full border border-[#F4D9A0]/50 object-cover shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-white truncate">
                  {customer.full_name}
                </span>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              </div>
              <span className="text-[11px] text-[#DFCFC0] truncate block font-mono">
                {!isSyntheticPhoneEmail(customer.email) && customer.email
                  ? customer.email
                  : customer.phone || customer.whatsapp_number
                  ? `+91 ${customer.phone || customer.whatsapp_number}`
                  : 'Verified Customer'}
              </span>
            </div>
          </div>

          {/* Success Banner */}
          {success && (
            <div className="p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-xl text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Date of Birth saved permanently in Supabase! Ordering unlocked.</span>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="p-3 bg-red-950/80 border border-red-500/40 rounded-xl text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Date of Birth Picker */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#F4D9A0] flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#C8792C]" />
                  <span>Date of Birth (DOB) *</span>
                </span>
                <span className="text-[10px] text-[#C8792C] uppercase font-mono font-bold">Mandatory</span>
              </label>
              <input
                type="date"
                required
                value={dateOfBirth}
                max={new Date().toISOString().split('T')[0]}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="w-full px-3.5 py-2.5 text-xs bg-[#2A1F15] border border-[#5B4632] rounded-xl text-white focus:border-[#C8792C] focus:ring-1 focus:ring-[#C8792C]/40 outline-hidden scheme-dark cursor-pointer font-medium"
              />
              <div className="flex items-center gap-1.5 text-[11px] text-[#F4D9A0] pt-0.5">
                <Sparkles className="w-3 h-3 shrink-0 text-[#C8792C]" />
                <span>3 days before your birthday, our owner notifies you with special festive treats!</span>
              </div>
            </div>

            {/* Optional/Confirm Mobile Number for WhatsApp Greeting */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#F4D9A0] flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-[#C8792C]" />
                  <span>WhatsApp Mobile Number</span>
                </span>
                <span className="text-[10px] text-stone-400 font-mono">For Birthday Wishes</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-stone-400 select-none">
                  +91
                </span>
                <input
                  type="tel"
                  maxLength={10}
                  placeholder="9848022338"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ''))}
                  className="w-full pl-11 pr-3.5 py-2.5 text-xs bg-[#2A1F15] border border-[#5B4632] rounded-xl text-white placeholder:text-stone-500 focus:border-[#C8792C] focus:ring-1 focus:ring-[#C8792C]/40 outline-hidden font-mono"
                />
              </div>
            </div>

            {/* Action Buttons */}
            <div className="pt-2 space-y-2">
              <button
                type="submit"
                disabled={loading || !dateOfBirth}
                className="w-full py-3 px-4 bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.99] text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-white" />
                )}
                <span>Save Date of Birth &amp; Enable Ordering</span>
              </button>

              <button
                type="button"
                onClick={closeDobModal}
                className="w-full py-2 text-stone-400 hover:text-[#F4D9A0] text-xs font-medium transition-colors cursor-pointer text-center block"
              >
                Browse menu only (Enter DOB before checkout)
              </button>
            </div>
          </form>
        </div>

      </div>
    </div>
  );
};
