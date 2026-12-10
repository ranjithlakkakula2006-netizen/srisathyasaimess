import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  MapPin,
  AlertTriangle,
  RefreshCw,
  Navigation,
  X,
  Phone,
  Loader2,
  Search,
  CheckCircle2,
  Route,
  Clock,
} from 'lucide-react';
import {
  requestCentralLocation,
  inspectGeolocationEnvironment,
  getBrowserLocationPermissionState,
  hasNativeAndroidLocationBridge,
  tryOpenDeviceLocationSettings,
  LocationError,
  LocationErrorCode,
  GeolocationDiagnostics,
} from '../utils/locationService';
import { LocationErrorGuide, LocationErrorGuideMode } from './LocationErrorGuide';
import { safeFetchJson } from '../utils/safeFetch';
import { GoogleDeliveryMap, LatLngPoint } from './GoogleDeliveryMap';
import { useCart } from '../context/CartContext';

interface MandatoryLocationModalProps {
  isOpen: boolean;
  onLocationGranted: () => void;
  onClose?: () => void;
}

type ModalStatus =
  | 'idle'
  | 'requesting'
  | 'distance_error'
  | LocationErrorGuideMode;

function mapErrorCodeToMode(code?: LocationErrorCode | null): LocationErrorGuideMode | null {
  switch (code) {
    case 'IFRAME_BLOCKED':
      return 'iframe_blocked';
    case 'GPS_DISABLED':
      return 'gps_disabled';
    case 'PERMISSION_BLOCKED':
      return 'permission_blocked';
    case 'PERMISSION_DENIED':
      return 'permission_denied';
    case 'TIMEOUT':
      return 'timeout';
    case 'NETWORK_ERROR':
      return 'network_error';
    case 'LOCATION_UNAVAILABLE':
    case 'UNSUPPORTED':
      return 'location_unavailable';
    default:
      return null;
  }
}

