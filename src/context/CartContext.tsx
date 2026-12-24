import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import {
  CartItem,
  FoodItem,
  CustomerLocationRecord,
  DeliveryPricingConfig,
  RestaurantOriginConfig,
} from '../types/restaurant';
import { useRestaurantStatus } from './RestaurantStatusContext';
import { useLocation } from './LocationContext';
import {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_CHARGE,
  MAX_DELIVERY_KM,
  DELIVERY_RATE_PER_KM,
} from '../config/deliveryConfig';
import {
  saveDeliveryLocationToStorage,
  saveCustomerLocationToDatabase,
  LocationErrorCode,
  GeolocationDiagnostics,
} from '../utils/locationService';
import { invokeDeliveryDistanceCalculation } from '../services/deliveryDistanceService';

export interface UserCoords {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp?: number;
  updatedAt?: string;
}

export type DeliveryStatus = 'idle' | 'calculating' | 'calculated' | 'error';
export type LocationSource = 'gps' | 'address';
export type LocationSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface LocationCalculationSummary {
  ok: boolean;
  latitude?: number;
  longitude?: number;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  distanceKm?: number | null;
  distanceMiles?: number | null;
  distanceMeters?: number | null;
  billableKm?: number | null;
  ratePerKm?: number;
  deliveryFee?: number;
  durationText?: string | null;
  polyline?: string | null;
  eligible?: boolean;
  error?: string | null;
}

export interface AppliedCouponInfo {
  code: string;
  coupon_kind: 'promo' | 'birthday' | 'coins';
  offer_type: 'percentage' | 'fixed' | 'free_item' | string;
  discount_value: number;
  min_order_value: number;
  max_discount_cap?: number;
  discount_amount: number;
  free_item_name?: string;
  valid_until?: string;
  description: string;
}

interface CartContextType {
  cart: CartItem[];
  addToCart: (item: FoodItem) => void;
  reorderItems: (
    items: Array<{
      food_item_id: string;
      item_name: string;
      unit_price: number;
      quantity: number;
      image_url?: string;
      category_name?: string;
      is_veg?: boolean;
      is_available?: boolean;
    }>
  ) => void;
  removeFromCart: (itemId: string) => void;
  decrementQuantity: (itemId: string) => void;
  removeSoldOutItems: () => void;
  syncCartWithMenu: (latestItems: FoodItem[]) => void;
  hasSoldOutItems: boolean;
  clearCart: () => void;
  subtotal: number;
  deliveryFee: number;
  distanceKm: number | null;
  distanceMiles: number | null;
  distanceMeters: number | null;
  billableKm: number | null;
  ratePerKm: number;
  durationText: string | null;
  routePolyline: string | null;
  deliveryStatus: DeliveryStatus;
  deliveryError: string | null;
  deliveryAvailable: boolean;
  deliveryTierLabel: string | null;
  availabilityMessage: string | null;
  deliveryPricing: DeliveryPricingConfig | null;
  restaurantOrigin: RestaurantOriginConfig;
  refreshDeliveryPricing: () => Promise<void>;
  refreshRestaurantOrigin: () => Promise<void>;
  locationSource: LocationSource;
  userCoords: UserCoords | null;
  confirmedAddress: string | null;
  customerCity: string | null;
  customerPincode: string | null;
  locationUpdatedAt: string | null;
  locationSaveStatus: LocationSaveStatus;
  locationSaveError: string | null;
  savedLocationRecord: CustomerLocationRecord | null;
  gpsAutoCheckIssue: LocationErrorCode | null;
  gpsDiagnostics: GeolocationDiagnostics | null;
  setGpsDiagnostics: (diag: GeolocationDiagnostics | null) => void;
  isLocationVerified: boolean;
  isLocationChecking: boolean;
  locationStatus: 'checking' | 'enabled' | 'disabled' | 'denied';
  confirmLocationSession: (finalAddress?: string) => void;
  updateUserLocation: (
    coords: UserCoords,
    addressOverride?: string | null,
    options?: { confirmImmediately?: boolean; silentBackgroundSync?: boolean }
  ) => Promise<LocationCalculationSummary>;
  calculateDeliveryForAddress: (
    address: string,
    placeId?: string,
    options?: { confirmImmediately?: boolean }
  ) => Promise<LocationCalculationSummary>;
  clearDeliveryCalculation: (errorMessage?: string) => void;
  isLocationModalOpen: boolean;
  setIsLocationModalOpen: (open: boolean) => void;
  appliedCoupon: AppliedCouponInfo | null;
  couponError: string | null;
  validatingCoupon: boolean;
  discountAmount: number;
  applyCouponCode: (rawCode: string, options?: { silent?: boolean }) => Promise<boolean>;
  removeCoupon: () => void;
  setAppliedCouponDirect: (coupon: AppliedCouponInfo | null) => void;
  setCouponErrorDirect: (msg: string | null) => void;
  finalTotal: number;
  totalCount: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
}

