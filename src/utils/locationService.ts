import type { CustomerLocationRecord } from '../types/restaurant';

export interface LocationResult {
  latitude: number;
  longitude: number;
  accuracy?: number;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
  timestamp?: string;
}

export type LocationErrorCode =
  | 'UNSUPPORTED'
  | 'IFRAME_BLOCKED'
  | 'GPS_DISABLED'
  | 'PERMISSION_DENIED'
  | 'PERMISSION_BLOCKED'
  | 'LOCATION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK_ERROR';

export type DevicePlatform = 'android' | 'ios' | 'desktop';

export type BrowserPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface GeolocationEnvironmentInfo {
  hasNavigatorGeolocation: boolean;
  isEmbeddedIframe: boolean;
  allowsGeolocationPolicy: boolean | null;
  iframeAllowAttribute: string | null;
  isSecureContext: boolean;
}

export interface GeolocationDiagnostics extends GeolocationEnvironmentInfo {
  rawCode?: number | null;
  rawMessage?: string | null;
  permissionState?: BrowserPermissionState;
}

export interface InitialLocationReadiness {
  permissionState: BrowserPermissionState;
  gpsEnabled: boolean;
  shouldPromptActivation: boolean;
  initialErrorCode: LocationErrorCode | null;
  result?: LocationResult;
}

export class LocationError extends Error {
  code: LocationErrorCode;
  diagnostics?: GeolocationDiagnostics;
  constructor(code: LocationErrorCode, message: string, diagnostics?: GeolocationDiagnostics) {
    super(message);
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

export function inspectGeolocationEnvironment(): GeolocationEnvironmentInfo {
  const hasNavigatorGeolocation =
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator &&
    Boolean(navigator.geolocation);

  let isEmbeddedIframe = false;
  try {
    isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    isEmbeddedIframe = true;
  }

  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;

  let iframeAllowAttribute: string | null = null;
  try {
    if (typeof window !== 'undefined' && window.frameElement) {
      iframeAllowAttribute = (window.frameElement as HTMLIFrameElement).getAttribute('allow');
    }
  } catch {
    // Cross-origin iframe prevents reading window.frameElement
    iframeAllowAttribute = null;
  }

  let allowsGeolocationPolicy: boolean | null = null;
  try {
    const doc = typeof document !== 'undefined' ? (document as any) : null;
    if (doc?.permissionsPolicy && typeof doc.permissionsPolicy.allowsFeature === 'function') {
      allowsGeolocationPolicy = Boolean(doc.permissionsPolicy.allowsFeature('geolocation'));
    } else if (doc?.featurePolicy && typeof doc.featurePolicy.allowsFeature === 'function') {
      allowsGeolocationPolicy = Boolean(doc.featurePolicy.allowsFeature('geolocation'));
    }
  } catch {
    allowsGeolocationPolicy = null;
  }

  if (
    allowsGeolocationPolicy === null &&
    isEmbeddedIframe &&
    iframeAllowAttribute !== null &&
    !iframeAllowAttribute.toLowerCase().includes('geolocation')
  ) {
    allowsGeolocationPolicy = false;
  }

  return {
    hasNavigatorGeolocation,
    isEmbeddedIframe,
    allowsGeolocationPolicy,
    iframeAllowAttribute,
    isSecureContext,
  };
}

export function getDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ) {
    return 'ios';
  }
  return 'desktop';
}

export interface BrowserEnvironmentInfo {
  platform: DevicePlatform;
  isChrome: boolean;
  isInAppBrowser: boolean;
  isExternalBrowser: boolean;
  isIOSSafari: boolean;
  shouldSuggestChrome: boolean;
  openInChromeUrl: string | null;
}

