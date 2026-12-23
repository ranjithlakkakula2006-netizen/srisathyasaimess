import React, { useEffect, useState } from 'react';
import { ShoppingBag, User, Gift } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { useLocation } from '../context/LocationContext';
import { handleImgError } from '../utils/imageUrl';
import { CART_TARGET_PULSE_EVENT } from '../utils/flyToCart';

interface NavbarProps {
  onOpenCart: () => void;
  onOpenAdmin: () => void;
  onOpenTrackOrder?: () => void;
  onOpenReviews?: () => void;
  reviewCount?: number;
  onOpenSearch: () => void;
  onSelectCategory: (categoryId: string) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenCart,
  onOpenReviews,
  reviewCount = 0,
}) => {
  const { totalCount, finalTotal } = useCart();
  const { canOrder, isLocationEnabled, maxRadiusKm } = useLocation();
  useAuth();
  const {
    customer,
    isAuthenticated: isCustomerAuthenticated,
    isProfileComplete,
    isLoading: isCustomerAuthLoading,
    birthdayOffer,
    openAuthModal,
    openRegistrationModal,
    openAccountModal,
  } = useCustomerAuth();

  const [pulseKey, setPulseKey] = useState(0);

  useEffect(() => {
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    const handlePulse = () => {
      setPulseKey((prev) => prev + 1);
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        setPulseKey(0);
      }, 650);
    };

    window.addEventListener(CART_TARGET_PULSE_EVENT, handlePulse);
    return () => {
      window.removeEventListener(CART_TARGET_PULSE_EVENT, handlePulse);
      if (resetTimer) clearTimeout(resetTimer);
    };
  }, []);

  const isBirthdayToday = birthdayOffer?.birthday_status?.isToday;
  const hasBirthdayOffer = birthdayOffer?.has_birthday_offer;

  return (
    <header className="sticky top-0 z-40 bg-[#3F3021]/95 backdrop-blur-md border-b border-[#5B4632] text-[#FBF0D8] transition-colors shadow-md w-full">
      {/* ============================================================== */}
      {/* DESKTOP NAVIGATION (MD & ABOVE - SINGLE ROW)                   */}
      {/* ============================================================== */}
      <div className="hidden md:flex max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-18 items-center justify-between gap-6">
        {/* Brand Wordmark */}
        <a
          href="/"
          className="text-xl lg:text-2xl font-serif font-bold tracking-tight text-[#F4D9A0] hover:text-white transition-colors whitespace-nowrap shrink-0 drop-shadow-sm"
        >
          Sri Sathya Sai Mess
        </a>

        {/* Primary Action Cluster: Reviews -> Customer Profile -> Cart */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (onOpenReviews) {
                onOpenReviews();
              } else {
                const el = document.getElementById('reviews');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }
            }}
            className="px-3.5 py-2 rounded-lg bg-[#5B4632]/75 hover:bg-[#725941] text-[#FBF0D8] hover:text-[#F4D9A0] border border-[#725941]/70 text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <span>Reviews</span>
            {reviewCount > 0 && (
              <span className="bg-[#C8792C] text-white text-[10px] px-1.5 py-0.2 rounded-full font-bold tabular-nums">
                {reviewCount}
              </span>
            )}
          </button>

          {/* Customer Portal Button (Logged in vs Sign In) */}
          {isCustomerAuthenticated && customer ? (
            <button
              onClick={() => (isProfileComplete ? openAccountModal('profile') : openRegistrationModal())}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                isBirthdayToday || hasBirthdayOffer
                  ? 'bg-gradient-to-r from-[#C8792C] to-[#B46A21] text-white border border-[#F4D9A0] shadow-sm shadow-[#C8792C]/30'
                  : 'bg-[#5B4632] hover:bg-[#725941] text-[#F4D9A0] border border-[#725941]'
              }`}
              title={isProfileComplete ? 'My Profile & Order History' : 'Complete Customer Registration'}
            >
              {customer.avatar_url ? (
                <img
                  src={customer.avatar_url}
                  alt={customer.full_name}
                  loading="lazy"
                  onError={handleImgError}
                  className="w-5 h-5 rounded-full object-cover border border-[#F4D9A0]/70"
                  referrerPolicy="no-referrer"
                />
              ) : isBirthdayToday ? (
                <span className="text-sm animate-bounce">🎂</span>
              ) : hasBirthdayOffer ? (
                <Gift className="w-3.5 h-3.5 text-[#F4D9A0]" />
              ) : (
                <User className="w-3.5 h-3.5 text-[#F4D9A0]" />
              )}
              <span className="max-w-[110px] truncate font-medium">
                {customer.full_name.split(' ')[0]}
              </span>
            </button>
          ) : isCustomerAuthLoading ? (
            <div
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5B4632]/70 text-[#F4D9A0]/80 border border-[#725941]/60 text-xs font-medium whitespace-nowrap"
              aria-label="Restoring login session"
            >
              <User className="w-3.5 h-3.5 text-[#F4D9A0]/70 shrink-0 animate-pulse" />
              <span>Account</span>
            </div>
          ) : (
            <button
              onClick={() => openAuthModal('otp')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5B4632] hover:bg-[#725941] text-white border border-[#725941]/80 hover:border-[#F4D9A0]/60 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shadow-xs active:scale-95"
              title="Login / Create Your Account"
            >
              <User className="w-3.5 h-3.5 text-[#F4D9A0] shrink-0" />
              <span>Login</span>
            </button>
          )}

          <button
            key={`desktop-add-${pulseKey > 0 ? 'active' : 'idle'}-${pulseKey}`}
            type="button"
            onClick={onOpenCart}
            data-add-cart-target="true"
            aria-label="Open Cart"
            title={
              canOrder
                ? 'Open Cart'
                : isLocationEnabled
                ? 'Delivery available at ₹7/km from Alair'
                : 'Turn on location to open cart'
            }
            className={`relative flex items-center gap-2.5 px-4 py-2.5 rounded-lg font-bold text-sm transition-all duration-150 shadow-md whitespace-nowrap shrink-0 cursor-pointer active:scale-95 ${
              canOrder
                ? 'bg-[#C8792C] hover:bg-[#B46A21] text-white shadow-[#C8792C]/20'
                : 'bg-[#C8792C]/85 hover:bg-[#C8792C] text-white border border-[#F4D9A0]/40'
            } ${pulseKey > 0 ? 'animate-add-button-pop' : ''}`}
          >
            {pulseKey > 0 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 w-14 h-14 rounded-full border-2 border-[#F4D9A0] shadow-[0_0_18px_rgba(245,158,11,0.75)] animate-add-ring-burst"
              />
            )}
            <ShoppingBag className="w-4 h-4 text-[#F4D9A0]" />
            <span>Cart</span>
            {totalCount > 0 && (
              <span className="flex items-center gap-1 pl-1 border-l border-white/30 tabular-nums">
                <span className="bg-[#3F3021] text-[#F4D9A0] text-xs px-1.5 py-0.2 rounded-full font-bold">
                  {totalCount}
                </span>
                <span className="text-xs font-bold text-[#FDF9EE]">
                  ₹{finalTotal}
                </span>
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ============================================================== */}
      {/* MOBILE NAVIGATION HEADER (MD:HIDDEN - CLEAN SINGLE ROW)        */}
      {/* Fits completely inside 320px–430px with ZERO side overflow     */}
      {/* ============================================================== */}
      <div className="md:hidden px-2.5 py-2 w-full max-w-full">
        <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
          {/* Logo */}
          <a
            href="/"
            className="text-xs xs:text-sm font-serif font-bold tracking-tight text-[#F4D9A0] hover:text-white transition-colors truncate shrink min-w-0"
            title="Sri Sathya Sai Mess"
          >
            Sri Sathya Sai Mess
          </a>

          {/* Quick Actions Cluster: Reviews (left of Profile) -> Profile -> Cart */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (onOpenReviews) {
                  onOpenReviews();
                } else {
                  const el = document.getElementById('reviews');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              className="min-h-[34px] px-2 py-1.5 rounded-lg bg-[#5B4632]/75 hover:bg-[#725941] text-[#FBF0D8] hover:text-[#F4D9A0] border border-[#725941]/70 text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors shrink-0 cursor-pointer"
            >
              <span>Reviews</span>
              {reviewCount > 0 && (
                <span className="bg-[#C8792C] text-white text-[9px] px-1 py-0.2 rounded-full font-bold tabular-nums">
                  {reviewCount}
                </span>
              )}
            </button>

            {/* Sign In / Customer Profile */}
            {isCustomerAuthenticated && customer ? (
              <button
                onClick={() => (isProfileComplete ? openAccountModal('profile') : openRegistrationModal())}
                className={`min-h-[34px] flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer shrink-0 ${
                  isBirthdayToday || hasBirthdayOffer
                    ? 'bg-gradient-to-r from-[#C8792C] to-[#B46A21] text-white border border-[#F4D9A0] shadow-2xs'
                    : 'bg-[#5B4632] hover:bg-[#725941] text-[#F4D9A0] border border-[#725941]'
                }`}
                title={isProfileComplete ? 'My Profile & Order History' : 'Complete Registration'}
              >
                {customer.avatar_url ? (
                  <img
                    src={customer.avatar_url}
                    alt={customer.full_name}
                    loading="lazy"
                    onError={handleImgError}
                    className="w-4 h-4 rounded-full object-cover border border-[#F4D9A0]/60 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User className="w-3.5 h-3.5 text-[#F4D9A0] shrink-0" />
                )}
                <span className="max-w-[52px] truncate">
                  {customer.full_name.split(' ')[0]}
                </span>
              </button>
            ) : isCustomerAuthLoading ? (
              <div
                className="min-h-[34px] flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#5B4632]/70 text-[#F4D9A0]/80 border border-[#725941]/60 text-[11px] font-medium shrink-0"
                aria-label="Restoring login session"
              >
                <User className="w-3.5 h-3.5 text-[#F4D9A0]/70 shrink-0 animate-pulse" />
                <span>...</span>
              </div>
            ) : (
              <button
                onClick={() => openAuthModal('otp')}
                className="min-h-[34px] flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#5B4632] hover:bg-[#725941] text-white border border-[#725941] text-[11px] font-semibold transition-all cursor-pointer shrink-0 active:scale-95 shadow-2xs"
                title="Login / Create Your Account"
              >
                <User className="w-3.5 h-3.5 text-[#F4D9A0] shrink-0" />
                <span>Login</span>
              </button>
            )}

            {/* Cart Button */}
            <button
              key={`mobile-add-${pulseKey > 0 ? 'active' : 'idle'}-${pulseKey}`}
              type="button"
              onClick={onOpenCart}
              data-add-cart-target="true"
              aria-label="Open Cart"
              title={
                canOrder
                  ? 'Open Cart'
                  : isLocationEnabled
                  ? 'Delivery available at ₹7/km from Alair'
                  : 'Turn on location to open cart'
              }
              className={`min-h-[34px] relative flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-[11px] transition-all shadow-xs shrink-0 cursor-pointer active:scale-95 ${
                canOrder
                  ? 'bg-[#C8792C] hover:bg-[#B46A21] text-white'
                  : 'bg-[#C8792C]/85 hover:bg-[#C8792C] text-white border border-[#F4D9A0]/40'
              } ${pulseKey > 0 ? 'animate-add-button-pop' : ''}`}
            >
              {pulseKey > 0 && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 w-12 h-12 rounded-full border-2 border-[#F4D9A0] shadow-[0_0_16px_rgba(245,158,11,0.75)] animate-add-ring-burst"
                />
              )}
              <ShoppingBag className="w-3.5 h-3.5 shrink-0 text-[#F4D9A0]" />
              <span>Cart</span>
              {totalCount > 0 && (
                <span className="bg-[#3F3021] text-[#F4D9A0] text-[10px] px-1 py-0.2 rounded-full font-bold ml-0.5 tabular-nums">
                  {totalCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
