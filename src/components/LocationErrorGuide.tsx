import React, { useState } from 'react';
import {
  MapPin,
  MapPinOff,
  Crosshair,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  Navigation,
} from 'lucide-react';
import {
  getDevicePlatform,
  hasNativeAndroidLocationBridge,
  tryOpenDeviceLocationSettings,
  GeolocationDiagnostics,
} from '../utils/locationService';

export type LocationErrorGuideMode =
  | 'iframe_blocked'
  | 'gps_disabled'
  | 'permission_denied'
  | 'permission_blocked'
  | 'location_unavailable'
  | 'timeout'
  | 'network_error';

interface LocationErrorGuideProps {
  mode: LocationErrorGuideMode;
  onRetry: () => void;
  onEnableLocation?: () => void;
  onOpenedSettings?: () => void;
  isRetrying?: boolean;
  retryLabel?: string;
  hideRetryButton?: boolean;
  hasRetried?: boolean;
  diagnostics?: GeolocationDiagnostics | null;
}

export const LocationErrorGuide: React.FC<LocationErrorGuideProps> = ({
  mode,
  onRetry,
  onEnableLocation,
  onOpenedSettings,
  isRetrying = false,
  retryLabel,
  hideRetryButton = false,
  hasRetried = false,
  diagnostics,
}) => {
  const [showBrowserGuide, setShowBrowserGuide] = useState(false);
  const platform = getDevicePlatform();
  const hasNativeBridge = hasNativeAndroidLocationBridge();
  const guideVisible = showBrowserGuide || hasRetried;

  const handleEnableLocationClick = () => {
    onOpenedSettings?.();
    if (onEnableLocation) {
      if (!hasNativeBridge) {
        setShowBrowserGuide(true);
      }
      onEnableLocation();
      return;
    }
    const res = tryOpenDeviceLocationSettings();
    if (!res.attemptedNativeBridge) {
      setShowBrowserGuide(true);
      onRetry();
    }
  };

  const handleRetryClick = () => {
    onOpenedSettings?.();
    if (!hasNativeBridge) {
      setShowBrowserGuide(true);
    }
    onRetry();
  };

  // Internet connection unavailable
  if (mode === 'network_error') {
    const btnLabel = retryLabel || 'RETRY';
    return (
      <div className="space-y-4 text-center">
        <div className="w-16 h-16 rounded-full bg-red-50 border-2 border-red-200 flex items-center justify-center mx-auto">
          <WifiOff className="w-8 h-8 text-red-600" />
        </div>

        <div className="space-y-1.5">
          <h2
            id="location-gate-title"
            className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
          >
            Internet Connection Unavailable
          </h2>
          <p className="text-xs sm:text-sm text-[#5B4632] leading-relaxed">
            Please turn ON Wi-Fi or mobile data and tap {btnLabel} to continue ordering.
          </p>
        </div>

        {!hideRetryButton && (
          <button
            type="button"
            onClick={handleRetryClick}
            disabled={isRetrying}
            className="w-full min-h-[48px] px-5 py-3 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm shadow-md"
          >
            <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
            <span>{btnLabel}</span>
          </button>
        )}
      </div>
    );
  }

  // Embedded Preview / Frame Permissions Policy blocked browser geolocation
  if (mode === 'iframe_blocked') {
    const allowBtnLabel = retryLabel || 'RETRY';
    const currentHref = typeof window !== 'undefined' ? window.location.href : '';
    return (
      <div className="space-y-4 text-center">
        <div className="w-16 h-16 rounded-full bg-amber-50 border-2 border-[#C8792C]/40 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-8 h-8 text-[#C8792C]" />
        </div>

        <div className="space-y-1.5">
          <h2
            id="location-gate-title"
            className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
          >
            Open Website Directly in Browser
          </h2>
          <p className="text-xs sm:text-sm text-[#5B4632] leading-relaxed">
            This embedded preview frame restricts browser GPS access (Permissions Policy). Open the website URL directly in Chrome or the Android WebView app so device location can be requested.
          </p>
        </div>

        {!hideRetryButton && (
          <button
            type="button"
            onClick={handleRetryClick}
            disabled={isRetrying}
            className="w-full min-h-[48px] px-5 py-3 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm shadow-md"
          >
            <Navigation className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
            <span>{allowBtnLabel}</span>
          </button>
        )}

        <div className="p-3.5 bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl text-left text-[11px] text-[#4B3929] space-y-1.5 leading-relaxed">
          <p className="font-bold text-[#3D2D1F]">Why is the browser prompt blocked here?</p>
          <p>
            Chrome disables <code className="font-mono text-[#9A4D09]">navigator.geolocation</code> inside preview iframes that lack location delegation. Open your direct HTTPS website link in a Chrome tab:
          </p>
          {currentHref && (
            <p className="font-mono text-[10px] bg-white border border-[#DFCFC0] rounded-lg px-2.5 py-1.5 break-all select-all text-[#3D2D1F]">
              {currentHref}
            </p>
          )}
        </div>
      </div>
    );
  }

  // Device GPS / Location Services OFF (GPS_DISABLED / POSITION_UNAVAILABLE / TIMEOUT)
  if (mode === 'gps_disabled' || mode === 'location_unavailable' || mode === 'timeout') {
    const retryBtnLabel = retryLabel || 'RETRY';
    return (
      <div className="space-y-4 text-center">
        <div className="w-16 h-16 rounded-full bg-amber-50 border-2 border-[#C8792C]/40 flex items-center justify-center mx-auto">
          <MapPinOff className="w-8 h-8 text-[#C8792C]" />
        </div>

        <div className="space-y-1.5">
          <h2
            id="location-gate-title"
            className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
          >
            Device Location Disabled
          </h2>
          <p className="text-xs sm:text-sm text-[#5B4632] leading-relaxed font-medium">
            Your device location is turned OFF. Please enable Device Location to access Sri Sathya Sai Mess.
          </p>
        </div>

        <div className="p-3.5 bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl text-left text-xs text-[#4B3929] space-y-2 leading-relaxed">
          <p className="font-bold text-[#3D2D1F] text-[11px] uppercase tracking-wide flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#C8792C] shrink-0" />
            <span>
              {platform === 'ios'
                ? 'How to turn ON Location on iPhone:'
                : platform === 'desktop'
                ? 'How to turn ON Device Location:'
                : hasNativeBridge
                ? 'Enable Android Device Location:'
                : 'Enable Android Device Location (Browser Mode):'}
            </span>
          </p>

          {platform === 'ios' ? (
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#5B4632] font-medium pl-0.5">
              <li>Open iPhone <strong>Settings &rarr; Privacy &amp; Security &rarr; Location Services</strong>.</li>
              <li>Turn ON <strong>Location Services</strong> and allow <strong>Precise Location</strong> for Safari/Chrome.</li>
              <li>Return to the website and tap <strong>RETRY</strong>.</li>
            </ol>
          ) : platform === 'desktop' ? (
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#5B4632] font-medium pl-0.5">
              <li>Turn ON <strong>Location Services</strong> in your operating system settings.</li>
              <li>Allow location access in Chrome and turn ON Wi-Fi for accurate positioning.</li>
              <li>Return to the website and tap <strong>RETRY</strong>.</li>
            </ol>
          ) : hasNativeBridge ? (
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#5B4632] font-medium pl-0.5">
              <li>Tap <strong>ENABLE LOCATION</strong> below and select <strong>Turn on</strong> in the Android Location Accuracy dialog.</li>
              <li>Or swipe down to open <strong>Android Quick Settings</strong> and tap the <strong>Location</strong> tile to switch it ON.</li>
              <li>Return to the app — GPS status and coordinates are verified automatically, or tap <strong>RETRY</strong>.</li>
            </ol>
          ) : (
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#5B4632] font-medium pl-0.5">
              <li>Swipe down to open <strong>Android Quick Settings</strong>.</li>
              <li>Tap the <strong>Location</strong> tile to turn ON Device Location.</li>
              <li>Enable <strong>Google Location Accuracy</strong> in location settings.</li>
              <li>Return to Sri Sathya Sai Mess and tap <strong>RETRY</strong>.</li>
            </ol>
          )}

          {!hasNativeBridge && (guideVisible || platform === 'android') && (
            <p className="pt-1.5 border-t border-[#DFCFC0] text-[11px] font-semibold text-[#9A4D09] flex items-start gap-1.5">
              <Crosshair className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Browser JavaScript cannot directly switch on Android GPS or open the Quick Settings Location tile. Turn Location ON manually or open inside the companion Android app, then tap <strong>RETRY</strong>.
              </span>
            </p>
          )}
        </div>

        {!hideRetryButton && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleEnableLocationClick}
              disabled={isRetrying}
              className="w-full min-h-[48px] px-5 py-3 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm shadow-md"
            >
              <Navigation className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
              <span>ENABLE LOCATION</span>
            </button>

            <button
              type="button"
              onClick={handleRetryClick}
              disabled={isRetrying}
              className="w-full min-h-[44px] px-5 py-2.5 bg-[#FAF7F2] hover:bg-[#F3ECE2] active:scale-[0.98] border border-[#C8792C]/50 text-[#3D2D1F] font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm"
            >
              <RefreshCw className={`w-4 h-4 text-[#C8792C] ${isRetrying ? 'animate-spin' : ''}`} />
              <span>{retryBtnLabel}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // Permission Denied / Blocked
  const retryBtnLabel = retryLabel || 'RETRY';
  const isPermanentlyBlocked =
    mode === 'permission_blocked' || diagnostics?.permissionState === 'denied';

  return (
    <div className="space-y-4 text-center">
      <div className="w-16 h-16 rounded-full bg-red-50 border-2 border-red-200 flex items-center justify-center mx-auto">
        <ShieldAlert className="w-8 h-8 text-red-600" />
      </div>

      <div className="space-y-1.5">
        <h2
          id="location-gate-title"
          className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
        >
          Location Permission Required
        </h2>
        <p className="text-xs sm:text-sm text-[#5B4632] leading-relaxed font-medium">
          Location permission is required to access Sri Sathya Sai Mess.
        </p>
      </div>

      <div className="p-3.5 bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl text-left text-[11px] text-[#4B3929] space-y-1.5 leading-relaxed">
        <p className="font-bold text-[#3D2D1F]">
          {platform === 'ios'
            ? 'How to enable Location in Safari:'
            : hasNativeBridge
            ? 'How to allow Location in Android App:'
            : 'How to enable Location in Chrome Site Settings:'}
        </p>
        {isPermanentlyBlocked && (
          <p className="text-[#9A4D09] font-semibold">
            Location permission is currently blocked. Please enable it manually:
          </p>
        )}
        {platform === 'ios' ? (
          <p>
            Tap <strong>AA / Settings</strong> in the address bar &rarr;{' '}
            <strong>Website Settings &rarr; Location &rarr; Allow</strong>, then tap{' '}
            <strong>RETRY</strong>.
          </p>
        ) : hasNativeBridge ? (
          <ol className="list-decimal list-inside space-y-0.5 pl-0.5 font-medium">
            <li>Tap <strong>ENABLE LOCATION</strong> to allow Android Location permission and open Location Accuracy settings.</li>
            <li>Ensure the Quick Settings <strong>Location</strong> tile is ON, then return to the app.</li>
            <li>Tap <strong>RETRY</strong> to re-check GPS coordinates.</li>
          </ol>
        ) : (
          <ol className="list-decimal list-inside space-y-0.5 pl-0.5 font-medium">
            <li>Tap the lock / tune icon next to the website address bar (or open Chrome Menu &rarr; Settings &rarr; Site settings &rarr; Location).</li>
            <li>Select <strong>Location &rarr; Allow</strong> for this website, and turn ON the <strong>Location</strong> tile in Android Quick Settings.</li>
            <li>Tap <strong>RETRY</strong> below to continue.</li>
          </ol>
        )}
      </div>

      {!hideRetryButton && (
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={handleEnableLocationClick}
            disabled={isRetrying}
            className="w-full min-h-[48px] px-5 py-3 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm shadow-md"
          >
            <Navigation className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
            <span>ENABLE LOCATION</span>
          </button>

          <button
            type="button"
            onClick={handleRetryClick}
            disabled={isRetrying}
            className="w-full min-h-[44px] px-5 py-2.5 bg-[#FAF7F2] hover:bg-[#F3ECE2] active:scale-[0.98] border border-[#C8792C]/50 text-[#3D2D1F] font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 text-sm"
          >
            <RefreshCw className={`w-4 h-4 text-[#C8792C] ${isRetrying ? 'animate-spin' : ''}`} />
            <span>{retryBtnLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
};
