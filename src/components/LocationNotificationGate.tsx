import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  MapPin,
  AlertTriangle,
  RefreshCw,
  Navigation,
  Phone,
  Loader2,
  CheckCircle2,
  UtensilsCrossed,
  Lock,
} from 'lucide-react';
import {
  requestCentralLocation,
  inspectGeolocationEnvironment,
  getBrowserLocationPermissionState,
  hasNativeAndroidLocationBridge,
  tryOpenDeviceLocationSettings,
  finalizeNativeAndroidCoordinates,
  LocationResult,
  LocationError,
  LocationErrorCode,
  GeolocationDiagnostics,
} from '../utils/locationService';
import { LocationErrorGuide, LocationErrorGuideMode } from './LocationErrorGuide';
import { useCart } from '../context/CartContext';

interface LocationNotificationGateProps {
  onLocationUnlocked?: (openedFromGate: boolean) => void;
  onOpenAdmin?: () => void;
  isAdminOpen?: boolean;
}

type GateStep =
  | 'idle'
  | 'requesting'
  | 'confirmed'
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

export const LocationNotificationGate: React.FC<LocationNotificationGateProps> = ({
  onLocationUnlocked,
  onOpenAdmin,
  isAdminOpen = false,
}) => {
  const {
    gpsAutoCheckIssue,
    gpsDiagnostics,
    setGpsDiagnostics,
    isLocationVerified,
    isLocationChecking,
    updateUserLocation,
    confirmLocationSession,
  } = useCart();

  const [step, setStep] = useState<GateStep>('idle');
  const [hasRetriedError, setHasRetriedError] = useState(false);
  const [errorDiagnostics, setErrorDiagnostics] = useState<GeolocationDiagnostics | null>(null);
  const [distanceErrorMsg, setDistanceErrorMsg] = useState<string | null>(null);
  const [detectedAddress, setDetectedAddress] = useState<string | null>(null);
  const [lastCoords, setLastCoords] = useState<{
    latitude: number;
    longitude: number;
    accuracy?: number;
    address?: string | null;
  } | null>(null);

  const unlockedNotifiedRef = useRef(false);
  const gateWasShownRef = useRef(false);
  const inFlightRef = useRef(false);
  const hasAttemptedRef = useRef(false);
  const openedSettingsRef = useRef(false);
  const wasHiddenRef = useRef(false);
  const wasBlurredRef = useRef(false);
  const pendingReturnRetryRef = useRef(false);
  const autoRetriedAfterDialogRef = useRef(false);
  const lastAttemptAtRef = useRef(0);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepRef = useRef<GateStep>(step);
  stepRef.current = step;

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      if (autoRetryTimerRef.current) clearTimeout(autoRetryTimerRef.current);
      if (settingsWaitTimerRef.current) clearTimeout(settingsWaitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isLocationVerified && !isLocationChecking) {
      gateWasShownRef.current = true;
    }
  }, [isLocationVerified, isLocationChecking]);

  useEffect(() => {
    if (isLocationVerified) {
      if (!unlockedNotifiedRef.current) {
        unlockedNotifiedRef.current = true;
        onLocationUnlocked?.(gateWasShownRef.current);
      }
      inFlightRef.current = false;
      setStep('idle');
      setHasRetriedError(false);
      setDistanceErrorMsg(null);
      setErrorDiagnostics(null);
      setDetectedAddress(null);
    } else {
      unlockedNotifiedRef.current = false;
    }
  }, [isLocationVerified, onLocationUnlocked]);

  // Surface initial GPS / permission state checks immediately when verification fails on open
  useEffect(() => {
    if (isLocationVerified) return;
    if (
      gpsAutoCheckIssue &&
      stepRef.current !== 'requesting' &&
      stepRef.current !== 'confirmed' &&
      stepRef.current !== 'distance_error'
    ) {
      const mapped = mapErrorCodeToMode(gpsAutoCheckIssue);
      if (mapped) {
        gateWasShownRef.current = true;
        setStep(mapped);
      }
    }
  }, [gpsAutoCheckIssue, isLocationVerified]);

  const showConfirmedThenUnlock = useCallback(
    (resolvedAddress: string) => {
      setDetectedAddress(resolvedAddress);
      setStep('confirmed');
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(() => {
        confirmLocationSession(resolvedAddress);
      }, 900);
    },
    [confirmLocationSession]
  );

  const processVerifiedLocationResult = useCallback(
    async (result: LocationResult) => {
      const coords = {
        latitude: result.latitude,
        longitude: result.longitude,
        accuracy: result.accuracy,
      };
      setLastCoords({ ...coords, address: result.address });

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
        setStep('distance_error');
        return;
      }

      if (!summary.ok) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setStep('network_error');
          return;
        }
        setDistanceErrorMsg(
          summary.error ||
            'Unable to calculate driving distance from Sri Sathya Sai Mess. Please try again.'
        );
        setStep('distance_error');
        return;
      }

      const resolvedAddr =
        summary.address ||
        result.address ||
        `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`;
      pendingReturnRetryRef.current = false;
      autoRetriedAfterDialogRef.current = false;
      setHasRetriedError(false);
      showConfirmedThenUnlock(resolvedAddr);
    },
    [updateUserLocation, showConfirmedThenUnlock]
  );

  // Triggered synchronously on customer click so Chrome / Android preserves transient
  // user activation to show native Location Permission & Location Accuracy dialogs.
  const startLocationRequest = useCallback(
    (allowFromRequesting = false) => {
      if (
        inFlightRef.current ||
        (!allowFromRequesting && stepRef.current === 'requesting') ||
        stepRef.current === 'confirmed' ||
        isLocationVerified
      ) {
        return;
      }

      if (stepRef.current !== 'idle' && stepRef.current !== 'requesting') {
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
        setStep('network_error');
        inFlightRef.current = false;
        return;
      }

      gateWasShownRef.current = true;
      setDistanceErrorMsg(null);
      setStep('requesting');

      requestCentralLocation()
        .then((result) => processVerifiedLocationResult(result))
        .catch(async (err: any) => {
          const shouldAutoRetryAfterDialog =
            pendingReturnRetryRef.current &&
            !autoRetriedAfterDialogRef.current &&
            err instanceof LocationError &&
            (err.code === 'GPS_DISABLED' ||
              err.code === 'LOCATION_UNAVAILABLE' ||
              err.code === 'TIMEOUT');

          if (shouldAutoRetryAfterDialog) {
            pendingReturnRetryRef.current = false;
            autoRetriedAfterDialogRef.current = true;
            inFlightRef.current = false;
            if (autoRetryTimerRef.current) clearTimeout(autoRetryTimerRef.current);
            autoRetryTimerRef.current = setTimeout(() => {
              startLocationRequest(true);
            }, 600);
            return;
          }

          pendingReturnRetryRef.current = false;
          autoRetriedAfterDialogRef.current = false;

          if (err instanceof LocationError) {
            if (err.diagnostics) {
              setErrorDiagnostics(err.diagnostics);
              setGpsDiagnostics(err.diagnostics);
            }
            const mapped = mapErrorCodeToMode(err.code);
            if (mapped) {
              setStep(mapped);
              return;
            }
          }
          const fallbackEnv = inspectGeolocationEnvironment();
          const fallbackDiag: GeolocationDiagnostics = {
            ...fallbackEnv,
            rawCode: null,
            rawMessage: err?.message || 'Unexpected geolocation failure',
            permissionState: await getBrowserLocationPermissionState(),
          };
          setErrorDiagnostics(fallbackDiag);
          setGpsDiagnostics(fallbackDiag);
          setStep('gps_disabled');
        })
        .finally(() => {
          inFlightRef.current = false;
        });
    },
    [isLocationVerified, processVerifiedLocationResult, setGpsDiagnostics]
  );

  const handleRetryLocation = useCallback(() => {
    startLocationRequest(false);
  }, [startLocationRequest]);

  const handleEnableLocation = useCallback(() => {
    if (inFlightRef.current || stepRef.current === 'confirmed' || isLocationVerified) {
      return;
    }

    if (hasNativeAndroidLocationBridge()) {
      openedSettingsRef.current = true;
      hasAttemptedRef.current = true;
      lastAttemptAtRef.current = Date.now();
      setDistanceErrorMsg(null);
      setStep('requesting');

      const res = tryOpenDeviceLocationSettings();
      if (res.attemptedNativeBridge) {
        if (settingsWaitTimerRef.current) clearTimeout(settingsWaitTimerRef.current);
        settingsWaitTimerRef.current = setTimeout(() => {
          if (stepRef.current === 'requesting' && !inFlightRef.current) {
            startLocationRequest(true);
          }
        }, 45000);
        return;
      }
    }

    startLocationRequest(false);
  }, [isLocationVerified, startLocationRequest]);

  const handleRetryDistanceOnly = useCallback(async () => {
    if (inFlightRef.current || stepRef.current === 'requesting' || stepRef.current === 'confirmed') {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStep('network_error');
      return;
    }
    if (!lastCoords) {
      handleRetryLocation();
      return;
    }
    inFlightRef.current = true;
    setStep('requesting');
    setDistanceErrorMsg(null);
    try {
      const summary = await updateUserLocation(
        {
          latitude: lastCoords.latitude,
          longitude: lastCoords.longitude,
          accuracy: lastCoords.accuracy,
        },
        lastCoords.address,
        { confirmImmediately: false }
      );
      if (!summary.ok) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setStep('network_error');
          return;
        }
        setDistanceErrorMsg(
          summary.error ||
            'Unable to calculate driving distance from Sri Sathya Sai Mess. Please try again.'
        );
        setStep('distance_error');
        return;
      }

      const resolvedAddr =
        summary.address ||
        lastCoords.address ||
        `${lastCoords.latitude.toFixed(5)}, ${lastCoords.longitude.toFixed(5)}`;
      showConfirmedThenUnlock(resolvedAddr);
    } finally {
      inFlightRef.current = false;
    }
  }, [lastCoords, updateUserLocation, handleRetryLocation, showConfirmedThenUnlock]);

  // Automatically retry GPS detection when customer enables browser permission or returns from
  // Android Location Settings / Quick Settings / Google Location Accuracy dialog.
  useEffect(() => {
    if (isLocationVerified || isAdminOpen) return;

    let cancelled = false;
    let permStatusObj: PermissionStatus | null = null;

    const retryableErrorSteps: GateStep[] = [
      'gps_disabled',
      'permission_denied',
      'permission_blocked',
      'location_unavailable',
      'timeout',
      'distance_error',
    ];

    const maybeRetryAfterReturn = (triggerSource: 'visibility' | 'focus') => {
      if (cancelled || stepRef.current === 'confirmed') {
        return;
      }

      // If waiting inside native Android WebView Settings flow (openedSettingsRef && !inFlightRef),
      // MainActivity.onResume() explicitly invokes __onAndroidLocationSettingsReturned.
      if (hasNativeAndroidLocationBridge() && stepRef.current === 'requesting' && !inFlightRef.current) {
        return;
      }

      // If the Android Location Accuracy / permission dialog closed while an existing
      // geolocation request is still winding down, mark for automatic retry if that request fails.
      if (inFlightRef.current || stepRef.current === 'requesting') {
        if (wasHiddenRef.current || wasBlurredRef.current || openedSettingsRef.current) {
          pendingReturnRetryRef.current = true;
          wasHiddenRef.current = false;
          wasBlurredRef.current = false;
        }
        return;
      }

      if (Date.now() - lastAttemptAtRef.current < 800) return;

      const isRetryableState = retryableErrorSteps.includes(stepRef.current);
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
        handleRetryLocation();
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

    const handleNativeAndroidSettingsReturned = (gpsEnabled: boolean, hasPermission = true) => {
      if (cancelled || stepRef.current === 'confirmed') return;
      if (settingsWaitTimerRef.current) {
        clearTimeout(settingsWaitTimerRef.current);
        settingsWaitTimerRef.current = null;
      }
      wasHiddenRef.current = false;
      wasBlurredRef.current = false;
      openedSettingsRef.current = false;

      if (!hasPermission) {
        setHasRetriedError(true);
        setStep('permission_denied');
        return;
      }

      if (!gpsEnabled) {
        setHasRetriedError(true);
        setStep('gps_disabled');
        return;
      }

      startLocationRequest(true);
    };

    const handleNativeAndroidCoordinates = (
      latitude: number,
      longitude: number,
      accuracy?: number
    ) => {
      if (cancelled || stepRef.current === 'confirmed' || isLocationVerified) return;
      if (settingsWaitTimerRef.current) {
        clearTimeout(settingsWaitTimerRef.current);
        settingsWaitTimerRef.current = null;
      }
      wasHiddenRef.current = false;
      wasBlurredRef.current = false;
      openedSettingsRef.current = false;

      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setDistanceErrorMsg(null);
      setStep('requesting');

      finalizeNativeAndroidCoordinates(latitude, longitude, accuracy)
        .then((result) => processVerifiedLocationResult(result))
        .catch((err: any) => {
          if (cancelled) return;
          setHasRetriedError(true);
          if (err instanceof LocationError) {
            if (err.diagnostics) {
              setErrorDiagnostics(err.diagnostics);
              setGpsDiagnostics(err.diagnostics);
            }
            setStep(mapErrorCodeToMode(err.code) || 'gps_disabled');
          } else {
            setStep('gps_disabled');
          }
        })
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    const win = window as any;
    win.__onAndroidLocationSettingsReturned = handleNativeAndroidSettingsReturned;
    win.__onAndroidNativeCoordinates = handleNativeAndroidCoordinates;

    const handleCustomAndroidEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{ gpsEnabled?: boolean; hasPermission?: boolean }>)?.detail;
      handleNativeAndroidSettingsReturned(
        Boolean(detail?.gpsEnabled),
        detail?.hasPermission !== false
      );
    };
    window.addEventListener('android-location-settings-returned', handleCustomAndroidEvent);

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
              stepRef.current !== 'requesting' &&
              stepRef.current !== 'confirmed'
            ) {
              handleRetryLocation();
            }
          };
        })
        .catch(() => {
          // Permissions API not supported on this browser
        });
    }

    return () => {
      cancelled = true;
      if (win.__onAndroidLocationSettingsReturned === handleNativeAndroidSettingsReturned) {
        delete win.__onAndroidLocationSettingsReturned;
      }
      if (win.__onAndroidNativeCoordinates === handleNativeAndroidCoordinates) {
        delete win.__onAndroidNativeCoordinates;
      }
      window.removeEventListener('android-location-settings-returned', handleCustomAndroidEvent);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
    };
  }, [
    isLocationVerified,
    isAdminOpen,
    handleRetryLocation,
    startLocationRequest,
    processVerifiedLocationResult,
    setGpsDiagnostics,
  ]);

  useEffect(() => {
    if (isLocationVerified || isAdminOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isLocationVerified, isAdminOpen]);

  if (isLocationVerified || isAdminOpen) return null;

  const isChecking = isLocationChecking || step === 'requesting';
  const isErrorGuide =
    step === 'iframe_blocked' ||
    step === 'gps_disabled' ||
    step === 'permission_denied' ||
    step === 'permission_blocked' ||
    step === 'location_unavailable' ||
    step === 'timeout' ||
    step === 'network_error';

  const activeDiagnostics = errorDiagnostics || gpsDiagnostics;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-gate-title"
      className="fixed inset-0 z-[60] bg-[#FAF7F2] sm:bg-stone-950/75 sm:backdrop-blur-sm flex flex-col items-center justify-center p-4 sm:p-6 overflow-y-auto animate-fade-in"
    >
      <div className="bg-white border border-[#DFCFC0] rounded-3xl w-full max-w-md shadow-2xl overflow-hidden relative my-auto">
        <div className="h-1.5 bg-gradient-to-r from-[#5B4632] via-[#C8792C] to-[#5B4632]" />

        <div className="px-6 pt-7 pb-8 sm:px-8 sm:pb-9">
          {/* STEP 1: FIRST OPENING — SINGLE-BUTTON ENABLE LOCATION SCREEN */}
          {!isChecking && step === 'idle' && (
            <div className="text-center space-y-6">
              {/* Restaurant Brand Logo + Location Icon */}
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-[#FAF7F2] border border-[#DFCFC0]">
                  <div className="w-8 h-8 rounded-xl bg-[#3F3021] text-[#F4D9A0] flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-4 h-4" />
                  </div>
                  <div className="text-left leading-tight">
                    <span className="block text-sm font-serif font-bold text-[#3D2D1F]">
                      Sri Sathya Sai Mess
                    </span>
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#C8792C]">
                      Veg &amp; Non-Veg • Alair
                    </span>
                  </div>
                </div>

                <div className="w-18 h-18 rounded-full bg-[#FAF7F2] border-2 border-[#F4D9A0] flex items-center justify-center mx-auto shadow-xs">
                  <MapPin className="w-9 h-9 text-[#EA580C]" />
                </div>
              </div>

              <div className="space-y-2">
                <h1
                  id="location-gate-title"
                  className="text-2xl font-serif font-bold text-[#3D2D1F] tracking-wide"
                >
                  ENABLE YOUR LOCATION
                </h1>
                <p className="text-sm text-[#5B4632] leading-relaxed">
                  To continue using Sri Sathya Sai Mess, please turn on your device location and allow Location Accuracy.
                </p>
              </div>

              <button
                type="button"
                onClick={handleEnableLocation}
                disabled={isChecking}
                className="w-full min-h-[50px] py-3.5 px-6 bg-[#EA580C] hover:bg-[#C2410C] active:scale-[0.98] disabled:opacity-60 text-white font-bold text-sm tracking-wide rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Navigation className="w-4 h-4 text-white" />
                <span>Allow Location</span>
              </button>
            </div>
          )}

          {/* STEP 2: LOADING INDICATOR WHILE DETECTING GPS */}
          {isChecking && (
            <div className="text-center space-y-4 py-6">
              <div className="w-18 h-18 rounded-full bg-[#FAF7F2] border-2 border-[#C8792C]/40 flex items-center justify-center mx-auto">
                <Loader2 className="w-9 h-9 text-[#C8792C] animate-spin" />
              </div>
              <div className="space-y-1.5">
                <h2
                  id="location-gate-title"
                  className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
                >
                  {isLocationChecking ? 'Verifying Your Location...' : 'Detecting Your Location...'}
                </h2>
                <p className="text-xs sm:text-sm text-[#725941] leading-relaxed">
                  Checking device GPS and location permission to open Sri Sathya Sai Mess.
                </p>
              </div>
            </div>
          )}

          {/* STEP 3: BRIEF DETECTED ADDRESS CONFIRMATION -> PROCEEDS AUTOMATICALLY */}
          {!isChecking && step === 'confirmed' && (
            <div className="text-center space-y-4 py-4 animate-fade-in">
              <div className="w-16 h-16 rounded-full bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h2
                  id="location-gate-title"
                  className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
                >
                  Location Enabled
                </h2>
                {detectedAddress && (
                  <p className="text-xs sm:text-sm text-[#5B4632] bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl px-3.5 py-2.5 leading-snug">
                    {detectedAddress}
                  </p>
                )}
                <p className="text-xs text-[#725941]">Opening Sri Sathya Sai Mess...</p>
              </div>
            </div>
          )}

          {/* STEP 4: GPS OFF / PERMISSION DENIED / OFFLINE LOCATION GUIDES */}
          {!isChecking && isErrorGuide && (
            <LocationErrorGuide
              mode={step}
              onRetry={handleRetryLocation}
              onEnableLocation={handleEnableLocation}
              onOpenedSettings={() => {
                openedSettingsRef.current = true;
              }}
              isRetrying={isChecking}
              hasRetried={hasRetriedError}
              diagnostics={activeDiagnostics}
            />
          )}

          {/* STEP 5: ROUTE DISTANCE CALCULATION FAILED */}
          {!isChecking && step === 'distance_error' && (
            <div className="space-y-4 text-center">
              <div className="w-16 h-16 rounded-full bg-red-50 border-2 border-red-200 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-8 h-8 text-red-600" />
              </div>

              <div className="space-y-1.5">
                <h2
                  id="location-gate-title"
                  className="text-lg sm:text-xl font-serif font-bold text-[#3D2D1F]"
                >
                  Unable to Calculate Route Distance
                </h2>
                <p className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 leading-relaxed">
                  {distanceErrorMsg ||
                    'Could not calculate road driving distance from Sri Sathya Sai Mess. Please try again.'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleRetryDistanceOnly}
                disabled={isChecking}
                className="w-full min-h-[48px] py-3 px-5 bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white font-bold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Try Again</span>
              </button>

              <a
                href="tel:+919701576804"
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#5B4632] hover:text-[#C8792C] pt-1"
              >
                <Phone className="w-3.5 h-3.5 text-[#C8792C]" />
                <span>Need help? Call +91 97015 76804</span>
              </a>
            </div>
          )}
        </div>
      </div>

      {onOpenAdmin && (
        <button
          type="button"
          onClick={onOpenAdmin}
          className="mt-4 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#725941] hover:text-[#3D2D1F] transition-colors cursor-pointer"
        >
          <Lock className="w-3 h-3" />
          <span>Restaurant Owner? Admin Login</span>
        </button>
      )}
    </div>
  );
};
