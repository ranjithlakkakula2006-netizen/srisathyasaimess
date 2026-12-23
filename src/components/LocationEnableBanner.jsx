import React, { useState, useEffect, useRef } from 'react';
import {
  MapPinOff,
  Loader2,
  CheckCircle2,
  X,
  Lock,
  Navigation,
  RefreshCw,
} from 'lucide-react';
import { useLocation } from '../hooks/useLocation';

/**
 * Simple English & Telugu i18n dictionary (easy to extend with more languages).
 */
export const LOCATION_BANNER_I18N = {
  en: {
    bannerTitle: 'Device location not enabled',
    bannerSubtitle: 'Enable for a better delivery experience',
    enableBtn: 'Enable',
    locating: 'Detecting...',
    toastDetected: 'Location detected',
    deniedTitle: 'Location Permission Blocked',
    deniedMessage: 'Allow location access so we can detect your delivery address accurately.',
    deniedStep: 'Tap the lock icon in the address bar > Permissions > Location > Allow',
    gpsOffTitle: 'Android Phone Location is OFF',
    gpsOffMessage:
      "Please turn ON your Android phone's Location (GPS) from Quick Settings (swipe down from the top) or Phone Settings > Location, then return here.",
    openSettingsBtn: 'Open Android Location Settings',
    browserSettingsNote:
      'Android browsers block websites from opening the phone Settings app automatically. Turn ON Location from your phone Quick Settings shade — we detect it automatically.',
    autoRetryHint: 'We will check automatically as soon as your phone Location turns ON.',
    tryAgainBtn: 'I turned ON Location — Check now',
    closeLabel: 'Close',
    langToggle: 'తెలుగు',
  },
  te: {
    bannerTitle: 'లొకేషన్ ఆన్ చేయలేదు',
    bannerSubtitle: 'సరైన డెలివరీ కోసం లొకేషన్ ఆన్ చేయండి',
    enableBtn: 'ఆన్ చేయండి',
    locating: 'వెతుకుతోంది...',
    toastDetected: 'లొకేషన్ గుర్తించబడింది',
    deniedTitle: 'లొకేషన్ అనుమతి ఆపివేయబడింది',
    deniedMessage: 'డెలివరీ చిరునామా కోసం క్రోమ్‌లో లొకేషన్ అనుమతించండి.',
    deniedStep: 'అడ్రస్ బార్‌లో లాక్ ఐకాన్ > Permissions > Location > Allow నొక్కండి',
    gpsOffTitle: 'ఫోన్ లొకేషన్ ఆఫ్‌లో ఉంది',
    gpsOffMessage:
      'పైనుండి స్వైప్ చేసి ఫోన్ Location (GPS) ఆన్ చేయండి లేదా Phone Settings > Location ఆన్ చేసి తిరిగి రండి.',
    openSettingsBtn: 'Android లొకేషన్ సెట్టింగ్స్ తెరవండి',
    browserSettingsNote:
      'బ్రౌజర్ ద్వారా ఫోన్ సెట్టింగ్స్ ఆటోమేటిక్‌గా తెరవబడవు. Quick Settings నుండి Location ఆన్ చేయండి — మేము ఆటోమేటిక్‌గా గుర్తిస్తాము.',
    autoRetryHint: 'ఫోన్ లొకేషన్ ఆన్ చేసిన వెంటనే ఆటోమేటిక్‌గా చెక్ అవుతుంది.',
    tryAgainBtn: 'లొకేషన్ ఆన్ చేశాను — చెక్ చేయండి',
    closeLabel: 'మూసివేయి',
    langToggle: 'EN',
  },
};

/**
 * Reverse-geocodes GPS coordinates into a human-readable address using
 * the Google Maps Geocoding API (key from import.meta.env.VITE_GOOGLE_MAPS_API_KEY).
 */
