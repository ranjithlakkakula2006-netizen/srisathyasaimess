import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_CHARGE,
  DELIVERY_RATE_PER_KM,
  MAX_DELIVERY_KM,
  getDeliveryCharge,
} from '../config/deliveryConfig';
import {
  calculateHaversineDistanceKm,
  isValidCoordinatePair,
} from '../utils/haversine';
import {
  LOCATION_TRANSLATIONS,
  LocationLanguage,
  LocationTranslationStrings,
} from '../utils/locationI18n';
import { invokeDeliveryDistanceCalculation } from '../services/deliveryDistanceService';
import {
  BrowserEnvironmentInfo,
  DevicePlatform,
  detectBrowserEnvironment,
  getDevicePlatform,
  hasNativeAndroidLocationBridge,
  isNativeAndroidLocationEnabled,
  saveCustomerLocationToDatabase,
  tryOpenDeviceLocationSettings,
} from '../utils/locationService';
import { supabase } from '../supabaseClient';

export type LocationModalErrorKind =
  | 'permission_denied'
  | 'gps_off'
  | 'timeout'
  | 'unavailable'
  | 'insecure_context'
  | 'iframe_blocked'
  | 'out_of_radius'
  | null;

export type LocationPrecisionMode = 'precise' | 'approximate';
export type LocationPermissionPersistence = 'while_using' | 'only_this_time';

export interface LocationToastState {
  visible: boolean;
  message: string;
  type: 'success' | 'warning' | 'error';
}

interface StoredLocationGrant {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  haversineDistanceKm?: number;
  distanceKm?: number;
  deliveryCharge?: number;
  distanceSource?: 'road' | 'haversine';
  detectedAddress?: string | null;
  precisionMode?: LocationPrecisionMode;
  persistence: LocationPermissionPersistence;
  timestamp: number;
}

interface RestaurantOriginCoords {
  latitude: number;
  longitude: number;
  mapsUrl: string;
}

export interface LocationContextValue {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  haversineDistanceKm: number | null;
  distanceKm: number | null;
  distanceSource: 'road' | 'haversine' | null;
  detectedAddress: string | null;
  deliveryCharge: number;
  flatDeliveryCharge: number;
  ratePerKm: number;
  maxRadiusKm: number;
  radiusRestrictionEnabled: boolean;
  restaurantCoords: RestaurantOriginCoords;
  isLocationEnabled: boolean;
  locationVerified: boolean;
  isWithinDeliveryRadius: boolean;
  canOrder: boolean;
  isPermissionModalOpen: boolean;
  isModalOpen: boolean;
  isOutOfRangeModalOpen: boolean;
  isRequesting: boolean;
  precisionMode: LocationPrecisionMode;
  permissionPersistence: LocationPermissionPersistence | null;
  modalError: LocationModalErrorKind;
  toast: LocationToastState;
  language: LocationLanguage;
  t: LocationTranslationStrings;
  hasNativeBridge: boolean;
  devicePlatform: DevicePlatform;
  browserInfo: BrowserEnvironmentInfo;
  locationJustDetected: boolean;
  showManualSettingsGuide: boolean;
  setLanguage: (lang: LocationLanguage) => void;
  setPrecisionMode: (mode: LocationPrecisionMode) => void;
  openPermissionModal: () => void;
  closePermissionModal: () => void;
  openModal: () => void;
  dismissModal: () => void;
  openOutOfRangeModal: () => void;
  closeOutOfRangeModal: () => void;
  refreshDeliveryConfig: () => Promise<void>;
  requestLocationWithChoice: (persistence: LocationPermissionPersistence) => void;
  retryLocation: () => void;
  turnOnLocation: () => void;
  openLocationSettings: () => void;
  notifyOrderBlocked: (openPopupIfOff?: boolean) => void;
  hideToast: () => void;
  recheckLocationBeforePayment: () => Promise<{
    ok: boolean;
    latitude?: number;
    longitude?: number;
    distanceKm?: number;
    deliveryCharge?: number;
    reason?: string;
  }>;
}

const SESSION_GRANT_KEY = 'sai_mess_location_session_v2';
const ALWAYS_GRANT_KEY = 'sai_mess_location_always_v2';
const LANG_STORAGE_KEY = 'sai_mess_location_lang';

const LocationContext = createContext<LocationContextValue | undefined>(undefined);

function isHttpsOrLocalhost(): boolean {
  if (typeof window === 'undefined') return true;
  if (window.isSecureContext) return true;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function getActiveGeolocation(): Geolocation | null {
  try {
    if (typeof window !== 'undefined' && window.top && window.top !== window.self) {
      const topGeo = window.top.navigator?.geolocation;
      if (topGeo && typeof topGeo.getCurrentPosition === 'function') {
        return topGeo;
      }
    }
  } catch {
    // Cross-origin top frame: fall back to current window navigator.geolocation
  }
  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    return navigator.geolocation;
  }
  return null;
}

async function queryGeolocationPermissionState(): Promise<PermissionState | 'unsupported'> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const perm = await navigator.permissions.query({
      name: 'geolocation' as PermissionName,
    });
    return perm.state;
  } catch {
    return 'unsupported';
  }
}

