import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  MapPin,
  CreditCard,
  Banknote,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Navigation,
  ExternalLink,
  Lock,
  ArrowLeft,
  Gift,
  Sparkles,
  Search,
  RefreshCw,
  Tag,
  Home,
  Briefcase,
  Bookmark,
  Trash2,
  Coins,
} from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { CustomerLocation, Order, PaymentMethod } from '../types/restaurant';
import { requestCentralLocation, getOrCreateLocationDeviceId, LocationError, LocationErrorCode, GeolocationDiagnostics } from '../utils/locationService';
import { openOwnerWhatsAppForOrder, triggerOwnerWhatsAppAutoSend } from '../utils/whatsappOrder';
import { isSyntheticPhoneEmail } from '../utils/validation';
import { LocationErrorGuide, LocationErrorGuideMode } from './LocationErrorGuide';
import { LocationEnableBanner } from './LocationEnableBanner';
import { MAX_DELIVERY_KM } from '../config/deliveryConfig';
import { safeFetchJson } from '../utils/safeFetch';
import { createOrder, generateUniqueOrderNumber } from '../services/supabaseService';
import { invokeDeliveryDistanceCalculation } from '../services/deliveryDistanceService';
import { getCustomerSupabaseClient } from '../lib/supabaseClient';
import { supabase } from '../supabaseClient';
import {
  SavedAddressLabel,
  SavedCustomerAddress,
  deleteSavedAddress,
  getDefaultSavedAddress,
  loadSavedAddresses,
  saveCustomerAddress,
  saveLastOrderSummary,
} from '../utils/customerShortcuts';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOrderSuccess: (order: Order) => void;
}

async function ensureRazorpaySdkLoaded(): Promise<any> {
  if (typeof window === 'undefined') return null;
  if (typeof (window as any).Razorpay === 'function') {
    return (window as any).Razorpay;
  }
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(
      'script[src*="checkout.razorpay.com/v1/checkout.js"]'
    ) as HTMLScriptElement | null;
    if (existing) {
      if (typeof (window as any).Razorpay === 'function') {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        if (typeof (window as any).Razorpay === 'function') resolve();
        else reject(new Error('Razorpay checkout script timed out.'));
      }, 6000);
      existing.addEventListener(
        'load',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('Failed to load Razorpay Checkout SDK.'));
        },
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Razorpay Checkout SDK.'));
    document.head.appendChild(script);
  });
  return (window as any).Razorpay;
}

let netlifyPaymentsSupported: boolean | null = null;

