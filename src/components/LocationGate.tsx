import React from 'react';
import { Loader2, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { useLocation } from '../context/LocationContext';

interface LocationGateProps {
  isBypassed?: boolean;
  onOpenAdmin?: () => void;
}

export const LocationGate: React.FC<LocationGateProps> = () => {
  const { isRequesting, toast, t, hideToast } = useLocation();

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
    </>
  );
};