function readStoredGrant(): StoredLocationGrant | null {
  try {
    const rawSession = sessionStorage.getItem(SESSION_GRANT_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession);
      if (isValidCoordinatePair(parsed?.latitude, parsed?.longitude)) {
        return {
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          accuracy: typeof parsed.accuracy === 'number' ? parsed.accuracy : null,
          haversineDistanceKm:
            typeof parsed.haversineDistanceKm === 'number'
              ? parsed.haversineDistanceKm
              : undefined,
          distanceKm: typeof parsed.distanceKm === 'number' ? parsed.distanceKm : undefined,
          deliveryCharge:
            typeof parsed.deliveryCharge === 'number' ? parsed.deliveryCharge : undefined,
          distanceSource:
            parsed.distanceSource === 'road' || parsed.distanceSource === 'haversine'
              ? parsed.distanceSource
              : undefined,
          detectedAddress:
            typeof parsed.detectedAddress === 'string' && parsed.detectedAddress.trim()
              ? parsed.detectedAddress.trim()
              : null,
          precisionMode: parsed.precisionMode === 'approximate' ? 'approximate' : 'precise',
          persistence: parsed.persistence === 'while_using' ? 'while_using' : 'only_this_time',
          timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
        };
      }
    }

    const rawAlways = localStorage.getItem(ALWAYS_GRANT_KEY);
    if (rawAlways) {
      const parsed = JSON.parse(rawAlways);
      if (isValidCoordinatePair(parsed?.latitude, parsed?.longitude)) {
        return {
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          accuracy: typeof parsed.accuracy === 'number' ? parsed.accuracy : null,
          haversineDistanceKm:
            typeof parsed.haversineDistanceKm === 'number'
              ? parsed.haversineDistanceKm
              : undefined,
          distanceKm: typeof parsed.distanceKm === 'number' ? parsed.distanceKm : undefined,
          deliveryCharge:
            typeof parsed.deliveryCharge === 'number' ? parsed.deliveryCharge : undefined,
          distanceSource:
            parsed.distanceSource === 'road' || parsed.distanceSource === 'haversine'
              ? parsed.distanceSource
              : undefined,
          detectedAddress:
            typeof parsed.detectedAddress === 'string' && parsed.detectedAddress.trim()
              ? parsed.detectedAddress.trim()
              : null,
          precisionMode: parsed.precisionMode === 'approximate' ? 'approximate' : 'precise',
          persistence: 'while_using',
          timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
        };
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function readPersistencePreference(): LocationPermissionPersistence | null {
  try {
    const rawSession = sessionStorage.getItem(SESSION_GRANT_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession);
      return parsed?.persistence === 'while_using' ? 'while_using' : 'only_this_time';
    }
    const rawAlways = localStorage.getItem(ALWAYS_GRANT_KEY);
    if (rawAlways) return 'while_using';
  } catch {}
  return null;
}

function saveStoredGrant(data: StoredLocationGrant): void {
  try {
    sessionStorage.setItem(SESSION_GRANT_KEY, JSON.stringify(data));
    if (data.persistence === 'while_using') {
      localStorage.setItem(ALWAYS_GRANT_KEY, JSON.stringify(data));
    } else {
      localStorage.removeItem(ALWAYS_GRANT_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

function clearStoredGrants(): void {
  try {
    sessionStorage.removeItem(SESSION_GRANT_KEY);
    localStorage.removeItem(ALWAYS_GRANT_KEY);
    sessionStorage.removeItem('sai_mess_location_session');
    sessionStorage.removeItem('sai_mess_location_confirmed');
    localStorage.removeItem('sai_mess_location_granted');
  } catch {
    // Ignore
  }
}

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<LocationLanguage>(() => {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'te' || saved === 'hi') return saved;
    } catch {}
    return 'en';
  });

  const setLanguage = useCallback((lang: LocationLanguage) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {}
  }, []);

  const t = LOCATION_TRANSLATIONS[language];

  const [restaurantCoords, setRestaurantCoords] = useState<RestaurantOriginCoords>({
    latitude: RESTAURANT_LAT,
    longitude: RESTAURANT_LNG,
    mapsUrl: RESTAURANT_GOOGLE_MAPS_LINK,
  });
  const [maxRadiusKm, setMaxRadiusKm] = useState<number>(0);
  const [radiusRestrictionEnabled, setRadiusRestrictionEnabled] = useState<boolean>(false);
  const [flatDeliveryCharge, setFlatDeliveryCharge] = useState<number>(0);
  const [ratePerKm, setRatePerKm] = useState<number>(DELIVERY_RATE_PER_KM);

  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [distanceSource, setDistanceSource] = useState<'road' | 'haversine' | null>(null);
  const [detectedAddress, setDetectedAddress] = useState<string | null>(null);

  const [precisionMode, setPrecisionMode] = useState<LocationPrecisionMode>('precise');
  const [permissionPersistence, setPermissionPersistence] =
    useState<LocationPermissionPersistence | null>(() => readPersistencePreference());

  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState<boolean>(false);
  const [isOutOfRangeModalOpen, setIsOutOfRangeModalOpen] = useState<boolean>(false);
  const [isRequesting, setIsRequesting] = useState<boolean>(false);
  const [locationVerified, setLocationVerified] = useState<boolean>(false);
  const [modalError, setModalError] = useState<LocationModalErrorKind>(null);
  const [showManualSettingsGuide, setShowManualSettingsGuide] = useState<boolean>(false);
  const [toast, setToast] = useState<LocationToastState>({
    visible: false,
    message: '',
    type: 'success',
  });

  const hasNativeBridge = hasNativeAndroidLocationBridge();
  const devicePlatform = getDevicePlatform();
  const browserInfo = detectBrowserEnvironment();
  const [locationJustDetected, setLocationJustDetected] = useState<boolean>(false);
  const justDetectedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gpsWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const returnRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const attemptIdRef = useRef<number>(0);
  const requestStartedAtRef = useRef<number>(0);
  const userActivatedLocationRef = useRef<boolean>(false);
  const leftForSettingsRef = useRef<boolean>(false);
  const returnedFromSettingsRef = useRef<boolean>(false);
  const nativeBridgeHandlerRef = useRef<{
    persistence: LocationPermissionPersistence;
    silentOnFail?: boolean;
    showSuccessToast?: boolean;
  } | null>(null);
  const isModalOpenRef = useRef<boolean>(isPermissionModalOpen);
  isModalOpenRef.current = isPermissionModalOpen;
  const modalErrorRef = useRef<LocationModalErrorKind>(modalError);
  modalErrorRef.current = modalError;
  const isLocationEnabledRef = useRef<boolean>(false);
  const precisionModeRef = useRef<LocationPrecisionMode>(precisionMode);
  precisionModeRef.current = precisionMode;
  const persistenceRef = useRef<LocationPermissionPersistence>(
    permissionPersistence || 'only_this_time'
  );
  if (permissionPersistence) {
    persistenceRef.current = permissionPersistence;
  }
  const restaurantCoordsRef = useRef<RestaurantOriginCoords>(restaurantCoords);
  restaurantCoordsRef.current = restaurantCoords;
  const maxRadiusKmRef = useRef<number>(maxRadiusKm);
  maxRadiusKmRef.current = maxRadiusKm;
  const restrictionEnabledRef = useRef<boolean>(radiusRestrictionEnabled);
  restrictionEnabledRef.current = radiusRestrictionEnabled;
  const flatDeliveryChargeRef = useRef<number>(flatDeliveryCharge);
  flatDeliveryChargeRef.current = flatDeliveryCharge;
  const ratePerKmRef = useRef<number>(ratePerKm);
  ratePerKmRef.current = ratePerKm;
  const tRef = useRef<LocationTranslationStrings>(t);
  tRef.current = t;

  const isLocationEnabled = isValidCoordinatePair(latitude, longitude);
  isLocationEnabledRef.current = isLocationEnabled;

  // Straight-line Haversine distance from restaurant center
  const haversineDistanceKm =
    isLocationEnabled && latitude !== null && longitude !== null
      ? calculateHaversineDistanceKm(
          restaurantCoords.latitude,
          restaurantCoords.longitude,
          latitude,
          longitude
        )
      : null;

  const computedDistanceKm =
    isLocationEnabled && latitude !== null && longitude !== null
      ? haversineDistanceKm ?? distanceKm
      : null;

  const isWithinDeliveryRadius = isLocationEnabled;

  const deliveryCharge =
    isLocationEnabled && computedDistanceKm !== null
      ? getDeliveryCharge(computedDistanceKm, ratePerKm)
      : 0;

  const latRef = useRef<number | null>(latitude);
  latRef.current = latitude;
  const lngRef = useRef<number | null>(longitude);
  lngRef.current = longitude;
  const computedDistanceKmRef = useRef<number | null>(computedDistanceKm);
  computedDistanceKmRef.current = computedDistanceKm;
  const deliveryChargeRef = useRef<number>(deliveryCharge);
  deliveryChargeRef.current = deliveryCharge;

  const canOrder = locationVerified && isLocationEnabled;

  const showToast = useCallback(
    (message: string, type: 'success' | 'warning' | 'error' = 'success', durationMs = 3500) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ visible: true, message, type });
      toastTimerRef.current = setTimeout(() => {
        setToast((prev) => ({ ...prev, visible: false }));
      }, durationMs);
    },
    []
  );

  const hideToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast((prev) => ({ ...prev, visible: false }));
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const refreshDeliveryConfig = useCallback(async (forceRefresh = false) => {
    try {
      const { loadRestaurantAndPricingConfig } = await import('../services/supabaseService');
      const { restaurant: restData, pricingConfig: priceData } = await loadRestaurantAndPricingConfig({
        forceRefresh,
      });

      let nextMaxKm = MAX_DELIVERY_KM;
      let nextFlatCharge = DELIVERY_CHARGE;

      if (restData) {
        const rLat = Number(restData.latitude);
        const rLng = Number(restData.longitude);
        if (isValidCoordinatePair(rLat, rLng)) {
          setRestaurantCoords({
            latitude: rLat,
            longitude: rLng,
            mapsUrl:
              typeof restData.maps_url === 'string' && restData.maps_url.trim()
                ? restData.maps_url.trim()
                : RESTAURANT_GOOGLE_MAPS_LINK,
          });
        }
      }
      let nextRate = DELIVERY_RATE_PER_KM;
      if (restData && Number.isFinite(Number(restData.rate_per_km)) && Number(restData.rate_per_km) > 0) {
        nextRate = Number(restData.rate_per_km);
      }
      if (priceData) {
        if (
          Number.isFinite(Number(priceData.above_10km_per_km_rate)) &&
          Number(priceData.above_10km_per_km_rate) > 0
        ) {
          nextRate = Number(priceData.above_10km_per_km_rate);
        } else if (Number.isFinite(Number(priceData.rate_per_km)) && Number(priceData.rate_per_km) > 0) {
          nextRate = Number(priceData.rate_per_km);
        }
      }
      setFlatDeliveryCharge(0);
      setRatePerKm(nextRate);
      setMaxRadiusKm(0);
      setRadiusRestrictionEnabled(false);
    } catch {
      // Keep current config
    }
  }, []);

  // Load restaurant coordinates & delivery config on mount and whenever Admin updates delivery settings
  useEffect(() => {
    refreshDeliveryConfig(false);
    const handleConfigUpdate = () => {
      import('../services/supabaseService').then(({ invalidateRestaurantConfigCache }) => {
        invalidateRestaurantConfigCache();
      });
      import('../services/deliveryDistanceService').then(({ invalidateDeliveryDistanceCache }) => {
        invalidateDeliveryDistanceCache();
      });
      refreshDeliveryConfig(true);
    };
    window.addEventListener('sai_mess_delivery_config_updated', handleConfigUpdate);
    return () => {
      window.removeEventListener('sai_mess_delivery_config_updated', handleConfigUpdate);
    };
  }, [refreshDeliveryConfig]);

  // Authoritative distance & reverse-geocoded address lookup (Backend road/Haversine -> Edge Function -> Haversine fallback)
  const resolveAuthoritativeDistance = useCallback(
    async (
      lat: number,
      lng: number
    ): Promise<{
      haversineKm: number;
      distanceKm: number;
      deliveryCharge: number;
      eligible: boolean;
      source: 'road' | 'haversine';
      maxRadiusKm: number;
      radiusRestrictionEnabled: boolean;
      formattedAddress: string | null;
    }> => {
      const haversineFallback = calculateHaversineDistanceKm(
        restaurantCoordsRef.current.latitude,
        restaurantCoordsRef.current.longitude,
        lat,
        lng
      );

      let resolvedFormattedAddress: string | null = null;

      try {
        const res = await invokeDeliveryDistanceCalculation({
          customerLatitude: lat,
          customerLongitude: lng,
          locationSource: 'gps',
        });

        if (typeof res.data?.customer_location?.formatted_address === 'string' && res.data.customer_location.formatted_address.trim()) {
          resolvedFormattedAddress = res.data.customer_location.formatted_address.trim();
        }

        if (res.ok && typeof res.data?.distance_km === 'number' && Number.isFinite(res.data.distance_km)) {
          const distKm = Number((res.data.haversine_km ?? res.data.distance_km).toFixed(2));
          const activeRate =
            Number.isFinite(Number(res.data.rate_per_km)) && Number(res.data.rate_per_km) > 0
              ? Number(res.data.rate_per_km)
              : ratePerKmRef.current > 0
              ? ratePerKmRef.current
              : DELIVERY_RATE_PER_KM;
          const computedFee = getDeliveryCharge(distKm, activeRate);

          return {
            haversineKm: distKm,
            distanceKm: distKm,
            deliveryCharge: computedFee,
            eligible: true,
            source: 'haversine',
            maxRadiusKm: 0,
            radiusRestrictionEnabled: false,
            formattedAddress: resolvedFormattedAddress,
          };
        }
      } catch {
        // Fall through to reverse-geocode / Haversine
      }

      if (!resolvedFormattedAddress) {
        try {
          const nomRes = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`,
            { headers: { Accept: 'application/json' } }
          );
          if (nomRes.ok) {
            const rawText = await nomRes.text();
            const revData = rawText.trim() ? JSON.parse(rawText) : null;
            if (typeof revData?.display_name === 'string' && revData.display_name.trim()) {
              resolvedFormattedAddress = revData.display_name.trim();
            }
          }
        } catch {
          // Non-fatal
        }
      }

      const fallbackRate = ratePerKmRef.current > 0 ? ratePerKmRef.current : DELIVERY_RATE_PER_KM;
      return {
        haversineKm: haversineFallback,
        distanceKm: haversineFallback,
        deliveryCharge: getDeliveryCharge(haversineFallback, fallbackRate),
        eligible: true,
        source: 'haversine',
        maxRadiusKm: 0,
        radiusRestrictionEnabled: false,
        formattedAddress: resolvedFormattedAddress,
      };
    },
    []
  );

  const stopWaitingWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation?.clearWatch) {
      try {
        navigator.geolocation.clearWatch(watchIdRef.current);
      } catch {}
      watchIdRef.current = null;
    }
    if (returnRetryTimerRef.current) {
      clearTimeout(returnRetryTimerRef.current);
      returnRetryTimerRef.current = null;
    }
  }, []);

  const applyVerifiedCoordinates = useCallback(
    async (
      pos:
        | GeolocationPosition
        | { coords: { latitude: number; longitude: number; accuracy?: number | null } },
      persistence: LocationPermissionPersistence,
      options?: { showSuccessToast?: boolean; closeModal?: boolean; showOutOfRangeModal?: boolean }
    ) => {
      if (gpsWatchdogRef.current) {
        clearTimeout(gpsWatchdogRef.current);
        gpsWatchdogRef.current = null;
      }

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : null;

      if (!isValidCoordinatePair(lat, lng)) {
        setIsRequesting(false);
        inFlightRef.current = false;
        setLocationVerified(false);
        setModalError('unavailable');
        setIsPermissionModalOpen(true);
        return null;
      }

      const wasLocked = !isLocationEnabledRef.current;

      stopWaitingWatch();

      const initialHaversine = calculateHaversineDistanceKm(
        restaurantCoordsRef.current.latitude,
        restaurantCoordsRef.current.longitude,
        lat,
        lng
      );

      setLatitude(lat);
      setLongitude(lng);
      setAccuracy(acc);
      setLocationVerified(true);
      setDistanceKm(initialHaversine);
      setDistanceSource('haversine');
      setPermissionPersistence(persistence);
      persistenceRef.current = persistence;
      setModalError(null);
      setShowManualSettingsGuide(false);
      returnedFromSettingsRef.current = false;
      leftForSettingsRef.current = false;
      if (options?.closeModal !== false) {
        setIsPermissionModalOpen(false);
      }
      setIsRequesting(false);
      inFlightRef.current = false;

      if (wasLocked && typeof window !== 'undefined') {
        const hash = window.location.hash.toLowerCase();
        if (hash === '#cart' || hash === '#checkout') {
          window.history.replaceState(null, '', '/');
        }
        requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      }

      saveStoredGrant({
        latitude: lat,
        longitude: lng,
        accuracy: acc,
        haversineDistanceKm: initialHaversine,
        distanceKm: initialHaversine,
        deliveryCharge: getDeliveryCharge(initialHaversine, ratePerKmRef.current || DELIVERY_RATE_PER_KM),
        distanceSource: 'haversine',
        precisionMode: precisionModeRef.current,
        persistence,
        timestamp: Date.now(),
      });

      // Verify Haversine distance, ₹7/km delivery charge, & reverse-geocoded address via backend
      const resolved = await resolveAuthoritativeDistance(lat, lng);
      const finalAddress =
        resolved.formattedAddress || `GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

      setDistanceKm(resolved.distanceKm);
      setDistanceSource(resolved.source);
      setMaxRadiusKm(0);
      setRadiusRestrictionEnabled(false);
      setDetectedAddress(finalAddress);
      setFlatDeliveryCharge(0);

      saveStoredGrant({
        latitude: lat,
        longitude: lng,
        accuracy: acc,
        haversineDistanceKm: resolved.haversineKm,
        distanceKm: resolved.distanceKm,
        deliveryCharge: resolved.deliveryCharge,
        distanceSource: resolved.source,
        detectedAddress: finalAddress,
        precisionMode: precisionModeRef.current,
        persistence,
        timestamp: Date.now(),
      });

      setLocationJustDetected(true);
      if (justDetectedTimerRef.current) clearTimeout(justDetectedTimerRef.current);
      justDetectedTimerRef.current = setTimeout(() => {
        setLocationJustDetected(false);
      }, 2200);

      // Save customer coordinates immediately in Supabase
      saveCustomerLocationToDatabase({
        latitude: lat,
        longitude: lng,
        delivery_address: finalAddress,
        gps_accuracy: acc ?? undefined,
        location_permission_status: 'granted',
        location_updated_at: new Date().toISOString(),
        source: 'gps',
      }).catch(() => {});

      setIsOutOfRangeModalOpen(!resolved.eligible);
      if (!resolved.eligible) {
        setModalError('out_of_radius');
        if (options?.showSuccessToast !== false) {
          showToast(
            `Location detected — outside ${resolved.maxRadiusKm} km (${resolved.distanceKm.toFixed(1)} km away).`,
            'error',
            4500
          );
        }
      } else if (options?.showSuccessToast !== false) {
        showToast(
          'Location detected successfully',
          'success',
          3800
        );
      }

      return resolved;
    },
    [resolveAuthoritativeDistance, showToast, stopWaitingWatch]
  );

  const clearVerifiedLocation = useCallback(
    (errorKind: LocationModalErrorKind) => {
      stopWaitingWatch();
      clearStoredGrants();
      setLatitude(null);
      setLongitude(null);
      setAccuracy(null);
      setLocationVerified(false);
      setDistanceKm(null);
      setDistanceSource(null);
      setDetectedAddress(null);
      setModalError(errorKind);
    },
    [stopWaitingWatch]
  );

  const startWaitingWatch = useCallback(() => {
    if (isLocationEnabledRef.current) return;
    if (watchIdRef.current !== null) return;
    const geo = getActiveGeolocation();
    if (!geo?.watchPosition) return;

    try {
      watchIdRef.current = geo.watchPosition(
        (pos) => {
          if (isValidCoordinatePair(pos.coords.latitude, pos.coords.longitude)) {
            applyVerifiedCoordinates(pos, persistenceRef.current || 'while_using', {
              showSuccessToast: true,
              closeModal: true,
            });
          }
        },
        async (err) => {
          const msg = err.message || '';
          if (
            err.code === 1 &&
            /permissions policy|feature policy|disabled in this document|disallowed/i.test(msg)
          ) {
            stopWaitingWatch();
            clearVerifiedLocation('iframe_blocked');
            return;
          }
          if (err.code === 1) {
            const permState = await queryGeolocationPermissionState();
            if (permState === 'denied') {
              stopWaitingWatch();
              clearVerifiedLocation('permission_denied');
              return;
            }
          }
          // On Android Chrome, watchPosition often stops delivering after GPS-OFF / TIMEOUT.
          // Reset watchIdRef so the next quick-settings probe or return check can re-attach it.
          if (watchIdRef.current !== null && geo.clearWatch) {
            try {
              geo.clearWatch(watchIdRef.current);
            } catch {}
            watchIdRef.current = null;
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5000,
        }
      );
    } catch {
      watchIdRef.current = null;
    }
  }, [applyVerifiedCoordinates, clearVerifiedLocation, stopWaitingWatch]);

  const handleGeolocationFailure = useCallback(
    async (
      err: GeolocationPositionError,
      options?: { silent?: boolean; clearOnGpsOff?: boolean; attemptId?: number }
    ) => {
      if (options?.attemptId !== undefined && options.attemptId !== attemptIdRef.current) {
        return;
      }
      if (gpsWatchdogRef.current) {
        clearTimeout(gpsWatchdogRef.current);
        gpsWatchdogRef.current = null;
      }
      setIsRequesting(false);
      inFlightRef.current = false;

      const permState = await queryGeolocationPermissionState();
      const rawMsg = err.message || '';

      let errorKind: LocationModalErrorKind = 'gps_off';
      if (err.code === 1) {
        const isPermissionsPolicyBlocked =
          /permissions policy|feature policy|disabled in this document|disallowed by permissions policy/i.test(
            rawMsg
          );
        const isInsecureMsg = /only secure origins/i.test(rawMsg);
        const msgLooksLikeOsGpsOff =
          isNativeAndroidLocationEnabled() === false ||
          /location.*disabled|turn on location|location service|gps|provider/i.test(rawMsg);

        if (isPermissionsPolicyBlocked) {
          errorKind = 'iframe_blocked';
        } else if (isInsecureMsg || !isHttpsOrLocalhost()) {
          errorKind = 'insecure_context';
        } else if (permState === 'denied') {
          errorKind = 'permission_denied';
        } else if (msgLooksLikeOsGpsOff || permState === 'granted' || permState === 'prompt') {
          // On Android Chrome, when Phone Location is OFF before permission is stored,
          // Chrome frequently emits code=1 while perm.state stays 'prompt' (NOT 'denied').
          // Treat 'prompt' as 'gps_off' so Quick Settings instructions & auto-retry stay active.
          errorKind = 'gps_off';
        } else {
          errorKind = devicePlatform === 'android' ? 'gps_off' : 'permission_denied';
        }
      } else if (err.code === 3) {
        errorKind = isNativeAndroidLocationEnabled() === false ? 'gps_off' : 'timeout';
      } else {
        const msgLooksLikeOsGpsOff =
          isNativeAndroidLocationEnabled() === false ||
          /disabled|turned off|location is off|location service|provider/i.test(rawMsg);
        errorKind =
          msgLooksLikeOsGpsOff || devicePlatform === 'android' ? 'gps_off' : 'unavailable';
      }

      if (
        errorKind === 'permission_denied' ||
        errorKind === 'iframe_blocked' ||
        errorKind === 'insecure_context' ||
        ((errorKind === 'gps_off' || errorKind === 'unavailable') &&
          (options?.clearOnGpsOff || err.code === 1 || err.code === 2))
      ) {
        clearVerifiedLocation(errorKind);
      } else {
        setLocationVerified(false);
        setModalError(errorKind);
      }

      // Attach watchPosition() when site permission is granted (or Permissions API unsupported)
      // so coordinates stream in automatically the moment Android Location turns ON.
      if (
        (errorKind === 'gps_off' || errorKind === 'timeout' || errorKind === 'unavailable') &&
        (permState === 'granted' || permState === 'unsupported') &&
        userActivatedLocationRef.current
      ) {
        startWaitingWatch();
      }

      if (!options?.silent) {
        setIsPermissionModalOpen(true);
      }
    },
    [clearVerifiedLocation, devicePlatform, startWaitingWatch]
  );

  const startBrowserGeolocationFix = useCallback(
    (
      persistence: LocationPermissionPersistence,
      options?: { silentOnFail?: boolean; showSuccessToast?: boolean; attemptId?: number }
    ) => {
      const geo = getActiveGeolocation();
      const attemptId = options?.attemptId ?? ++attemptIdRef.current;

      if (!geo) {
        setIsRequesting(false);
        inFlightRef.current = false;
        setLocationVerified(false);
        setModalError('unavailable');
        if (!options?.silentOnFail) setIsPermissionModalOpen(true);
        return;
      }

      if (gpsWatchdogRef.current) {
        clearTimeout(gpsWatchdogRef.current);
      }
      const watchdogMs = options?.silentOnFail ? 16000 : 22000;
      gpsWatchdogRef.current = setTimeout(() => {
        if (attemptId !== attemptIdRef.current || !inFlightRef.current) return;
        inFlightRef.current = false;
        setIsRequesting(false);
        setLocationVerified(false);
        if (!options?.silentOnFail || !modalErrorRef.current) {
          setModalError('timeout');
        }
        if (!options?.silentOnFail) {
          setIsPermissionModalOpen(true);
        }
      }, watchdogMs);

      geo.getCurrentPosition(
        (pos) => {
          if (attemptId !== attemptIdRef.current) return;
          applyVerifiedCoordinates(pos, persistence, {
            showSuccessToast: options?.showSuccessToast,
            closeModal: true,
          });
        },
        (err) => {
          if (attemptId !== attemptIdRef.current) return;
          // Indoors on Android, turning ON Phone Location enables Wi-Fi/cell positioning immediately
          // while satellite GPS can emit code 2 (UNAVAILABLE) or 3 (TIMEOUT) for 10–20s.
          // Always try a fast balanced-accuracy fallback before reporting GPS unavailable.
          if (err.code === 2 || err.code === 3) {
            geo.getCurrentPosition(
              (fallbackPos) => {
                if (attemptId !== attemptIdRef.current) return;
                applyVerifiedCoordinates(fallbackPos, persistence, {
                  showSuccessToast: options?.showSuccessToast,
                  closeModal: true,
                });
              },
              (fallbackErr) => {
                if (attemptId !== attemptIdRef.current) return;
                handleGeolocationFailure(fallbackErr, {
                  silent: options?.silentOnFail,
                  attemptId,
                });
              },
              {
                enableHighAccuracy: false,
                timeout: 8000,
                maximumAge: 15000,
              }
            );
            return;
          }
          handleGeolocationFailure(err, { silent: options?.silentOnFail, attemptId });
        },
        {
          enableHighAccuracy: true,
          timeout: options?.silentOnFail ? 7000 : 12000,
          maximumAge: 0,
        }
      );
    },
    [applyVerifiedCoordinates, handleGeolocationFailure]
  );

  const requestCurrentGpsPosition = useCallback(
    (
      persistence: LocationPermissionPersistence,
      options?: {
        silentOnFail?: boolean;
        showSuccessToast?: boolean;
        useNativeBridge?: boolean;
        forceRestart?: boolean;
      }
    ) => {
      if (inFlightRef.current && !options?.forceRestart) return;

      if (!isHttpsOrLocalhost()) {
        setModalError('insecure_context');
        setIsPermissionModalOpen(true);
        return;
      }

      if (!getActiveGeolocation()) {
        setModalError('unavailable');
        if (!options?.silentOnFail) setIsPermissionModalOpen(true);
        return;
      }

      const attemptId = ++attemptIdRef.current;
      inFlightRef.current = true;
      requestStartedAtRef.current = Date.now();
      if (!options?.silentOnFail) {
        setIsRequesting(true);
        setModalError(null);
      }
      persistenceRef.current = persistence;

      // Inside Android WebView wrapper: invoke Google Play Services ResolvableApiException
      // ("Turn on" dialog) or Settings.ACTION_LOCATION_SOURCE_SETTINGS via AndroidLocationBridge.
      if (options?.useNativeBridge !== false && hasNativeAndroidLocationBridge()) {
        nativeBridgeHandlerRef.current = {
          persistence,
          silentOnFail: options?.silentOnFail,
          showSuccessToast: options?.showSuccessToast,
        };
        if (gpsWatchdogRef.current) clearTimeout(gpsWatchdogRef.current);
        gpsWatchdogRef.current = setTimeout(() => {
          if (attemptId !== attemptIdRef.current || !inFlightRef.current) return;
          nativeBridgeHandlerRef.current = null;
          startBrowserGeolocationFix(persistence, { ...options, attemptId });
        }, 12000);

        const launched = tryOpenDeviceLocationSettings();
        if (launched.attemptedNativeBridge) {
          return;
        }
        nativeBridgeHandlerRef.current = null;
      }

      startBrowserGeolocationFix(persistence, { ...options, attemptId });
    },
    [startBrowserGeolocationFix]
  );

  const requestLocationWithChoice = useCallback(
    (persistence: LocationPermissionPersistence) => {
      userActivatedLocationRef.current = true;
      setPermissionPersistence(persistence);
      persistenceRef.current = persistence;
      requestCurrentGpsPosition(persistence, {
        silentOnFail: false,
        showSuccessToast: true,
        forceRestart: true,
      });
    },
    [requestCurrentGpsPosition]
  );

  const retryLocation = useCallback(() => {
    userActivatedLocationRef.current = true;
    requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
      silentOnFail: false,
      showSuccessToast: true,
      forceRestart: true,
    });
  }, [requestCurrentGpsPosition]);

  const turnOnLocation = useCallback(() => {
    userActivatedLocationRef.current = true;
    setShowManualSettingsGuide(false);
    requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
      silentOnFail: false,
      showSuccessToast: true,
      forceRestart: true,
    });
  }, [requestCurrentGpsPosition]);

  const openLocationSettings = useCallback(() => {
    userActivatedLocationRef.current = true;
    returnedFromSettingsRef.current = true;
    leftForSettingsRef.current = true;
    const launched = tryOpenDeviceLocationSettings();
    if (launched.attemptedNativeBridge) {
      nativeBridgeHandlerRef.current = {
        persistence: persistenceRef.current || 'while_using',
        silentOnFail: false,
        showSuccessToast: true,
      };
      setIsRequesting(true);
      inFlightRef.current = true;
      requestStartedAtRef.current = Date.now();
      return;
    }

    setShowManualSettingsGuide(true);
    showToast(
      'Checking Android phone location... Swipe down Quick Settings and turn ON Location if it is still OFF.',
      'warning',
      4500
    );

    // Run an active user-gesture geolocation check (with spinner & Wi-Fi/cell fallback)
    // so if Android phone Location is already ON, the storefront unlocks immediately.
    requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
      silentOnFail: false,
      showSuccessToast: true,
      useNativeBridge: false,
      forceRestart: true,
    });
  }, [requestCurrentGpsPosition, showToast]);

  const openPermissionModal = useCallback(() => {
    setIsPermissionModalOpen(true);
  }, []);

  const closePermissionModal = useCallback(() => {
    setIsPermissionModalOpen(false);
  }, []);

  const openOutOfRangeModal = useCallback(() => {
    setIsOutOfRangeModalOpen(true);
  }, []);

  const closeOutOfRangeModal = useCallback(() => {
    setIsOutOfRangeModalOpen(false);
  }, []);

  const notifyOrderBlocked = useCallback(
    (openPopupIfOff = true) => {
      if (!isLocationEnabledRef.current) {
        showToast(tRef.current.turnOnToOrder, 'warning', 3600);
        if (openPopupIfOff) {
          setIsPermissionModalOpen(true);
          try {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch {}
        }
        return;
      }

      const distKm = computedDistanceKmRef.current;
      const limitKm = maxRadiusKmRef.current;
      if (distKm !== null && distKm > limitKm) {
        showToast(
          `Sorry, we deliver only within ${limitKm} km. You are ${distKm.toFixed(1)} km away.`,
          'error',
          4200
        );
        setIsOutOfRangeModalOpen(true);
        try {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch {}
        return;
      }

      showToast(tRef.current.turnOnToOrder, 'warning', 3600);
    },
    [showToast]
  );

  const recheckLocationBeforePayment = useCallback(async (): Promise<{
    ok: boolean;
    latitude?: number;
    longitude?: number;
    distanceKm?: number;
    deliveryCharge?: number;
    reason?: string;
  }> => {
    if (!isHttpsOrLocalhost()) {
      clearVerifiedLocation('insecure_context');
      setIsPermissionModalOpen(true);
      return { ok: false, reason: tRef.current.insecureSteps };
    }

    if (isNativeAndroidLocationEnabled() === false) {
      clearVerifiedLocation('gps_off');
      setIsPermissionModalOpen(true);
      return { ok: false, reason: tRef.current.gpsOffSteps };
    }

    const prePerm = await queryGeolocationPermissionState();
    if (prePerm === 'denied') {
      clearVerifiedLocation('permission_denied');
      setIsPermissionModalOpen(true);
      return { ok: false, reason: 'Please allow location to order food' };
    }

    const geo = getActiveGeolocation();
    if (!geo) {
      clearVerifiedLocation('unavailable');
      setIsPermissionModalOpen(true);
      return { ok: false, reason: 'Location unavailable. Please turn on GPS and tap Retry.' };
    }

    // ALWAYS re-check live GPS location at checkout so it cannot be changed after adding items
    setIsRequesting(true);
    return new Promise((resolve) => {
      geo.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          if (!isValidCoordinatePair(lat, lng)) {
            setIsRequesting(false);
            clearVerifiedLocation('unavailable');
            setIsPermissionModalOpen(true);
            resolve({ ok: false, reason: 'Location unavailable. Please tap Retry.' });
            return;
          }

          const resolved = await applyVerifiedCoordinates(
            pos,
            persistenceRef.current || 'while_using',
            { showSuccessToast: false, closeModal: true, showOutOfRangeModal: true }
          );

          const haversineKm =
            resolved?.haversineKm ??
            calculateHaversineDistanceKm(
              restaurantCoordsRef.current.latitude,
              restaurantCoordsRef.current.longitude,
              lat,
              lng
            );
          const limitKm = maxRadiusKmRef.current;

          if (haversineKm > limitKm) {
            const msg = `Sorry, we deliver only within ${limitKm} km. You are ${haversineKm.toFixed(1)} km away.`;
            resolve({
              ok: false,
              latitude: lat,
              longitude: lng,
              distanceKm: haversineKm,
              deliveryCharge: 0,
              reason: msg,
            });
            return;
          }

          const charge =
            typeof resolved?.deliveryCharge === 'number' && resolved.deliveryCharge >= 0
              ? resolved.deliveryCharge
              : getDeliveryCharge(haversineKm, flatDeliveryChargeRef.current, limitKm);

          resolve({
            ok: true,
            latitude: lat,
            longitude: lng,
            distanceKm: haversineKm,
            deliveryCharge: charge,
          });
        },
        async (err) => {
          setIsRequesting(false);
          if (err.code === 1) {
            const postPerm = await queryGeolocationPermissionState();
            const isBlocked = postPerm === 'denied';
            clearVerifiedLocation(isBlocked ? 'permission_denied' : 'gps_off');
            setIsPermissionModalOpen(true);
            resolve({
              ok: false,
              reason: 'Please allow location to order food',
            });
          } else if (err.code === 3) {
            clearVerifiedLocation('timeout');
            setIsPermissionModalOpen(true);
            resolve({
              ok: false,
              reason: 'Location request timed out. Please tap Retry.',
            });
          } else {
            clearVerifiedLocation('unavailable');
            setIsPermissionModalOpen(true);
            resolve({
              ok: false,
              reason: 'Location unavailable. Please enable GPS and tap Retry.',
            });
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    });
  }, [applyVerifiedCoordinates, clearVerifiedLocation]);

  // Register native Android WebView bridge callbacks + visibility/focus/permission listeners
  useEffect(() => {
    let cancelled = false;
    let permStatusObj: PermissionStatus | null = null;
    let lastFocusRecheckAt = 0;

    const win = window as any;
    const prevCoordsCb = win.__onAndroidNativeCoordinates;
    const prevSettingsCb = win.__onAndroidLocationSettingsReturned;

    win.__onAndroidNativeCoordinates = (lat: number, lng: number, acc?: number) => {
      if (cancelled) return;
      const pending = nativeBridgeHandlerRef.current;
      nativeBridgeHandlerRef.current = null;
      applyVerifiedCoordinates(
        { coords: { latitude: lat, longitude: lng, accuracy: acc ?? null } },
        pending?.persistence || persistenceRef.current || 'while_using',
        { showSuccessToast: pending?.showSuccessToast ?? true, closeModal: true }
      );
    };

    win.__onAndroidLocationSettingsReturned = (
      gpsEnabled: boolean,
      hasPermission: boolean,
      reason: string
    ) => {
      if (cancelled) return;
      if (gpsWatchdogRef.current) {
        clearTimeout(gpsWatchdogRef.current);
        gpsWatchdogRef.current = null;
      }
      const pending = nativeBridgeHandlerRef.current;
      nativeBridgeHandlerRef.current = null;

      if (!hasPermission || reason === 'PERMISSION_DENIED') {
        inFlightRef.current = false;
        setIsRequesting(false);
        clearStoredGrants();
        setLatitude(null);
        setLongitude(null);
        setDistanceKm(null);
        setDistanceSource(null);
        setModalError('permission_denied');
        if (!pending?.silentOnFail) setIsPermissionModalOpen(true);
        return;
      }

      if (
        !gpsEnabled ||
        reason === 'RESOLUTION_CANCELLED' ||
        reason === 'GPS_DISABLED'
      ) {
        inFlightRef.current = false;
        setIsRequesting(false);
        setModalError('gps_off');
        if (!pending?.silentOnFail) setIsPermissionModalOpen(true);
        return;
      }

      startBrowserGeolocationFix(
        pending?.persistence || persistenceRef.current || 'while_using',
        {
          silentOnFail: pending?.silentOnFail,
          showSuccessToast: pending?.showSuccessToast ?? true,
        }
      );
    };

    const initialize = async () => {
      if (!isHttpsOrLocalhost()) {
        setModalError('insecure_context');
        return;
      }

      const stored = readStoredGrant();
      if (stored?.precisionMode) {
        setPrecisionMode(stored.precisionMode);
      }

      let permState: PermissionState | 'unsupported' = 'unsupported';
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        try {
          permStatusObj = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          });
          permState = permStatusObj.state;

          permStatusObj.onchange = () => {
            if (cancelled || !permStatusObj) return;
            if (permStatusObj.state === 'granted') {
              if (isLocationEnabledRef.current) return;
              userActivatedLocationRef.current = true;
              startWaitingWatch();
              requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
                silentOnFail: true,
                showSuccessToast: !isLocationEnabledRef.current,
                useNativeBridge: false,
                forceRestart: true,
              });
            } else if (permStatusObj.state === 'denied') {
              clearVerifiedLocation('permission_denied');
            }
          };
        } catch {
          permState = 'unsupported';
        }
      }

      if (cancelled) return;

      if (permState === 'denied') {
        clearVerifiedLocation('permission_denied');
        return;
      }

      if (stored) {
        // Hydrate immediately from verified storage without firing a redundant GPS reload
        setLatitude(stored.latitude);
        setLongitude(stored.longitude);
        setAccuracy(stored.accuracy ?? null);
        setLocationVerified(true);
        if (typeof stored.distanceKm === 'number') setDistanceKm(stored.distanceKm);
        if (stored.distanceSource) setDistanceSource(stored.distanceSource);
        if (stored.detectedAddress) setDetectedAddress(stored.detectedAddress);
        return;
      } else if (permState === 'granted') {
        // Permission is already granted in Chrome (never prompts the customer).
        // Verify OS GPS once on entry so the website opens seamlessly.
        userActivatedLocationRef.current = true;
        startWaitingWatch();
        requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
          silentOnFail: true,
          showSuccessToast: false,
          useNativeBridge: false,
        });
      }
    };

    initialize();

    const markLeftOrBlurred = () => {
      leftForSettingsRef.current = true;
    };

    const handleVisibilityHidden = () => {
      if (document.visibilityState === 'hidden') {
        leftForSettingsRef.current = true;
      } else if (document.visibilityState === 'visible') {
        triggerReturnRecheck();
      }
    };

    const triggerReturnRecheck = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;

      const now = Date.now();
      if (now - lastFocusRecheckAt < 800) return;
      lastFocusRecheckAt = now;

      // Case 1: Storefront already unlocked -> only check permission/OS toggle without re-fetching GPS coordinates
      if (isLocationEnabledRef.current) {
        leftForSettingsRef.current = false;
        if (isNativeAndroidLocationEnabled() === false) {
          clearVerifiedLocation('gps_off');
          return;
        }
        const permState = await queryGeolocationPermissionState();
        if (cancelled) return;
        if (permState === 'denied') {
          clearVerifiedLocation('permission_denied');
          return;
        }
        return;
      }

      // Case 2: Locked on Location Activation screen -> automatically detect GPS when returning from Android settings
      const waitingAfterAction =
        returnedFromSettingsRef.current ||
        leftForSettingsRef.current ||
        userActivatedLocationRef.current ||
        modalErrorRef.current === 'gps_off' ||
        modalErrorRef.current === 'timeout' ||
        modalErrorRef.current === 'unavailable';

      if (!waitingAfterAction) return;

      const cameBackFromOutside = leftForSettingsRef.current || returnedFromSettingsRef.current;
      leftForSettingsRef.current = false;

      // Cancel any stale pre-background request so returning from Settings always triggers a fresh check
      if (inFlightRef.current && (cameBackFromOutside || Date.now() - requestStartedAtRef.current > 2500)) {
        attemptIdRef.current += 1;
        inFlightRef.current = false;
        if (gpsWatchdogRef.current) {
          clearTimeout(gpsWatchdogRef.current);
          gpsWatchdogRef.current = null;
        }
        setIsRequesting(false);
      }

      if (inFlightRef.current) return;

      const permState = await queryGeolocationPermissionState();
      if (cancelled || isLocationEnabledRef.current) return;

      if (permState === 'denied') {
        stopWaitingWatch();
        setModalError('permission_denied');
        return;
      }

      if (permState === 'granted' || permState === 'unsupported' || hasNativeAndroidLocationBridge()) {
        startWaitingWatch();
        requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
          silentOnFail: true,
          showSuccessToast: true,
          useNativeBridge: false,
          forceRestart: true,
        });
        if (returnRetryTimerRef.current) clearTimeout(returnRetryTimerRef.current);
        returnRetryTimerRef.current = setTimeout(() => {
          if (cancelled || isLocationEnabledRef.current || inFlightRef.current) return;
          requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
            silentOnFail: true,
            showSuccessToast: true,
            useNativeBridge: false,
          });
        }, 1800);
      } else if (permState === 'prompt') {
        returnedFromSettingsRef.current = false;
        requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
          silentOnFail: true,
          showSuccessToast: true,
          useNativeBridge: false,
          forceRestart: true,
        });
      }
    };

    // On Realme/ColorOS/Android, swiping Quick Settings up often does not trigger window.focus/blur.
    // If user already started location activation and then taps anywhere on the screen after closing
    // Quick Settings, trigger an immediate fresh GPS / permission check using that real user gesture.
    let lastTapRecheckAt = 0;
    const handleTapRecovery = (e: PointerEvent) => {
      if (cancelled || isLocationEnabledRef.current || inFlightRef.current) return;
      if (modalErrorRef.current === 'permission_denied' || modalErrorRef.current === 'iframe_blocked') {
        return;
      }
      const waitingForGps =
        userActivatedLocationRef.current &&
        (modalErrorRef.current === 'gps_off' ||
          modalErrorRef.current === 'timeout' ||
          modalErrorRef.current === 'unavailable');
      if (!waitingForGps) return;
      if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) {
        return;
      }
      const now = Date.now();
      if (now - lastTapRecheckAt < 1800) return;
      lastTapRecheckAt = now;
      requestCurrentGpsPosition(persistenceRef.current || 'while_using', {
        silentOnFail: true,
        showSuccessToast: true,
        useNativeBridge: false,
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityHidden);
    window.addEventListener('focus', triggerReturnRecheck);
    window.addEventListener('pageshow', triggerReturnRecheck);
    window.addEventListener('online', triggerReturnRecheck);
    window.addEventListener('blur', markLeftOrBlurred);
    document.addEventListener('pointerdown', handleTapRecovery, { passive: true });

    // Safe Quick-Settings recovery: on Android Chrome / Realme ColorOS, pulling down the Quick
    // Settings shade to toggle Location ON does NOT fire visibilitychange/focus, and Chromium's
    // watchPosition() often stalls after an initial GPS_DISABLED error.
    // Alternating high/low accuracy probes with a 6s timeout wakes up FusedLocationProvider the
    // moment OS Location turns ON without touching modalError or spinner state.
    let probeInFlight = false;
    let probeHighAccuracy = false;
    const quickSettingsAutoDetectTimer = setInterval(async () => {
      if (cancelled || isLocationEnabledRef.current || probeInFlight) return;
      if (document.visibilityState !== 'visible') return;
      if (
        modalErrorRef.current === 'permission_denied' ||
        modalErrorRef.current === 'iframe_blocked' ||
        modalErrorRef.current === 'insecure_context'
      ) {
        return;
      }

      const geo = getActiveGeolocation();
      if (!geo) return;

      const permState = await queryGeolocationPermissionState();
      if (cancelled || isLocationEnabledRef.current || probeInFlight) return;

      const canProbeSilently =
        permState === 'granted' ||
        ((permState === 'unsupported' || hasNativeAndroidLocationBridge()) &&
          userActivatedLocationRef.current &&
          (modalErrorRef.current === 'gps_off' ||
            modalErrorRef.current === 'timeout' ||
            modalErrorRef.current === 'unavailable'));

      if (!canProbeSilently) return;

      if (hasNativeAndroidLocationBridge() && isNativeAndroidLocationEnabled() === true) {
        startWaitingWatch();
      } else if (!hasNativeAndroidLocationBridge()) {
        startWaitingWatch();
      } else {
        // Native Android OS explicitly reports device Location is still OFF
        return;
      }

      probeInFlight = true;
      probeHighAccuracy = !probeHighAccuracy;
      geo.getCurrentPosition(
        (pos) => {
          probeInFlight = false;
          if (cancelled || isLocationEnabledRef.current) return;
          if (isValidCoordinatePair(pos.coords.latitude, pos.coords.longitude)) {
            applyVerifiedCoordinates(pos, persistenceRef.current || 'while_using', {
              showSuccessToast: true,
              closeModal: true,
            });
          }
        },
        () => {
          probeInFlight = false;
        },
        {
          enableHighAccuracy: probeHighAccuracy,
          timeout: 7000,
          maximumAge: 15000,
        }
      );
    }, 1800);

    return () => {
      cancelled = true;
      attemptIdRef.current += 1;
      clearInterval(quickSettingsAutoDetectTimer);
      if (gpsWatchdogRef.current) clearTimeout(gpsWatchdogRef.current);
      stopWaitingWatch();
      document.removeEventListener('visibilitychange', handleVisibilityHidden);
      window.removeEventListener('focus', triggerReturnRecheck);
      window.removeEventListener('pageshow', triggerReturnRecheck);
      window.removeEventListener('online', triggerReturnRecheck);
      window.removeEventListener('blur', markLeftOrBlurred);
      document.removeEventListener('pointerdown', handleTapRecovery);
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
      win.__onAndroidNativeCoordinates = prevCoordsCb;
      win.__onAndroidLocationSettingsReturned = prevSettingsCb;
    };
  }, [
    applyVerifiedCoordinates,
    clearVerifiedLocation,
    requestCurrentGpsPosition,
    startBrowserGeolocationFix,
    startWaitingWatch,
    stopWaitingWatch,
  ]);

  return (
    <LocationContext.Provider
      value={{
        latitude,
        longitude,
        accuracy,
        haversineDistanceKm,
        distanceKm: computedDistanceKm,
        distanceSource,
        detectedAddress,
        deliveryCharge,
        flatDeliveryCharge,
        ratePerKm,
        maxRadiusKm,
        radiusRestrictionEnabled,
        restaurantCoords,
        isLocationEnabled,
        locationVerified,
        isWithinDeliveryRadius,
        canOrder,
        isPermissionModalOpen,
        isModalOpen: isPermissionModalOpen,
        isOutOfRangeModalOpen,
        isRequesting,
        precisionMode,
        permissionPersistence,
        modalError,
        toast,
        language,
        t,
        hasNativeBridge,
        devicePlatform,
        browserInfo,
        locationJustDetected,
        showManualSettingsGuide,
        setLanguage,
        setPrecisionMode,
        openPermissionModal,
        closePermissionModal,
        openModal: openPermissionModal,
        dismissModal: closePermissionModal,
        openOutOfRangeModal,
        closeOutOfRangeModal,
        refreshDeliveryConfig,
        requestLocationWithChoice,
        retryLocation,
        turnOnLocation,
        openLocationSettings,
        notifyOrderBlocked,
        hideToast,
        recheckLocationBeforePayment,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};

export function useLocation(): LocationContextValue {
  const ctx = useContext(LocationContext);
  if (!ctx) {
    throw new Error('useLocation must be used within a LocationProvider');
  }
  return ctx;
}