export function detectBrowserEnvironment(): BrowserEnvironmentInfo {
  const platform = getDevicePlatform();
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return {
      platform,
      isChrome: true,
      isInAppBrowser: false,
      isExternalBrowser: false,
      isIOSSafari: false,
      shouldSuggestChrome: false,
      openInChromeUrl: null,
    };
  }

  const ua = navigator.userAgent || '';
  const isInAppBrowser =
    /FBAN|FBAV|Instagram|WhatsApp|Line\/|Snapchat|Twitter|MicroMessenger|wv\)|WebView/i.test(
      ua
    ) ||
    (platform === 'android' && /; wv\)/i.test(ua));

  const isOtherAndroidBrowser =
    /SamsungBrowser|OPR\/|Opera|EdgA\/|Firefox\/|FxiOS|UCBrowser|YaBrowser|DuckDuckGo|Brave/i.test(
      ua
    );

  const isChromeIOS = /CriOS\//i.test(ua);
  const isChromeAndroid =
    platform === 'android' &&
    /Chrome\//i.test(ua) &&
    !isOtherAndroidBrowser &&
    !isInAppBrowser;
  const isChromeDesktop =
    platform === 'desktop' && /Chrome\//i.test(ua) && !/Edg\/|OPR\//i.test(ua);

  const isChrome = isChromeAndroid || isChromeIOS || isChromeDesktop;
  const isIOSSafari =
    platform === 'ios' &&
    /Safari\//i.test(ua) &&
    !isChromeIOS &&
    !/FxiOS|EdgiOS|OPiOS/i.test(ua) &&
    !isInAppBrowser;

  const isExternalBrowser =
    platform !== 'desktop' && !isChrome && !isIOSSafari;

  const shouldSuggestChrome =
    platform !== 'desktop' && (isInAppBrowser || (platform === 'android' && !isChrome));

  let openInChromeUrl: string | null = null;
  try {
    const loc = window.location;
    if (loc.protocol === 'https:') {
      const targetWithoutScheme = `${loc.host}${loc.pathname}${loc.search}${loc.hash}`;
      if (platform === 'android') {
        const fallback = encodeURIComponent(loc.href);
        openInChromeUrl = `intent://${targetWithoutScheme}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
      } else if (platform === 'ios') {
        openInChromeUrl = `googlechromes://${targetWithoutScheme}`;
      }
    }
  } catch {
    openInChromeUrl = null;
  }

  return {
    platform,
    isChrome,
    isInAppBrowser,
    isExternalBrowser,
    isIOSSafari,
    shouldSuggestChrome,
    openInChromeUrl,
  };
}

export async function getBrowserLocationPermissionState(): Promise<BrowserPermissionState> {
  try {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const perm = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      if (perm.state === 'granted' || perm.state === 'prompt' || perm.state === 'denied') {
        return perm.state;
      }
    }
  } catch {
    // Permissions API is unavailable on older Safari / WebViews
  }
  return 'unsupported';
}

/**
 * Returns true if running inside the companion Android WebView app that exposes
 * native JavaScriptInterface methods for Android Location Settings and GPS checks.
 */
export function hasNativeAndroidLocationBridge(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const win = window as any;
    return Boolean(
      typeof win?.AndroidLocationBridge?.openLocationSettings === 'function' ||
        typeof win?.Android?.openLocationSettings === 'function' ||
        typeof win?.Android?.requestLocationSettings === 'function' ||
        typeof win?.AndroidInterface?.openLocationSettings === 'function' ||
        typeof win?.AndroidInterface?.requestLocationSettings === 'function' ||
        typeof win?.NativeLocation?.requestTurnOnGps === 'function'
    );
  } catch {
    return false;
  }
}

/**
 * Checks native Android device Location status when inside the Android WebView app.
 * Returns null in a normal web browser where OS GPS state cannot be queried synchronously.
 */
export function isNativeAndroidLocationEnabled(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const win = window as any;
    const checkFns = [
      win?.AndroidLocationBridge?.isLocationEnabled,
      win?.Android?.isLocationEnabled,
      win?.AndroidInterface?.isLocationEnabled,
    ];
    for (const fn of checkFns) {
      if (typeof fn === 'function') {
        const result = fn.call(
          win?.AndroidLocationBridge || win?.Android || win?.AndroidInterface
        );
        return Boolean(result);
      }
    }
  } catch {
    // Ignore native bridge inspection errors
  }
  return null;
}