async function postPaymentWithFallback(
  netlifyPath: string,
  apiPath: string,
  supabaseFnName: string,
  payload: Record<string, any>,
  headers: Record<string, string>,
  custClient: any
) {
  const isUnmountedHostResponse = (res: { status: number; rawText: string }) =>
    res.status === 404 || res.status === 405 || res.rawText.trim().startsWith('<');

  // 1. Primary: Netlify Function (skipped on subsequent calls once 404/HTML host is detected)
  if (netlifyPaymentsSupported !== false) {
    const primary = await safeFetchJson<any>(netlifyPath, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!isUnmountedHostResponse(primary)) {
      netlifyPaymentsSupported = true;
      return primary;
    }
    netlifyPaymentsSupported = false;
  }

  // 2. Secondary: Express backend /api/payments/*
  const secondary = await safeFetchJson<any>(apiPath, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!isUnmountedHostResponse(secondary)) {
    return secondary;
  }

  // 3. Tertiary: Supabase Edge Function (works on static Netlify ZIP uploads)
  const edgeClient = custClient || supabase;
  if (edgeClient) {
    try {
      const edgeHeaders: Record<string, string> = {};
      if (headers['X-Customer-Token']) edgeHeaders['x-customer-token'] = headers['X-Customer-Token'];
      if (headers['X-Supabase-Token']) edgeHeaders['x-supabase-token'] = headers['X-Supabase-Token'];

      const { data, error } = await edgeClient.functions.invoke(supabaseFnName, {
        body: payload,
        headers: edgeHeaders,
      });

      if (!error && data) {
        return {
          ok: true,
          status: 200,
          data,
          rawText: JSON.stringify(data),
        };
      }

      if (error) {
        let errStatus = 500;
        let errMsg = error.message || 'Edge function call failed.';
        const ctx: any = (error as any).context;
        if (ctx && typeof ctx.status === 'number') {
          errStatus = ctx.status;
          try {
            const ctxText = await ctx.text();
            if (ctxText) {
              const parsed = JSON.parse(ctxText);
              if (parsed?.error) errMsg = String(parsed.error);
              return {
                ok: false,
                status: errStatus,
                data: parsed,
                rawText: ctxText,
                error: errMsg,
              };
            }
          } catch {
            // Keep default message
          }
        }
        if (errStatus !== 404 && !/not found|404|failed to send a request/i.test(errMsg)) {
          return {
            ok: false,
            status: errStatus,
            data: null,
            rawText: '',
            error: errMsg,
          };
        }
      }
    } catch {
      // Fall through to helpful setup error below
    }
  }

  return {
    ok: false,
    status: 503,
    data: null,
    rawText: '',
    error:
      'Online Razorpay payment is not active on this static host yet. Please deploy Netlify Functions or Supabase Edge Functions with RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET, or select Cash on Delivery.',
  };
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  onOrderSuccess,
}) => {
  const {
    cart,
    subtotal,
    deliveryFee,
    distanceKm,
    billableKm,
    ratePerKm,
    durationText,
    deliveryStatus,
    deliveryError,
    deliveryAvailable,
    deliveryTierLabel,
    availabilityMessage,
    restaurantOrigin,
    locationUpdatedAt,
    locationSaveStatus,
    locationSaveError,
    savedLocationRecord,
    locationSource,
    userCoords,
    confirmedAddress,
    customerCity,
    customerPincode,
    updateUserLocation,
    calculateDeliveryForAddress,
    clearDeliveryCalculation,
    setIsLocationModalOpen,
    appliedCoupon,
    couponError,
    validatingCoupon,
    discountAmount,
    applyCouponCode,
    removeCoupon,
    setAppliedCouponDirect,
    setCouponErrorDirect,
    finalTotal,
    clearCart,
    hasSoldOutItems,
    removeSoldOutItems,
  } = useCart();
  const {
    canOrder,
    maxRadiusKm,
    flatDeliveryCharge,
    isLocationEnabled,
    recheckLocationBeforePayment,
    notifyOrderBlocked,
    radiusRestrictionEnabled,
    isWithinDeliveryRadius,
    t,
  } = useLocation();
  const blockedTooltip = t.turnOnToOrder;
  const effectiveMaxSafetyKm = 0;
  const isOverMaxDeliveryLimit = false;
  // Last known coordinates stored strictly in React state (never localStorage)
  const [, setLastDetectedCoordsState] = useState<{
    latitude: number;
    longitude: number;
    accuracy: number;
  } | null>(null);
  const { customer, isAuthenticated, isProfileComplete, isLoading: isAuthLoading, openAuthModal, openRegistrationModal, birthdayOffer, coinsSummary, refreshCoinsSummary, awardCoinsForOrder, redeemCoinsForOrder, updateCustomerProfile, getCustomerAuthHeaders } = useCustomerAuth();
  const { isClosedToday } = useRestaurantStatus();

  // Helper to read initial customer values from auth profile, localStorage, or previous order searches
  const getStoredName = () => {
    if (customer?.full_name?.trim()) return customer.full_name.trim();
    try {
      const saved = localStorage.getItem('sai_mess_customer_name');
      if (saved && saved.trim()) return saved.trim();
      const raw = localStorage.getItem('sai_mess_customer_profile');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.full_name?.trim()) return parsed.full_name.trim();
      }
    } catch {}
    return '';
  };

  const getStoredPhone = () => {
    const rawCustomerPhone = (customer as any)?.phone || (customer as any)?.whatsapp_number;
    if (rawCustomerPhone) {
      const clean = String(rawCustomerPhone).replace(/\D/g, '').slice(-10);
      if (clean) return clean;
    }
    try {
      const saved = localStorage.getItem('sai_mess_customer_phone');
      if (saved) {
        const cleanSaved = String(saved).replace(/\D/g, '').slice(-10);
        if (cleanSaved) return cleanSaved;
      }
      const raw = localStorage.getItem('sai_mess_customer_profile');
      if (raw) {
        const parsed = JSON.parse(raw);
        const p = parsed.phone || parsed.whatsapp_number;
        if (p) {
          const cleanP = String(p).replace(/\D/g, '').slice(-10);
          if (cleanP) return cleanP;
        }
      }
      const lastSearch = localStorage.getItem('sai_mess_last_order_search');
      if (lastSearch && /^\d{10}$/.test(lastSearch.trim())) {
        return lastSearch.trim();
      }
    } catch {}
    return '';
  };

  const getStoredAddress = () => {
    try {
      return (
        localStorage.getItem('sai_mess_customer_address') ||
        localStorage.getItem('sai_mess_delivery_address') ||
        ''
      );
    } catch {}
    return '';
  };

  const [customerName, setCustomerName] = useState<string>(getStoredName);
  const [customerPhone, setCustomerPhone] = useState<string>(getStoredPhone);
  const [deliveryAddress, setDeliveryAddress] = useState<string>(getStoredAddress);
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash_on_delivery');
  const [razorpayConfig, setRazorpayConfig] = useState<{
    checked: boolean;
    configured: boolean;
    isTestMode: boolean;
  }>({ checked: false, configured: false, isTestMode: false });

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch('/api/payments/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setRazorpayConfig({
          checked: true,
          configured: Boolean(data.razorpay_configured),
          isTestMode: Boolean(data.is_test_mode),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setRazorpayConfig({ checked: true, configured: false, isTestMode: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const addressScope =
    customer?.id || customer?.phone || customer?.whatsapp_number || customerPhone || 'guest';
  const [savedAddresses, setSavedAddresses] = useState<SavedCustomerAddress[]>(() =>
    loadSavedAddresses(addressScope)
  );
  const [saveAddressLabel, setSaveAddressLabel] = useState<SavedAddressLabel>('Home');

  const lastAutoFilledCustomerIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (customer) {
      const switchedAccount = lastAutoFilledCustomerIdRef.current !== customer.id;
      lastAutoFilledCustomerIdRef.current = customer.id;
      if (customer.full_name?.trim()) {
        setCustomerName((prev) => (switchedAccount || !prev ? customer.full_name.trim() : prev));
      }
      const cleanPhone = String(customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
      if (cleanPhone.length === 10) {
        setCustomerPhone((prev) => (switchedAccount || !prev ? cleanPhone : prev));
      }
    } else {
      lastAutoFilledCustomerIdRef.current = null;
    }
  }, [customer]);

  // Address autocomplete & live recalculation state
  const [addressSuggestions, setAddressSuggestions] = useState<
    Array<{ place_id: string; description: string; main_text: string; secondary_text: string }>
  >([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const gpsAddressRef = useRef<string>(
    (() => {
      try {
        return localStorage.getItem('sai_mess_delivery_address') || '';
      } catch {
        return '';
      }
    })()
  );
  const selectedPlaceIdRef = useRef<string | null>(null);
  const lastCalculatedAddressRef = useRef<string>('');
  const suppressAutocompleteRef = useRef<boolean>(false);
  const addressDirtyRef = useRef<boolean>(false);
  const autocompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recalcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const addressInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Coupon state (synced with CartContext)
  const [couponCode, setCouponCode] = useState(() => appliedCoupon?.code || '');
  const manualCouponInteractedRef = useRef<boolean>(false);
  // Daily Loyalty Coins redemption toggle (100 coins = Rs. 100 off)
  const [useRewardCoins, setUseRewardCoins] = useState(false);

  const availableCoinBalance = Math.max(0, Math.floor(Number(coinsSummary?.coins_balance || 0)));
  const isEligibleForCoinRedemption = Boolean(customer && availableCoinBalance >= 100);

  useEffect(() => {
    if (!isOpen || !isEligibleForCoinRedemption) {
      setUseRewardCoins(false);
    }
  }, [isOpen, isEligibleForCoinRedemption]);

  // Input change handlers with instant local persistence so inputs are never lost
  const handleNameChange = (val: string) => {
    setCustomerName(val);
    try {
      localStorage.setItem('sai_mess_customer_name', val);
    } catch {}
  };

  const handlePhoneChange = (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 10);
    setCustomerPhone(clean);
    try {
      localStorage.setItem('sai_mess_customer_phone', clean);
    } catch {}
  };

  const triggerAddressRecalculation = async (addr: string, placeId?: string | null) => {
    const trimmed = addr.trim();
    if (!trimmed || trimmed.length < 3) {
      clearDeliveryCalculation('Please enter a complete delivery address (village, street, area, or pincode).');
      return null;
    }

    lastCalculatedAddressRef.current = trimmed;
    const resolved = await calculateDeliveryForAddress(trimmed, placeId || undefined);
    if (resolved.ok && typeof resolved.latitude === 'number' && typeof resolved.longitude === 'number') {
      setCoords({
        latitude: resolved.latitude,
        longitude: resolved.longitude,
        google_maps_url: `https://www.google.com/maps?q=${resolved.latitude},${resolved.longitude}`,
      });
      setLocationStatus('granted');
      return {
        latitude: resolved.latitude,
        longitude: resolved.longitude,
      };
    }
    return null;
  };

  const handleAddressChange = (val: string) => {
    setDeliveryAddress(val);
    addressDirtyRef.current = true;
    try {
      localStorage.setItem('sai_mess_customer_address', val);
    } catch {}

    selectedPlaceIdRef.current = null;
    suppressAutocompleteRef.current = false;

    if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
    if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);

    const trimmed = val.trim();
    if (trimmed.length < 3) {
      setAddressSuggestions([]);
      setShowSuggestions(false);
      if (trimmed.length === 0 && locationSource === 'address') {
        clearDeliveryCalculation('Please enter a delivery address or use your current GPS location.');
      }
      return;
    }

    // Fetch address autocomplete suggestions via Netlify Function -> OpenStreetMap Nominatim fallback
    autocompleteTimerRef.current = setTimeout(async () => {
      if (suppressAutocompleteRef.current) return;
      setIsLoadingSuggestions(true);
      try {
        const result = await safeFetchJson<{
          suggestions?: Array<{ place_id: string; description: string; main_text: string; secondary_text: string }>;
          quota_exceeded?: boolean;
        }>('/.netlify/functions/delivery-distance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'autocomplete', input: trimmed }),
        });

        if (result.status === 429 || result.data?.quota_exceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }

        if (result.ok && Array.isArray(result.data?.suggestions) && !suppressAutocompleteRef.current) {
          setAddressSuggestions(result.data.suggestions);
          setShowSuggestions(result.data.suggestions.length > 0);
          return;
        }

        // Fallback to OpenStreetMap Nominatim for static zip hosting without Netlify Functions
        const nomRes = await safeFetchJson<any[]>(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(trimmed)}`
        );
        if (nomRes.ok && Array.isArray(nomRes.data) && !suppressAutocompleteRef.current) {
          const mapped = nomRes.data.map((r: any, idx: number) => {
            const desc = String(r.display_name || '');
            return {
              place_id: `osm_${r.place_id || idx}`,
              description: desc,
              main_text: String(r.name || desc).split(',')[0],
              secondary_text: desc.split(',').slice(1).join(',').trim(),
            };
          });
          setAddressSuggestions(mapped);
          setShowSuggestions(mapped.length > 0);
        }
      } catch {
        setAddressSuggestions([]);
      } finally {
        setIsLoadingSuggestions(false);
      }
    }, 350);

    // Live-recalculate road distance when customer edits their delivery address
    if (trimmed !== gpsAddressRef.current.trim() && trimmed.length >= 4) {
      recalcTimerRef.current = setTimeout(() => {
        if (lastCalculatedAddressRef.current !== trimmed) {
          triggerAddressRecalculation(trimmed, null);
        }
      }, 900);
    }
  };

  const handleSelectSuggestion = async (suggestion: {
    place_id: string;
    description: string;
  }) => {
    if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
    if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);

    addressDirtyRef.current = true;
    suppressAutocompleteRef.current = true;
    selectedPlaceIdRef.current = suggestion.place_id;
    setShowSuggestions(false);
    setAddressSuggestions([]);
    setDeliveryAddress(suggestion.description);
    try {
      localStorage.setItem('sai_mess_customer_address', suggestion.description);
    } catch {}

    await triggerAddressRecalculation(suggestion.description, suggestion.place_id);
  };

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
      if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);
    };
  }, []);

  const handleSelectSavedAddress = useCallback(
    async (saved: SavedCustomerAddress) => {
      if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
      if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);
      suppressAutocompleteRef.current = true;
      addressDirtyRef.current = false;
      selectedPlaceIdRef.current = null;
      setShowSuggestions(false);
      setAddressSuggestions([]);
      setDeliveryAddress(saved.address);
      setErrorMessage('');
      try {
        localStorage.setItem('sai_mess_customer_address', saved.address);
      } catch {}

      if (
        typeof saved.latitude === 'number' &&
        typeof saved.longitude === 'number' &&
        Number.isFinite(saved.latitude) &&
        Number.isFinite(saved.longitude)
      ) {
        setCoords({
          latitude: saved.latitude,
          longitude: saved.longitude,
          google_maps_url: `https://www.google.com/maps?q=${saved.latitude},${saved.longitude}`,
        });
        setLocationStatus('granted');
        await updateUserLocation(
          { latitude: saved.latitude, longitude: saved.longitude },
          saved.address
        );
      } else {
        await triggerAddressRecalculation(saved.address, null);
      }
    },
    [updateUserLocation]
  );

  const handleDeleteSavedAddress = useCallback(
    (id: string) => {
      const updated = deleteSavedAddress(id, addressScope);
      setSavedAddresses(updated);
    },
    [addressScope]
  );

  // Synchronize customer profile, saved addresses, and GPS coordinates anytime modal is opened
  useEffect(() => {
    if (isOpen) {
      addressDirtyRef.current = false;
      const loadedAddresses = loadSavedAddresses(addressScope);
      setSavedAddresses(loadedAddresses);

      const name = getStoredName();
      const phone = getStoredPhone();
      const defaultSaved = getDefaultSavedAddress(addressScope);
      const addr = confirmedAddress || getStoredAddress() || defaultSaved?.address || '';

      if (name) setCustomerName(name);
      if (phone) setCustomerPhone(phone);
      if (addr) setDeliveryAddress(addr);

      try {
        gpsAddressRef.current = localStorage.getItem('sai_mess_delivery_address') || '';
      } catch {}

      if (userCoords) {
        setCoords({
          latitude: userCoords.latitude,
          longitude: userCoords.longitude,
          accuracy: userCoords.accuracy,
          google_maps_url: `https://www.google.com/maps?q=${userCoords.latitude},${userCoords.longitude}`,
        });
        setLocationStatus('granted');

        if (deliveryStatus === 'idle') {
          if (locationSource === 'address' && addr.trim().length >= 3) {
            triggerAddressRecalculation(addr.trim(), selectedPlaceIdRef.current);
          } else {
            updateUserLocation(userCoords, addr || null);
          }
        }
      } else if (
        defaultSaved &&
        !confirmedAddress &&
        !getStoredAddress() &&
        typeof defaultSaved.latitude === 'number' &&
        typeof defaultSaved.longitude === 'number'
      ) {
        setCoords({
          latitude: defaultSaved.latitude,
          longitude: defaultSaved.longitude,
          google_maps_url: `https://www.google.com/maps?q=${defaultSaved.latitude},${defaultSaved.longitude}`,
        });
        setLocationStatus('granted');
        if (deliveryStatus === 'idle') {
          updateUserLocation(
            { latitude: defaultSaved.latitude, longitude: defaultSaved.longitude },
            defaultSaved.address
          );
        }
      } else if (addr.trim().length >= 3 && deliveryStatus === 'idle') {
        triggerAddressRecalculation(addr.trim(), selectedPlaceIdRef.current);
      }
    }
  }, [customer, isOpen, confirmedAddress, addressScope]);

  // Sync couponCode input if applied in CartDrawer
  useEffect(() => {
    if (isOpen && appliedCoupon?.code && couponCode !== appliedCoupon.code) {
      setCouponCode(appliedCoupon.code);
    }
  }, [isOpen, appliedCoupon?.code]);

  // Auto-apply exclusive 1-person birthday coupon if customer is eligible & no manual coupon was applied/removed
  useEffect(() => {
    const bdayMinOrder = Number(birthdayOffer?.coupon?.min_order_amount ?? 0);
    if (
      isOpen &&
      !appliedCoupon &&
      !manualCouponInteractedRef.current &&
      birthdayOffer?.coupon &&
      birthdayOffer.coupon.status === 'active' &&
      !isClosedToday &&
      subtotal > 0 &&
      subtotal >= bdayMinOrder
    ) {
      handleApplyCoupon(birthdayOffer.coupon.code, { silent: true });
    }
  }, [isOpen, birthdayOffer?.coupon?.code, birthdayOffer?.coupon?.min_order_amount, subtotal, isClosedToday, appliedCoupon]);

  const handleApplyCoupon = async (codeToUse?: string, options?: { silent?: boolean }) => {
    if (isClosedToday) {
      setCouponErrorDirect('Restaurant is closed today. Coupons cannot be redeemed today.');
      return;
    }
    const code = (codeToUse || couponCode).trim().toUpperCase();
    if (!code) {
      if (!options?.silent) setCouponErrorDirect('Please enter a coupon code.');
      return;
    }

    if (!options?.silent) {
      manualCouponInteractedRef.current = true;
    }

    // Check if it matches the logged-in customer's birthday offer directly in memory first if server/supabase doesn't have it
    const ok = await applyCouponCode(code, { silent: true });
    if (ok) {
      setCouponCode(code);
      return;
    }

    // Birthday client fallback if not found in promo_coupons/backend
    try {
      const client = (await getCustomerSupabaseClient()) || supabase;
      let matchedCoupon: any = null;
      if (client) {
        const { data: dbCoupon } = await client
          .from('birthday_coupons')
          .select('id, code, status, offer_type, discount_value, min_order_amount, min_order_value, max_discount_amount, max_discount_cap, valid_until')
          .eq('code', code)
          .maybeSingle();
        if (dbCoupon) matchedCoupon = dbCoupon;
      }

      if (!matchedCoupon && birthdayOffer?.coupon && birthdayOffer.coupon.code.toUpperCase() === code) {
        matchedCoupon = birthdayOffer.coupon;
      }

      if (matchedCoupon) {
        if (matchedCoupon.status !== 'active') {
          if (!options?.silent) setCouponErrorDirect(`Coupon is ${matchedCoupon.status || 'unavailable'}`);
          setAppliedCouponDirect(null);
          return;
        }
        if (matchedCoupon.valid_until && new Date(matchedCoupon.valid_until).getTime() < Date.now()) {
          if (!options?.silent) setCouponErrorDirect('This birthday coupon has expired.');
          setAppliedCouponDirect(null);
          return;
        }
        const minOrder = Number(matchedCoupon.min_order_amount ?? matchedCoupon.min_order_value ?? 0);
        if (subtotal < minOrder) {
          if (!options?.silent) setCouponErrorDirect(`Minimum order amount of ₹${minOrder} required for this coupon.`);
          setAppliedCouponDirect(null);
          return;
        }
        let computedDiscount = 0;
        const rawDiscountVal = Number(matchedCoupon.discount_value ?? matchedCoupon.discount_percentage ?? matchedCoupon.fixed_discount_amount ?? 0);
        const maxCap = Number(matchedCoupon.max_discount_amount ?? matchedCoupon.max_discount_cap ?? 0);
        if (matchedCoupon.offer_type === 'flat_discount' || matchedCoupon.offer_type === 'flat' || matchedCoupon.offer_type === 'fixed') {
          computedDiscount = Math.min(subtotal, Math.max(0, rawDiscountVal));
        } else if (matchedCoupon.offer_type === 'percentage_discount' || matchedCoupon.offer_type === 'percentage') {
          computedDiscount = Math.round((subtotal * Math.max(0, rawDiscountVal)) / 100);
          if (maxCap > 0) computedDiscount = Math.min(computedDiscount, maxCap);
          computedDiscount = Math.min(subtotal, computedDiscount);
        }
        setAppliedCouponDirect({
          code: matchedCoupon.code,
          coupon_kind: 'birthday',
          offer_type: matchedCoupon.offer_type,
          discount_value: rawDiscountVal,
          min_order_value: minOrder,
          max_discount_cap: maxCap,
          discount_amount: computedDiscount,
          free_item_name: matchedCoupon.free_item_name || undefined,
          valid_until: matchedCoupon.valid_until,
          description:
            matchedCoupon.description ||
            birthdayOffer?.greeting_message ||
            'Birthday Special Reward',
        });
        setCouponErrorDirect(null);
        setCouponCode(matchedCoupon.code);
        return;
      }

      if (!options?.silent) {
        // Trigger normal validation to surface exact server error message (expired / min order / invalid)
        await applyCouponCode(code, { silent: false });
      }
    } catch (err: any) {
      if (!options?.silent) setCouponErrorDirect(err.message || 'Error validating coupon');
    }
  };

  const handleRemoveCoupon = () => {
    manualCouponInteractedRef.current = true;
    removeCoupon();
    setCouponCode('');
  };

  const activeCoinDiscount =
    useRewardCoins && isEligibleForCoinRedemption
      ? Math.min(100, Math.max(0, subtotal - discountAmount))
      : 0;
  const payableTotal = Math.max(0, subtotal - discountAmount - activeCoinDiscount) + deliveryFee;

  // Location state
  const [locationStatus, setLocationStatus] = useState<
    'idle' | 'requesting' | 'granted' | LocationErrorGuideMode
  >('idle');
  const [locationDiagnostics, setLocationDiagnostics] = useState<GeolocationDiagnostics | null>(null);
  const [coords, setCoords] = useState<CustomerLocation | null>(() => {
    if (userCoords) {
      return {
        latitude: userCoords.latitude,
        longitude: userCoords.longitude,
        accuracy: userCoords.accuracy,
        google_maps_url: `https://www.google.com/maps?q=${userCoords.latitude},${userCoords.longitude}`,
      };
    }
    return null;
  });

  const handleSaveCurrentAddress = useCallback(() => {
    const trimmed = deliveryAddress.trim();
    if (trimmed.length < 4) return;
    const updated = saveCustomerAddress(
      {
        label: saveAddressLabel,
        address: trimmed,
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        city: customerCity || undefined,
        pincode: customerPincode || undefined,
        isDefault: savedAddresses.length === 0,
      },
      addressScope
    );
    setSavedAddresses(updated);
  }, [
    deliveryAddress,
    saveAddressLabel,
    coords?.latitude,
    coords?.longitude,
    customerCity,
    customerPincode,
    savedAddresses.length,
    addressScope,
  ]);

  // Processing state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const completedSubmissionKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (errorMessage && errorBannerRef.current) {
      try {
        errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch {}
    }
  }, [errorMessage]);

  // Handle Geolocation Request via central single-flight service
  const handleRequestLocation = useCallback(async () => {
    if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
    if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);

    setLocationStatus('requesting');
    setShowSuggestions(false);
    selectedPlaceIdRef.current = null;
    suppressAutocompleteRef.current = true;
    addressDirtyRef.current = false;

    try {
      const result = await requestCentralLocation();
      const gMapsUrl = `https://www.google.com/maps?q=${result.latitude},${result.longitude}`;
      setCoords({
        latitude: result.latitude,
        longitude: result.longitude,
        accuracy: result.accuracy,
        google_maps_url: gMapsUrl,
      });
      if (result.address) {
        gpsAddressRef.current = result.address;
        lastCalculatedAddressRef.current = result.address;
        setDeliveryAddress(result.address);
        try {
          localStorage.setItem('sai_mess_customer_address', result.address);
        } catch {}
      }
      const summary = await updateUserLocation(
        {
          latitude: result.latitude,
          longitude: result.longitude,
          accuracy: result.accuracy,
        },
        result.address
      );
      if (summary.address) {
        gpsAddressRef.current = summary.address;
        lastCalculatedAddressRef.current = summary.address;
        setDeliveryAddress(summary.address);
      }
      setLocationDiagnostics(null);
      setLocationStatus('granted');
    } catch (err: any) {
      if (err instanceof LocationError) {
        if (err.diagnostics) {
          setLocationDiagnostics(err.diagnostics);
        }
        const code: LocationErrorCode = err.code;
        if (code === 'IFRAME_BLOCKED') {
          setLocationStatus('iframe_blocked');
          return;
        }
        if (code === 'GPS_DISABLED') {
          setLocationStatus('gps_disabled');
          return;
        }
        if (code === 'PERMISSION_BLOCKED') {
          setLocationStatus('permission_blocked');
          return;
        }
        if (code === 'TIMEOUT') {
          setLocationStatus('timeout');
          return;
        }
        if (code === 'NETWORK_ERROR') {
          setLocationStatus('network_error');
          return;
        }
        if (code === 'LOCATION_UNAVAILABLE' || code === 'UNSUPPORTED') {
          setLocationStatus('location_unavailable');
          return;
        }
        if (code === 'PERMISSION_DENIED') {
          setLocationStatus('permission_denied');
          return;
        }
      }
      setLocationStatus('location_unavailable');
    }
  }, [updateUserLocation]);

  if (!isOpen) return null;

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return; // Prevent double-clicks / concurrent submissions
    setErrorMessage('');

    if (isClosedToday) {
      setErrorMessage('Restaurant is closed today. We are not accepting orders today. Please visit us again soon!');
      return;
    }

    if (isAuthLoading && !customer) {
      setErrorMessage('Restoring your login session, please wait a moment...');
      return;
    }

    // Mandatory Authentication check before checkout
    if (!isAuthenticated || !customer) {
      setErrorMessage('Please sign in to place your order.');
      onClose();
      openAuthModal('otp');
      return;
    }

    // Mandatory complete customer registration check (Mobile Number + Date of Birth)
    if (!isProfileComplete) {
      setErrorMessage('Please complete your customer registration (Mobile Number & Date of Birth) before placing an order.');
      openRegistrationModal();
      return;
    }

    if (!customerName.trim()) {
      setErrorMessage('Please enter your full name');
      return;
    }
    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (!customerPhone.trim() || cleanPhone.length < 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number');
      return;
    }
    const trimmedAddress = deliveryAddress.trim();
    if (!trimmedAddress) {
      setErrorMessage('Please enter your complete delivery address');
      return;
    }
    if (cart.length === 0) {
      setErrorMessage('Your cart is empty. Please add items to checkout.');
      return;
    }

    const soldOutItems = cart.filter((i) => i.food_item.is_available === false);
    if (hasSoldOutItems || soldOutItems.length > 0) {
      const names = soldOutItems.map((i) => i.food_item.name).join(', ');
      setErrorMessage(
        `Some items in your bag just became Sold Out${names ? ` (${names})` : ''}. Please remove them to place your order.`
      );
      return;
    }

    // Re-check live GPS location at checkout so location cannot be changed after adding items
    setIsSubmitting(true);
    const recheck = await recheckLocationBeforePayment();
    if (!recheck.ok || typeof recheck.latitude !== 'number' || typeof recheck.longitude !== 'number') {
      setIsSubmitting(false);
      setErrorMessage(
        recheck.reason ||
          'Please allow location access to calculate your delivery charge (₹7/km from Alair).'
      );
      return;
    }

    const activeCoords = {
      latitude: recheck.latitude,
      longitude: recheck.longitude,
      accuracy: coords?.accuracy,
      google_maps_url: `https://www.google.com/maps?q=${recheck.latitude},${recheck.longitude}`,
    };
    const activeLocationSource = 'gps';
    const recheckedDistanceKm =
      typeof recheck.distanceKm === 'number' ? recheck.distanceKm : distanceKm;
    const recheckedFlatCharge =
      typeof recheck.deliveryCharge === 'number' && recheck.deliveryCharge >= 0
        ? recheck.deliveryCharge
        : flatDeliveryCharge;

    const _verifiedDistanceKm = recheckedDistanceKm;
    void _verifiedDistanceKm;

    setIsSubmitting(true);
    const clientGeneratedIdempotencyKey = `idemp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

    // Automatically persist customer delivery phone to profile for future orders
    if (customer && !customer.phone && cleanPhone.length === 10) {
      updateCustomerProfile({ phone: cleanPhone }).catch(() => {});
    }

    const isCouponEligibleForOrder = Boolean(
      appliedCoupon &&
        subtotal > 0 &&
        subtotal >= Number(appliedCoupon.min_order_value || 0) &&
        (discountAmount > 0 || Boolean(appliedCoupon.free_item_name))
    );
    const effectiveOrderDiscount = isCouponEligibleForOrder ? discountAmount : 0;
    const effectiveCoinDiscount =
      useRewardCoins && isEligibleForCoinRedemption
        ? Math.min(100, Math.max(0, subtotal - effectiveOrderDiscount))
        : 0;
    const totalOrderDiscount = effectiveOrderDiscount + effectiveCoinDiscount;
    const effectiveOrderCouponCode = isCouponEligibleForOrder ? appliedCoupon?.code : undefined;

    // 1. Prepare Order Payload (Backend independently verifies Haversine radius, prices, flat delivery charge, and totals)
    const orderPayload = {
      customer_name: customerName.trim(),
      customer_phone: customerPhone.trim(),
      customer_email:
        customer?.email && !isSyntheticPhoneEmail(customer.email) ? customer.email.trim() : undefined,
      delivery_address: trimmedAddress,
      customer_lat: activeCoords.latitude,
      customer_lng: activeCoords.longitude,
      customer_latitude: activeCoords.latitude,
      customer_longitude: activeCoords.longitude,
      gps_accuracy: activeCoords.accuracy ?? undefined,
      location_id: savedLocationRecord?.id || undefined,
      device_id: getOrCreateLocationDeviceId(),
      location_share_consent: true,
      location_source: activeLocationSource,
      destination_place_id: selectedPlaceIdRef.current || undefined,
      items: cart.map((i) => ({
        food_item_id: i.food_item.id,
        item_name: i.food_item.name,
        category_name: i.food_item.category_name,
        quantity: i.quantity,
        unit_price: i.food_item.price,
      })),
      notes: notes.trim() || undefined,
      customer_id: customer?.id || undefined,
      coupon_code: effectiveOrderCouponCode,
      redeem_coins: effectiveCoinDiscount > 0,
      idempotency_key: clientGeneratedIdempotencyKey,
    };

    try {
      // -------------------------------------------------------------
      // 2. CASH ON DELIVERY (COD) FLOW
      // -------------------------------------------------------------
      if (paymentMethod === 'cash_on_delivery') {
        // Backend-verified Haversine distance & ₹7/km delivery charge (no distance limit)
        let verifiedDistanceKm =
          typeof recheckedDistanceKm === 'number' && Number.isFinite(recheckedDistanceKm)
            ? recheckedDistanceKm
            : null;
        let activeRatePerKm = 7;
        let verifiedDeliveryFee =
          verifiedDistanceKm !== null && verifiedDistanceKm > 0
            ? Math.max(1, Math.round(verifiedDistanceKm * activeRatePerKm))
            : 0;
        let verifiedTierLabel =
          verifiedDistanceKm !== null
            ? `${verifiedDistanceKm.toFixed(1)} km × ₹${activeRatePerKm}/km`
            : '₹7/km delivery';

        try {
          const backendCalc = await invokeDeliveryDistanceCalculation({
            customerLatitude: orderPayload.customer_lat,
            customerLongitude: orderPayload.customer_lng,
            deliveryAddress: orderPayload.delivery_address,
            destinationPlaceId: orderPayload.destination_place_id,
            locationSource: 'gps',
          });
          if (backendCalc.ok && typeof backendCalc.data?.distance_km === 'number') {
            verifiedDistanceKm = Number(backendCalc.data.distance_km);
            if (typeof backendCalc.data.rate_per_km === 'number' && backendCalc.data.rate_per_km > 0) {
              activeRatePerKm = Number(backendCalc.data.rate_per_km);
            }
            verifiedDeliveryFee =
              verifiedDistanceKm > 0 ? Math.max(1, Math.round(verifiedDistanceKm * activeRatePerKm)) : 0;
            verifiedTierLabel =
              backendCalc.data.pricing_tier_label ||
              `${verifiedDistanceKm.toFixed(1)} km × ₹${activeRatePerKm}/km`;
          } else if (backendCalc.status === 400 && backendCalc.data?.error) {
            throw new Error(backendCalc.data.error);
          }
        } catch {
          // Keep verified Haversine ₹7/km charge
        }

        const verifiedPayableTotal = Math.max(0, subtotal - totalOrderDiscount) + verifiedDeliveryFee;

        const createdOrder = await createOrder(
          {
            order_number: generateUniqueOrderNumber(),
            customer_id: customer?.id,
            customer_name: orderPayload.customer_name,
            customer_phone: cleanPhone.slice(-10),
            customer_email: orderPayload.customer_email,
            delivery_address: orderPayload.delivery_address,
            location_id: orderPayload.location_id,
            customer_lat: orderPayload.customer_lat,
            customer_lng: orderPayload.customer_lng,
            customer_latitude: orderPayload.customer_latitude,
            customer_longitude: orderPayload.customer_longitude,
            gps_accuracy: orderPayload.gps_accuracy,
            google_maps_url: `https://www.google.com/maps?q=${orderPayload.customer_lat},${orderPayload.customer_lng}`,
            distance_km: verifiedDistanceKm ?? undefined,
            delivery_tier_label: verifiedTierLabel,
            location_share_consent: orderPayload.location_share_consent,
            subtotal,
            delivery_charge: verifiedDeliveryFee,
            delivery_fee: verifiedDeliveryFee,
            discount_amount: totalOrderDiscount,
            coupon_code: effectiveOrderCouponCode,
            idempotency_key: clientGeneratedIdempotencyKey,
            total_amount: verifiedPayableTotal,
            final_total: verifiedPayableTotal,
            payment_method: 'cash_on_delivery',
            payment_status: 'pending',
            order_status: 'new',
            notes: [
              orderPayload.notes,
              isCouponEligibleForOrder && appliedCoupon
                ? `Coupon Applied: ${appliedCoupon.code} (-₹${effectiveOrderDiscount})`
                : '',
              effectiveCoinDiscount > 0
                ? `Loyalty Coins Used: 100 (-₹${effectiveCoinDiscount})`
                : '',
            ]
              .filter(Boolean)
              .join(' | ') || undefined,
          } as any,
          orderPayload.items.map((item) => ({
            food_item_id: item.food_item_id,
            item_name: item.item_name,
            category_name: item.category_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            total_price: item.unit_price * item.quantity,
          }))
        );

        // Mark coupon redeemed/used in Supabase & backend if applied
        if (isCouponEligibleForOrder && appliedCoupon?.code) {
          if (appliedCoupon.coupon_kind === 'promo' || appliedCoupon.coupon_kind === 'coins') {
            fetch('/api/coupons/record-use', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                code: appliedCoupon.code,
                order_number: createdOrder.order_number,
                customer_name: orderPayload.customer_name,
                discount_amount: effectiveOrderDiscount,
              }),
            }).catch(() => {});
            if (appliedCoupon.coupon_kind === 'coins') {
              try {
                const client = (await getCustomerSupabaseClient()) || supabase;
                if (client) {
                  await client
                    .from('customer_coin_coupons')
                    .update({
                      status: 'redeemed',
                      redeemed_at: new Date().toISOString(),
                      redeemed_order_number: createdOrder.order_number,
                    })
                    .eq('code', appliedCoupon.code);
                }
              } catch {}
            }
          } else {
            try {
              const client = (await getCustomerSupabaseClient()) || supabase;
              if (client) {
                await client
                  .from('birthday_coupons')
                  .update({ status: 'redeemed', redeemed_at: new Date().toISOString() })
                  .eq('code', appliedCoupon.code);
              }
            } catch {}
          }
        }

        const enrichedOrder = {
          ...createdOrder,
          customer_email: createdOrder.customer_email || orderPayload.customer_email,
          city: (createdOrder as any).city || customerCity || undefined,
          pincode: (createdOrder as any).pincode || customerPincode || undefined,
          customer_latitude: createdOrder.customer_latitude ?? activeCoords.latitude,
          customer_longitude: createdOrder.customer_longitude ?? activeCoords.longitude,
          gps_accuracy: createdOrder.gps_accuracy ?? activeCoords.accuracy ?? undefined,
          google_maps_url:
            createdOrder.google_maps_url ||
            `https://www.google.com/maps?q=${activeCoords.latitude},${activeCoords.longitude}`,
          distance_km: createdOrder.distance_km ?? verifiedDistanceKm ?? undefined,
          delivery_charge: Number((createdOrder as any).delivery_charge ?? createdOrder.delivery_fee ?? verifiedDeliveryFee),
          delivery_fee: Number(createdOrder.delivery_fee ?? (createdOrder as any).delivery_charge ?? verifiedDeliveryFee),
          discount_amount: Number(createdOrder.discount_amount ?? totalOrderDiscount),
          coupon_code: createdOrder.coupon_code || effectiveOrderCouponCode,
          total_amount: Number((createdOrder as any).total_amount ?? createdOrder.final_total ?? verifiedPayableTotal),
          final_total: Number(createdOrder.final_total ?? (createdOrder as any).total_amount ?? verifiedPayableTotal),
          items: Array.isArray(createdOrder.items) && createdOrder.items.length > 0
            ? createdOrder.items
            : orderPayload.items.map((item) => ({
                food_item_id: item.food_item_id,
                item_name: item.item_name,
                category_name: item.category_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
                total_price: item.unit_price * item.quantity,
              })),
        };

        // Immediately send all order details to the owner's WhatsApp (server Cloud API + auto-open fallback)
        if (!completedSubmissionKeysRef.current.has(clientGeneratedIdempotencyKey)) {
          completedSubmissionKeysRef.current.add(clientGeneratedIdempotencyKey);
          try {
            const waResult = await triggerOwnerWhatsAppAutoSend(enrichedOrder, activeCoords);
            enrichedOrder.whatsapp_status = waResult.whatsapp_status;
            enrichedOrder.whatsapp_manual_url = waResult.manual_url;
            if (!waResult.sent_via_api) {
              openOwnerWhatsAppForOrder(enrichedOrder, activeCoords);
            }
          } catch {
            openOwnerWhatsAppForOrder(enrichedOrder, activeCoords);
          }
        }

        // Deduct 100 coins if customer redeemed them for Rs. 100 off (extra coins remain in balance)
        let redeemedCoinsCount = 0;
        if (effectiveCoinDiscount > 0) {
          try {
            const redeemRes = await redeemCoinsForOrder(createdOrder.order_number, createdOrder.id);
            if (redeemRes.ok) {
              redeemedCoinsCount = redeemRes.redeemed_coins || 100;
            }
          } catch {}
        }

        // Award +10 daily loyalty coins on the FIRST order of the day (Asia/Kolkata time)
        try {
          await awardCoinsForOrder(createdOrder.order_number, createdOrder.created_at, {
            redeemedCoins: redeemedCoinsCount,
            orderId: createdOrder.id,
          });
        } catch {}
        setUseRewardCoins(false);

        saveCustomerAddress(
          {
            address: enrichedOrder.delivery_address,
            latitude: activeCoords.latitude,
            longitude: activeCoords.longitude,
            city: customerCity || undefined,
            pincode: customerPincode || undefined,
          },
          addressScope
        );
        saveLastOrderSummary(enrichedOrder, addressScope);
        clearCart();
        setIsSubmitting(false);
        onClose();
        onOrderSuccess(enrichedOrder);
        return;
      }

      // -------------------------------------------------------------
      // 3. PAY ONLINE WITH RAZORPAY FLOW
      // -------------------------------------------------------------
      // No delivery radius limit: customers at any distance can order at ₹7/km

      const custSupabase = await getCustomerSupabaseClient().catch(() => null);
      const authHeaders = getCustomerAuthHeaders({ 'Content-Type': 'application/json' });

      // Step A: Create server-side Razorpay order (Netlify Function -> Express API -> Supabase Edge Function)
      const rzpRes = await postPaymentWithFallback(
        '/.netlify/functions/create-razorpay-order',
        '/api/payments/create-razorpay-order',
        'create-razorpay-order',
        {
          items: orderPayload.items,
          receipt: `rcpt_${Date.now()}`,
          coupon_code: effectiveOrderCouponCode,
          redeem_coins: orderPayload.redeem_coins,
          customer_id: orderPayload.customer_id,
          customer_name: orderPayload.customer_name,
          customer_phone: orderPayload.customer_phone,
          customer_email: orderPayload.customer_email,
          customer_latitude: orderPayload.customer_latitude,
          customer_longitude: orderPayload.customer_longitude,
          delivery_address: orderPayload.delivery_address,
          location_source: orderPayload.location_source,
          destination_place_id: orderPayload.destination_place_id,
        },
        authHeaders,
        custSupabase
      );

      const rzpData = rzpRes.data || {};
      if (rzpRes.status === 429 || rzpData?.quota_exceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!rzpRes.ok || !rzpData.order_id || !rzpData.key_id) {
        throw new Error(rzpRes.error || rzpData.error || 'Failed to initiate secure Razorpay payment.');
      }

      // Step B: Load official Razorpay Standard Checkout SDK
      let RazorpayClass = (window as any).Razorpay;
      if (typeof RazorpayClass !== 'function') {
        try {
          RazorpayClass = await ensureRazorpaySdkLoaded();
        } catch {
          RazorpayClass = null;
        }
      }

      if (typeof RazorpayClass !== 'function') {
        throw new Error(
          'Razorpay payment gateway could not load in your browser. Please check your internet connection or select Cash on Delivery.'
        );
      }

      const verifiedFee = rzpData.delivery_charge ?? rzpData.delivery_fee ?? flatDeliveryCharge;
      const verifiedTotal = rzpData.calculated_total ?? rzpData.total_amount ?? payableTotal;

      const verifiedDiscount = Number(rzpData.discount_amount ?? totalOrderDiscount ?? 0);

      const options = {
        key: rzpData.key_id,
        amount: rzpData.amount,
        currency: rzpData.currency || 'INR',
        name: 'Sri Sathya Sai Mess (Alair)',
        description:
          verifiedDiscount > 0
            ? `Items ₹${subtotal} - Discount ₹${verifiedDiscount} + Delivery ₹${verifiedFee} = ₹${verifiedTotal}`
            : `Item total ₹${subtotal} + Delivery charge ₹${verifiedFee} = ₹${verifiedTotal}`,
        order_id: rzpData.order_id,
        prefill: {
          name: customerName,
          contact: cleanPhone.slice(-10),
          email:
            customer?.email && !isSyntheticPhoneEmail(customer.email) ? customer.email.trim() : undefined,
        },
        theme: {
          color: '#5B4632',
        },
        handler: async (response: any) => {
          try {
            setIsVerifyingPayment(true);
            const verifyRes = await postPaymentWithFallback(
              '/.netlify/functions/verify-razorpay',
              '/api/payments/verify-razorpay',
              'verify-razorpay',
              {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                order_payload: orderPayload,
              },
              getCustomerAuthHeaders({ 'Content-Type': 'application/json' }),
              custSupabase
            );

            const verifyData = verifyRes.data || {};
            if (verifyRes.status === 429 || verifyData?.quota_exceeded) {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            }
            if (verifyRes.ok && verifyData.success && verifyData.order) {
              const verifiedOrder = {
                ...verifyData.order,
                customer_email: verifyData.order.customer_email || orderPayload.customer_email,
                city: verifyData.order.city || customerCity || undefined,
                pincode: verifyData.order.pincode || customerPincode || undefined,
                customer_latitude: verifyData.order.customer_latitude ?? activeCoords.latitude,
                customer_longitude: verifyData.order.customer_longitude ?? activeCoords.longitude,
                gps_accuracy: verifyData.order.gps_accuracy ?? activeCoords.accuracy ?? undefined,
                google_maps_url:
                  verifyData.order.google_maps_url ||
                  `https://www.google.com/maps?q=${activeCoords.latitude},${activeCoords.longitude}`,
                distance_km: verifyData.order.distance_km ?? recheckedDistanceKm ?? undefined,
              };

              const dedupeKey = response.razorpay_payment_id || clientGeneratedIdempotencyKey;
              if (!completedSubmissionKeysRef.current.has(dedupeKey)) {
                completedSubmissionKeysRef.current.add(dedupeKey);
                try {
                  const waResult = await triggerOwnerWhatsAppAutoSend(verifiedOrder, activeCoords);
                  verifiedOrder.whatsapp_status = waResult.whatsapp_status;
                  verifiedOrder.whatsapp_manual_url = waResult.manual_url;
                  if (!waResult.sent_via_api) {
                    openOwnerWhatsAppForOrder(verifiedOrder, activeCoords);
                  }
                } catch {
                  openOwnerWhatsAppForOrder(verifiedOrder, activeCoords);
                }
              }

              // Sync loyalty coins & live EN/TE feedback without reloading page
              try {
                await awardCoinsForOrder(verifiedOrder.order_number, verifiedOrder.created_at, {
                  redeemedCoins: effectiveCoinDiscount > 0 ? 100 : 0,
                  orderId: verifiedOrder.id,
                });
                await refreshCoinsSummary();
              } catch {}
              setUseRewardCoins(false);

              saveCustomerAddress(
                {
                  address: verifiedOrder.delivery_address || orderPayload.delivery_address,
                  latitude: activeCoords.latitude,
                  longitude: activeCoords.longitude,
                  city: customerCity || undefined,
                  pincode: customerPincode || undefined,
                },
                addressScope
              );
              saveLastOrderSummary(verifiedOrder, addressScope);
              clearCart();
              setIsSubmitting(false);
              setIsVerifyingPayment(false);
              onClose();
              onOrderSuccess(verifiedOrder);
            } else {
              throw new Error(verifyRes.error || verifyData.error || 'Payment verification failed on server.');
            }
          } catch (err: any) {
            setIsVerifyingPayment(false);
            setIsSubmitting(false);
            setErrorMessage(err.message || 'Payment signature verification failed.');
          }
        },
        modal: {
          ondismiss: () => {
            setIsSubmitting(false);
            setErrorMessage('Razorpay checkout window was closed. Your order is not placed yet.');
          },
        },
      };

      const rzpInstance = new RazorpayClass(options);
      rzpInstance.on('payment.failed', (failedRes: any) => {
        setIsSubmitting(false);
        setErrorMessage(
          `Payment Failed: ${failedRes.error?.description || 'Transaction declined by bank or UPI'}`
        );
      });
      rzpInstance.open();
    } catch (err: any) {
      setErrorMessage(err.message || 'An error occurred during checkout. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950/80 backdrop-blur-xs flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 overscroll-contain">
        <div className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden my-auto sm:my-6 animate-in fade-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="sticky top-0 z-20 px-3.5 sm:px-6 py-3 sm:py-4 bg-[#3F3021] text-stone-100 flex items-center justify-between border-b border-[#5B4632] shadow-xs">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting || isVerifyingPayment}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#5B4632] hover:bg-[#2A1F15] text-[#F4D9A0] font-bold text-xs transition cursor-pointer border border-[#F4D9A0]/30 active:scale-95 shrink-0"
                title="Go Back to Food Menu"
              >
                <ArrowLeft className="w-4 h-4 text-[#F4D9A0]" />
                <span className="hidden xs:inline">Back</span>
              </button>
              <div>
                <span className="text-[10px] sm:text-xs text-[#F4D9A0] font-semibold tracking-wider uppercase block">
                  Sri Sathya Sai Mess
                </span>
                <h2 className="text-sm sm:text-lg font-serif font-bold text-white leading-tight">Delivery & Checkout</h2>
              </div>
            </div>
            <button
              onClick={onClose}
              disabled={isSubmitting || isVerifyingPayment}
              className="p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-[#5B4632] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handlePlaceOrder} className="p-4 sm:p-6 space-y-5 sm:space-y-6">
            {/* Prominent Restaurant Closed Announcement on Checkout Page */}
            {isClosedToday && (
              <div className="bg-amber-50 border-2 border-amber-500 rounded-xl p-4 shadow-xs flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold font-serif text-stone-900 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-red-600 animate-ping inline-block" />
                    Restaurant Will Be Closed Today
                  </h3>
                  <p className="text-xs text-stone-700 leading-relaxed font-medium">
                    Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!
                  </p>
                </div>
              </div>
            )}

            {errorMessage && (
              <div
                ref={errorBannerRef}
                className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-850 hover:bg-red-100/80 font-bold text-xs self-start sm:self-center transition cursor-pointer shadow-2xs shrink-0"
                  title="Return to Menu"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Go Back to Menu</span>
                </button>
              </div>
            )}

            {/* Sold Out Cart Items Alert Banner */}
            {hasSoldOutItems && (
              <div className="p-3.5 bg-red-50 border-2 border-red-300 rounded-xl text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block text-red-950">
                      Sold Out Items in Your Bag
                    </span>
                    <span className="text-[11px] text-red-800 leading-relaxed block">
                      {cart
                        .filter((i) => i.food_item.is_available === false)
                        .map((i) => i.food_item.name)
                        .join(', ')}{' '}
                      {cart.filter((i) => i.food_item.is_available === false).length === 1
                        ? 'is currently Sold Out.'
                        : 'are currently Sold Out.'}{' '}
                      Remove them to continue.
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    removeSoldOutItems();
                    setErrorMessage('');
                  }}
                  className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer shrink-0 shadow-xs"
                >
                  Remove Sold Out Items
                </button>
              </div>
            )}

            {/* Profile Registration Requirement Banner */}
            {customer && !isProfileComplete && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900 shadow-2xs">
                <div className="flex items-center gap-2.5">
                  <span className="text-xl shrink-0">🎂</span>
                  <div>
                    <span className="font-bold block text-amber-950">Complete Customer Registration</span>
                    <span className="text-[11px] text-amber-800">Please save your Mobile Number and Date of Birth to enable food ordering.</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openRegistrationModal()}
                  className="px-3 py-1.5 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-xs rounded-lg transition-colors cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                >
                  Complete Profile
                </button>
              </div>
            )}

            {/* Customer Contact Details */}
            <div className="space-y-3 bg-[#FAF7F2] p-3.5 sm:p-4 rounded-xl border border-[#DFCFC0] shadow-2xs">
              <div className="flex items-center justify-between flex-wrap gap-1.5">
                <h3 className="text-xs sm:text-sm font-bold text-[#5B4632] uppercase tracking-wide flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#C8792C] text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                    1
                  </span>
                  <span>Customer Contact Details</span>
                </h3>
                {customer ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-200">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    Auto-filled from account
                  </span>
                ) : (
                  <span className="text-[11px] text-[#725941] font-medium">
                    Required for live order updates
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-[#5B4632] mb-1">
                    Full Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Enter your full name"
                    value={customerName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-[#DFCFC0] rounded-lg text-stone-900 placeholder:text-stone-400 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#C8792C]/30 focus:border-[#C8792C] transition-all font-medium"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5B4632] mb-1">
                    Mobile Number <span className="text-red-500">*</span>
                  </label>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 text-xs font-bold text-[#725941] select-none">
                      +91
                    </span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      placeholder="10-digit mobile number"
                      maxLength={10}
                      value={customerPhone}
                      onChange={(e) => handlePhoneChange(e.target.value)}
                      className="w-full pl-11 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-[#DFCFC0] rounded-lg text-stone-900 placeholder:text-stone-400 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#C8792C]/30 focus:border-[#C8792C] transition-all font-medium tabular-nums tracking-wide"
                    />
                  </div>
                  <p className="text-[10px] text-stone-500 mt-1">Receipt & delivery notifications will be sent to this number</p>
                </div>
              </div>
            </div>

            {/* Location & Address */}
            <div className="space-y-3 pt-2 border-t border-stone-100">
              {/* Blinkit-style Enable Location Banner (hidden when permission is granted) */}
              <LocationEnableBanner
                onAddressResolved={(resolvedAddr: string) => {
                  if (resolvedAddr && resolvedAddr.trim()) {
                    setDeliveryAddress(resolvedAddr.trim());
                    addressDirtyRef.current = false;
                    gpsAddressRef.current = resolvedAddr.trim();
                  }
                }}
                onLocationDetected={(loc: {
                  latitude: number;
                  longitude: number;
                  accuracy: number;
                  address: string | null;
                }) => {
                  setLastDetectedCoordsState({
                    latitude: loc.latitude,
                    longitude: loc.longitude,
                    accuracy: loc.accuracy,
                  });
                  updateUserLocation(
                    {
                      latitude: loc.latitude,
                      longitude: loc.longitude,
                      accuracy: loc.accuracy,
                    },
                    loc.address || undefined
                  );
                }}
              />

              {/* Delivery safety guard banner when distance exceeds MAX_DELIVERY_KM */}
              {isOverMaxDeliveryLimit && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 border border-red-300 text-xs sm:text-sm text-red-900 font-bold flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>
                    Delivery not available for this distance ({distanceKm!.toFixed(1)} km — max {effectiveMaxSafetyKm} km).
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-stone-800 uppercase tracking-wider">
                  2. Delivery Location &amp; Address
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsLocationModalOpen(true)}
                    className="inline-flex items-center gap-1 min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-md bg-white text-[#5B4632] border border-[#DFCFC0] hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                  >
                    <Search className="w-3 h-3 text-[#C8792C]" />
                    <span>Search Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestLocation}
                    disabled={locationStatus === 'requesting'}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {locationStatus === 'requesting' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Navigation className="w-3.5 h-3.5 text-amber-700" />
                    )}
                    <span>{locationStatus === 'requesting' ? 'Checking GPS...' : 'Use current location'}</span>
                  </button>
                </div>
              </div>

              {/* Saved Customer Addresses Quick Selector */}
              {savedAddresses.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[#725941] block">
                    Saved Delivery Addresses (1-Tap Fill):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {savedAddresses.map((saved) => {
                      const isSelected =
                        deliveryAddress.trim().toLowerCase() === saved.address.trim().toLowerCase();
                      const LabelIcon =
                        saved.label === 'Work'
                          ? Briefcase
                          : saved.label === 'Other'
                          ? Bookmark
                          : Home;
                      return (
                        <div
                          key={saved.id}
                          className={`inline-flex items-center rounded-lg border text-xs transition-all max-w-full ${
                            isSelected
                              ? 'bg-[#5B4632] text-[#F4D9A0] border-[#5B4632]'
                              : 'bg-[#FAF7F2] text-[#3D2D1F] border-[#DFCFC0] hover:border-[#C8792C]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSavedAddress(saved)}
                            className="px-2.5 py-1.5 flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
                            title={saved.address}
                          >
                            <LabelIcon className="w-3.5 h-3.5 shrink-0" />
                            <span className="font-bold shrink-0">{saved.label}:</span>
                            <span className="truncate max-w-[180px] sm:max-w-[230px] opacity-90">
                              {saved.address}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSavedAddress(saved.id)}
                            aria-label={`Remove ${saved.label} address`}
                            className={`pr-2 pl-1 py-1.5 opacity-65 hover:opacity-100 cursor-pointer ${
                              isSelected ? 'text-[#F4D9A0]' : 'text-stone-500 hover:text-red-600'
                            }`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Prompt when location isn't calculated yet at Checkout */}
              {!coords && deliveryStatus === 'idle' && (
                <div className="p-3 bg-amber-50/90 border border-amber-200 rounded-lg text-xs text-amber-950 flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
                  <p className="leading-snug">
                    Enter or select your delivery address below, or tap <strong>Use Live GPS</strong> to verify distance and calculate your delivery fee.
                  </p>
                </div>
              )}

              {coords && deliveryStatus === 'calculated' && distanceKm !== null && (
                <div
                  className={`p-3 rounded-lg text-xs space-y-1.5 border ${
                    deliveryAvailable
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1.5">
                      {deliveryAvailable ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                      <span>
                        {locationSource === 'address'
                          ? 'Delivery Address Verified via Google Maps'
                          : 'Live GPS Coordinates Verified'}
                      </span>
                    </span>
                    <a
                      href={coords.google_maps_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-bold underline flex items-center gap-1 shrink-0"
                    >
                      <span>View Pin</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <div className="text-[11px] space-y-0.5 leading-snug">
                    <p>
                      <strong>Restaurant Location:</strong> {restaurantOrigin.name} ({restaurantOrigin.address})
                    </p>
                    <p className="break-words">
                      <strong>Customer Address:</strong> {deliveryAddress || confirmedAddress || `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`}
                    </p>
                    {(customerCity || customerPincode) && (
                      <p>
                        <strong>City / PIN:</strong>{' '}
                        {[customerCity, customerPincode ? `PIN ${customerPincode}` : null]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    )}
                    <p className="tabular-nums">
                      <strong>Distance:</strong> {distanceKm.toFixed(1)} km &bull;{' '}
                      <strong>Travel Time:</strong> {durationText || 'Calculated'}
                    </p>
                    <p className="tabular-nums">
                      <strong>Delivery charge:</strong>{' '}
                      {`₹${deliveryFee} (${distanceKm.toFixed(1)} km × ₹7/km)`} &bull;{' '}
                      <strong>Status:</strong>{' '}
                      <span className="font-bold text-emerald-700">
                        Available (No distance limit)
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] opacity-80">
                    {locationUpdatedAt && (
                      <span>Detected: {new Date(locationUpdatedAt).toLocaleTimeString()}</span>
                    )}
                    {locationSaveStatus === 'saved' && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                        Saved in DB
                      </span>
                    )}
                    {locationSaveStatus === 'error' && (
                      <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">
                        DB Save Failed: {locationSaveError || 'Could not save location'}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {deliveryStatus === 'calculating' && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C8792C] shrink-0" />
                  <span>Calculating actual road distance from Sri Sathya Sai Mess...</span>
                </div>
              )}

              {(deliveryStatus === 'error' || deliveryError) && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-red-900">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>Distance Calculation Required</span>
                  </div>
                  <p className="text-[11px] text-red-700 leading-relaxed">
                    {deliveryError ||
                      'Could not calculate road distance. Please retry or contact Sri Sathya Sai Mess (+91 97015 76804).'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (userCoords) {
                          updateUserLocation(userCoords, deliveryAddress.trim() || null);
                        } else {
                          handleRequestLocation();
                        }
                      }}
                      className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-md text-[11px] cursor-pointer"
                    >
                      Retry Distance Calculation
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsLocationModalOpen(true)}
                      className="px-3 py-1.5 bg-white border border-red-300 text-red-800 hover:bg-red-100 font-bold rounded-md text-[11px] cursor-pointer"
                    >
                      Refresh GPS Location
                    </button>
                  </div>
                </div>
              )}

              {(locationStatus === 'iframe_blocked' ||
                locationStatus === 'gps_disabled' ||
                locationStatus === 'permission_denied' ||
                locationStatus === 'permission_blocked' ||
                locationStatus === 'location_unavailable' ||
                locationStatus === 'timeout' ||
                locationStatus === 'network_error') && (
                <LocationErrorGuide
                  mode={locationStatus}
                  onRetry={handleRequestLocation}
                  diagnostics={locationDiagnostics}
                />
              )}

              <div className="relative">
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="block text-xs font-medium text-stone-700">
                    Complete Delivery Address <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => triggerAddressRecalculation(deliveryAddress, selectedPlaceIdRef.current)}
                    disabled={deliveryStatus === 'calculating' || deliveryAddress.trim().length < 3}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#C8792C] hover:text-[#B46A21] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${deliveryStatus === 'calculating' ? 'animate-spin' : ''}`} />
                    <span>Recalculate Distance</span>
                  </button>
                </div>
                <textarea
                  ref={addressInputRef}
                  required
                  rows={2}
                  placeholder="Search for area, street name, Door/Flat No., Landmark..."
                  value={deliveryAddress}
                  onChange={(e) => handleAddressChange(e.target.value)}
                  onFocus={() => {
                    if (addressSuggestions.length > 0) setShowSuggestions(true);
                  }}
                  onBlur={() => {
                    setTimeout(() => setShowSuggestions(false), 180);
                    const trimmed = deliveryAddress.trim();
                    if (
                      addressDirtyRef.current &&
                      trimmed.length >= 3 &&
                      trimmed !== gpsAddressRef.current.trim() &&
                      lastCalculatedAddressRef.current !== trimmed
                    ) {
                      triggerAddressRecalculation(trimmed, selectedPlaceIdRef.current);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600 transition-all font-medium"
                />

                {/* 1-Click Save Current Address shortcut */}
                {deliveryAddress.trim().length >= 5 &&
                  !savedAddresses.some(
                    (s) => s.address.trim().toLowerCase() === deliveryAddress.trim().toLowerCase()
                  ) && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F2] border border-[#EFE8DF] rounded-lg px-2.5 py-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[#725941] font-medium">Save as:</span>
                        {(['Home', 'Work', 'Other'] as const).map((lbl) => (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => setSaveAddressLabel(lbl)}
                            className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                              saveAddressLabel === lbl
                                ? 'bg-[#5B4632] text-[#F4D9A0]'
                                : 'bg-white border border-[#DFCFC0] text-[#5B4632] hover:bg-[#EFE8DF]'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveCurrentAddress}
                        className="font-bold text-[#C8792C] hover:text-[#B46A21] underline cursor-pointer"
                      >
                        + Save Address
                      </button>
                    </div>
                  )}

                {showSuggestions && (addressSuggestions.length > 0 || isLoadingSuggestions) && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#DFCFC0] rounded-xl shadow-xl overflow-hidden max-h-56 overflow-y-auto">
                    {isLoadingSuggestions && addressSuggestions.length === 0 ? (
                      <div className="px-3.5 py-2.5 text-xs text-stone-500 flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C8792C]" />
                        <span>Searching delivery locations...</span>
                      </div>
                    ) : (
                      addressSuggestions.map((s) => (
                        <button
                          key={s.place_id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectSuggestion(s);
                          }}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-[#FAF7F2] border-b border-stone-100 last:border-b-0 flex items-start gap-2.5 transition-colors cursor-pointer"
                        >
                          <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-stone-900 truncate">
                              {s.main_text}
                            </span>
                            {s.secondary_text && (
                              <span className="block text-[11px] text-stone-500 truncate">
                                {s.secondary_text}
                              </span>
                            )}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                <p className="text-[10px] text-stone-500 mt-1 flex items-center gap-1">
                  <Search className="w-3 h-3 text-stone-400 shrink-0" />
                  <span>Changing your address automatically recalculates Google Maps driving distance and delivery charges.</span>
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Cooking / Delivery Instructions (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Extra spicy, pack extra onions, don't ring bell..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 focus:bg-white focus:outline-hidden focus:border-amber-600"
                />
              </div>
            </div>

            {/* Payment Method Selection */}
            <div className="space-y-3 pt-2 border-t border-[#EFE8DF]">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#5B4632] uppercase tracking-wider">
                  3. Select Payment Option
                </h3>
                <span className="text-[11px] text-[#725941] flex items-center gap-1">
                  <Lock className="w-3 h-3 text-emerald-600" />
                  256-bit Encrypted
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {/* Option 1: Pay Online via Razorpay */}
                <label
                  className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-all ${
                    paymentMethod === 'razorpay_online'
                      ? 'border-[#C8792C] bg-[#FAF7F2] ring-1 ring-[#C8792C] shadow-xs'
                      : 'border-[#DFCFC0] bg-white hover:border-[#C8792C]/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="payment_method"
                      value="razorpay_online"
                      checked={paymentMethod === 'razorpay_online'}
                      onChange={() => {
                        setPaymentMethod('razorpay_online');
                        setErrorMessage('');
                      }}
                      className="mt-1 text-[#C8792C] focus:ring-[#C8792C] cursor-pointer"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#5B4632] text-sm">
                          Pay Online (Razorpay)
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-100 text-blue-800 border border-blue-200">
                          UPI • Cards • NetBanking
                        </span>
                        {razorpayConfig.checked && razorpayConfig.configured && razorpayConfig.isTestMode && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            Test Mode
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#4B3929] mt-0.5">
                        Pay securely with PhonePe, Google Pay, Paytm, Debit/Credit Cards, or NetBanking.
                      </p>
                      {razorpayConfig.checked && !razorpayConfig.configured && (
                        <p className="text-[11px] text-amber-800 font-medium mt-1">
                          Setup required: Add <code className="font-mono">RAZORPAY_KEY_ID</code> &amp;{' '}
                          <code className="font-mono">RAZORPAY_KEY_SECRET</code> in server environment variables or Admin → API Settings.
                        </p>
                      )}
                    </div>
                  </div>

                  <CreditCard className="w-5 h-5 text-[#C8792C] self-end sm:self-auto shrink-0" />
                </label>

                {/* Option 2: Cash on Delivery (COD) */}
                <label
                  className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-all ${
                    paymentMethod === 'cash_on_delivery'
                      ? 'border-[#C8792C] bg-[#FAF7F2] ring-1 ring-[#C8792C] shadow-xs'
                      : 'border-[#DFCFC0] bg-white hover:border-[#C8792C]/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="payment_method"
                      value="cash_on_delivery"
                      checked={paymentMethod === 'cash_on_delivery'}
                      onChange={() => {
                        setPaymentMethod('cash_on_delivery');
                        setErrorMessage('');
                      }}
                      className="mt-1 text-[#C8792C] focus:ring-[#C8792C] cursor-pointer"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#5B4632] text-sm">
                          Cash on Delivery (COD)
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                          Pay on Arrival
                        </span>
                      </div>
                      <p className="text-[11px] text-[#4B3929] mt-0.5">
                        Pay with cash or UPI directly to the delivery partner when your hot food arrives.
                      </p>
                    </div>
                  </div>

                  <Banknote className="w-5 h-5 text-[#C8792C] self-end sm:self-auto shrink-0" />
                </label>
              </div>
            </div>

            {/* Coupon Code Blank & Applied Offer Card */}
            <div className="space-y-2.5 pt-2 border-t border-[#EFE8DF]">
              <h3 className="text-xs font-bold text-[#5B4632] uppercase tracking-wider flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#C8792C]" />
                <span>4. Loyalty Coins &amp; Coupon Code</span>
              </h3>

              {/* Daily Loyalty Coins Redemption Button (100 coins = Rs. 100 off) */}
              {isEligibleForCoinRedemption && (
                <div
                  className={`p-3.5 rounded-xl border transition-all flex flex-wrap items-center justify-between gap-3 ${
                    useRewardCoins
                      ? 'bg-emerald-50 border-emerald-400 shadow-xs'
                      : 'bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50 border-amber-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Coins
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        useRewardCoins ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-[#3D2D1F] block">
                        You have {availableCoinBalance} coins. Use them for Rs. 100 off.
                      </span>
                      <span className="text-[11px] font-medium text-[#5B4632] block">
                        మీ దగ్గర {availableCoinBalance} కాయిన్స్ ఉన్నాయి. రూ. 100 తగ్గింపు కోసం వాటిని ఉపయోగించండి.
                      </span>
                      <span className="text-[10px] text-amber-800 block mt-0.5">
                        {useRewardCoins
                          ? `Applied! Saving ₹${activeCoinDiscount} • Remaining balance after order: ${Math.max(
                              0,
                              availableCoinBalance - 100
                            )} coins`
                          : `1 coin = ₹1 • Extra ${Math.max(
                              0,
                              availableCoinBalance - 100
                            )} coins stay in your balance`}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUseRewardCoins((prev) => !prev)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold shadow-xs transition cursor-pointer shrink-0 ${
                      useRewardCoins
                        ? 'bg-white border border-red-300 text-red-700 hover:bg-red-50'
                        : 'bg-[#C8792C] hover:bg-[#B46A21] text-white'
                    }`}
                  >
                    {useRewardCoins ? 'Remove ₹100 Coins' : 'Use 100 coins for Rs. 100 off'}
                  </button>
                </div>
              )}

              {appliedCoupon && subtotal >= Number(appliedCoupon.min_order_value || 0) ? (
                <div className="p-3.5 bg-emerald-50/95 rounded-xl border border-emerald-300 flex items-center justify-between gap-2 text-xs shadow-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xl shrink-0">
                      {appliedCoupon.coupon_kind === 'birthday'
                        ? '🎂'
                        : appliedCoupon.coupon_kind === 'coins'
                        ? '🪙'
                        : '🎟️'}
                    </span>
                    <div className="min-w-0">
                      <span className="font-bold text-emerald-950 block text-xs">
                        {appliedCoupon.coupon_kind === 'birthday'
                          ? 'Birthday Offer Applied:'
                          : appliedCoupon.coupon_kind === 'coins'
                          ? 'Coin Reward Coupon Applied:'
                          : 'Coupon Offer Applied:'}
                      </span>
                      <span className="text-emerald-800 text-[11px] font-medium block truncate">
                        {appliedCoupon.description}
                        {Number(appliedCoupon.min_order_value || 0) > 0
                          ? ` • Min ₹${appliedCoupon.min_order_value}`
                          : ''}
                        {' '}
                        &bull; Code:{' '}
                        <strong className="font-mono">{appliedCoupon.code}</strong>
                        {discountAmount > 0 ? ` (Saved ₹${discountAmount})` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full border border-emerald-300">
                      Applied ✓
                    </span>
                    <button
                      type="button"
                      onClick={handleRemoveCoupon}
                      className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {coinsSummary && coinsSummary.active_coupons.length > 0 && (
                    <div className="p-3 bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50 rounded-xl border border-amber-300 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Coins className="w-4 h-4 text-amber-600 shrink-0" />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-[#3D2D1F] block">
                            ₹{coinsSummary.active_coupons[0].discount_amount} Coin Reward Coupon Unlocked!
                          </span>
                          <span className="text-[11px] font-mono font-semibold text-amber-800">
                            {coinsSummary.active_coupons[0].code}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApplyCoupon(coinsSummary.active_coupons[0].code)}
                        className="px-3 py-1.5 bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold rounded-lg shadow-xs cursor-pointer shrink-0"
                      >
                        Apply ₹{coinsSummary.active_coupons[0].discount_amount} OFF
                      </button>
                    </div>
                  )}

                  <div className="p-3 bg-[#FAF7F2] rounded-xl border border-[#DFCFC0] space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={couponCode}
                        onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleApplyCoupon();
                          }
                        }}
                        placeholder="Enter coupon code (e.g. COINS100-...)"
                        className="flex-1 min-w-0 px-3 py-2 text-xs font-mono uppercase bg-white border border-[#DFCFC0] rounded-lg text-[#3D2D1F] placeholder-stone-400 focus:outline-hidden focus:border-[#C8792C]"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyCoupon()}
                        disabled={validatingCoupon || !couponCode.trim()}
                        className="px-4 py-2 bg-[#5B4632] hover:bg-[#3F3021] text-[#F4D9A0] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                      >
                        {validatingCoupon ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                        <span>Apply</span>
                      </button>
                    </div>
                    {couponError && (
                      <p className="text-[11px] text-red-600 font-medium leading-snug">{couponError}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Billing Summary Box */}
            <div className="p-4 bg-[#FAF7F2] rounded-xl border border-[#DFCFC0] space-y-2.5 text-xs">
              <div className="flex justify-between gap-2 text-[#4B3929]">
                <span className="text-[#725941] shrink-0">Restaurant Location</span>
                <span className="font-semibold text-[#3D2D1F] text-right max-w-[65%]">
                  {restaurantOrigin.name}
                </span>
              </div>
              <div className="flex justify-between gap-2 text-[#4B3929]">
                <span className="text-[#725941] shrink-0">Customer Location</span>
                <span className="font-medium text-[#3D2D1F] text-right break-words max-w-[65%]">
                  {deliveryAddress.trim() || confirmedAddress || 'Pending address'}
                  {(customerCity || customerPincode) && (
                    <span className="block text-[10px] text-[#725941]">
                      {[customerCity, customerPincode ? `PIN ${customerPincode}` : null]
                        .filter(Boolean)
                        .join(' • ')}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-2 text-[#4B3929]">
                <span className="text-[#725941] shrink-0">Payment Method</span>
                <span className="font-semibold text-[#3D2D1F] text-right">
                  {paymentMethod === 'razorpay_online'
                    ? 'Online Payment (Razorpay / UPI)'
                    : 'Cash on Delivery (COD)'}
                </span>
              </div>
              <div className="flex justify-between text-[#4B3929] pt-1.5 border-t border-[#DFCFC0]/70">
                <span>Item total (subtotal)</span>
                <span className="font-semibold text-[#3D2D1F] tabular-nums">₹{subtotal}</span>
              </div>
              {appliedCoupon && discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span className="flex items-center gap-1">
                    {appliedCoupon.coupon_kind === 'birthday' ? (
                      <Gift className="w-3 h-3" />
                    ) : appliedCoupon.coupon_kind === 'coins' ? (
                      <Coins className="w-3 h-3" />
                    ) : (
                      <Tag className="w-3 h-3" />
                    )}
                    {appliedCoupon.coupon_kind === 'birthday'
                      ? 'Birthday Discount'
                      : appliedCoupon.coupon_kind === 'coins'
                      ? 'Coin Reward Discount'
                      : 'Coupon Discount'}{' '}
                    ({appliedCoupon.code})
                  </span>
                  <span className="tabular-nums">-₹{discountAmount}</span>
                </div>
              )}
              {activeCoinDiscount > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span className="flex items-center gap-1">
                    <Coins className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Loyalty Coins Discount (100 coins)</span>
                  </span>
                  <span className="tabular-nums">-₹{activeCoinDiscount}</span>
                </div>
              )}
              {customer && (
                <div className="flex justify-between items-center text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-2.5 py-1.5 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-amber-600" />
                    <span>Daily Loyalty Coins</span>
                  </span>
                  <span>
                    {coinsSummary?.earned_today ? 'Earned today (0 now)' : '+10 Coins (1st order today)'}
                  </span>
                </div>
              )}
              {appliedCoupon?.free_item_name && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span className="flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    Complimentary Dish
                  </span>
                  <span>{appliedCoupon.free_item_name} (FREE)</span>
                </div>
              )}
              <div className="flex justify-between text-[#4B3929]">
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#C8792C]" />
                  <span>Distance from Alair</span>
                </span>
                <span className="font-bold text-[#3D2D1F] tabular-nums">
                  {distanceKm !== null ? `${distanceKm.toFixed(1)} km` : 'Pending location'}
                </span>
              </div>
              <div className="flex justify-between text-[#4B3929]">
                <span className="text-[#725941]">Delivery Availability</span>
                <span className={`font-bold ${distanceKm === null ? 'text-[#725941]' : 'text-emerald-700'}`}>
                  {distanceKm === null ? 'Pending' : 'Eligible (No distance limit)'}
                </span>
              </div>
              {cart.length > 0 && subtotal > 0 && (
                <div className="flex justify-between items-center text-[#4B3929] bg-[#F4EDE4] p-2 rounded-lg border border-[#DFCFC0]/60">
                  <div>
                    <span className="font-semibold text-[#3D2D1F] block">
                      Delivery charge
                    </span>
                    <span className="text-[11px] text-[#725941] tabular-nums">
                      {distanceKm !== null
                        ? `${distanceKm.toFixed(1)} km × ₹7/km`
                        : '₹7 per km from Alair'}
                    </span>
                  </div>
                  <span className="font-bold tabular-nums text-[#C8792C] text-sm">
                    ₹{deliveryFee}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-[#3D2D1F] pt-2 border-t border-[#DFCFC0]">
                <span>Grand total</span>
                <span className="text-base text-[#C8792C] tabular-nums">₹{payableTotal}</span>
              </div>
            </div>

            {/* Inline Error Alert near CTA so mobile users always see payment/validation errors */}
            {errorMessage && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{errorMessage}</span>
              </div>
            )}

            {/* Submit CTA - Completely Mobile Friendly */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 w-full">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting || isVerifyingPayment}
                className="w-full sm:w-auto min-h-[44px] px-5 py-3 text-xs font-bold text-stone-600 hover:text-stone-900 rounded-xl hover:bg-stone-100 transition-colors cursor-pointer text-center flex items-center justify-center border border-stone-200 sm:border-transparent"
              >
                {isClosedToday ? 'Close Window' : 'Cancel'}
              </button>

              {isClosedToday ? (
                <button
                  type="button"
                  disabled
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 bg-stone-300 text-stone-600 font-bold text-xs sm:text-sm rounded-xl cursor-not-allowed opacity-90 shadow-none flex items-center justify-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-stone-600" />
                  <span>Restaurant Closed Today &bull; Orders Blocked</span>
                </button>
              ) : isOverMaxDeliveryLimit ? (
                <button
                  type="button"
                  disabled
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 bg-red-100 border border-red-300 text-red-800 font-bold text-xs sm:text-sm rounded-xl cursor-not-allowed shadow-none flex items-center justify-center gap-2"
                  title="Delivery not available for this distance"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Delivery not available for this distance</span>
                </button>
              ) : !canOrder ? (
                <button
                  type="button"
                  disabled
                  onClick={() => notifyOrderBlocked(true)}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 bg-stone-300 text-stone-600 font-bold text-xs sm:text-sm rounded-xl cursor-not-allowed opacity-85 shadow-none flex items-center justify-center gap-2"
                  title={blockedTooltip}
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>{blockedTooltip}</span>
                </button>
              ) : !coords && deliveryAddress.trim().length < 3 ? (
                <button
                  type="button"
                  onClick={() => {
                    addressInputRef.current?.focus();
                    addressInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 bg-[#5B4632] hover:bg-[#3F3021] text-[#F4D9A0] font-bold text-xs sm:text-sm rounded-xl shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>Enter Delivery Address or Use GPS</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    hasSoldOutItems ||
                    isSubmitting ||
                    isVerifyingPayment ||
                    deliveryStatus === 'calculating'
                  }
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.98] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md shadow-amber-950/20 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {hasSoldOutItems ? (
                    <>
                      <AlertCircle className="w-4 h-4 text-white shrink-0" />
                      <span>Remove Sold Out Items First</span>
                    </>
                  ) : isSubmitting || isVerifyingPayment ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>
                        {isVerifyingPayment
                          ? 'Verifying Signature...'
                          : paymentMethod === 'razorpay_online'
                          ? 'Connecting to Razorpay...'
                          : 'Confirming Order...'}
                      </span>
                    </>
                  ) : deliveryStatus === 'calculating' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Calculating Distance...</span>
                    </>
                  ) : paymentMethod === 'razorpay_online' ? (
                    <>
                      <CreditCard className="w-4 h-4 text-white shrink-0" />
                      <span>Pay Now via Razorpay (₹{payableTotal})</span>
                    </>
                  ) : (
                    <>
                      <Banknote className="w-4 h-4 text-white shrink-0" />
                      <span>Place Cash on Delivery Order (₹{payableTotal})</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </>
  );
};