const DEFAULT_RESTAURANT_ORIGIN: RestaurantOriginConfig = {
  name: 'Sri Sathya Sai Mess – Veg & Non-Veg',
  address: 'Alair, Saigudem, Telangana – 508101, India.',
  latitude: RESTAURANT_LAT,
  longitude: RESTAURANT_LNG,
  place_id: 'ChIJJaM8KwBfyzsRGP_ODhB1WrE',
  maps_url: RESTAURANT_GOOGLE_MAPS_LINK,
  rate_per_km: DELIVERY_RATE_PER_KM,
};

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('sai_mess_cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const {
    latitude: gateLat,
    longitude: gateLng,
    accuracy: gateAccuracy,
    distanceKm: gateDistanceKm,
    deliveryCharge: gateDeliveryCharge,
    flatDeliveryCharge: gateFlatDeliveryCharge,
    detectedAddress: gateDetectedAddress,
    isWithinDeliveryRadius: gateWithinRadius,
    ratePerKm: gateRatePerKm,
    maxRadiusKm: gateMaxRadiusKm,
    isLocationEnabled: isGateLocationEnabled,
    canOrder,
    notifyOrderBlocked,
  } = useLocation();
  const lastSyncedGateCoordsRef = useRef<string | null>(null);

  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [distanceMiles, setDistanceMiles] = useState<number | null>(null);
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [billableKm, setBillableKm] = useState<number | null>(null);
  const [ratePerKm, setRatePerKm] = useState<number>(DELIVERY_RATE_PER_KM);
  const [flatDeliveryCharge, setFlatDeliveryCharge] = useState<number>(DELIVERY_CHARGE);
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [durationText, setDurationText] = useState<string | null>(null);
  const [routePolyline, setRoutePolyline] = useState<string | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<DeliveryStatus>('idle');
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryAvailable, setDeliveryAvailable] = useState<boolean>(true);
  const [deliveryTierLabel, setDeliveryTierLabel] = useState<string | null>(null);
  const [availabilityMessage, setAvailabilityMessage] = useState<string | null>(null);
  const [deliveryPricing, setDeliveryPricing] = useState<DeliveryPricingConfig | null>(null);
  const [restaurantOrigin, setRestaurantOrigin] = useState<RestaurantOriginConfig>(DEFAULT_RESTAURANT_ORIGIN);
  const [locationSource, setLocationSource] = useState<LocationSource>('gps');
  const [gpsAutoCheckIssue, setGpsAutoCheckIssue] = useState<LocationErrorCode | null>(null);
  const [gpsDiagnostics, setGpsDiagnostics] = useState<GeolocationDiagnostics | null>(null);
  const [isLocationVerified, setIsLocationVerified] = useState<boolean>(false);
  const [isLocationChecking, setIsLocationChecking] = useState<boolean>(false);
  const [locationStatus, setLocationStatus] = useState<'checking' | 'enabled' | 'disabled' | 'denied'>('disabled');
  const [locationSaveStatus, setLocationSaveStatus] = useState<LocationSaveStatus>('idle');
  const [locationSaveError, setLocationSaveError] = useState<string | null>(null);
  const [savedLocationRecord, setSavedLocationRecord] = useState<CustomerLocationRecord | null>(null);
  const [confirmedAddress, setConfirmedAddress] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sai_mess_delivery_address') || localStorage.getItem('sai_mess_customer_address') || null;
    } catch {
      return null;
    }
  });
  const [customerCity, setCustomerCity] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sai_mess_location_city') || null;
    } catch {
      return null;
    }
  });
  const [customerPincode, setCustomerPincode] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sai_mess_location_pincode') || null;
    } catch {
      return null;
    }
  });
  const [locationUpdatedAt, setLocationUpdatedAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sai_mess_location_updated_at') || null;
    } catch {
      return null;
    }
  });

  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponInfo | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  const requestSeqRef = useRef<number>(0);

  const [userCoords, setUserCoords] = useState<UserCoords | null>(() => {
    try {
      const saved = localStorage.getItem('sai_mess_user_coords');
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (
        typeof parsed?.latitude !== 'number' ||
        typeof parsed?.longitude !== 'number'
      ) {
        return null;
      }
      const ageMs = typeof parsed.timestamp === 'number' ? Date.now() - parsed.timestamp : Infinity;
      if (ageMs > 6 * 60 * 60 * 1000) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const refreshRestaurantOrigin = useCallback(async (forceRefresh = false) => {
    try {
      const { loadRestaurantAndPricingConfig } = await import('../services/supabaseService');
      const { restaurant: restData, pricingConfig: priceData } = await loadRestaurantAndPricingConfig({
        forceRefresh,
      });

      if (restData) {
        const rLat = Number(restData.latitude);
        const rLng = Number(restData.longitude);
        setRestaurantOrigin({
          ...DEFAULT_RESTAURANT_ORIGIN,
          ...restData,
          latitude: Number.isFinite(rLat) ? rLat : DEFAULT_RESTAURANT_ORIGIN.latitude,
          longitude: Number.isFinite(rLng) ? rLng : DEFAULT_RESTAURANT_ORIGIN.longitude,
          rate_per_km: Number.isFinite(Number(restData.rate_per_km))
            ? Number(restData.rate_per_km)
            : DEFAULT_RESTAURANT_ORIGIN.rate_per_km,
        });
        if (Number.isFinite(Number((restData as any).delivery_charge)) && Number((restData as any).delivery_charge) >= 0) {
          setFlatDeliveryCharge(Math.round(Number((restData as any).delivery_charge)));
        }
        if (Number.isFinite(Number(restData.rate_per_km))) {
          setRatePerKm(Number(restData.rate_per_km));
        }
      }
      if (priceData) {
        setDeliveryPricing(priceData as DeliveryPricingConfig);
        const cfgCharge = Number(
          (priceData as any).delivery_charge ?? (priceData as any).flat_delivery_charge
        );
        if (Number.isFinite(cfgCharge) && cfgCharge >= 0) {
          setFlatDeliveryCharge(Math.round(cfgCharge));
        }
        if (Number.isFinite(Number(priceData.above_10km_per_km_rate))) {
          setRatePerKm(Number(priceData.above_10km_per_km_rate));
        }
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const refreshDeliveryPricing = useCallback(async () => {
    await refreshRestaurantOrigin(true);
  }, [refreshRestaurantOrigin]);

  useEffect(() => {
    refreshRestaurantOrigin(false);
    const handleConfigUpdated = () => {
      import('../services/supabaseService').then(({ invalidateRestaurantConfigCache }) => {
        invalidateRestaurantConfigCache();
        refreshRestaurantOrigin(true);
      });
      lastSyncedGateCoordsRef.current = null;
    };
    window.addEventListener('sai_mess_delivery_config_updated', handleConfigUpdated);
    return () => {
      window.removeEventListener('sai_mess_delivery_config_updated', handleConfigUpdated);
    };
  }, [refreshRestaurantOrigin]);

  const confirmLocationSession = useCallback((finalAddress?: string) => {
    try {
      sessionStorage.setItem('sai_mess_location_confirmed', 'true');
      if (finalAddress && finalAddress.trim()) {
        localStorage.setItem('sai_mess_delivery_address', finalAddress.trim());
        localStorage.setItem('sai_mess_customer_address', finalAddress.trim());
        setConfirmedAddress(finalAddress.trim());
      }
    } catch {}
    setGpsAutoCheckIssue(null);
    setGpsDiagnostics(null);
    setLocationStatus('enabled');
    setIsLocationVerified(true);
    setIsLocationChecking(false);
  }, []);

  // Calculate driving distance & ₹7/km delivery charge for GPS coordinates via Google Maps Routes API
  const updateUserLocation = useCallback(async (
    coords: UserCoords,
    addressOverride?: string | null,
    options?: { confirmImmediately?: boolean; silentBackgroundSync?: boolean }
  ): Promise<LocationCalculationSummary> => {
    const confirmImmediately = options?.confirmImmediately !== false;
    const silentBackgroundSync = Boolean(options?.silentBackgroundSync);
    const seq = ++requestSeqRef.current;
    const updatedIso = coords.updatedAt || new Date().toISOString();
    const stampedCoords: UserCoords = { ...coords, timestamp: Date.now(), updatedAt: updatedIso };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineMsg =
        'Internet connection is unavailable. Please turn ON Wi-Fi or mobile data and try again.';
      if (!silentBackgroundSync) {
        setDeliveryStatus('error');
        setDeliveryError(offlineMsg);
        setGpsAutoCheckIssue('NETWORK_ERROR');
      }
      setIsLocationChecking(false);
      return {
        ok: false,
        latitude: coords.latitude,
        longitude: coords.longitude,
        error: offlineMsg,
      };
    }

    setUserCoords(stampedCoords);
    setLocationUpdatedAt(updatedIso);
    setLocationSource('gps');
    if (!silentBackgroundSync) {
      setDeliveryStatus('calculating');
    }
    setDeliveryError(null);
    setAvailabilityMessage(null);
    try {
      localStorage.setItem('sai_mess_user_coords', JSON.stringify(stampedCoords));
      localStorage.setItem('sai_mess_location_granted', 'true');
      localStorage.setItem('sai_mess_location_updated_at', updatedIso);
    } catch {}

    const initialAddress =
      addressOverride?.trim() ||
      localStorage.getItem('sai_mess_delivery_address')?.trim() ||
      localStorage.getItem('sai_mess_customer_address')?.trim() ||
      `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`;

    setConfirmedAddress(initialAddress);
    setLocationSaveStatus('saving');
    setLocationSaveError(null);

    const distResult = await invokeDeliveryDistanceCalculation({
      customerLatitude: coords.latitude,
      customerLongitude: coords.longitude,
      locationSource: 'gps',
    });

    if (seq !== requestSeqRef.current) {
      return { ok: false, error: 'Superseded by newer location update.' };
    }

    const { ok, status, data } = distResult;
    if (status === 429 || data?.quota_exceeded) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    if (data?.pricing_config) {
      setDeliveryPricing(data.pricing_config);
    }

    if (data?.restaurant) {
      setRestaurantOrigin(data.restaurant);
    }

    const resolvedAddress =
      addressOverride?.trim() ||
      data?.customer_location?.formatted_address?.trim() ||
      initialAddress;
    const resolvedCity = data?.customer_location?.city || null;
    const resolvedPincode = data?.customer_location?.pincode || null;
    const resolvedState = data?.customer_location?.state || null;

    setConfirmedAddress(resolvedAddress);
    if (resolvedCity) setCustomerCity(resolvedCity);
    if (resolvedPincode) setCustomerPincode(resolvedPincode);
    try {
      localStorage.setItem('sai_mess_delivery_address', resolvedAddress);
      localStorage.setItem('sai_mess_customer_address', resolvedAddress);
      if (resolvedCity) localStorage.setItem('sai_mess_location_city', resolvedCity);
      if (resolvedPincode) localStorage.setItem('sai_mess_location_pincode', resolvedPincode);
    } catch {}

    const dbResult = await saveCustomerLocationToDatabase({
      latitude: coords.latitude,
      longitude: coords.longitude,
      delivery_address: resolvedAddress,
      city: resolvedCity,
      pincode: resolvedPincode,
      state: resolvedState,
      gps_accuracy: coords.accuracy,
      location_permission_status: 'granted',
      location_updated_at: updatedIso,
      source: 'gps',
    });

    if (seq !== requestSeqRef.current) {
      return { ok: false, error: 'Superseded by newer location update.' };
    }

    if (dbResult.success && dbResult.location) {
      setLocationSaveStatus('saved');
      setLocationSaveError(null);
      setSavedLocationRecord(dbResult.location);
    } else {
      setLocationSaveStatus('error');
      setLocationSaveError(dbResult.error || 'Could not save location to database.');
    }

    if (ok && typeof data.distance_km === 'number') {
      const meters =
        typeof data.distance_meters === 'number'
          ? Math.round(data.distance_meters)
          : Math.round(data.distance_km * 1000);
      const miles =
        typeof data.distance_miles === 'number'
          ? data.distance_miles
          : Number((data.distance_km * 0.621371).toFixed(2));
      const isAvail = true;
      const resolvedBillableKm =
        typeof data.billable_km === 'number' ? data.billable_km : data.distance_km;
      const resolvedRate =
        typeof data.rate_per_km === 'number' && data.rate_per_km > 0
          ? data.rate_per_km
          : DELIVERY_RATE_PER_KM;
      const fee =
        data.distance_km > 0 ? Math.max(1, Math.round(data.distance_km * resolvedRate)) : 0;
      setFlatDeliveryCharge(0);
      const polylineVal = typeof data.polyline === 'string' && data.polyline.trim() ? data.polyline : null;

      setDistanceKm(data.distance_km);
      setDistanceMiles(miles);
      setDistanceMeters(meters);
      setBillableKm(resolvedBillableKm);
      setRatePerKm(resolvedRate);
      setDeliveryAvailable(isAvail);
      setDeliveryTierLabel(data.pricing_tier_label || null);
      setAvailabilityMessage(data.availability_message || data.eligibility_message || null);
      setDeliveryFee(fee);
      setDurationText(data.duration_text || null);
      setRoutePolyline(polylineVal);
      setDeliveryStatus('calculated');
      setDeliveryError(null);
      setGpsAutoCheckIssue(null);
      setGpsDiagnostics(null);
      setIsLocationChecking(false);

      if (confirmImmediately) {
        try {
          sessionStorage.setItem('sai_mess_location_confirmed', 'true');
        } catch {}
        setLocationStatus('enabled');
        setIsLocationVerified(true);
      }

      return {
        ok: true,
        latitude: coords.latitude,
        longitude: coords.longitude,
        address: resolvedAddress,
        city: resolvedCity,
        pincode: resolvedPincode,
        distanceKm: data.distance_km,
        distanceMiles: miles,
        distanceMeters: meters,
        billableKm: resolvedBillableKm,
        ratePerKm: resolvedRate,
        deliveryFee: fee,
        durationText: data.duration_text || null,
        polyline: polylineVal,
        eligible: isAvail,
      };
    }

    const isNetworkErr =
      distResult.networkFailed ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);
    const errMsg = isNetworkErr
      ? 'Internet connection is unavailable. Please turn ON Wi-Fi or mobile data and try again.'
      : data?.error ||
        'Could not calculate road delivery distance for your GPS location. Please try again.';
    if (!silentBackgroundSync) {
      setDistanceKm(null);
      setDistanceMiles(null);
      setDistanceMeters(null);
      setBillableKm(null);
      setDeliveryFee(0);
      setDeliveryAvailable(false);
      setDeliveryTierLabel(null);
      setAvailabilityMessage(null);
      setDurationText(null);
      setRoutePolyline(null);
      setDeliveryStatus('error');
      setDeliveryError(errMsg);
      if (isNetworkErr) {
        setGpsAutoCheckIssue('NETWORK_ERROR');
      }
    } else {
      setDeliveryStatus('calculated');
      setDeliveryError(null);
    }
    setIsLocationChecking(false);
    return {
      ok: false,
      latitude: coords.latitude,
      longitude: coords.longitude,
      address: resolvedAddress,
      city: resolvedCity,
      pincode: resolvedPincode,
      error: errMsg,
    };
  }, []);

  // Recalculate road distance & ₹7/km delivery charge when customer enters or selects a delivery address
  const calculateDeliveryForAddress = useCallback(async (
    address: string,
    placeId?: string,
    options?: { confirmImmediately?: boolean }
  ): Promise<LocationCalculationSummary> => {
    const confirmImmediately = options?.confirmImmediately !== false;
    const cleanAddress = address.trim();
    if (cleanAddress.length < 3) {
      const errMsg = 'Please enter a complete delivery address (village, street, area, or pincode).';
      setDistanceKm(null);
      setBillableKm(null);
      setDeliveryFee(0);
      setDeliveryAvailable(true);
      setDeliveryTierLabel(null);
      setAvailabilityMessage(null);
      setDurationText(null);
      setDeliveryStatus('error');
      setDeliveryError(errMsg);
      return { ok: false, error: errMsg };
    }

    const seq = ++requestSeqRef.current;
    setLocationSource('address');
    setDeliveryStatus('calculating');
    setDeliveryError(null);
    setAvailabilityMessage(null);

    try {
      const distResult = await invokeDeliveryDistanceCalculation({
        deliveryAddress: cleanAddress,
        destinationPlaceId: placeId || undefined,
        locationSource: 'address',
      });
      if (seq !== requestSeqRef.current) return { ok: false, error: 'Superseded' };

      const { ok, status, data } = distResult;
      if (status === 429 || data?.quota_exceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (data?.pricing_config) {
        setDeliveryPricing(data.pricing_config);
      }

      if (data?.restaurant) {
        setRestaurantOrigin(data.restaurant);
      }

      if (ok && typeof data.distance_km === 'number') {
        const resolvedLat = data.customer_location?.latitude;
        const resolvedLon = data.customer_location?.longitude;
        const resolvedAddress = data.customer_location?.formatted_address || cleanAddress;
        const resolvedCity = data.customer_location?.city || null;
        const resolvedPincode = data.customer_location?.pincode || null;
        const resolvedState = data.customer_location?.state || null;
        const updatedIso = new Date().toISOString();

        if (resolvedCity) setCustomerCity(resolvedCity);
        if (resolvedPincode) setCustomerPincode(resolvedPincode);

        if (typeof resolvedLat === 'number' && typeof resolvedLon === 'number') {
          const nextCoords: UserCoords = {
            latitude: resolvedLat,
            longitude: resolvedLon,
            timestamp: Date.now(),
            updatedAt: updatedIso,
          };
          setUserCoords(nextCoords);
          setConfirmedAddress(resolvedAddress);
          setLocationUpdatedAt(updatedIso);
          if (confirmImmediately) {
            try {
              sessionStorage.setItem('sai_mess_location_confirmed', 'true');
            } catch {}
            setIsLocationVerified(true);
          }
          saveDeliveryLocationToStorage({
            latitude: resolvedLat,
            longitude: resolvedLon,
            address: resolvedAddress,
            city: resolvedCity,
            pincode: resolvedPincode,
            updatedAt: updatedIso,
            permissionStatus: 'manual_address',
          });

          setLocationSaveStatus('saving');
          setLocationSaveError(null);
          const dbRes = await saveCustomerLocationToDatabase({
            latitude: resolvedLat,
            longitude: resolvedLon,
            delivery_address: resolvedAddress,
            city: resolvedCity,
            pincode: resolvedPincode,
            state: resolvedState,
            location_permission_status: 'manual_address',
            location_updated_at: updatedIso,
            source: 'address',
          });
          if (seq === requestSeqRef.current) {
            if (dbRes.success && dbRes.location) {
              setLocationSaveStatus('saved');
              setLocationSaveError(null);
              setSavedLocationRecord(dbRes.location);
            } else {
              setLocationSaveStatus('error');
              setLocationSaveError(dbRes.error || 'Could not save location to database.');
            }
          }
        }

        const meters =
          typeof data.distance_meters === 'number'
            ? Math.round(data.distance_meters)
            : Math.round(data.distance_km * 1000);
        const miles =
          typeof data.distance_miles === 'number'
            ? data.distance_miles
            : Number((data.distance_km * 0.621371).toFixed(2));
        const isAvail = true;
        const resolvedBillableKm =
          typeof data.billable_km === 'number' ? data.billable_km : data.distance_km;
        const resolvedRate =
          typeof data.rate_per_km === 'number' && data.rate_per_km > 0
            ? data.rate_per_km
            : DELIVERY_RATE_PER_KM;
        const fee =
          data.distance_km > 0 ? Math.max(1, Math.round(data.distance_km * resolvedRate)) : 0;
        setFlatDeliveryCharge(0);
        const polylineVal = typeof data.polyline === 'string' && data.polyline.trim() ? data.polyline : null;

        setDistanceKm(data.distance_km);
        setDistanceMiles(miles);
        setDistanceMeters(meters);
        setBillableKm(resolvedBillableKm);
        setRatePerKm(resolvedRate);
        setDeliveryAvailable(isAvail);
        setDeliveryTierLabel(data.pricing_tier_label || null);
        setAvailabilityMessage(data.availability_message || data.eligibility_message || null);
        setDeliveryFee(fee);
        setDurationText(data.duration_text || null);
        setRoutePolyline(polylineVal);
        setDeliveryStatus('calculated');
        setDeliveryError(null);
        setGpsAutoCheckIssue(null);
        return {
          ok: true,
          latitude: resolvedLat,
          longitude: resolvedLon,
          address: resolvedAddress,
          city: resolvedCity,
          pincode: resolvedPincode,
          distanceKm: data.distance_km,
          distanceMiles: miles,
          distanceMeters: meters,
          billableKm: resolvedBillableKm,
          ratePerKm: resolvedRate,
          deliveryFee: fee,
          durationText: data.duration_text || null,
          polyline: polylineVal,
          eligible: isAvail,
        };
      }

      const errMsg =
        data?.error || 'Could not calculate delivery distance for this address. Please refine the address or use GPS.';
      setDistanceKm(null);
      setDistanceMiles(null);
      setDistanceMeters(null);
      setBillableKm(null);
      setDeliveryFee(0);
      setDeliveryAvailable(false);
      setDeliveryTierLabel(null);
      setAvailabilityMessage(null);
      setDurationText(null);
      setRoutePolyline(null);
      setDeliveryStatus('error');
      setDeliveryError(errMsg);
      return { ok: false, error: errMsg };
    } catch (e: any) {
      if (seq !== requestSeqRef.current) return { ok: false, error: 'Superseded' };
      const errMsg = e?.message || 'Unable to verify delivery address distance right now. Please try again.';
      setDistanceKm(null);
      setDistanceMiles(null);
      setDistanceMeters(null);
      setBillableKm(null);
      setDeliveryFee(0);
      setDeliveryAvailable(false);
      setDeliveryTierLabel(null);
      setAvailabilityMessage(null);
      setDurationText(null);
      setRoutePolyline(null);
      setDeliveryStatus('error');
      setDeliveryError(errMsg);
      return { ok: false, error: errMsg };
    }
  }, []);

  const clearDeliveryCalculation = (errorMessage?: string) => {
    requestSeqRef.current++;
    setDistanceKm(null);
    setDistanceMiles(null);
    setDistanceMeters(null);
    setBillableKm(null);
    setDeliveryFee(0);
    setDeliveryAvailable(false);
    setDeliveryTierLabel(null);
    setAvailabilityMessage(null);
    setDurationText(null);
    setRoutePolyline(null);
    setDeliveryStatus(errorMessage ? 'error' : 'idle');
    setDeliveryError(errorMessage || null);
  };

  useEffect(() => {
    try {
      localStorage.setItem('sai_mess_cart', JSON.stringify(cart));
    } catch (e) {
      console.warn('Failed to save cart to localStorage', e);
    }
  }, [cart]);

  // Sync verified LocationProvider coordinates into CartContext cleanly (LocationProvider is single source of truth)
  useEffect(() => {
    if (!isGateLocationEnabled || gateLat === null || gateLng === null) {
      lastSyncedGateCoordsRef.current = null;
      setIsLocationVerified(false);
      setLocationStatus('disabled');
      setIsLocationChecking(false);
      return;
    }

    setIsLocationVerified(true);
    setLocationStatus('enabled');
    setIsLocationChecking(false);
    setGpsAutoCheckIssue(null);

    if (gateDetectedAddress && locationSource === 'gps') {
      setConfirmedAddress((prev) => (prev === gateDetectedAddress ? prev : gateDetectedAddress));
    }

    const hasGateDistance = gateDistanceKm !== null;
    if (hasGateDistance) {
      setDistanceKm(gateDistanceKm);
      setBillableKm(gateDistanceKm);
      setRatePerKm(gateRatePerKm ?? DELIVERY_RATE_PER_KM);
      if (typeof gateFlatDeliveryCharge === 'number' && gateFlatDeliveryCharge >= 0) {
        setFlatDeliveryCharge(gateFlatDeliveryCharge);
      }
      const effectiveRate = gateRatePerKm ?? DELIVERY_RATE_PER_KM;
      setDeliveryAvailable(true);
      setDeliveryFee(gateDeliveryCharge);
      setAvailabilityMessage(
        `Great! We deliver to your location (${gateDistanceKm.toFixed(1)} km away · ₹${effectiveRate}/km)`
      );
      if (deliveryStatus === 'idle' || deliveryStatus === 'calculated') {
        setDeliveryStatus('calculated');
      }
    }

    // Group nearby jitter within ~100m so minor GPS drift never triggers redundant distance reloads
    const coordKey = `${gateLat.toFixed(3)},${gateLng.toFixed(3)}`;
    if (lastSyncedGateCoordsRef.current === coordKey) return;
    lastSyncedGateCoordsRef.current = coordKey;

    setUserCoords((prev) =>
      prev &&
      prev.latitude.toFixed(4) === gateLat.toFixed(4) &&
      prev.longitude.toFixed(4) === gateLng.toFixed(4)
        ? prev
        : {
            latitude: gateLat,
            longitude: gateLng,
            accuracy: gateAccuracy ?? undefined,
            timestamp: Date.now(),
            updatedAt: new Date().toISOString(),
          }
    );

    updateUserLocation(
      {
        latitude: gateLat,
        longitude: gateLng,
        accuracy: gateAccuracy ?? undefined,
      },
      gateDetectedAddress || undefined,
      { confirmImmediately: true, silentBackgroundSync: hasGateDistance }
    );
  }, [
    isGateLocationEnabled,
    gateLat,
    gateLng,
    gateAccuracy,
    gateDistanceKm,
    gateDeliveryCharge,
    gateFlatDeliveryCharge,
    gateWithinRadius,
    gateMaxRadiusKm,
    gateDetectedAddress,
    gateRatePerKm,
    locationSource,
    deliveryStatus,
    updateUserLocation,
  ]);

  const { isClosedToday } = useRestaurantStatus();

  const addToCart = (item: FoodItem) => {
    if (isClosedToday) return;
    if (item.is_available === false) return;
    if (!canOrder) {
      notifyOrderBlocked(true);
      return;
    }

    setCart((prev) => {
      const existing = prev.find((i) => i.food_item.id === item.id);
      if (existing) {
        return prev.map((i) =>
          i.food_item.id === item.id ? { ...i, food_item: item, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { food_item: item, quantity: 1 }];
    });
  };

  const syncCartWithMenu = useCallback((latestItems: FoodItem[]) => {
    if (!Array.isArray(latestItems) || latestItems.length === 0) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((cartEntry) => {
        const matched = latestItems.find(
          (m) =>
            m.id === cartEntry.food_item.id ||
            m.name.trim().toLowerCase() === cartEntry.food_item.name.trim().toLowerCase()
        );
        if (!matched) return cartEntry;
        if (
          matched.is_available !== cartEntry.food_item.is_available ||
          matched.price !== cartEntry.food_item.price ||
          matched.name !== cartEntry.food_item.name ||
          matched.image_url !== cartEntry.food_item.image_url
        ) {
          changed = true;
          return {
            ...cartEntry,
            food_item: {
              ...cartEntry.food_item,
              ...matched,
            },
          };
        }
        return cartEntry;
      });
      return changed ? next : prev;
    });
  }, []);

  const removeSoldOutItems = useCallback(() => {
    setCart((prev) => prev.filter((i) => i.food_item.is_available !== false));
  }, []);

  const reorderItems = (
    items: Array<{
      food_item_id: string;
      item_name: string;
      unit_price: number;
      quantity: number;
      image_url?: string;
      category_name?: string;
      is_veg?: boolean;
      is_available?: boolean;
    }>
  ) => {
    if (isClosedToday) return;
    if (!canOrder) {
      notifyOrderBlocked(true);
      return;
    }

    setCart((prev) => {
      let updated = [...prev];
      for (const item of items) {
        if (item.is_available === false) continue;
        const existingIdx = updated.findIndex(
          (i) =>
            i.food_item.id === item.food_item_id ||
            i.food_item.name.trim().toLowerCase() === item.item_name.trim().toLowerCase()
        );
        if (existingIdx !== -1) {
          updated[existingIdx] = {
            ...updated[existingIdx],
            quantity: updated[existingIdx].quantity + item.quantity,
          };
        } else {
          const fallbackFoodItem: FoodItem = {
            id: item.food_item_id,
            name: item.item_name,
            category_id: 'reorder',
            category_name: item.category_name || 'Main Menu',
            description: 'Sri Sathya Sai Mess Special Recipe',
            price: item.unit_price,
            image_url: item.image_url || '/images/south-indian-meals.jpg',
            is_available: true,
            is_veg:
              typeof item.is_veg === 'boolean'
                ? item.is_veg
                : !item.item_name.toLowerCase().includes('chicken') &&
                  !item.item_name.toLowerCase().includes('mutton') &&
                  !item.item_name.toLowerCase().includes('fish') &&
                  !item.item_name.toLowerCase().includes('egg') &&
                  !item.item_name.toLowerCase().includes('prawn'),
            display_order: 99,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          updated.push({ food_item: fallbackFoodItem, quantity: item.quantity });
        }
      }
      return updated;
    });
    setIsCartOpen(true);
  };

  const decrementQuantity = (itemId: string) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.food_item.id === itemId);
      if (!existing) return prev;
      if (existing.quantity <= 1) {
        return prev.filter((i) => i.food_item.id !== itemId);
      }
      return prev.map((i) =>
        i.food_item.id === itemId ? { ...i, quantity: i.quantity - 1 } : i
      );
    });
  };

  const removeFromCart = (itemId: string) => {
    setCart((prev) => prev.filter((i) => i.food_item.id !== itemId));
  };

  const clearCart = () => {
    setCart([]);
    setAppliedCoupon(null);
    setCouponError(null);
  };

  const hasSoldOutItems = cart.some((item) => item.food_item.is_available === false);
  const subtotal = cart.reduce((sum, item) => sum + item.food_item.price * item.quantity, 0);

  const computeDiscountFromCoupon = useCallback((coupon: AppliedCouponInfo | null, currentSubtotal: number): number => {
    if (!coupon || currentSubtotal <= 0) return 0;
    const minOrder = Number(coupon.min_order_value || 0);
    if (currentSubtotal < minOrder) return 0;
    const val = Number(coupon.discount_value || 0);
    const maxCap = Number(coupon.max_discount_cap || 0);
    if (coupon.offer_type === 'fixed' || coupon.offer_type === 'flat' || coupon.offer_type === 'flat_discount') {
      return Math.min(currentSubtotal, Math.max(0, Math.round(val)));
    }
    if (coupon.offer_type === 'percentage' || coupon.offer_type === 'percentage_discount') {
      let computed = Math.round((currentSubtotal * Math.max(0, val)) / 100);
      if (maxCap > 0) computed = Math.min(computed, maxCap);
      return Math.min(currentSubtotal, computed);
    }
    return 0;
  }, []);

  const discountAmount = computeDiscountFromCoupon(appliedCoupon, subtotal);

  // Automatically remove any applied coupon if removing/decrementing items drops subtotal below its minimum order value
  useEffect(() => {
    if (!appliedCoupon) return;
    if (subtotal <= 0) {
      setAppliedCoupon(null);
      setCouponError(null);
      return;
    }
    const minOrder = Number(appliedCoupon.min_order_value || 0);
    if (minOrder > 0 && subtotal < minOrder) {
      const removedCode = appliedCoupon.code;
      const shortBy = Math.max(1, Math.ceil(minOrder - subtotal));
      setAppliedCoupon(null);
      setCouponError(
        `Coupon "${removedCode}" removed: minimum food order of ₹${minOrder} required (add ₹${shortBy} more to apply).`
      );
    }
  }, [subtotal, appliedCoupon]);

  const applyCouponCode = useCallback(async (rawCode: string, options?: { silent?: boolean }): Promise<boolean> => {
    const cleanCode = String(rawCode || '').trim().toUpperCase();
    if (!cleanCode) {
      if (!options?.silent) setCouponError('Please enter a coupon code.');
      return false;
    }
    if (subtotal <= 0) {
      if (!options?.silent) setCouponError('Please add food items to your bag before applying a coupon.');
      return false;
    }

    setValidatingCoupon(true);
    if (!options?.silent) setCouponError(null);

    try {
      const resp = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanCode, subtotal }),
      });

      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await resp.json();
        if (resp.ok && data?.valid) {
          const nextCoupon: AppliedCouponInfo = {
            code: String(data.code || cleanCode).toUpperCase(),
            coupon_kind:
              data.coupon_kind === 'birthday'
                ? 'birthday'
                : data.coupon_kind === 'coins'
                ? 'coins'
                : 'promo',
            offer_type: data.offer_type || 'percentage',
            discount_value: Number(data.discount_value || 0),
            min_order_value: Number(data.min_order_value || 0),
            max_discount_cap: Number(data.max_discount_cap || 0),
            discount_amount: Number(data.discount_amount || 0),
            free_item_name: data.free_item_name || undefined,
            valid_until: data.valid_until || undefined,
            description: data.description || 'Special Offer Applied',
          };
          setAppliedCoupon(nextCoupon);
          setCouponError(null);
          return true;
        }
        if (!options?.silent) {
          setCouponError(data?.error || 'Invalid or expired coupon code.');
        }
        setAppliedCoupon(null);
        return false;
      }

      // Static host fallback via Supabase directly
      const { getCustomerSupabaseClient } = await import('../lib/supabaseClient');
      const { supabase: fallbackSupabase } = await import('../supabaseClient');
      const client = (await getCustomerSupabaseClient()) || fallbackSupabase;
      if (client) {
        const { data: promoRow } = await client
          .from('promo_coupons')
          .select('id, code, description, offer_type, discount_value, min_order_value, max_discount_cap, valid_until, status, max_uses, usage_count')
          .eq('code', cleanCode)
          .maybeSingle();

        const todayIST = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());

        if (promoRow) {
          if (promoRow.status !== 'active') {
            if (!options?.silent) setCouponError(`Coupon "${cleanCode}" is currently ${promoRow.status}.`);
            setAppliedCoupon(null);
            return false;
          }
          if (promoRow.valid_until && String(promoRow.valid_until).slice(0, 10) < todayIST) {
            if (!options?.silent) setCouponError(`Coupon "${cleanCode}" expired on ${promoRow.valid_until}.`);
            setAppliedCoupon(null);
            return false;
          }
          const minOrder = Number(promoRow.min_order_value || 0);
          if (subtotal < minOrder) {
            if (!options?.silent) setCouponError(`Minimum food order of ₹${minOrder} required for "${cleanCode}".`);
            setAppliedCoupon(null);
            return false;
          }
          const info: AppliedCouponInfo = {
            code: String(promoRow.code).toUpperCase(),
            coupon_kind: 'promo',
            offer_type: promoRow.offer_type === 'fixed' ? 'fixed' : 'percentage',
            discount_value: Number(promoRow.discount_value || 0),
            min_order_value: minOrder,
            max_discount_cap: Number(promoRow.max_discount_cap || 0),
            discount_amount: 0,
            valid_until: String(promoRow.valid_until || ''),
            description:
              promoRow.description ||
              (promoRow.offer_type === 'fixed'
                ? `₹${promoRow.discount_value} Flat OFF`
                : `${promoRow.discount_value}% OFF`),
          };
          info.discount_amount = computeDiscountFromCoupon(info, subtotal);
          setAppliedCoupon(info);
          setCouponError(null);
          return true;
        }
        // Static host fallback for COINS100-* reward coupons
        if (cleanCode.startsWith('COINS100-')) {
          const { data: coinRow } = await client
            .from('customer_coin_coupons')
            .select('code, discount_amount, min_order_value, status, description')
            .eq('code', cleanCode)
            .maybeSingle();
          if (coinRow) {
            if (coinRow.status !== 'active') {
              if (!options?.silent) setCouponError(`Coin coupon "${cleanCode}" has already been ${coinRow.status}.`);
              setAppliedCoupon(null);
              return false;
            }
            const minOrder = Number(coinRow.min_order_value || 0);
            if (subtotal < minOrder) {
              if (!options?.silent) setCouponError(`Minimum food order of ₹${minOrder} required for "${cleanCode}".`);
              setAppliedCoupon(null);
              return false;
            }
            const cVal = Number(coinRow.discount_amount || 100);
            const info: AppliedCouponInfo = {
              code: String(coinRow.code).toUpperCase(),
              coupon_kind: 'coins',
              offer_type: 'fixed',
              discount_value: cVal,
              min_order_value: minOrder,
              max_discount_cap: cVal,
              discount_amount: Math.min(subtotal, Math.round(cVal)),
              description: coinRow.description || `₹${cVal} OFF Loyalty Coin Reward`,
            };
            setAppliedCoupon(info);
            setCouponError(null);
            return true;
          }
        }
      }

      if (!options?.silent) setCouponError('Invalid or expired coupon code.');
      setAppliedCoupon(null);
      return false;
    } catch (err: any) {
      if (!options?.silent) setCouponError(err?.message || 'Unable to verify coupon right now.');
      return false;
    } finally {
      setValidatingCoupon(false);
    }
  }, [subtotal, computeDiscountFromCoupon]);

  const removeCoupon = useCallback(() => {
    setAppliedCoupon(null);
    setCouponError(null);
  }, []);

  const effectiveDeliveryAvailable =
    isGateLocationEnabled && gateWithinRadius && (deliveryStatus !== 'calculated' || deliveryAvailable);
  const effectiveDistanceKm =
    gateDistanceKm !== null
      ? gateDistanceKm
      : distanceKm;
  const effectiveBillableKm =
    deliveryStatus === 'calculated' && billableKm !== null
      ? billableKm
      : effectiveDistanceKm;
  const activeRatePerKm =
    gateRatePerKm && gateRatePerKm > 0
      ? gateRatePerKm
      : ratePerKm > 0
      ? ratePerKm
      : DELIVERY_RATE_PER_KM;
  const calculatedDeliveryFee =
    cart.length === 0 || subtotal === 0 || !canOrder
      ? 0
      : effectiveDistanceKm !== null && effectiveDistanceKm > 0
      ? Math.max(1, Math.round(effectiveDistanceKm * activeRatePerKm))
      : deliveryStatus === 'calculated' && deliveryFee >= 0
      ? deliveryFee
      : 0;
  const finalTotal =
    cart.length === 0 ? 0 : Math.max(0, subtotal - discountAmount) + calculatedDeliveryFee;
  const totalCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        reorderItems,
        removeFromCart,
        decrementQuantity,
        removeSoldOutItems,
        syncCartWithMenu,
        hasSoldOutItems,
        clearCart,
        subtotal,
        deliveryFee: calculatedDeliveryFee,
        distanceKm: effectiveDistanceKm,
        distanceMiles,
        distanceMeters,
        billableKm: effectiveBillableKm,
        ratePerKm,
        durationText,
        routePolyline,
        deliveryStatus,
        deliveryError,
        deliveryAvailable: effectiveDeliveryAvailable,
        deliveryTierLabel,
        availabilityMessage,
        deliveryPricing,
        restaurantOrigin,
        refreshDeliveryPricing,
        refreshRestaurantOrigin,
        locationSource,
        userCoords,
        confirmedAddress,
        customerCity,
        customerPincode,
        locationUpdatedAt,
        locationSaveStatus,
        locationSaveError,
        savedLocationRecord,
        gpsAutoCheckIssue,
        gpsDiagnostics,
        setGpsDiagnostics,
        isLocationVerified,
        isLocationChecking,
        locationStatus,
        confirmLocationSession,
        updateUserLocation,
        calculateDeliveryForAddress,
        clearDeliveryCalculation,
        isLocationModalOpen,
        setIsLocationModalOpen,
        appliedCoupon,
        couponError,
        validatingCoupon,
        discountAmount,
        applyCouponCode,
        removeCoupon,
        setAppliedCouponDirect: setAppliedCoupon,
        setCouponErrorDirect: setCouponError,
        finalTotal,
        totalCount,
        isCartOpen,
        setIsCartOpen,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};

