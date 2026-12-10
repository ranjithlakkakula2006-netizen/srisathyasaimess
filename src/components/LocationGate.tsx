import React from 'react';
import {
  MapPin,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  X,
  RefreshCw,
  Settings,
  Lock,
  Navigation,
  ShieldCheck,
  UtensilsCrossed,
  ExternalLink,
} from 'lucide-react';
import { useLocation } from '../context/LocationContext';
import { useCart } from '../context/CartContext';
import { LocationLanguage } from '../utils/locationI18n';

const LANGUAGES: Array<{ code: LocationLanguage; label: string }> = [
  { code: 'en', label: 'EN' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'hi', label: 'हिन्दी' },
];

interface LocationGateProps {
  isBypassed?: boolean;
  onOpenAdmin?: () => void;
}

export const LocationGate: React.FC<LocationGateProps> = ({
  isBypassed = false,
}) => {
  const {
    canOrder,
    isRequesting,
    modalError,
    showManualSettingsGuide,
    hasNativeBridge,
    language,
    toast,
    t,
    setLanguage,
    turnOnLocation,
    retryLocation,
    openLocationSettings,
    hideToast,
  } = useLocation();

  const shouldShowGate = !canOrder && !isBypassed;

  return (
    <>
      {/* Floating Top Status Pill while actively detecting GPS coordinates */}
      {isRequesting && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[95] px-4 py-2.5 rounded-full bg-[#231F1B] text-white border border-amber-500/40 shadow-[0_12px_32px_rgba(0,0,0,0.45)] flex items-center gap-2.5 text-xs sm:text-sm font-medium whitespace-nowrap animate-location-modal-in"
        >
          <Loader2 className="w-4 h-4 text-[#E5A93C] animate-spin shrink-0" />
          <span>{t.tryingToFind}</span>
        </div>
      )}

      {/* Status Toast */}
      {toast.visible && !isRequesting && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[95] max-w-[92vw] px-4 py-2.5 rounded-full shadow-[0_12px_32px_rgba(0,0,0,0.35)] flex items-center gap-2.5 text-xs sm:text-sm font-semibold animate-location-modal-in border ${
            toast.type === 'success'
              ? 'bg-emerald-700 text-white border-emerald-400/50'
              : toast.type === 'error'
              ? 'bg-red-700 text-white border-red-400/50'
              : 'bg-[#231F1B] text-white border-amber-400/50'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          )}
          <span className="truncate">{toast.message}</span>
          <button
            type="button"
            onClick={hideToast}
            aria-label="Close notification"
            className="p-0.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-Screen Mandatory GPS Location Activation Gate (blocks menu/cart/checkout until GPS is verified) */}
      {shouldShowGate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="location-gate-heading"
          className="fixed inset-0 z-[75] bg-[#1B1612] text-[#FFFBF5] overflow-y-auto flex flex-col"
        >
          {/* Quiet Top Bar: Restaurant Brand + Language Switcher + Admin Access */}
          <header className="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#E5A93C]/15 border border-[#E5A93C]/35 flex items-center justify-center shrink-0">
                <UtensilsCrossed className="w-4.5 h-4.5 text-[#E5A93C]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold font-serif text-[#FFFBF5] truncate">
                  Sri Sathya Sai Mess
                </p>
                <p className="text-[11px] text-stone-400 truncate">Alair, Telangana</p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                className="flex items-center gap-1 bg-white/6 rounded-lg p-0.5 border border-white/10"
                role="group"
                aria-label="Select language"
              >
                {LANGUAGES.map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => setLanguage(lang.code)}
                    className={`min-h-[30px] px-2.5 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      language === lang.code
                        ? 'bg-[#E5A93C] text-[#1A120B]'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>
          </header>

          {/* Single Centered Focal Activation Panel */}
          <main className="flex-1 flex items-center justify-center px-4 py-6 sm:py-10">
            <div className="w-full max-w-[460px] rounded-3xl bg-[#251E18] border border-amber-500/25 shadow-[0_24px_70px_rgba(0,0,0,0.55)] p-6 sm:p-8 text-center">
              {/* Visual Icon Anchor */}
              <div
                className={`w-20 h-20 mx-auto rounded-2xl flex items-center justify-center mb-5 border ${
                  modalError === 'permission_denied' || modalError === 'gps_off'
                    ? 'bg-amber-500/15 border-amber-400/45'
                    : 'bg-[#E5A93C]/15 border-[#E5A93C]/40'
                }`}
              >
                {modalError === 'permission_denied' ? (
                  <Lock className="w-9 h-9 text-amber-300" aria-hidden="true" />
                ) : (
                  <MapPin className="w-9 h-9 text-[#E5A93C]" aria-hidden="true" />
                )}
              </div>

              {/* MANDATORY GPS LOCATION ACTIVATION & ERROR STATES */}
              <div className="space-y-5">
                  <div className="space-y-2.5">
                    <h1
                      id="location-gate-heading"
                      className="text-2xl sm:text-[26px] font-bold font-serif text-white tracking-tight"
                    >
                      {t.gateTitle}
                    </h1>
                    <p className="text-sm sm:text-[15px] text-amber-100/95 font-medium leading-relaxed">
                      {t.gateSubtitle}
                    </p>
                    <p className="text-xs text-stone-400">
                      Menu, cart, and checkout unlock automatically once your GPS location is verified.
                    </p>
                  </div>

                  {/* GPS OFF / TIMEOUT / UNAVAILABLE / PERMISSION DENIED / INSECURE CONTEXT ERROR CARD */}
                  {modalError && (
                    <div
                      role="alert"
                      className="p-4 rounded-2xl bg-amber-950/60 border border-amber-400/45 text-left space-y-3"
                    >
                      <div className="flex items-start gap-2.5">
                        {modalError === 'permission_denied' ? (
                          <Lock className="w-4.5 h-4.5 text-amber-300 shrink-0 mt-0.5" />
                        ) : (
                          <Navigation className="w-4.5 h-4.5 text-amber-300 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1">
                          <p className="text-xs sm:text-sm font-bold text-amber-200">
                            {modalError === 'permission_denied'
                              ? t.permissionDeniedTitle
                              : modalError === 'iframe_blocked'
                              ? t.iframeBlockedTitle
                              : modalError === 'insecure_context'
                              ? t.insecureTitle
                              : modalError === 'timeout'
                              ? t.timeoutTitle
                              : modalError === 'unavailable'
                              ? t.unavailableTitle
                              : t.gpsOffTitle}
                          </p>
                          <p className="text-xs sm:text-[13px] text-stone-100 leading-relaxed">
                            {modalError === 'permission_denied'
                              ? t.permissionDeniedSteps
                              : modalError === 'iframe_blocked'
                              ? t.iframeBlockedSteps
                              : modalError === 'insecure_context'
                              ? t.insecureSteps
                              : modalError === 'timeout'
                              ? t.timeoutSteps
                              : modalError === 'unavailable'
                              ? t.unavailableSteps
                              : t.gpsOffSteps}
                          </p>
                        </div>
                      </div>

                      {(modalError === 'gps_off' ||
                        modalError === 'timeout' ||
                        modalError === 'unavailable') && (
                        <div className="pt-1 flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={openLocationSettings}
                            disabled={isRequesting}
                            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/18 active:scale-[0.99] border border-amber-400/35 text-white text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                          >
                            {isRequesting && showManualSettingsGuide ? (
                              <Loader2 className="w-4 h-4 text-[#E5A93C] animate-spin shrink-0" />
                            ) : (
                              <Settings className="w-4 h-4 text-[#E5A93C] shrink-0" />
                            )}
                            <span>{t.openLocationSettingsBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={retryLocation}
                            disabled={isRequesting}
                            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#E5A93C] hover:bg-[#F0B84D] text-[#1A120B] text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`w-4 h-4 shrink-0 ${isRequesting ? 'animate-spin' : ''}`}
                            />
                            <span>{t.retryLocationBtn}</span>
                          </button>
                        </div>
                      )}

                      {modalError === 'iframe_blocked' && typeof window !== 'undefined' && (
                        <div className="pt-1 flex flex-col sm:flex-row gap-2">
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#E5A93C] hover:bg-[#F0B84D] text-[#1A120B] font-bold text-sm transition-colors flex items-center justify-center gap-2"
                          >
                            <ExternalLink className="w-4 h-4 shrink-0" />
                            <span>{t.openDirectWebsiteBtn}</span>
                          </a>
                          <button
                            type="button"
                            onClick={retryLocation}
                            disabled={isRequesting}
                            className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`w-4 h-4 shrink-0 ${isRequesting ? 'animate-spin' : ''}`}
                            />
                            <span>{t.retryLocationBtn}</span>
                          </button>
                        </div>
                      )}

                      {modalError !== 'gps_off' &&
                        modalError !== 'timeout' &&
                        modalError !== 'unavailable' &&
                        modalError !== 'iframe_blocked' && (
                          <button
                            type="button"
                            onClick={retryLocation}
                            disabled={isRequesting}
                            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#E5A93C] hover:bg-[#F0B84D] text-[#1A120B] font-bold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`w-4 h-4 shrink-0 ${isRequesting ? 'animate-spin' : ''}`}
                            />
                            <span>Enable Your Location</span>
                          </button>
                        )}
                    </div>
                  )}

                  {/* Step-by-step Android Quick Settings Instructions */}
                  {(showManualSettingsGuide ||
                    modalError === 'gps_off' ||
                    modalError === 'timeout' ||
                    modalError === 'unavailable') && (
                    <div
                      className={`p-4 rounded-2xl text-left space-y-2.5 transition-colors border ${
                        showManualSettingsGuide
                          ? 'bg-[#E5A93C]/10 border-[#E5A93C]/50'
                          : 'bg-white/5 border-white/12'
                      }`}
                    >
                      <p className="text-xs font-bold text-[#E5A93C] uppercase tracking-wider">
                        {t.quickSettingsTitle}
                      </p>
                      <ol className="space-y-1.5 text-xs text-stone-200 list-decimal list-inside leading-relaxed">
                        {t.quickSettingsSteps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                      {!hasNativeBridge && (
                        <p className="text-[11px] text-stone-400 leading-relaxed pt-1 border-t border-white/10">
                          {t.browserSettingsNote}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Primary First-Screen Enable Location CTA */}
                  {!modalError && (
                    <button
                      type="button"
                      onClick={turnOnLocation}
                      disabled={isRequesting}
                      className="w-full min-h-[54px] px-6 py-3.5 rounded-xl bg-[#E5A93C] hover:bg-[#F0B84D] active:scale-[0.99] disabled:opacity-60 text-[#1A120B] font-bold text-base sm:text-lg shadow-lg shadow-black/35 transition-all flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      {isRequesting ? (
                        <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                      ) : (
                        <Navigation className="w-5 h-5 shrink-0" />
                      )}
                      <span>{t.enableLocationBtn}</span>
                    </button>
                  )}

                  <div className="flex items-start gap-2 text-left text-[11px] sm:text-xs text-stone-400 pt-1">
                    <ShieldCheck className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{t.locationHonestNote}</p>
                  </div>
                </div>
            </div>
          </main>

          {/* Quiet Footer */}
          <footer className="w-full max-w-4xl mx-auto px-4 sm:px-6 pb-5 pt-2 flex items-center justify-center text-xs text-stone-400">
            <span>Sri Sathya Sai Mess &middot; GPS-verified doorstep delivery</span>
          </footer>
        </div>
      )}
    </>
  );
};

export const DeliveryRadiusBanner: React.FC = () => {
  const {
    isLocationEnabled,
    isWithinDeliveryRadius,
    haversineDistanceKm,
    detectedAddress,
    t,
    openPermissionModal,
    isRequesting,
  } = useLocation();
  const { confirmedAddress } = useCart();

  const displayAddress = detectedAddress || confirmedAddress;

  if (!isLocationEnabled || !isWithinDeliveryRadius) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Delivery eligibility confirmed"
      className="bg-emerald-950 text-emerald-50 border-b border-emerald-700/60 px-3 sm:px-6 py-2.5 shadow-sm"
    >
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
          <CheckCircle2
            className="w-4.5 h-4.5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-bold text-white leading-snug">
              {t.withinRadiusSuccess}
              {haversineDistanceKm !== null && (
                <span className="ml-2 text-xs font-medium text-emerald-200 tabular-nums">
                  ({haversineDistanceKm.toFixed(1)} km from restaurant)
                </span>
              )}
            </p>
            {displayAddress && (
              <p className="text-[11px] sm:text-xs text-emerald-200/95 truncate max-w-2xl mt-0.5">
                Delivering to: {displayAddress}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={openPermissionModal}
          disabled={isRequesting}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-xs font-semibold transition-all cursor-pointer shrink-0 inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRequesting ? 'animate-spin' : ''}`} />
          <span>{t.updateLocationBtn}</span>
        </button>
      </div>
    </div>
  );
};
