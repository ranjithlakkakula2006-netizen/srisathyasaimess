import React from 'react';
import { ShoppingBag, History, User, Gift } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { handleImgError } from '../utils/imageUrl';

interface NavbarProps {
  onOpenCart: () => void;
  onOpenAdmin: () => void;
  onOpenTrackOrder: () => void;
  onOpenSearch: () => void;
  onSelectCategory: (categoryId: string) => void;
  hasActiveTrackedOrder?: boolean;
  activeTrackedOrderNumber?: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenCart,
  onOpenTrackOrder,
  hasActiveTrackedOrder = false,
  activeTrackedOrderNumber,
}) => {
  const { totalCount, finalTotal } = useCart();
  const { isAuthenticated: isOwnerAuthenticated } = useAuth();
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

  const handleOrderHistoryClick = () => {
    if (isCustomerAuthenticated) {
      openAccountModal('orders');
    } else {
      onOpenTrackOrder();
    }
  };

  const isBirthdayToday = birthdayOffer?.birthday_status?.isToday;
  const hasBirthdayOffer = birthdayOffer?.has_birthday_offer;

  return (
    <header className="sticky top-0 z-40 bg-[#3F3021]/95 backdrop-blur-md border-b border-[#5B4632] text-[#FBF0D8] transition-colors shadow-md w-full">
      {/* ============================================================== */}
      {/* DESKTOP NAVIGATION (MD & ABOVE - UNCHANGED SINGLE ROW LAYOUT) */}
      {/* ============================================================== */}
      <div className="hidden md:flex max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-18 items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark (Single text element) */}
        <a
          href="/"
          className="text-xl lg:text-2xl font-serif font-bold tracking-tight text-[#F4D9A0] hover:text-white transition-colors whitespace-nowrap shrink-0 drop-shadow-sm"
        >
          Sri Sathya Sai Mess
        </a>

        {/* Zone 2: Navigation Links (1-2 word labels, single-line) */}
        <nav className="flex items-center gap-7 text-sm font-medium text-[#FBF0D8]/90">
          <a
            href="#menu"
            className="hover:text-[#F4D9A0] transition-colors whitespace-nowrap shrink-0"
          >
            Menu
          </a>
          <a
            href="#specialties"
            className="hover:text-[#F4D9A0] transition-colors whitespace-nowrap shrink-0"
          >
            Specialties
          </a>
          <a
            href="#reviews"
            className="hover:text-[#F4D9A0] transition-colors whitespace-nowrap shrink-0"
          >
            Reviews
          </a>
          <a
            href="#about"
            className="hover:text-[#F4D9A0] transition-colors whitespace-nowrap shrink-0"
          >
            Our Story
          </a>
          <button
            onClick={hasActiveTrackedOrder ? onOpenTrackOrder : handleOrderHistoryClick}
            className={`whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 transition-all ${
              hasActiveTrackedOrder
                ? 'px-2.5 py-1 rounded-lg bg-[#5B4632]/90 border border-[#F4D9A0]/60 text-[#F4D9A0] hover:bg-[#725941] animate-track-pulse'
                : 'hover:text-[#F4D9A0]'
            }`}
            title={
              hasActiveTrackedOrder
                ? `Live delivery tracking active${activeTrackedOrderNumber ? ` (#${activeTrackedOrderNumber})` : ''} — Click to view status`
                : isCustomerAuthenticated
                  ? 'View your order history'
                  : 'Track orders by phone or order ID'
            }
          >
            {hasActiveTrackedOrder ? (
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
            ) : (
              <History className="w-4 h-4 text-[#F4D9A0]" />
            )}
            <span>{hasActiveTrackedOrder ? 'Track Order' : 'Order History'}</span>
          </button>
        </nav>

        {/* Zone 3: Primary Action & Badges */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* Customer Portal Button (Logged in vs Google Sign In) */}
          {isCustomerAuthenticated && customer ? (
            <button
              onClick={() => (isProfileComplete ? openAccountModal('profile') : openRegistrationModal())}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                isBirthdayToday || hasBirthdayOffer
                  ? 'bg-gradient-to-r from-[#C8792C] to-[#B46A21] text-white border border-[#F4D9A0] shadow-sm shadow-[#C8792C]/30'
                  : 'bg-[#5B4632] hover:bg-[#725941] text-[#F4D9A0] border border-[#725941]'
              }`}
              title={isProfileComplete ? 'My Account & Order History' : 'Complete Customer Registration'}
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
            onClick={onOpenCart}
            aria-label="Shopping Cart"
            className="relative flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-sm transition-all duration-150 shadow-md shadow-[#C8792C]/20 active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4 text-[#F4D9A0]" />
            <span>Bag</span>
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
      {/* MOBILE NAVIGATION HEADER (MD:HIDDEN - 3 STRUCTURED ROWS)        */}
      {/* Fits completely inside 320px–430px with ZERO side overflow     */}
      {/* ============================================================== */}
      <div className="md:hidden px-2.5 py-2 space-y-1.5 w-full max-w-full">
        {/* ROW 1: Website Logo, Search (Find Items), Sign In, Cart (Bag) */}
        <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
          {/* Logo */}
          <a
            href="/"
            className="text-sm xs:text-base font-serif font-bold tracking-tight text-[#F4D9A0] hover:text-white transition-colors truncate shrink min-w-0"
            title="Sri Sathya Sai Mess"
          >
            Sri Sathya Sai Mess
          </a>

          {/* Quick Actions Cluster */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Sign In / Customer Account */}
            {isCustomerAuthenticated && customer ? (
              <button
                onClick={() => (isProfileComplete ? openAccountModal('profile') : openRegistrationModal())}
                className={`min-h-[34px] flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer shrink-0 ${
                  isBirthdayToday || hasBirthdayOffer
                    ? 'bg-gradient-to-r from-[#C8792C] to-[#B46A21] text-white border border-[#F4D9A0] shadow-2xs'
                    : 'bg-[#5B4632] hover:bg-[#725941] text-[#F4D9A0] border border-[#725941]'
                }`}
                title={isProfileComplete ? 'My Account' : 'Complete Registration'}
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
                <span className="max-w-[60px] truncate">
                  {customer.full_name.split(' ')[0]}
                </span>
              </button>
            ) : isCustomerAuthLoading ? (
              <div
                className="min-h-[34px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#5B4632]/70 text-[#F4D9A0]/80 border border-[#725941]/60 text-[11px] font-medium shrink-0"
                aria-label="Restoring login session"
              >
                <User className="w-3.5 h-3.5 text-[#F4D9A0]/70 shrink-0 animate-pulse" />
                <span>...</span>
              </div>
            ) : (
              <button
                onClick={() => openAuthModal('otp')}
                className="min-h-[34px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#5B4632] hover:bg-[#725941] text-white border border-[#725941] text-[11px] font-semibold transition-all cursor-pointer shrink-0 active:scale-95 shadow-2xs"
                title="Login / Create Your Account"
              >
                <User className="w-3.5 h-3.5 text-[#F4D9A0] shrink-0" />
                <span>Login</span>
              </button>
            )}

            {/* Cart / Bag Button */}
            <button
              onClick={onOpenCart}
              aria-label="Shopping Cart"
              className="min-h-[34px] relative flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-[11px] transition-all shadow-xs active:scale-95 shrink-0 cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0 text-[#F4D9A0]" />
              <span>Bag</span>
              {totalCount > 0 && (
                <span className="bg-[#3F3021] text-[#F4D9A0] text-[10px] px-1 py-0.2 rounded-full font-bold ml-0.5 tabular-nums">
                  {totalCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ROW 2: Reviews */}
        <div className="grid grid-cols-1 gap-1 w-full">
          <a
            href="#reviews"
            className="min-h-[32px] py-1.5 px-1 text-[11px] font-semibold text-[#FBF0D8] hover:text-[#F4D9A0] bg-[#5B4632]/80 hover:bg-[#725941] border border-[#725941]/50 rounded-lg text-center flex items-center justify-center transition-colors truncate"
          >
            Reviews
          </a>
        </div>
      </div>
    </header>
  );
};
