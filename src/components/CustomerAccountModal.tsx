import React, { useState, useEffect, useMemo } from 'react';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { useCart } from '../context/CartContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { getCustomerSupabaseClient } from '../lib/supabaseClient';
import { isSyntheticPhoneEmail, validateDateOfBirth, validateFirstName, validatePhone10Digits } from '../utils/validation';
import { Order, OrderReview } from '../types/restaurant';
import {
  applyServerOrderStatusOverrides,
  createReview,
  getSafeOrderSelectClause,
  loadReviews,
  normalizeOrderRecord,
} from '../services/supabaseService';
import {
  SavedAddressLabel,
  SavedCustomerAddress,
  deleteSavedAddress,
  loadSavedAddresses,
  saveCustomerAddress,
  saveLastOrderSummary,
  setDefaultSavedAddress,
} from '../utils/customerShortcuts';
import { handleImgError } from '../utils/imageUrl';
import {
  X,
  Package,
  Calendar,
  Gift,
  Phone,
  Mail,
  User,
  Clock,
  RotateCcw,
  Check,
  Copy,
  Sparkles,
  ShoppingBag,
  MapPin,
  AlertCircle,
  Save,
  Edit2,
  ShieldCheck,
  Star,
  Utensils,
  MessageSquare,
  CheckCircle2,
  Loader2,
  Home,
  Briefcase,
  Bookmark,
  Trash2,
  Plus,
  Coins,
} from 'lucide-react';
import {
  COINS_FOR_REWARD_COUPON,
  COINS_PER_ORDER,
  REWARD_COUPON_DISCOUNT,
  buildCoinsSummaryFromOrders,
  buildCustomerCoinKey,
  getCoinMessages,
  getOrderDaysRemaining,
} from '../utils/rewardCoins';

interface CustomerAccountModalProps {
  recentPlacedOrder?: Order | null;
  promptReviewForOrderNumber?: string | null;
  onClearReviewPrompt?: () => void;
  onReviewSubmitted?: (review: OrderReview) => void;
  onViewAllReviews?: () => void;
}