/**
 * Checks whether an Android WebView native bridge is available to open
 * Android's actual Location Settings screen (`Settings.ACTION_LOCATION_SOURCE_SETTINGS`).
 * In a normal browser, JavaScript cannot reliably open Android Settings directly.
 */
export function tryOpenDeviceLocationSettings(): {
  attemptedNativeBridge: boolean;
  attemptedIntent: boolean;
  platform: DevicePlatform;
} {
  const platform = getDevicePlatform();

  try {
    const win = window as any;
    const bridgeObjects = [
      win?.AndroidLocationBridge,
      win?.Android,
      win?.AndroidInterface,
      win?.NativeLocation,
    ];
    for (const bridge of bridgeObjects) {
      if (!bridge) continue;
      const fn =
        bridge.openLocationSettings ||
        bridge.requestLocationSettings ||
        bridge.enableLocationSettings ||
        bridge.requestTurnOnGps;
      if (typeof fn === 'function') {
        fn.call(bridge);
        return { attemptedNativeBridge: true, attemptedIntent: false, platform };
      }
    }

    if (typeof win?.ReactNativeWebView?.postMessage === 'function') {
      win.ReactNativeWebView.postMessage(
        JSON.stringify({ type: 'REQUEST_ANDROID_LOCATION_SETTINGS' })
      );
      return { attemptedNativeBridge: true, attemptedIntent: false, platform };
    }
  } catch {
    // Ignore bridge errors and continue to browser fallback
  }

  return { attemptedNativeBridge: false, attemptedIntent: false, platform };
}

let pendingLocationPromise: Promise<LocationResult> | null = null;

interface ReverseGeocodeDetails {
  address: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
}

