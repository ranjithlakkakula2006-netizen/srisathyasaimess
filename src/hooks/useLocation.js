import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Reusable Android-first Geolocation hook with:
 * - Native Android WebView bridge support (opens Play Services "Turn on Location" dialog
 *   or Android Settings.ACTION_LOCATION_SOURCE_SETTINGS inside the companion Android app)
 * - High-accuracy GPS detection (enableHighAccuracy: true, timeout: 15000, maximumAge: 0)
 * - Fast Wi-Fi/cell fallback (enableHighAccuracy: false) when high-accuracy times out indoors
 * - Live Permissions API tracking (auto-fetches immediately when already "granted")
 * - Single best-reading refinement via watchPosition (up to 10s) if accuracy > 100m
 * - Clear error statuses for code 1 (denied), code 2 (unavailable / GPS OFF), code 3 (timeout)
 * - Auto-retry on visibilitychange, focus, pageshow, online, and safe Quick Settings polling
 * - Stores last known coordinates strictly in React state (never localStorage)
 */
const HIGH_ACCURACY_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
};

const BALANCED_FALLBACK_OPTIONS = {
  enableHighAccuracy: false,
  timeout: 8000,
  maximumAge: 15000,
};

const ACCURACY_TARGET_METERS = 100;
const REFINE_WINDOW_MS = 10000;

function getNativeAndroidBridge() {
  if (typeof window === 'undefined') return null;
  const candidates = [
    window.AndroidLocationBridge,
    window.Android,
    window.AndroidInterface,
    window.NativeLocation,
  ];
  for (const bridge of candidates) {
    if (!bridge) continue;
    if (
      typeof bridge.openLocationSettings === 'function' ||
      typeof bridge.requestLocationSettings === 'function' ||
      typeof bridge.enableLocationSettings === 'function' ||
      typeof bridge.requestTurnOnGps === 'function'
    ) {
      return bridge;
    }
  }
  return null;
}

function isNativeDeviceLocationEnabled() {
  const bridge = getNativeAndroidBridge();
  if (!bridge || typeof bridge.isLocationEnabled !== 'function') return null;
  try {
    return Boolean(bridge.isLocationEnabled());
  } catch {
    return null;
  }
}