export const CustomerAccountModal: React.FC<CustomerAccountModalProps> = ({
  recentPlacedOrder = null,
  promptReviewForOrderNumber = null,
  onClearReviewPrompt,
  onReviewSubmitted,
  onViewAllReviews,
}) => {
  const {
    customer,
    token,
    isAccountModalOpen,
    accountModalTab,
    closeAccountModal,
    openAccountModal,
    birthdayOffer,
    coinsSummary,
    refreshCoinsSummary,
    updateCustomerProfile,
  } = useCustomerAuth();

  const { reorderItems } = useCart();
  useRestaurantStatus();

  const addressScope =
    customer?.id || customer?.phone || customer?.whatsapp_number || 'guest';
  const [savedAddresses, setSavedAddresses] = useState<SavedCustomerAddress[]>(() =>
    loadSavedAddresses(addressScope)
  );
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState<SavedAddressLabel>('Home');
  const [newAddressText, setNewAddressText] = useState('');
  const [addressFeedback, setAddressFeedback] = useState<string | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [ordersOffset, setOrdersOffset] = useState(0);
  const CUSTOMER_ORDERS_PAGE_SIZE = 15;
  const [orderError, setOrderError] = useState<string | null>(null);
  const [copiedCoupon, setCopiedCoupon] = useState(false);
  const [copiedCoinCouponCode, setCopiedCoinCouponCode] = useState<string | null>(null);
  const [reorderedId, setReorderedId] = useState<string | null>(null);

  // Tracking-page food review prompt state
  const [reviewedOrderNumbers, setReviewedOrderNumbers] = useState<Set<string>>(new Set());
  const [activeReviewOrder, setActiveReviewOrder] = useState<Order | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState<boolean>(false);
  const [reviewSubmitError, setReviewSubmitError] = useState<string | null>(null);
  const [reviewSuccessOrderNumber, setReviewSuccessOrderNumber] = useState<string | null>(null);
  const [dismissedPromptOrderNum, setDismissedPromptOrderNum] = useState<string | null>(null);

  // Profile editing state
  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [editPhoneValue, setEditPhoneValue] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneSaveMessage, setPhoneSaveMessage] = useState<string | null>(null);

  const [isEditingProfileDetails, setIsEditingProfileDetails] = useState(false);
  const [editFullNameValue, setEditFullNameValue] = useState('');
  const [editDobValue, setEditDobValue] = useState('');
  const [savingProfileDetails, setSavingProfileDetails] = useState(false);
  const [profileDetailsMessage, setProfileDetailsMessage] = useState<string | null>(null);

  useEffect(() => {
    setEditPhoneValue(customer?.whatsapp_number || customer?.phone || '');
    setEditFullNameValue(customer?.full_name || '');
    setEditDobValue(customer?.date_of_birth || '');
  }, [customer?.phone, customer?.whatsapp_number, customer?.full_name, customer?.date_of_birth]);

  useEffect(() => {
    if (isAccountModalOpen) {
      setSavedAddresses(loadSavedAddresses(addressScope));
      refreshCoinsSummary().catch(() => {});
    }
  }, [isAccountModalOpen, addressScope]);

  const fetchCustomerOrders = async (silent = false, appendOffset = 0) => {
    if (!customer) return;
    const isAppend = appendOffset > 0;
    if (isAppend) {
      setLoadingMoreOrders(true);
    } else if (!silent) {
      setLoadingOrders(true);
      setOrderError(null);
    }
    try {
      const supabase = await getCustomerSupabaseClient();
      if (!supabase) {
        if (!silent && !isAppend) setOrders([]);
        return;
      }

      const phone = (customer.phone || customer.whatsapp_number || '').replace(/\D/g, '').slice(-10);
      const email = (customer.email || '').trim().toLowerCase();

      const mergedById = new Map<string, Order>();
      if (isAppend) {
        for (const existingOrder of orders) {
          if (existingOrder?.id) mergedById.set(existingOrder.id, existingOrder);
        }
      }
      const mergeRows = (rows: any[]) => {
        for (const raw of rows || []) {
          const norm = normalizeOrderRecord(raw);
          if (!norm?.id) continue;
          const prev = mergedById.get(norm.id);
          if (!prev) {
            mergedById.set(norm.id, norm);
          } else {
            const prevTs = Date.parse(prev.updated_at || prev.created_at || '') || 0;
            const nextTs = Date.parse(norm.updated_at || norm.created_at || '') || 0;
            if (nextTs >= prevTs) {
              mergedById.set(norm.id, {
                ...prev,
                ...norm,
                items: norm.items && norm.items.length > 0 ? norm.items : prev.items,
              });
            }
          }
        }
      };

      const from = isAppend ? appendOffset : 0;
      const to = from + CUSTOMER_ORDERS_PAGE_SIZE - 1;
      let pageRowCount = 0;
      let totalExactCount: number | null = null;
      let primarySucceeded = false;

      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user) {
        const filters = [
          `user_id.eq.${sessionData.session.user.id}`,
          `auth_user_id.eq.${sessionData.session.user.id}`,
          `customer_id.eq.${customer.id}`,
        ];
        if (email) filters.push(`customer_email.ilike.${email}`);
        if (phone.length === 10) filters.push(`customer_phone.ilike.%${phone}%`);

        const { data, count, error } = await supabase
          .from('orders')
          .select(getSafeOrderSelectClause(true), { count: 'exact' })
          .or(filters.join(','))
          .order('created_at', { ascending: false })
          .range(from, to);

        if (!error) {
          primarySucceeded = true;
          pageRowCount = (data || []).length;
          if (typeof count === 'number') totalExactCount = count;
          mergeRows(data || []);
        } else {
          const fallbackFilters: string[] = [];
          if (email) fallbackFilters.push(`customer_email.ilike.${email}`);
          if (phone.length === 10) fallbackFilters.push(`customer_phone.ilike.%${phone}%`);
          if (fallbackFilters.length > 0) {
            const { data: fbData, count: fbCount } = await supabase
              .from('orders')
              .select(getSafeOrderSelectClause(true), { count: 'exact' })
              .or(fallbackFilters.join(','))
              .order('created_at', { ascending: false })
              .range(from, to);
            if (fbData) {
              primarySucceeded = true;
              pageRowCount = fbData.length;
              if (typeof fbCount === 'number') totalExactCount = fbCount;
              mergeRows(fbData);
            }
          }
        }
      }

      if (!isAppend && phone.length === 10 && (!primarySucceeded || pageRowCount === 0)) {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('lookup_orders_by_query', {
          p_query: phone,
        });
        if (!rpcErr && Array.isArray(rpcData)) {
          mergeRows(rpcData.slice(0, CUSTOMER_ORDERS_PAGE_SIZE));
        } else if (!sessionData?.session?.user) {
          const { data, count } = await supabase
            .from('orders')
            .select(getSafeOrderSelectClause(true), { count: 'exact' })
            .ilike('customer_phone', `%${phone}%`)
            .order('created_at', { ascending: false })
            .range(from, to);
          if (data) {
            pageRowCount = data.length;
            if (typeof count === 'number') totalExactCount = count;
            mergeRows(data);
          }
        }
      }

      const sorted = Array.from(mergedById.values()).sort(
        (a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      );
      const mergedWithLive = await applyServerOrderStatusOverrides(sorted);
      setOrders(mergedWithLive);
      const latestReorderable = mergedWithLive.find(
        (o) => o.order_status !== 'cancelled' && Array.isArray(o.items) && o.items.length > 0
      );
      if (latestReorderable) {
        saveLastOrderSummary(latestReorderable, addressScope);
      }
      const nextOffset = from + pageRowCount;
      setOrdersOffset(nextOffset);
      if (totalExactCount !== null) {
        setHasMoreOrders(nextOffset < totalExactCount);
      } else {
        setHasMoreOrders(pageRowCount >= CUSTOMER_ORDERS_PAGE_SIZE);
      }
    } catch (e: any) {
      if (!silent && !isAppend) {
        setOrderError(e?.message || 'Unable to load past orders.');
      }
    } finally {
      if (isAppend) setLoadingMoreOrders(false);
      else if (!silent) setLoadingOrders(false);
    }
  };

  useEffect(() => {
    if (!isAccountModalOpen || (!token && !customer)) return;

    let isMounted = true;
    let realtimeChannel: any = null;
    let lastRefreshAt = 0;

    const throttledFetch = (silent: boolean, force = false) => {
      const now = Date.now();
      if (!force && now - lastRefreshAt < 15000) return;
      lastRefreshAt = now;
      if (isMounted) fetchCustomerOrders(silent, 0);
    };

    throttledFetch(false, true);

    getCustomerSupabaseClient()
      .then((client) => {
        if (!client || !isMounted) return;
        realtimeChannel = client
          .channel(`customer-account-orders-${customer?.id || 'guest'}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'orders' },
            () => {
              throttledFetch(true, true);
            }
          )
          .subscribe();
      })
      .catch(() => {});

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        throttledFetch(true, false);
      }
    };
    const handleStatusEvent = () => {
      throttledFetch(true, true);
    };
    window.addEventListener('focus', handleVisibility);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('sai_mess_order_status_updated', handleStatusEvent);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('sai_mess_order_status_updated', handleStatusEvent);
      if (realtimeChannel) {
        getCustomerSupabaseClient()
          .then((client) => {
            if (client) client.removeChannel(realtimeChannel);
          })
          .catch(() => {});
      }
    };
  }, [isAccountModalOpen, token, customer?.id]);

  // Merge any freshly placed order at the top so tracking opens immediately after checkout
  const displayedOrders = useMemo(() => {
    const byKey = new Map<string, Order>();
    const addOrder = (ord: Order | null | undefined) => {
      if (!ord) return;
      const key = ord.order_number || ord.id;
      if (!key) return;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, ord);
      } else {
        const existingTs = Date.parse(existing.updated_at || existing.created_at || '') || 0;
        const nextTs = Date.parse(ord.updated_at || ord.created_at || '') || 0;
        if (nextTs >= existingTs) {
          byKey.set(key, {
            ...existing,
            ...ord,
            items: ord.items && ord.items.length > 0 ? ord.items : existing.items,
          });
        }
      }
    };
    orders.forEach(addOrder);
    if (recentPlacedOrder) addOrder(recentPlacedOrder);
    return Array.from(byKey.values()).sort(
      (a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
    );
  }, [orders, recentPlacedOrder]);

  // Load existing customer reviews to recognize which orders are already reviewed
  useEffect(() => {
    if (!isAccountModalOpen || accountModalTab !== 'orders') return;
    let mounted = true;
    loadReviews(true)
      .then((list) => {
        if (!mounted) return;
        const reviewedSet = new Set<string>();
        for (const rev of list) {
          if (rev.order_number) {
            reviewedSet.add(rev.order_number.trim().replace(/^#/, '').toUpperCase());
          }
        }
        setReviewedOrderNumbers(reviewedSet);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isAccountModalOpen, accountModalTab]);

  // Automatically open food review prompt when tracking page opens right after placing an order
  useEffect(() => {
    if (!isAccountModalOpen || accountModalTab !== 'orders') return;
    if (!promptReviewForOrderNumber) return;

    const cleanPromptNum = promptReviewForOrderNumber.trim().replace(/^#/, '').toUpperCase();
    if (reviewedOrderNumbers.has(cleanPromptNum)) return;
    if (dismissedPromptOrderNum === cleanPromptNum) return;

    const target =
      displayedOrders.find(
        (o) => o.order_number?.trim().replace(/^#/, '').toUpperCase() === cleanPromptNum
      ) ||
      recentPlacedOrder ||
      displayedOrders[0] ||
      null;

    if (target) {
      setActiveReviewOrder(target);
      setReviewRating(5);
      setReviewComment('');
      setReviewSubmitError(null);
      setReviewSuccessOrderNumber(null);
    }
  }, [
    isAccountModalOpen,
    accountModalTab,
    promptReviewForOrderNumber,
    displayedOrders,
    recentPlacedOrder,
    reviewedOrderNumbers,
    dismissedPromptOrderNum,
  ]);

  const handleSubmitOrderFoodReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReviewOrder) return;
    setReviewSubmitError(null);

    if (!reviewComment.trim()) {
      setReviewSubmitError('Please write a short review about the food you ordered.');
      return;
    }

    const orderedItemLabels = (activeReviewOrder.items || []).map(
      (i) => `${i.item_name}${Number(i.quantity) > 1 ? ` × ${i.quantity}` : ''}`
    );

    setSubmittingReview(true);
    try {
      const saved = await createReview({
        order_id: activeReviewOrder.id,
        order_number: activeReviewOrder.order_number,
        ordered_items: orderedItemLabels,
        customer_name: activeReviewOrder.customer_name || customer?.full_name || 'Customer',
        rating: reviewRating,
        food_taste_rating: reviewRating,
        delivery_rating: 5,
        comment: reviewComment.trim(),
      });

      const normNum = activeReviewOrder.order_number.trim().replace(/^#/, '').toUpperCase();
      setReviewedOrderNumbers((prev) => {
        const next = new Set(prev);
        next.add(normNum);
        return next;
      });
      setReviewSuccessOrderNumber(activeReviewOrder.order_number);
      setActiveReviewOrder(null);
      setReviewComment('');
      onClearReviewPrompt?.();
      onReviewSubmitted?.(saved);
    } catch (err: any) {
      setReviewSubmitError(err?.message || 'Unable to submit review. Please try again.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleCopyCoupon = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCoupon(true);
    setTimeout(() => setCopiedCoupon(false), 2500);
  };

  const handleReorder = (order: Order) => {
    if (!order.items || order.items.length === 0) return;
    setReorderedId(order.id);
    const reorderPayload = order.items.map((i) => ({
      food_item_id: i.food_item_id,
      item_name: i.item_name,
      unit_price: i.unit_price,
      quantity: i.quantity,
      category_name: i.category_name,
    }));
    reorderItems(reorderPayload);
    closeAccountModal();
  };

  const handleSaveNewAddress = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAddressText.trim();
    if (trimmed.length < 4) {
      setAddressFeedback('Please enter a complete delivery address.');
      return;
    }
    const updated = saveCustomerAddress(
      {
        label: newAddressLabel,
        address: trimmed,
        isDefault: savedAddresses.length === 0,
      },
      addressScope
    );
    setSavedAddresses(updated);
    setNewAddressText('');
    setIsAddingAddress(false);
    setAddressFeedback('Address saved for fast checkout!');
    setTimeout(() => setAddressFeedback(null), 2500);
  };

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const phoneCheck = validatePhone10Digits(editPhoneValue);
    if (!phoneCheck.valid) {
      setPhoneSaveMessage(phoneCheck.error || 'Please enter a valid 10-digit mobile number.');
      return;
    }
    setSavingPhone(true);
    setPhoneSaveMessage(null);
    try {
      const res = await updateCustomerProfile({ phone: phoneCheck.value });
      if (res.success) {
        setIsEditingPhone(false);
        setPhoneSaveMessage('Phone number updated successfully!');
        setTimeout(() => setPhoneSaveMessage(null), 3000);
      } else {
        setPhoneSaveMessage(res.error || 'Failed to update phone number.');
      }
    } catch (err: any) {
      setPhoneSaveMessage(err.message || 'Error updating phone number.');
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSaveProfileDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameCheck = validateFirstName(editFullNameValue);
    if (!nameCheck.valid) {
      setProfileDetailsMessage(nameCheck.error || 'Full Name must be at least 2 characters.');
      return;
    }
    if (editDobValue) {
      const dobCheck = validateDateOfBirth(editDobValue);
      if (!dobCheck.valid) {
        setProfileDetailsMessage(dobCheck.error || 'Please select a valid Date of Birth.');
        return;
      }
    }
    setSavingProfileDetails(true);
    setProfileDetailsMessage(null);
    try {
      const res = await updateCustomerProfile({
        full_name: nameCheck.value,
        date_of_birth: editDobValue || undefined,
      });
      if (res.success) {
        setIsEditingProfileDetails(false);
        setProfileDetailsMessage('Profile details updated!');
        setTimeout(() => setProfileDetailsMessage(null), 3000);
      } else {
        setProfileDetailsMessage(res.error || 'Failed to update profile.');
      }
    } catch (err: any) {
      setProfileDetailsMessage(err.message || 'Error updating profile.');
    } finally {
      setSavingProfileDetails(false);
    }
  };

  const effectiveCoinKey = buildCustomerCoinKey({
    id: customer?.id,
    email: customer?.email,
    phone: customer?.phone || customer?.whatsapp_number,
  });
  const effectiveCoinsSummary = useMemo(() => {
    if (coinsSummary && coinsSummary.total_coins_earned >= 0) {
      return coinsSummary;
    }
    return buildCoinsSummaryFromOrders(effectiveCoinKey, displayedOrders);
  }, [coinsSummary, effectiveCoinKey, displayedOrders]);

  if (!isAccountModalOpen || !customer) return null;

  const bdayStatus = birthdayOffer?.birthday_status;
  const totalSpent = displayedOrders
    .filter((o) => o.order_status !== 'cancelled' && (o.payment_status === 'paid' || o.payment_method === 'cash_on_delivery'))
    .reduce((sum, o) => sum + (o.final_total || 0), 0);
  const activeOrders = displayedOrders.filter(
    (o) =>
      o.order_status === 'new' ||
      o.order_status === 'confirmed' ||
      o.order_status === 'preparing' ||
      o.order_status === 'out_for_delivery'
  );

  const coinBalance = effectiveCoinsSummary.coins_balance;
  const totalCoinsEarned = effectiveCoinsSummary.total_coins_earned;
  const coinProgressPct = Math.min(
    100,
    Math.round((Math.max(0, coinBalance) / COINS_FOR_REWARD_COUPON) * 100)
  );
  const daysToNextReward = Math.max(
    0,
    effectiveCoinsSummary.order_days_remaining ?? getOrderDaysRemaining(coinBalance)
  );
  const coinStatusMessages = getCoinMessages({
    balance: coinBalance,
    earnedToday: effectiveCoinsSummary.earned_today,
  });

  const handleCopyCoinCoupon = (code: string) => {
    try {
      navigator.clipboard.writeText(code);
    } catch {}
    setCopiedCoinCouponCode(code);
    setTimeout(() => {
      setCopiedCoinCouponCode((prev) => (prev === code ? null : prev));
    }, 2500);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 bg-stone-900/80 backdrop-blur-sm animate-fade-in overscroll-contain">
      <div className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[90vh] my-auto">
        {/* Header Profile Bar */}
        <div className="bg-gradient-to-r from-[#5B4632] via-[#3F3021] to-[#2A1F15] px-6 py-5 text-white flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-13 h-13 rounded-full bg-[#C8792C]/40 border-2 border-[#F4D9A0]/50 flex items-center justify-center shadow-md overflow-hidden text-[#F4D9A0] font-serif text-xl font-bold shrink-0">
              {customer.avatar_url ? (
                <img
                  src={customer.avatar_url}
                  alt={customer.full_name}
                  loading="lazy"
                  onError={handleImgError}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                customer.full_name.charAt(0).toUpperCase()
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif text-lg sm:text-xl font-bold tracking-wide">
                  {customer.full_name}
                </h3>
                {!isSyntheticPhoneEmail(customer.email) && customer.auth_provider === 'google' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 shadow-xs">
                    <ShieldCheck className="w-3 h-3 text-emerald-300" />
                    Verified Account
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 shadow-xs">
                    <ShieldCheck className="w-3 h-3 text-emerald-300" />
                    Verified Member
                  </span>
                )}
                {bdayStatus?.isToday && (
                  <span className="px-2 py-0.5 rounded-full bg-[#C8792C]/40 border border-[#F4D9A0]/50 text-[11px] font-bold text-[#F4D9A0] animate-pulse flex items-center gap-1">
                    🎂 Birthday Today!
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#EFE8DF]/80 mt-1">
                {!isSyntheticPhoneEmail(customer.email) && customer.email && (
                  <span className="flex items-center gap-1 font-mono">
                    <Mail className="w-3 h-3 text-[#F4D9A0]" /> {customer.email}
                  </span>
                )}
                {(customer.phone || customer.whatsapp_number) && (
                  <>
                    {!isSyntheticPhoneEmail(customer.email) && customer.email && <span>•</span>}
                    <span className="flex items-center gap-1 font-mono">
                      <Phone className="w-3 h-3 text-[#F4D9A0]" /> +91 {customer.phone || customer.whatsapp_number}
                    </span>
                  </>
                )}
                <span>•</span>
                <span className="text-[#F4D9A0] font-medium">{orders.length} order{orders.length === 1 ? '' : 's'} placed</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={closeAccountModal}
              className="text-stone-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Personalized Birthday Celebration Banner */}
        {birthdayOffer && birthdayOffer.has_birthday_offer && birthdayOffer.coupon && (
          <div className="bg-gradient-to-r from-[#C8792C] via-[#B46A21] to-[#5B4632] text-white px-6 py-4 shadow-inner shrink-0 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-2xl shrink-0">
                🎂
              </div>
              <div>
                <h4 className="font-serif font-bold text-base sm:text-lg flex items-center gap-2">
                  {birthdayOffer.greeting_title}
                </h4>
                <p className="text-xs text-amber-100 max-w-xl">
                  {birthdayOffer.greeting_message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              <div className="bg-white/10 border border-white/30 rounded-xl px-3 py-1.5 text-center">
                <span className="text-[10px] uppercase tracking-wider text-amber-200 block font-semibold">Coupon Code</span>
                <span className="font-mono font-bold tracking-wider text-sm sm:text-base text-amber-100">
                  {birthdayOffer.coupon.code}
                </span>
              </div>
              <button
                onClick={() => handleCopyCoupon(birthdayOffer.coupon!.code)}
                className="px-3.5 py-2 bg-white text-amber-900 hover:bg-amber-50 font-semibold text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5 shrink-0"
              >
                {copiedCoupon ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Modal Navigation Tabs */}
        <div className="flex border-b border-[#EFE8DF] bg-[#FAF7F2] shrink-0 px-6">
          <button
            onClick={() => openAccountModal('profile')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 mr-6 ${
              accountModalTab === 'profile'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <User className="w-4 h-4 text-[#C8792C]" />
            My Profile
          </button>

          <button
            onClick={() => openAccountModal('orders')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 mr-6 ${
              accountModalTab === 'orders'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <Package className="w-4 h-4 text-[#C8792C]" />
            Orders &amp; Tracking
            <span className="ml-1 px-1.5 py-0.2 bg-[#EFE8DF] text-[#5B4632] rounded-full text-xs font-mono">
              {displayedOrders.length}
            </span>
          </button>

          <button
            onClick={() => openAccountModal('birthday')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 ${
              accountModalTab === 'birthday'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <Gift className="w-4 h-4 text-[#C8792C]" />
            Birthday Rewards
            {birthdayOffer?.has_birthday_offer && (
              <span className="w-2 h-2 rounded-full bg-[#C8792C]"></span>
            )}
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-stone-50/50">
          {/* TAB 1: MY PROFILE (Direct Google Profile display) */}
          {accountModalTab === 'profile' && (
            <div className="space-y-5">
              {/* Profile Card */}
              <div className="bg-white rounded-2xl border border-stone-200 p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between border-b border-stone-100 pb-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-full border-2 border-amber-400/60 overflow-hidden shadow-sm shrink-0">
                      {customer.avatar_url ? (
                        <img
                          src={customer.avatar_url}
                          alt={customer.full_name}
                          loading="lazy"
                          onError={handleImgError}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-full h-full bg-amber-700 text-white flex items-center justify-center font-bold text-xl">
                          {customer.full_name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div>
                      <h4 className="font-serif text-lg font-bold text-stone-900">
                        {customer.full_name}
                      </h4>
                      <p className="text-xs text-stone-500 font-mono">
                        {!isSyntheticPhoneEmail(customer.email) && customer.email
                          ? customer.email
                          : customer.phone || customer.whatsapp_number
                          ? `+91 ${customer.phone || customer.whatsapp_number}`
                          : 'Verified Customer'}
                      </p>
                    </div>
                  </div>

                  <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-xs font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Verified Account
                  </span>
                </div>

                {/* Lifetime Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 bg-amber-50/60 rounded-xl border border-amber-200/80">
                    <span className="text-[11px] text-amber-800 font-medium block">Total Orders</span>
                    <span className="text-xl font-bold font-serif text-amber-950 mt-0.5 block">
                      {orders.length}
                    </span>
                  </div>

                  <div className="p-3.5 bg-emerald-50/60 rounded-xl border border-emerald-200/80">
                    <span className="text-[11px] text-emerald-800 font-medium block">Total Spent</span>
                    <span className="text-xl font-bold font-serif text-emerald-950 mt-0.5 block">
                      ₹{totalSpent}
                    </span>
                  </div>

                  <div className="p-3.5 bg-gradient-to-br from-amber-100/90 to-yellow-50 rounded-xl border border-amber-300/90 shadow-2xs">
                    <span className="text-[11px] text-amber-900 font-semibold flex items-center gap-1">
                      <Coins className="w-3.5 h-3.5 text-amber-600" />
                      Total Coins
                    </span>
                    <span className="text-xl font-bold font-serif text-amber-950 mt-0.5 block tabular-nums">
                      {coinBalance}
                      <span className="text-xs font-sans font-semibold text-amber-700 ml-1">
                        / {COINS_FOR_REWARD_COUPON}
                      </span>
                    </span>
                  </div>

                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-[11px] text-stone-500 font-medium block">Session Status</span>
                    <span className="text-xs font-semibold text-emerald-700 mt-1 block">
                      Signed In Permanently
                    </span>
                  </div>
                </div>

                {/* Daily Loyalty Coins & ₹100 Discount Section */}
                <div className="rounded-2xl border border-amber-300/80 bg-gradient-to-br from-[#FFFBEB] via-[#FEF3C7]/45 to-[#FAF7F2] p-4 sm:p-5 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/50 flex items-center justify-center shrink-0">
                        <Coins className="w-5 h-5 text-amber-700" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-serif text-base font-bold text-[#3D2D1F]">
                            Loyalty Coins &amp; Rs. {REWARD_COUPON_DISCOUNT} Off
                          </h4>
                          <span className="px-2 py-0.5 rounded-full bg-amber-200/70 text-amber-950 text-[10px] font-bold border border-amber-300">
                            1 coin = ₹1
                          </span>
                        </div>
                        <p className="text-xs text-[#6B5038] mt-0.5">
                          Earn <strong>+{COINS_PER_ORDER} coins</strong> on your first order each day (IST). At{' '}
                          <strong>{COINS_FOR_REWARD_COUPON} coins</strong>, use them at checkout for{' '}
                          <strong>Rs. {REWARD_COUPON_DISCOUNT} off</strong>. Extra coins stay in your balance.
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[10px] uppercase tracking-wider font-bold text-amber-800 block">
                        Available Balance
                      </span>
                      <span className="text-lg font-extrabold text-[#C8792C] font-serif tabular-nums">
                        {coinBalance} coins
                      </span>
                      <span className="text-[10px] text-amber-900/70 block tabular-nums">
                        Lifetime earned: {totalCoinsEarned}
                      </span>
                    </div>
                  </div>

                  {/* Bilingual English & Telugu Status Message */}
                  <div
                    className={`rounded-xl p-3 border text-xs space-y-1 ${
                      coinStatusMessages.tone === 'ready'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : coinStatusMessages.tone === 'today_done'
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-white/80 border-amber-200 text-[#4B3929]'
                    }`}
                  >
                    <p className="font-bold flex items-center gap-1.5">
                      <Sparkles
                        className={`w-3.5 h-3.5 shrink-0 ${
                          coinStatusMessages.tone === 'ready' ? 'text-emerald-600' : 'text-amber-600'
                        }`}
                      />
                      <span>{coinStatusMessages.en}</span>
                    </p>
                    <p className="text-[11px] font-medium opacity-90 pl-5">
                      {coinStatusMessages.te}
                    </p>
                  </div>

                  {/* Progress to 100 Coins */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#5B4632]">
                      <span className="tabular-nums">
                        {coinBalance} / {COINS_FOR_REWARD_COUPON} coins toward Rs. {REWARD_COUPON_DISCOUNT} off
                      </span>
                      <span className={coinBalance >= COINS_FOR_REWARD_COUPON ? 'text-emerald-700 font-bold' : 'text-amber-800'}>
                        {coinBalance >= COINS_FOR_REWARD_COUPON
                          ? 'Eligible for Rs. 100 off at checkout!'
                          : `${daysToNextReward} more order ${daysToNextReward === 1 ? 'day' : 'days'} to go`}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-amber-200/70 overflow-hidden border border-amber-300/60">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          coinBalance >= COINS_FOR_REWARD_COUPON
                            ? 'bg-gradient-to-r from-emerald-600 to-emerald-500'
                            : 'bg-gradient-to-r from-[#C8792C] to-amber-500'
                        }`}
                        style={{ width: `${coinProgressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Legacy Active Coin Coupons (only if issued earlier) */}
                  {effectiveCoinsSummary.active_coupons.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                        <Gift className="w-3.5 h-3.5 text-emerald-600" />
                        Saved ₹{REWARD_COUPON_DISCOUNT} Reward Coupon
                        {effectiveCoinsSummary.active_coupons.length > 1 ? 's' : ''}
                      </span>
                      <div className="grid grid-cols-1 gap-2">
                        {effectiveCoinsSummary.active_coupons.map((cpn) => (
                          <div
                            key={cpn.id}
                            className="p-3 rounded-xl bg-white border border-emerald-300 shadow-2xs flex flex-wrap items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-sm font-extrabold tracking-wider text-[#3D2D1F]">
                                  {cpn.code}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-300">
                                  ₹{cpn.discount_amount} OFF
                                </span>
                              </div>
                              <p className="text-[11px] text-stone-600 mt-0.5">
                                Apply this coupon at checkout for ₹{cpn.discount_amount} discount.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyCoinCoupon(cpn.code)}
                              className="px-3.5 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold rounded-lg shadow-xs transition flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              {copiedCoinCouponCode === cpn.code ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Copied!</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy Code</span>
                                </>
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Coin History */}
                  <div className="pt-2 border-t border-amber-200/80 space-y-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900/80 block">
                      Coin History
                    </span>
                    {effectiveCoinsSummary.history.length > 0 ? (
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {effectiveCoinsSummary.history.slice(0, 20).map((tx) => {
                          const isEarned = tx.tx_type === 'earned' || tx.tx_type === 'order_earned';
                          const isReversal = tx.tx_type === 'cancelled_reversal';
                          const badgeLabel = isEarned
                            ? 'Earned'
                            : isReversal
                            ? 'Cancelled Reversal'
                            : 'Redeemed';
                          const badgeClass = isEarned
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : isReversal
                            ? 'bg-red-100 text-red-800 border-red-200'
                            : 'bg-amber-100 text-amber-900 border-amber-300';
                          const displayDate =
                            tx.earned_date_ist ||
                            (tx.created_at ? new Date(tx.created_at).toLocaleDateString('en-IN') : '');

                          return (
                            <div
                              key={tx.id}
                              className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white/85 rounded-lg px-2.5 py-2 border border-amber-200/70"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide border ${badgeClass}`}
                                  >
                                    {badgeLabel}
                                  </span>
                                  {tx.order_number && (
                                    <span className="font-mono text-[10px] font-semibold text-[#5B4632]">
                                      #{tx.order_number}
                                    </span>
                                  )}
                                  {displayDate && (
                                    <span className="text-[10px] text-stone-500">
                                      {displayDate}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[#4B3929] truncate">{tx.description}</p>
                              </div>
                              <span
                                className={`font-mono font-bold shrink-0 tabular-nums ${
                                  tx.coins_delta >= 0
                                    ? 'text-emerald-700'
                                    : isReversal
                                    ? 'text-red-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {tx.coins_delta >= 0 ? `+${tx.coins_delta}` : tx.coins_delta} coins
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#6B5038]/80 italic bg-white/60 rounded-lg px-3 py-2 border border-amber-200/50">
                        No coin transactions yet. Place your first order today to earn +10 coins!
                      </p>
                    )}
                  </div>
                </div>

                {/* Live Active Order Tracking inside My Profile */}
                {activeOrders.length > 0 && (
                  <div className="space-y-3 pt-1">
                    {activeOrders.slice(0, 2).map((actOrder) => (
                      <div
                        key={actOrder.id}
                        className="p-4 rounded-xl bg-stone-900 text-stone-100 border border-amber-500/40 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="relative flex h-2.5 w-2.5 shrink-0">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
                            </span>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                              Live Order Tracking
                            </span>
                            <span className="font-mono text-xs font-bold text-white">
                              #{actOrder.order_number}
                            </span>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                              actOrder.order_status === 'out_for_delivery'
                                ? 'bg-blue-600 text-white'
                                : 'bg-amber-500 text-stone-950'
                            }`}
                          >
                            {actOrder.order_status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <div className="grid grid-cols-5 gap-1.5">
                          {(['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'] as const).map(
                            (stepKey, idx) => {
                              const stepNames = ['Placed', 'Confirmed', 'Preparing', 'Out for Delivery', 'Delivered'];
                              const currentIdx = ['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'].indexOf(
                                actOrder.order_status
                              );
                              const done = currentIdx > idx;
                              const active = currentIdx === idx;
                              return (
                                <div key={stepKey} className="flex flex-col items-center gap-1 min-w-0">
                                  <div
                                    className={`h-1.5 w-full rounded-full transition-all ${
                                      done
                                        ? 'bg-emerald-400'
                                        : active
                                        ? actOrder.order_status === 'out_for_delivery'
                                          ? 'bg-blue-400 animate-pulse'
                                          : 'bg-amber-400 animate-pulse'
                                        : 'bg-stone-700'
                                    }`}
                                  />
                                  <span
                                    className={`text-[9px] text-center truncate w-full ${
                                      active
                                        ? 'font-bold text-amber-300'
                                        : done
                                        ? 'font-semibold text-emerald-300'
                                        : 'text-stone-400'
                                    }`}
                                  >
                                    {stepNames[idx]}
                                  </span>
                                </div>
                              );
                            }
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-stone-300 pt-0.5">
                          <span>₹{actOrder.final_total} &bull; {actOrder.items?.length || 0} item(s)</span>
                          <button
                            type="button"
                            onClick={() => openAccountModal('orders')}
                            className="text-amber-400 hover:text-amber-300 font-bold cursor-pointer"
                          >
                            View Full Tracking →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Details Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-stone-400 font-medium">Full Name</span>
                      {!isEditingProfileDetails && (
                        <button
                          type="button"
                          onClick={() => setIsEditingProfileDetails(true)}
                          className="text-xs text-amber-700 hover:text-amber-900 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span>Edit Profile</span>
                        </button>
                      )}
                    </div>
                    {isEditingProfileDetails ? (
                      <form onSubmit={handleSaveProfileDetails} className="mt-1.5 space-y-2">
                        <input
                          type="text"
                          required
                          value={editFullNameValue}
                          onChange={(e) => setEditFullNameValue(e.target.value)}
                          placeholder="Full Name"
                          className="w-full px-3 py-1.5 border border-stone-300 rounded-lg text-xs text-stone-900 focus:outline-none focus:border-amber-600"
                        />
                        <div className="flex items-center gap-2">
                          <input
                            type="date"
                            max={new Date().toISOString().split('T')[0]}
                            value={editDobValue}
                            onChange={(e) => setEditDobValue(e.target.value)}
                            className="flex-1 px-3 py-1.5 border border-stone-300 rounded-lg text-xs text-stone-900 focus:outline-none focus:border-amber-600"
                          />
                          <button
                            type="submit"
                            disabled={savingProfileDetails}
                            className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-semibold text-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Save className="w-3 h-3" />
                            <span>{savingProfileDetails ? 'Saving...' : 'Save'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingProfileDetails(false);
                              setEditFullNameValue(customer.full_name || '');
                              setEditDobValue(customer.date_of_birth || '');
                            }}
                            className="px-2 py-1.5 text-stone-500 hover:text-stone-800 text-xs font-medium cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        {profileDetailsMessage && (
                          <p className={`text-[11px] ${profileDetailsMessage.includes('updated') ? 'text-emerald-600' : 'text-red-600'}`}>
                            {profileDetailsMessage}
                          </p>
                        )}
                      </form>
                    ) : (
                      <>
                        <span className="font-semibold text-stone-800 text-sm">{customer.full_name}</span>
                        {profileDetailsMessage && (
                          <p className="text-[11px] text-emerald-600 mt-1">{profileDetailsMessage}</p>
                        )}
                      </>
                    )}
                  </div>

                  {!isSyntheticPhoneEmail(customer.email) && customer.email && (
                    <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                      <span className="text-stone-400 block mb-1 font-medium">Email Address</span>
                      <span className="font-semibold text-stone-800 text-sm font-mono break-all">{customer.email}</span>
                    </div>
                  )}

                  {/* Date of Birth Field */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-amber-600" /> Date of Birth
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {customer.date_of_birth
                        ? /^(\d{4})-(\d{2})-(\d{2})$/.test(customer.date_of_birth)
                          ? customer.date_of_birth.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')
                          : customer.date_of_birth
                        : 'Not set yet'}
                    </span>
                    <span className="text-[10px] text-amber-700 block mt-0.5">
                      🎂 Eligible for exclusive Birthday Club offers
                    </span>
                  </div>

                  {/* Customer ID Field */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-amber-600" /> Customer ID
                    </span>
                    <span className="font-semibold text-stone-800 text-xs font-mono break-all select-all">
                      {customer.auth_user_id || customer.id}
                    </span>
                  </div>

                  {/* Registration Date & Time */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-600" /> Registration Date &amp; Time
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {(customer.registration_date || customer.created_at)
                        ? new Date(customer.registration_date || customer.created_at).toLocaleDateString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })
                        : '—'}
                    </span>
                    {(customer.registration_date || customer.created_at) && (
                      <span className="text-[11px] text-stone-600 font-mono block mt-0.5">
                        Time:{' '}
                        {new Date(customer.registration_date || customer.created_at).toLocaleTimeString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        }).toUpperCase()}
                      </span>
                    )}
                  </div>

                  {/* Profile Creation & Last Login */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Clock className="w-3 h-3 text-emerald-600" /> Last Login Date &amp; Time
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {(customer.last_login || customer.last_login_at)
                        ? new Date((customer.last_login || customer.last_login_at)!).toLocaleString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : 'Active now'}
                    </span>
                    {customer.created_at && (
                      <span className="text-[10px] text-stone-500 block mt-0.5">
                        Profile created:{' '}
                        {new Date(customer.created_at).toLocaleDateString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    )}
                  </div>

                  {/* Delivery Phone Number with Edit */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 sm:col-span-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-stone-400 font-medium">Mobile Number</span>
                      {!isEditingPhone && (
                        <button
                          type="button"
                          onClick={() => setIsEditingPhone(true)}
                          className="text-xs text-amber-700 hover:text-amber-900 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" />
                          {(customer.whatsapp_number || customer.phone) ? 'Edit' : 'Add Phone for Delivery'}
                        </button>
                      )}
                    </div>

                    {isEditingPhone ? (
                      <form onSubmit={handleSavePhone} className="mt-2 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-2 bg-stone-200 text-stone-700 rounded-lg font-mono text-xs font-bold">
                            +91
                          </span>
                          <input
                            type="tel"
                            maxLength={10}
                            placeholder="Enter 10-digit mobile number"
                            value={editPhoneValue}
                            onChange={(e) => setEditPhoneValue(e.target.value.replace(/\D/g, ''))}
                            className="flex-1 px-3 py-2 border border-stone-300 rounded-lg text-xs font-mono focus:outline-none focus:border-amber-600"
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={savingPhone}
                            className="px-3.5 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-semibold text-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {savingPhone ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingPhone(false);
                              setEditPhoneValue(customer.whatsapp_number || customer.phone || '');
                            }}
                            className="px-2.5 py-2 text-stone-500 hover:text-stone-800 text-xs font-medium cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        {phoneSaveMessage && (
                          <p className={`text-xs ${phoneSaveMessage.includes('success') ? 'text-emerald-600' : 'text-red-600'}`}>
                            {phoneSaveMessage}
                          </p>
                        )}
                      </form>
                    ) : (
                      <div className="flex items-center justify-between mt-0.5">
                        <span className="font-semibold text-stone-800 text-sm font-mono">
                          {(customer.whatsapp_number || customer.phone) ? `+91 ${customer.whatsapp_number || customer.phone}` : (
                            <span className="text-stone-400 italic font-sans font-normal">Not added yet (added at checkout)</span>
                          )}
                        </span>
                        {(customer.whatsapp_number || customer.phone) && (
                          <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-medium">
                            Saved permanently
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Saved Customer Delivery Addresses */}
              <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="font-serif text-base font-bold text-stone-900 flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-amber-700" />
                      <span>Saved Delivery Addresses</span>
                    </h4>
                    <p className="text-[11px] text-stone-500">
                      Select any saved address in 1 tap during checkout.
                    </p>
                  </div>
                  {!isAddingAddress && (
                    <button
                      type="button"
                      onClick={() => setIsAddingAddress(true)}
                      className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Address</span>
                    </button>
                  )}
                </div>

                {addressFeedback && (
                  <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                    {addressFeedback}
                  </p>
                )}

                {isAddingAddress && (
                  <form onSubmit={handleSaveNewAddress} className="p-3 bg-stone-50 rounded-xl border border-stone-200 space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      {(['Home', 'Work', 'Other'] as const).map((lbl) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => setNewAddressLabel(lbl)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                            newAddressLabel === lbl
                              ? 'bg-[#5B4632] text-[#F4D9A0]'
                              : 'bg-white border border-stone-300 text-stone-700'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      required
                      value={newAddressText}
                      onChange={(e) => setNewAddressText(e.target.value)}
                      placeholder="Door/Flat No., Street, Village/Colony, Landmark, PIN..."
                      className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-stone-900 focus:outline-none focus:border-amber-600"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsAddingAddress(false)}
                        className="px-3 py-1.5 text-xs text-stone-600 hover:text-stone-900 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold rounded-lg cursor-pointer"
                      >
                        Save Address
                      </button>
                    </div>
                  </form>
                )}

                {savedAddresses.length === 0 ? (
                  <p className="text-xs text-stone-500 py-2">
                    No saved addresses yet. Add one above or place an order to save it automatically.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {savedAddresses.map((addr) => {
                      const LabelIcon =
                        addr.label === 'Work'
                          ? Briefcase
                          : addr.label === 'Other'
                          ? Bookmark
                          : Home;
                      return (
                        <div
                          key={addr.id}
                          className="p-3 bg-stone-50 rounded-xl border border-stone-200 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-stone-800">
                                <LabelIcon className="w-3.5 h-3.5 text-amber-700" />
                                {addr.label}
                              </span>
                              {addr.isDefault && (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  Default
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-stone-600 break-words">{addr.address}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!addr.isDefault && (
                              <button
                                type="button"
                                onClick={() => setSavedAddresses(setDefaultSavedAddress(addr.id, addressScope))}
                                className="px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md cursor-pointer"
                              >
                                Set Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSavedAddresses(deleteSavedAddress(addr.id, addressScope))}
                              aria-label="Delete saved address"
                              className="p-1.5 text-stone-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  onClick={() => openAccountModal('orders')}
                  className="p-4 bg-white rounded-xl border border-stone-200 hover:border-amber-400 hover:shadow-sm transition text-left flex items-center gap-3 group"
                >
                  <div className="w-10 h-10 rounded-xl bg-amber-50 group-hover:bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <Package className="w-5 h-5" />
                  </div>
                  <div>
                    <h5 className="font-semibold text-stone-800 text-xs group-hover:text-amber-800">
                      View Order History ({orders.length})
                    </h5>
                    <p className="text-[11px] text-stone-500">
                      Track and reorder your past meals
                    </p>
                  </div>
                </button>

                <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center justify-between">
                  <div>
                    <p className="font-bold">Need assistance with an order?</p>
                    <p className="text-stone-600">Call restaurant counter: 08728-222338</p>
                  </div>
                  <a
                    href="tel:08728222338"
                    className="px-3.5 py-1.5 bg-amber-700 text-white rounded-lg font-semibold hover:bg-amber-800 transition shrink-0"
                  >
                    Call Mess
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PREVIOUS ORDERS & LIVE TRACKING */}
          {accountModalTab === 'orders' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-serif text-lg font-bold text-stone-800">
                    Your Orders &amp; Live Tracking
                  </h4>
                  <p className="text-xs text-stone-500">
                    {!isSyntheticPhoneEmail(customer.email) && customer.email
                      ? `Orders saved to your account (${customer.email}).`
                      : `Orders saved to your mobile number (+91 ${customer.phone || customer.whatsapp_number || ''}).`}
                  </p>
                </div>
                <button
                  onClick={() => fetchCustomerOrders(false)}
                  disabled={loadingOrders}
                  className="text-xs text-amber-700 hover:text-amber-900 font-medium flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {/* Review Submitted Confirmation Banner */}
              {reviewSuccessOrderNumber && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-bold text-emerald-900">
                        Thank you! Your review for Order #{reviewSuccessOrderNumber} is live.
                      </p>
                      <p className="text-[11px] text-emerald-700">
                        All customers can now read your food review in the Reviews section.
                      </p>
                    </div>
                  </div>
                  {onViewAllReviews && (
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountModal();
                        onViewAllReviews();
                      }}
                      className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl transition cursor-pointer shrink-0"
                    >
                      See in Reviews
                    </button>
                  )}
                </div>
              )}

              {/* Post-Order Food Review Composer (opens on tracking page or when clicking Write Review) */}
              {activeReviewOrder && (
                <form
                  onSubmit={handleSubmitOrderFoodReview}
                  className="bg-gradient-to-br from-amber-50 via-white to-orange-50/60 rounded-2xl border-2 border-[#C8792C]/60 p-5 shadow-sm space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#C8792C] block">
                        Ask for Review · Order #{activeReviewOrder.order_number}
                      </span>
                      <h5 className="font-serif text-base font-bold text-stone-900 mt-0.5">
                        Write a Review Based on the Food You Ordered
                      </h5>
                      <p className="text-[11px] text-stone-600 mt-0.5">
                        Tell other customers how your ordered dishes tasted! Your review will appear in the Reviews section.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedPromptOrderNum(
                          activeReviewOrder.order_number.trim().replace(/^#/, '').toUpperCase()
                        );
                        setActiveReviewOrder(null);
                        onClearReviewPrompt?.();
                      }}
                      className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer shrink-0"
                      aria-label="Close review prompt"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Dishes Ordered Pills */}
                  {activeReviewOrder.items && activeReviewOrder.items.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activeReviewOrder.items.map((it, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#E5D7C6] text-[11px] font-semibold text-[#5B4632]"
                        >
                          <Utensils className="w-3 h-3 text-[#C8792C]" />
                          <span>
                            {it.item_name}
                            {Number(it.quantity) > 1 ? ` × ${it.quantity}` : ''}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {reviewSubmitError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                      <span>{reviewSubmitError}</span>
                    </div>
                  )}

                  {/* Star Rating */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5 rounded-xl border border-stone-200">
                    <span className="text-xs font-semibold text-stone-800">
                      Rate Your Ordered Food:
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setReviewRating(star)}
                          className="p-1 hover:scale-110 transition-transform cursor-pointer"
                          aria-label={`Rate ${star} stars`}
                        >
                          <Star
                            className={`w-6 h-6 ${
                              star <= reviewRating
                                ? 'text-amber-500 fill-amber-500'
                                : 'text-stone-300'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Food-based comment */}
                  <div>
                    <textarea
                      required
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder={
                        activeReviewOrder.items?.length
                          ? `How was your ${activeReviewOrder.items
                              .slice(0, 2)
                              .map((i) => i.item_name)
                              .join(' & ')}? Share taste, spice, and portion feedback...`
                          : 'Share how your ordered food tasted...'
                      }
                      className="w-full px-3 py-2.5 bg-white border border-stone-300 rounded-xl text-xs text-stone-900 focus:outline-hidden focus:border-[#C8792C]"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedPromptOrderNum(
                          activeReviewOrder.order_number.trim().replace(/^#/, '').toUpperCase()
                        );
                        setActiveReviewOrder(null);
                        onClearReviewPrompt?.();
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-stone-600 hover:text-stone-900 rounded-xl hover:bg-stone-100 cursor-pointer"
                    >
                      Later
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {submittingReview ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Saving Review...</span>
                        </>
                      ) : (
                        <>
                          <Star className="w-3.5 h-3.5 fill-white" />
                          <span>Post Review</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}

              {/* Subtle Ask Banner when tracking opens and latest order isn't reviewed yet & composer isn't expanded */}
              {!activeReviewOrder &&
                displayedOrders.length > 0 &&
                displayedOrders[0].order_status !== 'cancelled' &&
                !reviewedOrderNumbers.has(
                  displayedOrders[0].order_number.trim().replace(/^#/, '').toUpperCase()
                ) && (
                  <div className="p-4 bg-amber-50/90 border border-amber-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">
                        Share Food Feedback · Order #{displayedOrders[0].order_number}
                      </span>
                      <p className="text-xs font-semibold text-stone-900">
                        How was your{' '}
                        {displayedOrders[0].items?.length
                          ? displayedOrders[0].items
                              .slice(0, 2)
                              .map((i) => i.item_name)
                              .join(', ')
                          : 'ordered food'}
                        ?
                      </p>
                      <p className="text-[11px] text-stone-600">
                        Write a quick review so all customers can see your experience.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveReviewOrder(displayedOrders[0]);
                        setReviewRating(5);
                        setReviewComment('');
                        setReviewSubmitError(null);
                      }}
                      className="px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Write a Review</span>
                    </button>
                  </div>
                )}

              {loadingOrders && displayedOrders.length === 0 ? (
                <div className="py-12 text-center text-stone-400 text-sm">
                  <div className="w-8 h-8 border-2 border-amber-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  Loading your orders...
                </div>
              ) : orderError && displayedOrders.length === 0 ? (
                <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <span>{orderError}</span>
                </div>
              ) : displayedOrders.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-stone-200 shadow-sm">
                  <ShoppingBag className="w-12 h-12 text-stone-300 mx-auto mb-3" />
                  <h5 className="font-serif font-bold text-stone-700 text-base">No Orders Placed Yet</h5>
                  <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                    Taste authentic military mess curries, biryanis, and hearty meals made fresh daily. Your placed orders will automatically be saved here.
                  </p>
                  <button
                    onClick={closeAccountModal}
                    className="mt-4 px-5 py-2.5 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-xl shadow-md transition"
                  >
                    Browse Our Menu &amp; Order
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {displayedOrders.map((order) => {
                    const isActiveOrder =
                      order.order_status === 'new' ||
                      order.order_status === 'confirmed' ||
                      order.order_status === 'preparing' ||
                      order.order_status === 'out_for_delivery';
                    const isDelivered = order.order_status === 'delivered';
                    const isCancelled = order.order_status === 'cancelled';
                    const isPaid = order.payment_status === 'paid';
                    const isOrderReviewed = reviewedOrderNumbers.has(
                      order.order_number.trim().replace(/^#/, '').toUpperCase()
                    );

                    return (
                      <div
                        key={order.id}
                        className="bg-white rounded-2xl border border-stone-200 shadow-sm p-4 sm:p-5 hover:border-amber-300 transition-all"
                      >
                        {/* Order Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="font-mono font-bold text-sm text-stone-900">
                              #{order.order_number}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider ${
                                isDelivered
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : isCancelled
                                  ? 'bg-red-100 text-red-700 border border-red-200'
                                  : order.order_status === 'out_for_delivery'
                                  ? 'bg-blue-600 text-white border border-blue-700'
                                  : isActiveOrder
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {order.order_status.replace(/_/g, ' ')}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                isPaid ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {order.payment_method === 'razorpay_online' ? 'Online (Paid)' : 'Cash on Delivery'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-stone-500">
                            <Clock className="w-3.5 h-3.5 text-stone-400" />
                            <span>
                              {new Date(order.created_at).toLocaleDateString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>

                        {/* Live Delivery Step Bar for Active / Recently Completed Orders */}
                        {!isCancelled && (
                          <div className="grid grid-cols-5 gap-1 pt-2.5">
                            {(['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'] as const).map(
                              (stepKey, idx) => {
                                const stepNames = ['Placed', 'Confirmed', 'Preparing', 'Out for Delivery', 'Delivered'];
                                const currentIdx = ['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'].indexOf(
                                  order.order_status
                                );
                                const done = currentIdx > idx || isDelivered;
                                const active = currentIdx === idx && !isDelivered;
                                return (
                                  <div key={stepKey} className="flex flex-col items-center gap-1 min-w-0">
                                    <div
                                      className={`h-1.5 w-full rounded-full transition-all ${
                                        done
                                          ? 'bg-emerald-500'
                                          : active
                                          ? order.order_status === 'out_for_delivery'
                                            ? 'bg-blue-600 animate-pulse'
                                            : 'bg-amber-500 animate-pulse'
                                          : 'bg-stone-200'
                                      }`}
                                    />
                                    <span
                                      className={`text-[9px] text-center truncate w-full ${
                                        active
                                          ? 'font-bold text-stone-900'
                                          : done
                                          ? 'font-semibold text-emerald-700'
                                          : 'text-stone-400'
                                      }`}
                                    >
                                      {stepNames[idx]}
                                    </span>
                                  </div>
                                );
                              }
                            )}
                          </div>
                        )}

                        {/* Customer Identity Linked to Order */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600 pt-2.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-stone-800">
                            <User className="w-3 h-3 text-amber-700" />
                            {order.customer_name || customer.full_name}
                          </span>
                          {((order.customer_email && !isSyntheticPhoneEmail(order.customer_email)) ||
                            (!isSyntheticPhoneEmail(customer.email) && customer.email)) && (
                            <span className="inline-flex items-center gap-1 font-mono text-stone-500">
                              <Mail className="w-3 h-3 text-amber-700" />
                              {order.customer_email && !isSyntheticPhoneEmail(order.customer_email)
                                ? order.customer_email
                                : customer.email}
                            </span>
                          )}
                        </div>

                        {/* Items summary */}
                        <div className="py-3 space-y-1.5">
                          {order.items?.map((item, idx) => (
                            <div key={idx} className="flex items-center justify-between text-xs text-stone-700">
                              <span className="flex items-center gap-2">
                                <span className="font-semibold text-amber-900">{item.quantity}x</span>
                                <span>{item.item_name}</span>
                              </span>
                              <span className="font-mono text-stone-600">
                                ₹{item.unit_price * item.quantity}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Order Address, Write Review & Reorder */}
                        <div className="border-t border-stone-100 pt-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs text-stone-500 max-w-sm">
                            <span className="flex items-center gap-1 text-[11px] text-stone-400 mb-0.5">
                              <MapPin className="w-3 h-3" /> Delivery to:
                            </span>
                            <p className="truncate text-stone-700 font-medium">{order.delivery_address}</p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <div className="text-right mr-1 text-[11px] text-stone-500 space-y-0.5 tabular-nums">
                              <div>
                                Subtotal: <span className="font-semibold text-stone-700">₹{order.subtotal}</span>
                                {' · '}
                                Delivery charge:{' '}
                                <span className="font-semibold text-stone-700">
                                  ₹{Number((order as any).delivery_charge ?? order.delivery_fee ?? 0)}
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] text-stone-400 uppercase mr-1">Grand total</span>
                                <span className="font-serif font-bold text-base text-stone-900">
                                  ₹{Number((order as any).total_amount ?? order.final_total ?? 0)}
                                </span>
                              </div>
                            </div>

                            {!isCancelled && (
                              isOrderReviewed ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (onViewAllReviews) {
                                      closeAccountModal();
                                      onViewAllReviews();
                                    }
                                  }}
                                  className="px-3 py-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer hover:bg-emerald-100 transition"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Reviewed</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveReviewOrder(order);
                                    setReviewRating(5);
                                    setReviewComment('');
                                    setReviewSubmitError(null);
                                  }}
                                  className="px-3.5 py-1.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                                >
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                  <span>Write Review</span>
                                </button>
                              )
                            )}

                            <button
                              onClick={() => handleReorder(order)}
                              className="px-3.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                              Reorder
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {hasMoreOrders && (
                    <div className="pt-2 text-center">
                      <button
                        type="button"
                        disabled={loadingMoreOrders}
                        onClick={() => fetchCustomerOrders(false, ordersOffset)}
                        className="px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-semibold text-amber-900 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {loadingMoreOrders ? 'Loading older orders...' : 'Load Older Orders'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: BIRTHDAY REWARDS */}
          {accountModalTab === 'birthday' && (
            <div className="space-y-5">
              <div className="bg-gradient-to-br from-amber-50 via-orange-50 to-amber-100/60 rounded-2xl border border-amber-200/80 p-6">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-12 h-12 rounded-full bg-amber-500 text-white flex items-center justify-center text-2xl shadow-md">
                    🎂
                  </div>
                  <div>
                    <h4 className="font-serif text-lg font-bold text-amber-950">
                      Sri Sathya Sai Mess Birthday Club
                    </h4>
                    <p className="text-xs text-amber-800">
                      Celebrate your special day with authentic Telangana & Military Mess delicacies.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-stone-700 leading-relaxed">
                  Every year around your birthday, Sri Sathya Sai Mess treats you with celebratory discounts and chef specials! Our system automatically prepares your unique coupon code 3 days in advance and on your birthday.
                </p>

                {birthdayOffer?.coupon && (
                  <div className="mt-4 bg-white/90 rounded-xl p-4 border border-amber-200 shadow-sm space-y-3">
                    <div className="flex items-center justify-between text-xs border-b border-amber-100 pb-2">
                      <span className="text-stone-500 font-medium">Coupon Status:</span>
                      <span className="font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full uppercase tracking-wider text-[10px]">
                        {birthdayOffer.coupon.status}
                      </span>
                    </div>

                    <div className="pt-1">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-semibold text-stone-700">Active Coupon Code:</span>
                        <span className="text-[10px] text-stone-500 font-medium">
                          Min Order: ₹{birthdayOffer.coupon.min_order_value}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 font-mono font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 text-center text-sm tracking-wider">
                          {birthdayOffer.coupon.code}
                        </div>
                        <button
                          onClick={() => handleCopyCoupon(birthdayOffer.coupon!.code)}
                          className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
                        >
                          {copiedCoupon ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedCoupon ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Owner promise */}
              <div className="bg-white rounded-2xl border border-stone-200 p-5 text-xs text-stone-600 space-y-2">
                <h5 className="font-serif font-bold text-stone-800 text-sm flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  Our Traditional Quality Promise
                </h5>
                <p>
                  At Sri Sathya Sai Mess, we consider every patron part of our extended family. Our kitchen prepares every dish using pure cold-pressed groundnut oil, stone-ground spices, and traditional recipes without artificial colors or preservatives.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