async function reverseGeocode(lat: number, lon: number): Promise<ReverseGeocodeDetails> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { address: null, city: null, pincode: null, state: null };
  }
  try {
    // 1. Try Netlify Function if deployed
    const netlifyRes = await fetch('/.netlify/functions/delivery-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reverse-geocode', latitude: lat, longitude: lon }),
    }).catch(() => null);

    if (netlifyRes && netlifyRes.ok) {
      const text = await netlifyRes.text();
      const data = text.trim() ? JSON.parse(text) : null;
      if (data?.address || data?.formatted_address) {
        return {
          address: data.address || data.formatted_address || null,
          city: data.city || null,
          pincode: data.pincode || null,
          state: data.state || null,
        };
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5500);
    const nomRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=18&addressdetails=1`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    clearTimeout(timeoutId);
    if (nomRes.ok) {
      const text = await nomRes.text();
      const data = text.trim() ? JSON.parse(text) : null;
      if (data) {
        const addr = data.address || {};
        return {
          address: data.display_name || null,
          city: addr.city || addr.town || addr.village || addr.county || null,
          pincode: addr.postcode || null,
          state: addr.state || null,
        };
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return { address: null, city: null, pincode: null, state: null };
}

export function getOrCreateLocationDeviceId(): string {
  try {
    const existing = localStorage.getItem('sai_mess_device_id');
    if (existing && existing.trim()) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('sai_mess_device_id', generated);
    return generated;
  } catch {
    return `dev-${Date.now()}`;
  }
}

export async function saveCustomerLocationToDatabase(params: {
  latitude: number;
  longitude: number;
  delivery_address?: string | null;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
  gps_accuracy?: number;
  customer_id?: string;
  customer_name?: string;
  mobile_number?: string;
  location_permission_status?: string;
  location_updated_at?: string;
  source?: 'gps' | 'address' | 'manual';
}): Promise<{ success: boolean; location?: CustomerLocationRecord; error?: string }> {
  try {
    try {
      const savedProfileRaw = localStorage.getItem('sai_mess_customer_profile');
      if (savedProfileRaw) {
        const profile = JSON.parse(savedProfileRaw);
        if (!params.customer_id && profile?.id) params.customer_id = profile.id;
        if (!params.customer_name && profile?.full_name) params.customer_name = profile.full_name;
        if (!params.mobile_number && (profile?.phone || profile?.whatsapp_number)) {
          params.mobile_number = profile.phone || profile.whatsapp_number;
        }
      }
    } catch {
      // Ignore profile storage parse issues
    }

    const deviceId = getOrCreateLocationDeviceId();
    const recordId = params.customer_id ? `loc_${params.customer_id}` : `loc_${deviceId}`;
    const updatedAt = params.location_updated_at || new Date().toISOString();
    const resolvedAddress =
      params.delivery_address?.trim() ||
      `${params.latitude.toFixed(6)}, ${params.longitude.toFixed(6)}`;

    const { getSyncCustomerSupabaseClient } = await import('../lib/supabaseClient');
    const supabase = getSyncCustomerSupabaseClient();

    if (!supabase) {
      return {
        success: true,
        location: {
          id: recordId,
          customer_id: params.customer_id,
          customer_name: params.customer_name,
          mobile_number: params.mobile_number,
          latitude: params.latitude,
          longitude: params.longitude,
          delivery_address: resolvedAddress,
          gps_accuracy: params.gps_accuracy,
          location_updated_at: updatedAt,
        } as CustomerLocationRecord,
      };
    }

    const row = {
      id: recordId,
      customer_id: params.customer_id || null,
      customer_name: params.customer_name || null,
      mobile_number: params.mobile_number || null,
      latitude: params.latitude,
      longitude: params.longitude,
      delivery_address: resolvedAddress,
      gps_accuracy: params.gps_accuracy ?? null,
      location_updated_at: updatedAt,
    };

    const { data, error } = await supabase
      .from('customer_locations')
      .upsert([row], { onConflict: 'id' })
      .select('id, customer_id, customer_name, mobile_number, latitude, longitude, delivery_address, gps_accuracy, location_updated_at')
      .maybeSingle();

    if (error) {
      return {
        success: false,
        error: error.message || 'Could not save your delivery location to Supabase.',
      };
    }

    return {
      success: true,
      location: (data || row) as CustomerLocationRecord,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Error saving your delivery location.',
    };
  }
}

/**
 * Persists a customer-selected or GPS-detected delivery location and permission status
 * in the customer session and local storage.
 */
export function saveDeliveryLocationToStorage(params: {
  latitude: number;
  longitude: number;
  accuracy?: number;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  silentRefresh?: boolean;
  updatedAt?: string;
  permissionStatus?: string;
}) {
  const { latitude, longitude, accuracy, address, city, pincode, silentRefresh, updatedAt, permissionStatus } = params;
  const isoTs = updatedAt || new Date().toISOString();
  const permState = permissionStatus || 'granted';
  if (address) {
    try {
      localStorage.setItem('sai_mess_delivery_address', address);
      if (!silentRefresh || !localStorage.getItem('sai_mess_customer_address')?.trim()) {
        localStorage.setItem('sai_mess_customer_address', address);
      }
    } catch {}
  }
  if (city) {
    try {
      localStorage.setItem('sai_mess_location_city', city);
    } catch {}
  }
  if (pincode) {
    try {
      localStorage.setItem('sai_mess_location_pincode', pincode);
    } catch {}
  }
  try {
    sessionStorage.setItem(
      'sai_mess_location_session',
      JSON.stringify({
        latitude,
        longitude,
        accuracy,
        city: city || null,
        pincode: pincode || null,
        location_permission_status: permState,
        location_updated_at: isoTs,
      })
    );
  } catch {}
  try {
    localStorage.setItem('sai_mess_location_granted', 'true');
    localStorage.setItem('sai_mess_location_v2_granted', 'true');
    localStorage.setItem('sai_mess_location_permission_status', permState);
    localStorage.setItem('sai_mess_location_updated_at', isoTs);
    localStorage.setItem(
      'sai_mess_user_coords',
      JSON.stringify({ latitude, longitude, accuracy, timestamp: Date.now(), updatedAt: isoTs })
    );
  } catch {}
}

/**
 * Clears cached location grant & session coordinates when live GPS is found disabled or blocked.
 */
export function clearCachedLocationGrant(permissionStatus?: string) {
  try {
    sessionStorage.removeItem('sai_mess_location_session');
  } catch {}
  try {
    localStorage.removeItem('sai_mess_location_granted');
    localStorage.removeItem('sai_mess_location_v2_granted');
    if (permissionStatus) {
      localStorage.setItem('sai_mess_location_permission_status', permissionStatus);
    } else {
      localStorage.removeItem('sai_mess_location_permission_status');
    }
  } catch {}
}

let pendingExplicitPromise: Promise<LocationResult> | null = null;
let pendingSilentPromise: Promise<LocationResult> | null = null;

function getTopLevelGeolocation(): Geolocation | null {
  try {
    if (typeof window !== 'undefined' && window.top && window.top !== window.self) {
      const topGeo = window.top.navigator?.geolocation;
      if (topGeo && typeof topGeo.getCurrentPosition === 'function') {
        return topGeo;
      }
    }
  } catch {
    // Cross-origin top frame: fall back to current document's navigator.geolocation
  }
  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    return navigator.geolocation;
  }
  return null;
}

export function isValidCoordinatePair(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
}

/**
 * Validates, reverse-geocodes, and saves genuine device coordinates returned
 * from the Android Play Services FusedLocationProviderClient bridge.
 */
export async function finalizeNativeAndroidCoordinates(
  latitude: number,
  longitude: number,
  accuracy?: number
): Promise<LocationResult> {
  const env = inspectGeolocationEnvironment();
  if (!isValidCoordinatePair(latitude, longitude)) {
    throw new LocationError(
      'GPS_DISABLED',
      'Your device location is turned OFF. Please enable location to continue.',
      {
        ...env,
        rawCode: 2,
        rawMessage: 'Invalid coordinates returned by Android location provider.',
        permissionState: await getBrowserLocationPermissionState(),
      }
    );
  }

  const detectedAt = new Date().toISOString();
  const geo = await reverseGeocode(latitude, longitude);
  const latestPerm = await getBrowserLocationPermissionState();

  saveDeliveryLocationToStorage({
    latitude,
    longitude,
    accuracy,
    address: geo.address,
    city: geo.city,
    pincode: geo.pincode,
    silentRefresh: false,
    updatedAt: detectedAt,
    permissionStatus: latestPerm === 'unsupported' ? 'granted' : latestPerm,
  });

  return {
    latitude,
    longitude,
    accuracy,
    address: geo.address,
    city: geo.city,
    pincode: geo.pincode,
    state: geo.state,
    timestamp: detectedAt,
  };
}

/**
 * Central location permission & retrieval function.
 * Invokes navigator.geolocation.getCurrentPosition synchronously from the top-level
 * website document when available inside the caller's click gesture so Android Chrome &
 * Google Play Services can open their genuine native Location Permission and Location Accuracy dialogs.
 */
export function requestCentralLocation(options?: {
  silentRefresh?: boolean;
  retryAfterWarmup?: boolean;
}): Promise<LocationResult> {
  const silentRefresh = Boolean(options?.silentRefresh);

  if (!silentRefresh && pendingExplicitPromise) {
    return pendingExplicitPromise;
  }
  if (silentRefresh && pendingSilentPromise) {
    return pendingSilentPromise;
  }

  const env = inspectGeolocationEnvironment();
  const permissionBeforePromise = getBrowserLocationPermissionState();

  const requestPromise = new Promise<LocationResult>((resolve, reject) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      permissionBeforePromise.then((permissionBefore) => {
        reject(
          new LocationError(
            'NETWORK_ERROR',
            'Internet connection is unavailable. Please turn ON Wi-Fi or mobile data and try again.',
            {
              ...env,
              rawCode: null,
              rawMessage: 'navigator.onLine === false',
              permissionState: permissionBefore,
            }
          )
        );
      });
      return;
    }

    if (!env.hasNavigatorGeolocation) {
      permissionBeforePromise.then((permissionBefore) => {
        reject(
          new LocationError(
            'UNSUPPORTED',
            'Geolocation is not supported by your browser. Please use Chrome or a modern mobile browser with location services enabled.',
            {
              ...env,
              rawCode: null,
              rawMessage: 'navigator.geolocation is unavailable',
              permissionState: permissionBefore,
            }
          )
        );
      });
      return;
    }

    if (isNativeAndroidLocationEnabled() === false) {
      permissionBeforePromise.then((permissionBefore) => {
        reject(
          new LocationError(
            'GPS_DISABLED',
            'Your device location is turned OFF. Please enable location to continue.',
            {
              ...env,
              rawCode: 2,
              rawMessage: 'Android LocationManager reports device location OFF',
              permissionState: permissionBefore,
            }
          )
        );
      });
      return;
    }

    const handleSuccess = async (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = position.coords;
      const hasValidCoords =
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180 &&
        !(latitude === 0 && longitude === 0);

      if (!hasValidCoords) {
        reject(
          new LocationError(
            'GPS_DISABLED',
            'Your device location is turned OFF. Please enable location to continue.',
            {
              ...env,
              rawCode: 2,
              rawMessage: 'Invalid coordinates returned by Geolocation API.',
              permissionState: await getBrowserLocationPermissionState(),
            }
          )
        );
        return;
      }
      const detectedAt = new Date().toISOString();
      const geo = await reverseGeocode(latitude, longitude);
      const latestPerm = await getBrowserLocationPermissionState();

      saveDeliveryLocationToStorage({
        latitude,
        longitude,
        accuracy,
        address: geo.address,
        city: geo.city,
        pincode: geo.pincode,
        silentRefresh,
        updatedAt: detectedAt,
        permissionStatus: latestPerm === 'unsupported' ? 'granted' : latestPerm,
      });

      resolve({
        latitude,
        longitude,
        accuracy,
        address: geo.address,
        city: geo.city,
        pincode: geo.pincode,
        state: geo.state,
        timestamp: detectedAt,
      });
    };

    const handleError = async (error: GeolocationPositionError) => {
      const [permissionBefore, permissionAfter] = await Promise.all([
        permissionBeforePromise,
        getBrowserLocationPermissionState(),
      ]);
      const latestEnv = inspectGeolocationEnvironment();
      const resolvedPerm =
        permissionAfter !== 'unsupported' ? permissionAfter : permissionBefore;
      const diagnostics: GeolocationDiagnostics = {
        ...latestEnv,
        rawCode: error.code,
        rawMessage: error.message || '',
        permissionState: resolvedPerm,
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        reject(
          new LocationError(
            'NETWORK_ERROR',
            'Internet connection is unavailable. Please turn ON Wi-Fi or mobile data and try again.',
            diagnostics
          )
        );
        return;
      }

      const rawMsg = (error.message || '').toLowerCase();
      const indicatesPermissionsPolicy =
        rawMsg.includes('permissions policy') ||
        rawMsg.includes('feature policy') ||
        rawMsg.includes('disabled in this document') ||
        rawMsg.includes('disallowed by permissions policy');
      const indicatesInsecureOrigin =
        !latestEnv.isSecureContext || rawMsg.includes('only secure origins');
      const indicatesGpsProviderOff =
        rawMsg.includes('location service') ||
        rawMsg.includes('location provider') ||
        rawMsg.includes('turned off') ||
        rawMsg.includes('location is off') ||
        rawMsg.includes('location settings') ||
        rawMsg.includes('acquire position');

      // Error Code 1: PERMISSION_DENIED
      if (error.code === error.PERMISSION_DENIED || error.code === 1) {
        if (indicatesPermissionsPolicy) {
          reject(
            new LocationError(
              'IFRAME_BLOCKED',
              'Location access is blocked inside this embedded preview frame by browser permissions policy. Open the website URL directly in Chrome to enable your location.',
              diagnostics
            )
          );
          return;
        }

        if (indicatesInsecureOrigin) {
          reject(
            new LocationError(
              'PERMISSION_DENIED',
              'Location permission requires a secure HTTPS website connection.',
              diagnostics
            )
          );
          return;
        }

        if (
          indicatesGpsProviderOff ||
          permissionBefore === 'granted' ||
          permissionAfter === 'granted'
        ) {
          reject(
            new LocationError(
              'GPS_DISABLED',
              'Your device location is currently turned OFF. Please turn ON your location to continue ordering.',
              diagnostics
            )
          );
          return;
        }

        reject(
          new LocationError(
            permissionAfter === 'denied' ? 'PERMISSION_BLOCKED' : 'PERMISSION_DENIED',
            'Location permission is required to continue. Please allow location access.',
            diagnostics
          )
        );
        return;
      }

      // Error Code 2: POSITION_UNAVAILABLE
      if (error.code === error.POSITION_UNAVAILABLE || error.code === 2) {
        reject(
          new LocationError(
            'GPS_DISABLED',
            'Your device location is currently turned OFF. Please turn ON your location to continue ordering.',
            diagnostics
          )
        );
        return;
      }

      // Error Code 3: TIMEOUT
      reject(
        new LocationError(
          'TIMEOUT',
          'Your device location is currently turned OFF or taking too long. Please turn ON your location to continue ordering.',
          diagnostics
        )
      );
    };

    const geolocationApi = getTopLevelGeolocation();
    if (!geolocationApi) {
      permissionBeforePromise.then((permissionBefore) => {
        reject(
          new LocationError(
            'UNSUPPORTED',
            'Geolocation is not supported by your browser. Please use Chrome or a modern mobile browser with location services enabled.',
            {
              ...env,
              rawCode: null,
              rawMessage: 'navigator.geolocation is unavailable',
              permissionState: permissionBefore,
            }
          )
        );
      });
      return;
    }

    // Direct synchronous Geolocation API call inside the user's click event.
    // Strictly uses enableHighAccuracy: true and maximumAge: 0 so Chrome/Android
    // checks live device GPS & Google Location Accuracy and can trigger the native
    // Android Location Accuracy dialog wherever the browser and OS support it.
    geolocationApi.getCurrentPosition(
      handleSuccess,
      (geoError) => {
        if (
          silentRefresh &&
          (geoError.code === geoError.TIMEOUT || geoError.code === 3)
        ) {
          geolocationApi.getCurrentPosition(handleSuccess, handleError, {
            enableHighAccuracy: false,
            timeout: 5000,
            maximumAge: 0,
          });
          return;
        }
        handleError(geoError);
      },
      silentRefresh
        ? {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 0,
          }
        : {
            enableHighAccuracy: true,
            timeout: 20000,
            maximumAge: 0,
          }
    );
  }).finally(() => {
    if (silentRefresh) {
      pendingSilentPromise = null;
    } else {
      pendingExplicitPromise = null;
    }
  });

  if (silentRefresh) {
    pendingSilentPromise = requestPromise;
  } else {
    pendingExplicitPromise = requestPromise;
  }

  return requestPromise;
}

/**
 * Passively inspects browser geolocation support without auto-triggering
 * getCurrentPosition or blocking the first-open Enable Location screen.
 */
export async function checkInitialLocationReadiness(): Promise<InitialLocationReadiness> {
  const env = inspectGeolocationEnvironment();
  if (!env.hasNavigatorGeolocation) {
    return {
      permissionState: 'unsupported',
      gpsEnabled: false,
      shouldPromptActivation: true,
      initialErrorCode: 'UNSUPPORTED',
    };
  }

  const permissionState = await getBrowserLocationPermissionState();
  return {
    permissionState,
    gpsEnabled: false,
    shouldPromptActivation: true,
    initialErrorCode: null,
  };
}