export function useLocation() {
  const [status, setStatus] = useState('idle');
  const [coords, setCoords] = useState(null); // { latitude, longitude, accuracy }
  const [error, setError] = useState(null);
  const [hasNativeBridge] = useState(() => Boolean(getNativeAndroidBridge()));

  const isMountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const watchIdRef = useRef(null);
  const refineTimerRef = useRef(null);
  const bestReadingRef = useRef(null);
  const statusRef = useRef('idle');
  const permStateRef = useRef('unknown');
  const awaitingNativeRef = useRef(false);

  statusRef.current = status;

  const stopRefinement = useCallback(() => {
    if (refineTimerRef.current) {
      clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation?.clearWatch
    ) {
      try {
        navigator.geolocation.clearWatch(watchIdRef.current);
      } catch {
        // Ignore clearWatch errors
      }
      watchIdRef.current = null;
    }
  }, []);

  const commitReading = useCallback((reading) => {
    if (!isMountedRef.current || !reading) return;
    setCoords({
      latitude: reading.latitude,
      longitude: reading.longitude,
      accuracy: reading.accuracy,
    });
    setError(null);
    setStatus('granted');
  }, []);

  const mapGeoError = useCallback((err) => {
    if (!err) {
      return {
        nextStatus: 'unavailable',
        message: 'Could not detect your Android phone location. Please turn ON Location (GPS).',
      };
    }
    // GeolocationPositionError codes: 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
    if (err.code === 1) {
      // On Android, code 1 can happen when Phone GPS is OFF while permission is still prompt/granted
      if (isNativeDeviceLocationEnabled() === false || permStateRef.current === 'granted') {
        return {
          nextStatus: 'unavailable',
          message: 'Phone location (GPS) is OFF. Please turn ON Location on your phone.',
        };
      }
      return {
        nextStatus: 'denied',
        message: 'Location permission denied. Please allow location access.',
      };
    }
    if (err.code === 2) {
      return {
        nextStatus: 'unavailable',
        message: 'Phone location (GPS) appears to be OFF or unavailable.',
      };
    }
    if (err.code === 3) {
      return {
        nextStatus: 'timeout',
        message: 'Location request timed out. Please make sure phone Location (GPS) is ON and try again.',
      };
    }
    return {
      nextStatus: 'unavailable',
      message: err.message || 'Unable to detect your location right now.',
    };
  }, []);

  /**
   * When initial GPS accuracy is worse than 100m, listen with watchPosition
   * for up to 10 seconds and keep the most accurate reading received.
   */
  const refineWeakAccuracyReading = useCallback(
    (initialReading) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.geolocation ||
        typeof navigator.geolocation.watchPosition !== 'function'
      ) {
        inFlightRef.current = false;
        commitReading(initialReading);
        return;
      }

      stopRefinement();
      bestReadingRef.current = initialReading;

      const finishRefinement = () => {
        stopRefinement();
        inFlightRef.current = false;
        commitReading(bestReadingRef.current || initialReading);
      };

      refineTimerRef.current = setTimeout(finishRefinement, REFINE_WINDOW_MS);

      try {
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            if (!isMountedRef.current || !pos?.coords) return;
            const candidate = {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: Number.isFinite(pos.coords.accuracy)
                ? Math.round(pos.coords.accuracy)
                : 9999,
            };

            if (
              !bestReadingRef.current ||
              candidate.accuracy < bestReadingRef.current.accuracy
            ) {
              bestReadingRef.current = candidate;
            }

            if (candidate.accuracy <= ACCURACY_TARGET_METERS) {
              finishRefinement();
            }
          },
          () => {
            finishRefinement();
          },
          HIGH_ACCURACY_OPTIONS
        );
      } catch {
        finishRefinement();
      }
    },
    [commitReading, stopRefinement]
  );

  const handlePositionSuccess = useCallback(
    (pos) => {
      if (!isMountedRef.current) {
        inFlightRef.current = false;
        return;
      }

      const reading = {
        latitude: pos?.coords?.latitude,
        longitude: pos?.coords?.longitude,
        accuracy: Number.isFinite(pos?.coords?.accuracy)
          ? Math.round(pos.coords.accuracy)
          : 9999,
      };

      if (
        typeof reading.latitude !== 'number' ||
        typeof reading.longitude !== 'number' ||
        !Number.isFinite(reading.latitude) ||
        !Number.isFinite(reading.longitude) ||
        (reading.latitude === 0 && reading.longitude === 0)
      ) {
        inFlightRef.current = false;
        setStatus('unavailable');
        setError('Received invalid location coordinates. Please try again.');
        return;
      }

      if (reading.accuracy > ACCURACY_TARGET_METERS) {
        refineWeakAccuracyReading(reading);
      } else {
        inFlightRef.current = false;
        commitReading(reading);
      }
    },
    [commitReading, refineWeakAccuracyReading]
  );

  const runBrowserGeolocation = useCallback(
    ({ silent = false } = {}) => {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        setStatus('unsupported');
        setError('Geolocation is not supported in this environment.');
        return;
      }

      if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') {
        setStatus('unsupported');
        setError('Your browser does not support location detection.');
        return;
      }

      if (!window.isSecureContext && window.location.hostname !== 'localhost') {
        setStatus('unsupported');
        setError('HTTPS is required to access your location.');
        return;
      }

      if (inFlightRef.current) return;
      inFlightRef.current = true;
      stopRefinement();
      if (!silent) {
        setStatus('loading');
        setError(null);
      }

      const onFailure = (err) => {
        inFlightRef.current = false;
        if (!isMountedRef.current) return;
        if (silent) return;
        const mapped = mapGeoError(err);
        setStatus(mapped.nextStatus);
        setError(mapped.message);
      };

      try {
        navigator.geolocation.getCurrentPosition(
          handlePositionSuccess,
          (err) => {
            // Indoors on Android, satellite GPS can emit code 2 or 3 even when Phone Location is ON.
            // Immediately retry with balanced Wi-Fi/cell accuracy before reporting unavailable.
            if (err && (err.code === 2 || err.code === 3)) {
              try {
                navigator.geolocation.getCurrentPosition(
                  handlePositionSuccess,
                  onFailure,
                  BALANCED_FALLBACK_OPTIONS
                );
                return;
              } catch (fallbackErr) {
                onFailure(fallbackErr);
                return;
              }
            }
            onFailure(err);
          },
          HIGH_ACCURACY_OPTIONS
        );
      } catch (err) {
        onFailure(err);
      }
    },
    [handlePositionSuccess, mapGeoError, stopRefinement]
  );

  /**
   * Opens Android phone Location Settings / Play Services "Turn on Location" popup
   * when running inside the Android app wrapper; otherwise checks live phone GPS.
   */
  const openAndroidLocationSettings = useCallback(() => {
    const bridge = getNativeAndroidBridge();
    if (bridge) {
      const fn =
        bridge.openLocationSettings ||
        bridge.requestLocationSettings ||
        bridge.enableLocationSettings ||
        bridge.requestTurnOnGps;
      if (typeof fn === 'function') {
        try {
          awaitingNativeRef.current = true;
          setStatus('loading');
          setError(null);
          fn.call(bridge);
          return true;
        } catch {
          awaitingNativeRef.current = false;
        }
      }
    }
    runBrowserGeolocation({ silent: false });
    return false;
  }, [runBrowserGeolocation]);

  /**
   * Triggers Android native Google "Turn on" Location dialog when inside the Android app,
   * or standard browser Geolocation API when running in a mobile/desktop web browser.
   */
  const requestLocation = useCallback(() => {
    if (getNativeAndroidBridge()) {
      openAndroidLocationSettings();
      return;
    }
    runBrowserGeolocation({ silent: false });
  }, [openAndroidLocationSettings, runBrowserGeolocation]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Listen to native Android WebView callbacks (chained safely with any existing handler)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prevCoordsCb = window.__onAndroidNativeCoordinates;
    const prevSettingsCb = window.__onAndroidLocationSettingsReturned;

    window.__onAndroidNativeCoordinates = (lat, lng, acc) => {
      if (typeof prevCoordsCb === 'function') prevCoordsCb(lat, lng, acc);
      if (!isMountedRef.current || !awaitingNativeRef.current) return;
      awaitingNativeRef.current = false;
      inFlightRef.current = false;
      if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
        commitReading({
          latitude: lat,
          longitude: lng,
          accuracy: Number.isFinite(acc) ? Math.round(acc) : 9999,
        });
      }
    };

    window.__onAndroidLocationSettingsReturned = (gpsEnabled, hasPermission, reason) => {
      if (typeof prevSettingsCb === 'function') prevSettingsCb(gpsEnabled, hasPermission, reason);
      if (!isMountedRef.current || !awaitingNativeRef.current) return;
      awaitingNativeRef.current = false;
      inFlightRef.current = false;

      if (!hasPermission || reason === 'PERMISSION_DENIED') {
        setStatus('denied');
        setError('Location permission denied. Please allow location access on your phone.');
        return;
      }
      if (!gpsEnabled || reason === 'GPS_DISABLED' || reason === 'RESOLUTION_CANCELLED') {
        setStatus('unavailable');
        setError(
          reason === 'SETTINGS_CHANGE_UNAVAILABLE'
            ? 'Automatic location dialog is unavailable on this device. Please turn ON Location in Settings.'
            : 'Phone location (GPS) is OFF. Please turn ON Location on your phone.'
        );
        return;
      }
      // If SETTINGS_CHANGE_UNAVAILABLE occurred while device GPS is ON, fall back to browser geolocation
      runBrowserGeolocation({ silent: false });
    };

    return () => {
      window.__onAndroidNativeCoordinates = prevCoordsCb;
      window.__onAndroidLocationSettingsReturned = prevSettingsCb;
    };
  }, [commitReading, runBrowserGeolocation]);

  // Check Permissions API on mount, listen to live changes, and auto-detect on return / Quick Settings
  useEffect(() => {
    isMountedRef.current = true;
    let permStatusObj = null;

    const initPermissionCheck = async () => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        if (isMountedRef.current) {
          setStatus('unsupported');
          setError('Geolocation is not supported in this browser.');
        }
        return;
      }

      if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
        permStateRef.current = 'unsupported';
        return;
      }

      try {
        permStatusObj = await navigator.permissions.query({ name: 'geolocation' });
        if (!isMountedRef.current || !permStatusObj) return;
        permStateRef.current = permStatusObj.state;

        if (permStatusObj.state === 'granted') {
          runBrowserGeolocation({ silent: false });
        } else if (permStatusObj.state === 'denied') {
          setStatus('denied');
          setError('Location permission denied. Please allow location access.');
        }

        const handlePermissionChange = () => {
          if (!isMountedRef.current || !permStatusObj) return;
          permStateRef.current = permStatusObj.state;
          if (permStatusObj.state === 'granted') {
            runBrowserGeolocation({ silent: false });
          } else if (permStatusObj.state === 'denied') {
            stopRefinement();
            inFlightRef.current = false;
            setCoords(null);
            setStatus('denied');
            setError('Location permission denied. Please allow location access.');
          } else if (permStatusObj.state === 'prompt') {
            setStatus('idle');
            setError(null);
          }
        };

        permStatusObj.addEventListener?.('change', handlePermissionChange);
        if (!permStatusObj.addEventListener) {
          permStatusObj.onchange = handlePermissionChange;
        }
      } catch {
        permStateRef.current = 'unsupported';
      }
    };

    initPermissionCheck();

    const triggerAutoRetry = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (statusRef.current === 'unavailable' || statusRef.current === 'timeout') {
        if (isNativeDeviceLocationEnabled() === false) return;
        runBrowserGeolocation({ silent: false });
      }
    };

    document.addEventListener('visibilitychange', triggerAutoRetry);
    window.addEventListener('focus', triggerAutoRetry);
    window.addEventListener('pageshow', triggerAutoRetry);
    window.addEventListener('online', triggerAutoRetry);

    // Quick Settings shade on Android often does NOT trigger visibilitychange/focus.
    // Gently re-probe when GPS was off/timed out and permission is already granted/unsupported.
    const quickSettingsPoll = setInterval(() => {
      if (!isMountedRef.current) return;
      if (document.visibilityState !== 'visible') return;
      if (statusRef.current !== 'unavailable' && statusRef.current !== 'timeout') return;
      if (inFlightRef.current) return;
      if (isNativeDeviceLocationEnabled() === false) return;
      if (permStateRef.current === 'granted' || permStateRef.current === 'unsupported') {
        runBrowserGeolocation({ silent: true });
      }
    }, 2500);

    return () => {
      isMountedRef.current = false;
      clearInterval(quickSettingsPoll);
      stopRefinement();
      document.removeEventListener('visibilitychange', triggerAutoRetry);
      window.removeEventListener('focus', triggerAutoRetry);
      window.removeEventListener('pageshow', triggerAutoRetry);
      window.removeEventListener('online', triggerAutoRetry);
      if (permStatusObj) {
        try {
          permStatusObj.onchange = null;
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [runBrowserGeolocation, stopRefinement]);

  return {
    status,
    coords,
    error,
    hasNativeBridge,
    requestLocation,
    openAndroidLocationSettings,
    clearError,
  };
}

export default useLocation;