export const MandatoryLocationModal: React.FC<MandatoryLocationModalProps> = ({
  isOpen,
  onLocationGranted,
  onClose,
}) => {
  const {
    updateUserLocation,
    calculateDeliveryForAddress,
    confirmLocationSession,
    isLocationVerified,
    setGpsDiagnostics,
    gpsAutoCheckIssue,
    restaurantOrigin,
    userCoords,
    confirmedAddress,
    customerCity,
    customerPincode,
    distanceKm,
    distanceMiles,
    durationText,
    ratePerKm,
    deliveryFee,
    routePolyline,
    deliveryStatus,
    deliveryAvailable,
  } = useCart();

  const [status, setStatus] = useState<ModalStatus>('idle');
  const [hasRetriedError, setHasRetriedError] = useState(false);
  const [errorDiagnostics, setErrorDiagnostics] = useState<GeolocationDiagnostics | null>(null);
  const [distanceErrorMsg, setDistanceErrorMsg] = useState<string | null>(null);

  // Address autocomplete search state
  const [searchText, setSearchText] = useState('');
  const [suggestions, setSuggestions] = useState<
    Array<{ place_id: string; description: string; main_text: string; secondary_text: string }>
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isUpdatingPin, setIsUpdatingPin] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const inFlightRef = useRef(false);
  const hasAttemptedRef = useRef(false);
  const openedSettingsRef = useRef(false);
  const wasHiddenRef = useRef(false);
  const wasBlurredRef = useRef(false);
  const lastAttemptAtRef = useRef(0);
  const statusRef = useRef<ModalStatus>(status);
  statusRef.current = status;

  useEffect(() => {
    if (!isOpen) {
      inFlightRef.current = false;
      hasAttemptedRef.current = false;
      openedSettingsRef.current = false;
      wasHiddenRef.current = false;
      wasBlurredRef.current = false;
      setStatus('idle');
      setHasRetriedError(false);
      setDistanceErrorMsg(null);
      setErrorDiagnostics(null);
      setSuggestions([]);
      setShowSuggestions(false);
      setIsUpdatingPin(false);
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      return;
    }

    setSearchText(confirmedAddress || '');

    if (
      statusRef.current === 'idle' &&
      !isLocationVerified &&
      (gpsAutoCheckIssue === 'GPS_DISABLED' ||
        gpsAutoCheckIssue === 'LOCATION_UNAVAILABLE' ||
        gpsAutoCheckIssue === 'TIMEOUT' ||
        gpsAutoCheckIssue === 'NETWORK_ERROR')
    ) {
      const mapped = mapErrorCodeToMode(gpsAutoCheckIssue);
      if (mapped) {
        setStatus(mapped);
      }
    }
  }, [isOpen, isLocationVerified, gpsAutoCheckIssue, confirmedAddress]);

  const handleRequestLocation = useCallback(() => {
    if (inFlightRef.current || statusRef.current === 'requesting') return;

    if (statusRef.current !== 'idle') {
      setHasRetriedError(true);
    }

    inFlightRef.current = true;
    hasAttemptedRef.current = true;
    lastAttemptAtRef.current = Date.now();

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const env = inspectGeolocationEnvironment();
      getBrowserLocationPermissionState().then((perm) => {
        const diag: GeolocationDiagnostics = {
          ...env,
          rawCode: null,
          rawMessage: 'navigator.onLine === false',
          permissionState: perm,
        };
        setErrorDiagnostics(diag);
        setGpsDiagnostics(diag);
      });
      setStatus('network_error');
      inFlightRef.current = false;
      return;
    }

    setStatus('requesting');
    setDistanceErrorMsg(null);

    requestCentralLocation()
      .then(async (result) => {
        const coords = {
          latitude: result.latitude,
          longitude: result.longitude,
          accuracy: result.accuracy,
        };
        let summary: { ok: boolean; address?: string | null; error?: string | null };
        try {
          summary = await updateUserLocation(coords, result.address, {
            confirmImmediately: false,
          });
        } catch (calcErr: any) {
          setDistanceErrorMsg(
            calcErr?.message ||
              'Unable to calculate driving distance from Sri Sathya Sai Mess. Please try again.'
          );
          setStatus('distance_error');
          return;
        }
        if (summary.ok) {
          setSearchText(summary.address || result.address || '');
          setHasRetriedError(false);
          setStatus('idle');
        } else {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setStatus('network_error');
            return;
          }
          setDistanceErrorMsg(
            summary.error ||
              'Unable to calculate driving distance from Sri Sathya Sai Mess. Please try again.'
          );
          setStatus('distance_error');
        }
      })
      .catch(async (err: any) => {
        if (err instanceof LocationError) {
          if (err.diagnostics) {
            setErrorDiagnostics(err.diagnostics);
            setGpsDiagnostics(err.diagnostics);
          }
          setStatus(mapErrorCodeToMode(err.code) || 'gps_disabled');
          return;
        }
        const env = inspectGeolocationEnvironment();
        const diag: GeolocationDiagnostics = {
          ...env,
          rawCode: null,
          rawMessage: err?.message || 'Unexpected geolocation failure',
          permissionState: await getBrowserLocationPermissionState(),
        };
        setErrorDiagnostics(diag);
        setGpsDiagnostics(diag);
        setStatus('gps_disabled');
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  }, [updateUserLocation, setGpsDiagnostics]);

  const handlePinMove = useCallback(
    async (coords: LatLngPoint) => {
      if (isUpdatingPin || inFlightRef.current) return;
      setIsUpdatingPin(true);
      setDistanceErrorMsg(null);
      try {
        let revAddress: string | null = null;
        try {
          const revRes = await safeFetchJson<{ address?: string; formatted_address?: string }>(
            '/.netlify/functions/delivery-distance',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'reverse-geocode',
                latitude: coords.latitude,
                longitude: coords.longitude,
              }),
            }
          );
          if (revRes.ok && (revRes.data?.formatted_address || revRes.data?.address)) {
            revAddress = revRes.data.formatted_address || revRes.data.address || null;
          } else {
            const nomRes = await safeFetchJson<{ display_name?: string }>(
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}`
            );
            if (nomRes.ok && nomRes.data?.display_name) {
              revAddress = nomRes.data.display_name;
            }
          }
        } catch {
          // Distance calculation fallback handles formatted address
        }

        const summary = await updateUserLocation(
          { latitude: coords.latitude, longitude: coords.longitude },
          revAddress,
          { confirmImmediately: false }
        );
        if (summary.ok) {
          setSearchText(summary.address || revAddress || '');
        } else if (summary.error) {
          setDistanceErrorMsg(summary.error);
        }
      } finally {
        setIsUpdatingPin(false);
      }
    },
    [isUpdatingPin, updateUserLocation]
  );

  const handleSearchChange = (value: string) => {
    setSearchText(value);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    const trimmed = value.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    searchTimerRef.current = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await safeFetchJson<{
          suggestions?: Array<{ place_id: string; description: string; main_text: string; secondary_text: string }>;
          quota_exceeded?: boolean;
        }>('/.netlify/functions/delivery-distance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'autocomplete', input: trimmed }),
        });
        if (res.status === 429 || res.data?.quota_exceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        if (res.ok && Array.isArray(res.data?.suggestions)) {
          setSuggestions(res.data.suggestions);
          setShowSuggestions(res.data.suggestions.length > 0);
          return;
        }
        const nomRes = await safeFetchJson<any[]>(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(trimmed)}`
        );
        if (nomRes.ok && Array.isArray(nomRes.data)) {
          const mapped = nomRes.data.map((r: any, idx: number) => {
            const desc = String(r.display_name || '');
            return {
              place_id: `osm_${r.place_id || idx}`,
              description: desc,
              main_text: String(r.name || desc).split(',')[0],
              secondary_text: desc.split(',').slice(1).join(',').trim(),
            };
          });
          setSuggestions(mapped);
          setShowSuggestions(mapped.length > 0);
        }
      } catch {
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 320);
  };

  const handleSelectSuggestion = async (suggestion: {
    place_id: string;
    description: string;
  }) => {
    setShowSuggestions(false);
    setSuggestions([]);
    setSearchText(suggestion.description);
    setIsUpdatingPin(true);
    setDistanceErrorMsg(null);
    try {
      const summary = await calculateDeliveryForAddress(
        suggestion.description,
        suggestion.place_id,
        { confirmImmediately: false }
      );
      if (summary.ok && summary.address) {
        setSearchText(summary.address);
      } else if (!summary.ok) {
        setDistanceErrorMsg(summary.error || 'Unable to locate this delivery address.');
      }
    } finally {
      setIsUpdatingPin(false);
    }
  };

  const handleConfirmLocation = () => {
    confirmLocationSession(confirmedAddress || searchText || undefined);
    onLocationGranted();
  };

  // Auto-retry GPS inside MandatoryLocationModal when returning from Android Quick Settings
  // or after browser location permission transitions to 'granted' — without repeating the full gate flow.
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    let permStatusObj: PermissionStatus | null = null;

    const retryableErrorStatuses: ModalStatus[] = [
      'gps_disabled',
      'permission_denied',
      'permission_blocked',
      'location_unavailable',
      'timeout',
      'distance_error',
    ];

    const maybeRetryAfterReturn = (triggerSource: 'visibility' | 'focus') => {
      if (cancelled || inFlightRef.current || statusRef.current === 'requesting') return;
      if (Date.now() - lastAttemptAtRef.current < 2200) return;

      const isRetryableState = retryableErrorStatuses.includes(statusRef.current);
      if (triggerSource === 'focus' && !isRetryableState && !openedSettingsRef.current) {
        return;
      }

      if (
        (wasHiddenRef.current || wasBlurredRef.current || openedSettingsRef.current) &&
        (isRetryableState || openedSettingsRef.current || hasAttemptedRef.current)
      ) {
        wasHiddenRef.current = false;
        wasBlurredRef.current = false;
        openedSettingsRef.current = false;
        handleRequestLocation();
      }
    };

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        wasHiddenRef.current = true;
        return;
      }
      if (document.visibilityState === 'visible') {
        maybeRetryAfterReturn('visibility');
      }
    };

    const handleWindowBlur = () => {
      if (!cancelled) {
        wasBlurredRef.current = true;
      }
    };

    const handleWindowFocus = () => {
      if (!cancelled) {
        maybeRetryAfterReturn('focus');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((perm) => {
          if (cancelled) return;
          permStatusObj = perm;
          perm.onchange = () => {
            if (cancelled) return;
            if (
              perm.state === 'granted' &&
              !inFlightRef.current &&
              statusRef.current !== 'requesting'
            ) {
              handleRequestLocation();
            }
          };
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
    };
  }, [isOpen, handleRequestLocation]);

  if (!isOpen) return null;

  const isRequesting = status === 'requesting';
  const isErrorState =
    status === 'iframe_blocked' ||
    status === 'gps_disabled' ||
    status === 'permission_denied' ||
    status === 'permission_blocked' ||
    status === 'location_unavailable' ||
    status === 'timeout' ||
    status === 'network_error';

  const computedMiles =
    distanceKm !== null ? distanceMiles ?? Number((distanceKm * 0.621371).toFixed(2)) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-modal-title"
      className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
    >
      <div className="bg-white border-t sm:border border-[#DFCFC0] rounded-t-3xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden relative animate-slide-up max-h-[94vh] overflow-y-auto">
        <div className="h-1.5 bg-gradient-to-r from-[#5B4632] via-[#C8792C] to-[#5B4632]" />

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location popup"
            className="absolute top-3.5 right-3.5 z-10 p-2 rounded-full text-[#725941] hover:text-[#3D2D1F] hover:bg-[#FAF7F2] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="px-5 pb-6 pt-5 sm:px-6 sm:pb-7 space-y-4">
          {status === 'idle' && (
            <div className="space-y-4">
              <div className="pr-8">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#C8792C] block">
                  Sri Sathya Sai Mess &ndash; Delivery Location
                </span>
                <h2
                  id="location-modal-title"
                  className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
                >
                  Confirm Delivery Address &amp; Map Pin
                </h2>
                <p className="text-xs text-[#5B4632] mt-0.5">
                  Search your street/village, use live GPS, or drag the green pin to set exact delivery charges (₹{ratePerKm}/km).
                </p>
              </div>

              {/* Address Search + Use Live GPS */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#725941] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    onFocus={() => {
                      if (suggestions.length > 0) setShowSuggestions(true);
                    }}
                    placeholder="Search street, village, area or PIN..."
                    className="w-full pl-9 pr-3 py-2.5 text-xs bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl text-[#3D2D1F] placeholder:text-[#725941]/70 focus:outline-hidden focus:ring-2 focus:ring-[#C8792C]/30 focus:border-[#C8792C]"
                  />

                  {showSuggestions && (suggestions.length > 0 || isSearching) && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#DFCFC0] rounded-xl shadow-xl overflow-hidden max-h-48 overflow-y-auto">
                      {isSearching && suggestions.length === 0 ? (
                        <div className="px-3 py-2.5 text-xs text-stone-500 flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C8792C]" />
                          <span>Searching locations...</span>
                        </div>
                      ) : (
                        suggestions.map((s) => (
                          <button
                            key={s.place_id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectSuggestion(s);
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] border-b border-stone-100 last:border-b-0 flex items-start gap-2 cursor-pointer"
                          >
                            <MapPin className="w-3.5 h-3.5 text-[#C8792C] shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <span className="block text-xs font-semibold text-stone-900 truncate">
                                {s.main_text}
                              </span>
                              {s.secondary_text && (
                                <span className="block text-[10px] text-stone-500 truncate">
                                  {s.secondary_text}
                                </span>
                              )}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleRequestLocation}
                  disabled={isRequesting || isUpdatingPin}
                  className="px-3.5 py-2.5 bg-[#FAF7F2] hover:bg-[#F4EDE4] border border-[#C8792C]/50 text-[#3D2D1F] font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition disabled:opacity-60"
                >
                  <Navigation className="w-3.5 h-3.5 text-[#C8792C]" />
                  <span>Use My Current GPS</span>
                </button>
              </div>

              {/* Interactive Google Map */}
              <GoogleDeliveryMap
                mode="customer-confirm"
                restaurantLocation={restaurantOrigin}
                customerLocation={
                  userCoords
                    ? {
                        latitude: userCoords.latitude,
                        longitude: userCoords.longitude,
                        address: confirmedAddress,
                      }
                    : null
                }
                encodedPolyline={routePolyline}
                distanceKm={distanceKm}
                distanceMiles={distanceMiles}
                durationText={durationText}
                height="215px"
                interactive={true}
                onCustomerPinMove={handlePinMove}
              />

              {/* Live Address & Proportional Fee Summary */}
              {userCoords && (
                <div className="p-3.5 bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#C8792C] block">
                        Selected Delivery Location
                      </span>
                      <p className="font-semibold text-[#3D2D1F] leading-snug break-words">
                        {isUpdatingPin || deliveryStatus === 'calculating'
                          ? 'Updating address & road route...'
                          : confirmedAddress || `${userCoords.latitude.toFixed(5)}, ${userCoords.longitude.toFixed(5)}`}
                      </p>
                      {(customerCity || customerPincode) && (
                        <p className="text-[11px] text-[#725941]">
                          {[customerCity, customerPincode ? `PIN: ${customerPincode}` : null]
                            .filter(Boolean)
                            .join(' • ')}
                        </p>
                      )}
                    </div>
                    {isUpdatingPin || deliveryStatus === 'calculating' ? (
                      <Loader2 className="w-4 h-4 text-[#C8792C] animate-spin shrink-0 mt-1" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-1" />
                    )}
                  </div>

                  {distanceKm !== null && (
                    <div className="pt-2 border-t border-[#DFCFC0] grid grid-cols-3 gap-2 text-[11px]">
                      <div className="bg-white rounded-lg p-2 border border-[#EFE8DF]">
                        <span className="text-[10px] text-[#725941] flex items-center gap-1">
                          <Route className="w-3 h-3 text-[#C8792C]" />
                          Distance
                        </span>
                        <span className="font-bold text-[#3D2D1F] tabular-nums block mt-0.5">
                          {distanceKm.toFixed(2)} km
                        </span>
                        {computedMiles !== null && (
                          <span className="text-[10px] text-[#725941] tabular-nums">
                            ({computedMiles.toFixed(2)} mi)
                          </span>
                        )}
                      </div>

                      <div className="bg-white rounded-lg p-2 border border-[#EFE8DF]">
                        <span className="text-[10px] text-[#725941] flex items-center gap-1">
                          <Clock className="w-3 h-3 text-[#C8792C]" />
                          Drive Time
                        </span>
                        <span className="font-bold text-[#3D2D1F] block mt-0.5">
                          {durationText || '—'}
                        </span>
                      </div>

                      <div className="bg-white rounded-lg p-2 border border-[#EFE8DF]">
                        <span className="text-[10px] text-[#725941] block">
                          Delivery Fee
                        </span>
                        <span className="font-bold text-[#C8792C] tabular-nums block mt-0.5">
                          {deliveryAvailable ? `₹${deliveryFee}` : 'N/A'}
                        </span>
                        <span className="text-[10px] text-[#725941] tabular-nums">
                          ₹{ratePerKm}/km
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {distanceErrorMsg && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {distanceErrorMsg}
                </p>
              )}

              {userCoords && deliveryStatus === 'calculated' && (
                <button
                  type="button"
                  onClick={handleConfirmLocation}
                  disabled={isUpdatingPin}
                  className="w-full min-h-[46px] py-3 px-5 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] disabled:opacity-60 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer text-sm"
                >
                  <CheckCircle2 className="w-4 h-4 text-white" />
                  <span>Confirm Delivery Location</span>
                </button>
              )}
            </div>
          )}

          {status === 'requesting' && (
            <div className="text-center space-y-4 py-6">
              <div className="w-16 h-16 rounded-full bg-[#FAF7F2] border-2 border-[#C8792C]/40 flex items-center justify-center mx-auto">
                <Loader2 className="w-8 h-8 text-[#C8792C] animate-spin" />
              </div>
              <div className="space-y-1">
                <h2
                  id="location-modal-title"
                  className="text-lg font-serif font-bold text-[#3D2D1F]"
                >
                  Detecting Your Location...
                </h2>
                <p className="text-xs text-[#725941]">
                  Allow browser location access when prompted to detect your address and calculate delivery charges.
                </p>
              </div>
            </div>
          )}

          {isErrorState && (
            <div className="space-y-3 pt-1">
              <LocationErrorGuide
                mode={status}
                onRetry={handleRequestLocation}
                onEnableLocation={() => {
                  if (hasNativeAndroidLocationBridge()) {
                    openedSettingsRef.current = true;
                    hasAttemptedRef.current = true;
                    lastAttemptAtRef.current = Date.now();
                    const res = tryOpenDeviceLocationSettings();
                    if (res.attemptedNativeBridge) return;
                  }
                  handleRequestLocation();
                }}
                onOpenedSettings={() => {
                  openedSettingsRef.current = true;
                }}
                isRetrying={isRequesting}
                hasRetried={hasRetriedError}
                diagnostics={errorDiagnostics}
              />

              <button
                type="button"
                onClick={() => setStatus('idle')}
                className="w-full py-2 text-xs font-semibold text-[#5B4632] hover:text-[#3D2D1F] underline underline-offset-2 cursor-pointer"
              >
                Or search address / pick pin on map instead
              </button>
            </div>
          )}

          {status === 'distance_error' && (
            <div className="space-y-4 text-center">
              <div className="w-14 h-14 rounded-full bg-red-50 border-2 border-red-200 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-7 h-7 text-red-600" />
              </div>
              <div className="space-y-1.5">
                <h2
                  id="location-modal-title"
                  className="text-lg font-serif font-bold text-[#3D2D1F]"
                >
                  Distance Calculation Failed
                </h2>
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                  {distanceErrorMsg}
                </p>
              </div>
              <button
                type="button"
                onClick={handleRequestLocation}
                disabled={isRequesting}
                className="w-full min-h-[46px] py-3 px-5 bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white font-bold text-sm rounded-xl flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Try Again</span>
              </button>
              <a
                href="tel:+919701576804"
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#5B4632] hover:text-[#C8792C]"
              >
                <Phone className="w-3.5 h-3.5 text-[#C8792C]" />
                <span>Call Sri Sathya Sai Mess: +91 97015 76804</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
