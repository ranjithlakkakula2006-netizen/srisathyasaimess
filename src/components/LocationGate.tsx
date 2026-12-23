import React from 'react';
import {
  MapPin,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Navigation,
  X,
} from 'lucide-react';
import { useLocation } from '../context/LocationContext';
import { DELIVERY_RATE_PER_KM } from '../config/deliveryConfig';

interface LocationGateProps {
  isBypassed?: boolean;
  onOpenAdmin?: () => void;
}

export const LocationGate: React.FC<LocationGateProps> = ({ isBypassed = false }) => {
  const {
    isRequesting,
    isLocationEnabled,
    locationVerified,
    distanceKm,
    deliveryCharge,
    ratePerKm,
    toast,
    hideToast,
    openPermissionModal,
    retryLocation,
    locationJustDetected,
  } = useLocation();

  if (isBypassed) return null;

  const activeRate = ratePerKm > 0 ? ratePerKm : DELIVERY_RATE_PER_KM;
  const isVerified = locationVerified && isLocationEnabled && distanceKm !== null;
  const showStatusStrip = isRequesting || isVerified;

  // =========================================================================
  // NON-BLOCKING DELIVERY STATUS BAR & TOAST (No popup on first page load!)
  // =========================================================================
  return (
    <>
      {/* Top Delivery Pricing Bar */}
      <div className="w-full bg-[#1B1612] border-b border-[#5B4632] text-[#F4D9A0]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 text-xs sm:text-sm font-semibold">
            <MapPin className="w-4 h-4 text-[#C8792C] shrink-0" />
            <span className="truncate">
              Delivery available from Alair · ₹{activeRate}/km (No distance limit)
            </span>
          </div>

          <button
            type="button"
            onClick={isLocationEnabled ? retryLocation : openPermissionModal}
            disabled={isRequesting}
            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#3F3021] hover:bg-[#5B4632] border border-[#C8792C]/70 text-[#F4D9A0] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isRequesting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C8792C]" />
                <span>Checking...</span>
              </>
            ) : isLocationEnabled ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 text-[#C8792C]" />
                <span>Refresh location</span>
              </>
            ) : (
              <>
                <Navigation className="w-3.5 h-3.5 text-[#C8792C]" />
                <span>Enable location</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Delivery Status Strip (shown only when checking or verified) */}
      {showStatusStrip && (
        <section
          aria-label="Delivery location status"
          className="w-full bg-[#241B14] border-b border-[#5B4632]/80 px-3 sm:px-6 lg:px-8 py-2.5"
        >
          <div className="max-w-7xl mx-auto">
            {isRequesting ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl bg-[#1B1612] border border-[#C8792C]/60 px-4 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-bold text-[#F4D9A0]"
              >
                <Loader2 className="w-4 h-4 text-[#C8792C] animate-spin shrink-0" />
                <span>Checking your location...</span>
              </div>
            ) : isVerified ? (
              <div
                role="status"
                className="rounded-xl bg-[#1B1612] border border-emerald-500/50 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <p className="text-xs sm:text-sm font-bold text-emerald-300 truncate">
                    {locationJustDetected
                      ? 'Location detected successfully'
                      : `Great! We deliver to your location (${distanceKm.toFixed(1)} km away)`}
                  </p>
                </div>
                <p className="text-[11px] sm:text-xs text-[#F4D9A0]/80 whitespace-nowrap tabular-nums">
                  Delivery: ₹{deliveryCharge} ({distanceKm.toFixed(1)} km × ₹{activeRate}/km) · Cash on Delivery
                </p>
              </div>
            ) : null}
          </div>
        </section>
      )}

      {/* Status Toast */}
      {toast.visible && !isRequesting && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[130] max-w-[92vw] px-4 py-2.5 rounded-full shadow-[0_12px_32px_rgba(0,0,0,0.45)] flex items-center gap-2.5 text-xs sm:text-sm font-semibold border ${
            toast.type === 'success'
              ? 'bg-emerald-700 text-white border-emerald-400/50'
              : toast.type === 'error'
              ? 'bg-red-700 text-white border-red-400/50'
              : 'bg-[#1B1612] text-[#F4D9A0] border-[#C8792C]'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#F4D9A0] shrink-0" />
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
    </>
  );
};
