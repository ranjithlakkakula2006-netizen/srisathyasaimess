import React, { useEffect, useRef } from 'react';
import {
  MapPin,
  Lock,
  Navigation,
  RefreshCw,
  Loader2,
  AlertTriangle,
  X,
  Info,
  Settings,
} from 'lucide-react';
import { useLocation } from '../context/LocationContext';
import { LocationLanguage } from '../utils/locationI18n';

const LANGUAGES: Array<{ code: LocationLanguage; label: string }> = [
  { code: 'en', label: 'EN' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'hi', label: 'हिन्दी' },
];

export const LocationPermissionModal: React.FC = () => {
  const {
    isPermissionModalOpen,
    locationVerified,
    isLocationEnabled,
    isRequesting,
    modalError,
    language,
    maxRadiusKm,
    showManualSettingsGuide,
    t,
    setLanguage,
    closePermissionModal,
    turnOnLocation,
    retryLocation,
    openLocationSettings,
  } = useLocation();

  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isPermissionModalOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    const getFocusableElements = (): HTMLElement[] => {
      const selector =
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
      return Array.from(dialogEl.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null
      );
    };

    const focusTimer = setTimeout(() => {
      const focusables = getFocusableElements();
      const firstAction = focusables.find((el) => el.dataset.primaryAction === 'true');
      if (firstAction) {
        firstAction.focus();
      } else if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogEl.focus();
      }
    }, 30);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePermissionModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getFocusableElements();
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !dialogEl.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialogEl.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [isPermissionModalOpen, closePermissionModal]);

  if (!isPermissionModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/65 backdrop-blur-[3px] flex items-center justify-center p-4 overflow-y-auto"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closePermissionModal();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gps-prompt-heading"
        aria-describedby="gps-prompt-message"
        tabIndex={-1}
        className="w-full max-w-[420px] rounded-3xl bg-[#231F1B] text-[#FFFBF5] shadow-[0_24px_64px_rgba(0,0,0,0.65)] border border-amber-500/25 overflow-hidden animate-location-modal-in outline-none my-auto"
      >
        {/* Top Bar: Language Toggle & Close */}
        <div className="px-6 pt-5 pb-2 flex items-center justify-between gap-2">
          <div
            className="flex items-center gap-1 bg-white/8 rounded-lg p-0.5 border border-white/10"
            role="group"
            aria-label="Select language"
          >
            {LANGUAGES.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => setLanguage(lang.code)}
                className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  language === lang.code
                    ? 'bg-[#E5A93C] text-[#1A120B]'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                {lang.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={closePermissionModal}
            aria-label="Close popup"
            className="w-9 h-9 rounded-xl bg-white/8 hover:bg-white/15 flex items-center justify-center text-stone-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Content */}
        <div className="px-6 pt-3 pb-6 text-center">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[#E5A93C]/15 border border-[#E5A93C]/40 flex items-center justify-center mb-4">
            <MapPin className="w-8 h-8 text-[#E5A93C]" aria-hidden="true" />
          </div>

          <h2
            id="gps-prompt-heading"
            className="text-xl font-bold font-serif text-white tracking-tight mb-2"
          >
            {t.locationPromptTitle}
          </h2>

          <p
            id="gps-prompt-message"
            className="text-sm sm:text-[15px] text-amber-100 font-medium leading-relaxed mb-4"
          >
            {t.locationPromptMessage}
          </p>

          {/* Honest browser GPS explanation */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 text-left flex items-start gap-2.5 mb-4">
            <Info className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-stone-300 leading-relaxed">{t.locationHonestNote}</p>
          </div>

          {/* Error Helper Instructions (Phone GPS OFF / Browser Permission Denied / Insecure Context) */}
          {modalError && (
            <div className="mb-4 p-4 rounded-2xl bg-amber-950/60 border border-amber-400/45 space-y-3 text-left">
              <div className="flex items-start gap-2.5">
                {modalError === 'permission_denied' ? (
                  <Lock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Navigation className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-1">
                  <p className="text-xs font-bold text-amber-200">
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
                  <p className="text-xs text-stone-200 leading-relaxed">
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
                <button
                  type="button"
                  onClick={openLocationSettings}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#E5A93C]" />
                  <span>{t.openLocationSettingsBtn}</span>
                </button>
              )}

              {showManualSettingsGuide && (
                <ol className="space-y-1 text-[11px] text-stone-200 list-decimal list-inside leading-relaxed pt-1 border-t border-white/10">
                  {t.quickSettingsSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              )}

              <button
                type="button"
                data-primary-action="true"
                onClick={retryLocation}
                disabled={isRequesting}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#E5A93C] hover:bg-[#F0B84D] text-[#1A120B] font-bold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${isRequesting ? 'animate-spin' : ''}`} />
                <span>{t.retryLocationBtn}</span>
              </button>
            </div>
          )}

          {/* Primary Action Buttons */}
          <div className="space-y-2.5">
            {!modalError && (
              <button
                type="button"
                data-primary-action="true"
                onClick={turnOnLocation}
                disabled={isRequesting}
                className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-[#C8792C] hover:bg-[#D98838] active:scale-[0.99] disabled:opacity-60 text-white font-bold text-base shadow-lg shadow-black/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isRequesting ? (
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                ) : (
                  <Navigation className="w-5 h-5 shrink-0" />
                )}
                <span>{t.turnOnLocationBtn}</span>
              </button>
            )}

            <button
              type="button"
              onClick={closePermissionModal}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-stone-200 font-semibold text-sm transition-colors cursor-pointer"
            >
              {t.dontAllow}
            </button>
          </div>

          <p className="mt-4 text-[11px] text-stone-400">
            Delivery from Sri Sathya Sai Mess, Alair · ₹7 per km (no distance limit)
          </p>
        </div>
      </div>
    </div>
  );
};

export const OutOfRangeModal: React.FC = () => {
  return null;
};