async function reverseGeocodeWithGoogle(latitude, longitude) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;

  try {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json` +
      `?latlng=${encodeURIComponent(latitude)},${encodeURIComponent(longitude)}` +
      `&key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.status === 'OK' && Array.isArray(data.results) && data.results.length > 0) {
      return data.results[0].formatted_address || null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Blinkit-style pink/red location banner with green Enable button,
 * green "Location detected" toast, Google Maps reverse geocoding,
 * English/Telugu text toggle, and accessible Android Chrome bottom sheets.
 */
export function LocationEnableBanner({
  onLocationDetected,
  onAddressResolved,
  initialLanguage = 'en',
  className = '',
}) {
  const { status, coords, error, hasNativeBridge, requestLocation, openAndroidLocationSettings } =
    useLocation();
  const [lang, setLang] = useState(initialLanguage === 'te' ? 'te' : 'en');
  const [showToast, setShowToast] = useState(false);
  const [dismissedSheetStatus, setDismissedSheetStatus] = useState(null);
  const lastHandledCoordKeyRef = useRef(null);
  const toastTimerRef = useRef(null);

  const t = LOCATION_BANNER_I18N[lang] || LOCATION_BANNER_I18N.en;

  // Reset bottom-sheet dismissal whenever a new attempt begins or status changes
  useEffect(() => {
    if (status === 'loading' || status === 'granted') {
      setDismissedSheetStatus(null);
    }
  }, [status]);

  // Handle successful location fix: toast + Google Maps reverse geocoding + callback
  useEffect(() => {
    if (status !== 'granted' || !coords) return;
    const coordKey = `${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`;
    if (lastHandledCoordKeyRef.current === coordKey) return;
    lastHandledCoordKeyRef.current = coordKey;

    setShowToast(true);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setShowToast(false);
    }, 3500);

    let cancelled = false;

    const finalize = async () => {
      const address = await reverseGeocodeWithGoogle(coords.latitude, coords.longitude);
      if (cancelled) return;

      if (address && typeof onAddressResolved === 'function') {
        onAddressResolved(address);
      }
      if (typeof onLocationDetected === 'function') {
        onLocationDetected({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          address: address || null,
        });
      }
    };

    finalize();

    return () => {
      cancelled = true;
    };
  }, [status, coords, onAddressResolved, onLocationDetected]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showDeniedSheet = status === 'denied' && dismissedSheetStatus !== 'denied';
  const showGpsOffSheet =
    (status === 'unavailable' || status === 'timeout') &&
    dismissedSheetStatus !== status;

  return (
    <>
      {/* Green confirmation toast on success */}
      {showToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[140] px-4 py-2.5 rounded-full bg-emerald-600 text-white shadow-lg flex items-center gap-2 text-xs sm:text-sm font-bold whitespace-nowrap"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t.toastDetected}</span>
        </div>
      )}

      {/* Pink/Red Blinkit-style banner (shown whenever status is not "granted") */}
      {status !== 'granted' && (
        <div
          role="region"
          aria-label="Enable device location"
          className={`w-full rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-3 flex items-center justify-between gap-3 shadow-xs ${className}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0">
              <MapPinOff className="w-5 h-5 text-rose-600" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-rose-950 truncate">
                {t.bannerTitle}
              </p>
              <p className="text-[11px] sm:text-xs text-rose-800 leading-snug">
                {status === 'unsupported' && error ? error : t.bannerSubtitle}
              </p>
              <button
                type="button"
                onClick={() => setLang((prev) => (prev === 'en' ? 'te' : 'en'))}
                aria-label="Switch language between English and Telugu"
                className="mt-0.5 text-[11px] font-semibold text-rose-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 cursor-pointer"
              >
                {t.langToggle}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDismissedSheetStatus(null);
              requestLocation();
            }}
            disabled={status === 'loading' || status === 'unsupported'}
            aria-label={t.enableBtn}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shrink-0 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed"
          >
            {status === 'loading' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{t.locating}</span>
              </>
            ) : (
              <span>{t.enableBtn}</span>
            )}
          </button>
        </div>
      )}

      {/* Bottom-Sheet Modal: Permission Denied (Android Chrome instructions) */}
      {showDeniedSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="loc-denied-title"
          className="fixed inset-0 z-[135] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDismissedSheetStatus('denied');
          }}
        >
          <div className="w-full sm:max-w-md bg-white text-stone-900 rounded-t-3xl sm:rounded-2xl p-5 pb-6 space-y-4 shadow-2xl border-t sm:border border-stone-200">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5 text-rose-600" aria-hidden="true" />
                </div>
                <h2 id="loc-denied-title" className="text-base font-bold text-stone-900">
                  {t.deniedTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDismissedSheetStatus('denied')}
                aria-label={t.closeLabel}
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-stone-500 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-stone-500 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <p className="text-sm text-stone-600 leading-relaxed">{t.deniedMessage}</p>

            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm font-semibold text-rose-900 leading-relaxed">
              {t.deniedStep}
            </div>

            <button
              type="button"
              onClick={() => {
                setDismissedSheetStatus(null);
                requestLocation();
              }}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <Navigation className="w-4 h-4" aria-hidden="true" />
              <span>{t.tryAgainBtn}</span>
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Sheet Modal: Position Unavailable / Timeout (Phone GPS OFF) */}
      {showGpsOffSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="loc-gpsoff-title"
          className="fixed inset-0 z-[135] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDismissedSheetStatus(status);
          }}
        >
          <div className="w-full sm:max-w-md bg-white text-stone-900 rounded-t-3xl sm:rounded-2xl p-5 pb-6 space-y-4 shadow-2xl border-t sm:border border-stone-200">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                  <MapPinOff className="w-5 h-5 text-amber-700" aria-hidden="true" />
                </div>
                <h2 id="loc-gpsoff-title" className="text-base font-bold text-stone-900">
                  {t.gpsOffTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDismissedSheetStatus(status)}
                aria-label={t.closeLabel}
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-stone-500 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-stone-500 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm font-medium text-amber-950 leading-relaxed">
              {t.gpsOffMessage}
            </div>

            <p className="text-xs text-stone-500">{t.autoRetryHint}</p>

            {hasNativeBridge ? (
              <button
                type="button"
                onClick={() => {
                  setDismissedSheetStatus(null);
                  openAndroidLocationSettings();
                }}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
              >
                <Navigation className="w-4 h-4" aria-hidden="true" />
                <span>{t.openSettingsBtn}</span>
              </button>
            ) : (
              <p className="text-[11px] text-amber-900 bg-amber-50/70 border border-amber-200/80 rounded-lg px-3 py-2 leading-relaxed">
                {t.browserSettingsNote}
              </p>
            )}

            <button
              type="button"
              onClick={() => {
                setDismissedSheetStatus(null);
                requestLocation();
              }}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>{t.tryAgainBtn}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default LocationEnableBanner;
