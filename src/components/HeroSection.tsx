import React, { useRef, useEffect } from 'react';
import { Search, MessageCircle, Phone } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { buildQuickWhatsAppOrderUrl, getOwnerTelHref } from '../utils/whatsappOrder';
import { prefersReducedMotion } from '../utils/scrollReveal';

interface HeroSectionProps {
  onExploreMenu: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  vegFilter: 'all' | 'veg' | 'non-veg';
  onVegFilterChange: (filter: 'all' | 'veg' | 'non-veg') => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  onExploreMenu,
  searchQuery,
  onSearchChange,
  vegFilter,
  onVegFilterChange,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);

  const { cart, subtotal, deliveryFee, finalTotal, distanceKm, ratePerKm, confirmedAddress, userCoords } = useCart();
  const { latitude, longitude, detectedAddress, distanceKm: gateDistKm, deliveryCharge: gateFee, ratePerKm: gateRate, canOrder, notifyOrderBlocked } = useLocation();
  const { customer } = useCustomerAuth();

  const effectiveCoords =
    userCoords ||
    (typeof latitude === 'number' && typeof longitude === 'number' ? { latitude, longitude } : null);
  const quickWhatsAppUrl = buildQuickWhatsAppOrderUrl({
    cart,
    subtotal,
    deliveryFee: deliveryFee || gateFee,
    finalTotal: finalTotal || subtotal + (deliveryFee || gateFee),
    distanceKm: distanceKm ?? gateDistKm,
    ratePerKm: ratePerKm || gateRate,
    customerName: customer?.full_name,
    customerPhone: customer?.phone || customer?.whatsapp_number,
    deliveryAddress: confirmedAddress || detectedAddress,
    coords: effectiveCoords,
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (prefersReducedMotion()) {
      video.pause();
      return;
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Ignore browser autoplay policy rejections before user interaction
      });
    }
  }, []);

  return (
    <section className="relative h-[calc(100svh-50px)] md:h-[calc(100svh-72px)] lg:h-[100svh] min-h-[540px] max-h-[900px] w-full overflow-hidden flex flex-col justify-end lg:flex-row lg:items-end bg-[#080503] lg:bg-[#2A1F15] text-[#FBF0D8] border-b border-[#5B4632]">
      {/* Full-screen background stage: medium-zoom full blend on mobile, full-bleed 1080p on desktop */}
      <div className="absolute inset-0 w-full h-full z-0 overflow-hidden bg-[#080503]">
        <video
          ref={videoRef}
          src="/images/hero-biryani.mp4"
          poster="/images/hero-biryani-poster.jpg"
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          className="absolute top-0 inset-x-0 w-full h-[72%] sm:h-[76%] lg:inset-0 lg:h-full object-cover object-[center_45%] lg:object-center contrast-[1.04] saturate-[1.06] pointer-events-none"
        />

        {/* Seamless studio vignette merging the video smoothly across the full mobile screen & behind the menu card */}
        <div className="absolute inset-x-0 top-0 h-16 z-10 bg-gradient-to-b from-[#080503]/55 to-transparent lg:hidden pointer-events-none" />
        <div className="absolute inset-x-0 top-[46%] bottom-0 z-10 bg-gradient-to-t from-[#080503] via-[#080503]/80 to-transparent lg:hidden pointer-events-none" />
        <div className="hidden lg:block absolute inset-0 z-10 bg-gradient-to-tl from-[#2A1F15]/70 via-[#2A1F15]/15 to-transparent pointer-events-none" />
      </div>

        <div className="relative z-20 max-w-7xl lg:max-w-[1440px] mx-auto px-3 pb-4 sm:px-6 sm:pb-6 lg:px-6 lg:pb-5 lg:pt-6 w-full">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            {/* Compact Menu Search, Dietary Filters & Direct Order Controls */}
            <div className="lg:col-start-8 lg:col-span-5 space-y-2 sm:space-y-3 bg-gradient-to-br from-white/[0.14] via-white/[0.06] to-[#1A120B]/[0.28] backdrop-blur-xl backdrop-saturate-150 p-3 sm:p-5 rounded-2xl border border-white/25 ring-1 ring-inset ring-white/15 shadow-[0_18px_45px_rgba(0,0,0,0.45)] min-w-0 max-w-md lg:max-w-lg mx-auto lg:ml-auto lg:mr-0 w-full animate-hero-card-in">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-semibold text-[#F4D9A0] tracking-wider uppercase mb-0.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
                  <span>Authentic Kitchen</span>
                  <span aria-hidden="true">·</span>
                  <span>Fresh Daily</span>
                </div>
                <h1 className="text-lg sm:text-2xl lg:text-3xl font-serif font-bold text-[#FDF9EE] tracking-tight text-balance drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]">
                  Our Mess Menu
                </h1>
                <p className="hidden sm:block text-xs text-[#F7F1E8] mt-1 max-w-md leading-relaxed drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)]">
                  Unlimited Banana Leaf Meals &amp; rich bone-in Mutton &amp; Boti Curries.
                </p>
              </div>

              <div className="flex flex-col gap-2 w-full">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onExploreMenu();
                    }}
                    className="flex items-center w-full sm:flex-1 min-w-0"
                  >
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => onSearchChange(e.target.value)}
                        placeholder="Search biryani, curries, meals..."
                        className="w-full pl-8 pr-6 py-1.5 text-xs bg-white/90 backdrop-blur-sm border border-white/40 rounded-lg text-[#3D2D1F] placeholder-stone-400 focus:outline-hidden focus:border-[#C8792C] focus:ring-1 focus:ring-[#C8792C] transition-colors shadow-2xs min-h-[34px] sm:min-h-[38px]"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => onSearchChange('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-stone-400 hover:text-stone-700 cursor-pointer p-0.5"
                          title="Clear search"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </form>

                  {/* Compact Veg / Non-Veg Toggle Buttons */}
                  <div className="grid grid-cols-3 sm:flex items-center bg-black/25 backdrop-blur-md border border-white/20 p-0.5 rounded-lg text-[11px] font-medium w-full sm:w-auto gap-0.5 sm:gap-0 shrink-0">
                    <button
                      type="button"
                      onClick={() => onVegFilterChange('all')}
                      className={`min-h-[28px] sm:min-h-[32px] px-2 py-1 rounded-md transition-all whitespace-nowrap cursor-pointer text-center flex items-center justify-center ${
                        vegFilter === 'all'
                          ? 'bg-white text-[#5B4632] shadow-xs font-bold'
                          : 'text-[#EFE8DF] hover:text-white'
                      }`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => onVegFilterChange('non-veg')}
                      className={`min-h-[28px] sm:min-h-[32px] px-2 py-1 rounded-md transition-all whitespace-nowrap cursor-pointer flex items-center justify-center gap-1 ${
                        vegFilter === 'non-veg'
                          ? 'bg-white text-red-800 shadow-xs font-bold'
                          : 'text-[#EFE8DF] hover:text-white'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                      <span>Non-Veg</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onVegFilterChange('veg')}
                      className={`min-h-[28px] sm:min-h-[32px] px-2 py-1 rounded-md transition-all whitespace-nowrap cursor-pointer flex items-center justify-center gap-1 ${
                        vegFilter === 'veg'
                          ? 'bg-white text-emerald-800 shadow-xs font-bold'
                          : 'text-[#EFE8DF] hover:text-white'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                      <span>Veg</span>
                    </button>
                  </div>
                </div>

                {/* Compact Side-by-Side WhatsApp Order & Owner Contact Buttons */}
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <a
                    href={quickWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (!canOrder) {
                        e.preventDefault();
                        notifyOrderBlocked(true);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white font-bold text-[11px] sm:text-xs shadow-md border border-emerald-400/40 transition-all whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Order on WhatsApp</span>
                  </a>
                  <a
                    href={getOwnerTelHref()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.98] text-white font-bold text-[11px] sm:text-xs shadow-md border border-[#F4D9A0]/40 transition-all whitespace-nowrap"
                    title="Call Sri Sathya Sai Mess Owner"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" />
                    <span>Contact</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
    </section>
  );
};
