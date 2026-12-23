import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomerAuthProvider, useCustomerAuth } from './context/CustomerAuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { RestaurantStatusProvider, useRestaurantStatus } from './context/RestaurantStatusContext';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { MenuSection } from './components/MenuSection';
import { CartDrawer } from './components/CartDrawer';
import { CheckoutModal } from './components/CheckoutModal';
import { OrderSuccessModal } from './components/OrderSuccessModal';
import { SingleAdminAuthPage } from './components/SingleAdminAuthPage';
import { AdminResetPasswordPage } from './components/AdminResetPasswordPage';
import { AdminDashboard } from './components/AdminDashboard';
import { CustomerReviewsSection } from './components/CustomerReviewsSection';
import { CustomerReviewModal } from './components/CustomerReviewModal';
import { OrderTrackerModal } from './components/OrderTrackerModal';
import { ItemSearchModal } from './components/ItemSearchModal';
import { CustomerAuthModal } from './components/CustomerAuthModal';
import { CustomerDobModal } from './components/CustomerDobModal';
import { CustomerAccountModal } from './components/CustomerAccountModal';
import { MandatoryLocationModal } from './components/MandatoryLocationModal';
import { LocationGate } from './components/LocationGate';
import { LocationPermissionModal } from './components/LocationPermissionModal';
import { LocationProvider, useLocation } from './context/LocationContext';
import { FloatingBottomCartBar } from './components/FloatingBottomCartBar';
import { FlyToCartOverlay } from './components/FlyToCartOverlay';
import { Footer } from './components/Footer';
import { FoodCategory, FoodItem, Order } from './types/restaurant';
import {
  loadFoodCategories,
  loadFoodItems,
  fetchLiveOrderByNumberOrId,
  fetchLatestActiveOrderForCustomer,
} from './services/supabaseService';
import { X, AlertCircle, CheckCircle2 } from 'lucide-react';
import { initHumanSmoothScroll } from './utils/smoothScroll';
import {
  LastOrderSummary,
  loadLastOrderSummary,
  saveLastOrderSummary,
} from './utils/customerShortcuts';

function MainApp() {
  const { isAuthenticated, isPasswordRecoveryMode, clearPasswordRecoveryMode } = useAuth();
  const {
    isCartOpen,
    setIsCartOpen,
    isLocationModalOpen,
    setIsLocationModalOpen,
    syncCartWithMenu,
    reorderItems,
  } = useCart();
  const { isClosedToday, statusData } = useRestaurantStatus();
  const { canOrder, notifyOrderBlocked } = useLocation();
  const {
    customer,
    openAuthModal,
    birthdayOffer,
    isBirthdayBannerDismissed,
    dismissBirthdayBanner,
    openAccountModal,
    welcomeBackMessage,
    dismissWelcomeBack,
  } = useCustomerAuth();

  // Menu State
  const [categories, setCategories] = useState<FoodCategory[]>([]);
  const [foodItems, setFoodItems] = useState<FoodItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [menuSearchQuery, setMenuSearchQuery] = useState<string>('');
  const [menuVegFilter, setMenuVegFilter] = useState<'all' | 'veg' | 'non-veg'>('all');
  const [isLoadingMenu, setIsLoadingMenu] = useState(true);

  // Modals & Drawers
  const [isItemSearchOpen, setIsItemSearchOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [successOrder, setSuccessOrder] = useState<Order | null>(null);
  const [activeTrackedOrder, setActiveTrackedOrder] = useState<Order | null>(() => {
    try {
      const saved = localStorage.getItem('sai_mess_active_tracked_order');
      if (!saved) return null;
      const parsed: Order = JSON.parse(saved);
      if (parsed && parsed.order_number) {
        const isTerminal =
          parsed.order_status === 'delivered' || parsed.order_status === 'cancelled';
        const updatedAtMs = Date.parse(parsed.updated_at || parsed.created_at || '');
        const isRecent =
          !Number.isFinite(updatedAtMs) || Date.now() - updatedAtMs < 6 * 60 * 60 * 1000;
        if (!isTerminal || isRecent) {
          return parsed;
        }
      }
    } catch {}
    return null;
  });
  const [currentPathname, setCurrentPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [adminLoginNotice, setAdminLoginNotice] = useState<string>('');
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);
  const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);

  // Review & Feedback State
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [reviewOrderNumber, setReviewOrderNumber] = useState('');
  const [reviewCustomerName, setReviewCustomerName] = useState('');
  const [reviewOrderedItems, setReviewOrderedItems] = useState<string[]>([]);
  const [reviewsRefreshKey, setReviewsRefreshKey] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const [recentPlacedOrder, setRecentPlacedOrder] = useState<Order | null>(null);
  const [trackingReviewPromptOrder, setTrackingReviewPromptOrder] = useState<string | null>(null);
  const [isGuestTrackerOpen, setIsGuestTrackerOpen] = useState(false);
  const [guestTrackerOrderId, setGuestTrackerOrderId] = useState<string | undefined>(undefined);
  const [isMapsQuotaExceeded, setIsMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const cleanupSmoothScroll = initHumanSmoothScroll();
    const handleQuotaExceeded = () => setIsMapsQuotaExceeded(true);
    const handlePopState = () => {
      setCurrentPathname(window.location.pathname || '/');
    };
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    window.addEventListener('popstate', handlePopState);
    return () => {
      cleanupSmoothScroll();
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const customerShortcutScope = customer?.id || customer?.phone || customer?.whatsapp_number || 'guest';
  const [lastOrderShortcut, setLastOrderShortcut] = useState<LastOrderSummary | null>(() =>
    loadLastOrderSummary(customerShortcutScope)
  );

  useEffect(() => {
    setLastOrderShortcut(loadLastOrderSummary(customerShortcutScope));
  }, [customerShortcutScope]);

  const handleRepeatLastOrder = React.useCallback(
    (summary: LastOrderSummary) => {
      if (!summary?.items?.length || isClosedToday) return;
      if (!canOrder) {
        notifyOrderBlocked(true);
        return;
      }
      const mapped = summary.items.map((it) => {
        const liveMatch = foodItems.find(
          (f) =>
            f.id === it.food_item_id ||
            f.name.trim().toLowerCase() === it.item_name.trim().toLowerCase()
        );
        return {
          food_item_id: liveMatch?.id || it.food_item_id,
          item_name: liveMatch?.name || it.item_name,
          unit_price: liveMatch ? liveMatch.price : it.unit_price,
          quantity: it.quantity,
          image_url: liveMatch?.image_url,
          category_name: liveMatch?.category_name || it.category_name,
          is_veg: liveMatch?.is_veg,
          is_available: liveMatch ? liveMatch.is_available !== false : true,
        };
      });
      const availableItems = mapped.filter((m) => m.is_available !== false);
      reorderItems(availableItems.length > 0 ? availableItems : mapped);
    },
    [canOrder, foodItems, isClosedToday, notifyOrderBlocked, reorderItems]
  );

  const handleGuardedOpenCart = React.useCallback(() => {
    if (!canOrder) {
      notifyOrderBlocked(true);
      return;
    }
    setIsCartOpen(true);
  }, [canOrder, notifyOrderBlocked, setIsCartOpen]);

  const handleGuardedProceedToCheckout = React.useCallback(() => {
    if (!canOrder) {
      notifyOrderBlocked(true);
      return;
    }
    setIsCheckoutOpen(true);
  }, [canOrder, notifyOrderBlocked]);

  const syncActiveTrackedOrder = React.useCallback((order: Order | null) => {
    if (order && order.order_number) {
      setActiveTrackedOrder(order);
      setSuccessOrder((prev) =>
        prev && (prev.id === order.id || prev.order_number === order.order_number) ? order : prev
      );
      try {
        localStorage.setItem('sai_mess_active_tracked_order', JSON.stringify(order));
      } catch {}
      const savedSummary = saveLastOrderSummary(order, customerShortcutScope);
      if (savedSummary) {
        setLastOrderShortcut(savedSummary);
      }
    } else {
      setActiveTrackedOrder(null);
      try {
        localStorage.removeItem('sai_mess_active_tracked_order');
      } catch {}
    }
  }, [customerShortcutScope]);

  // Auto-discover latest active order for returning/logged-in customers if none is cached locally
  useEffect(() => {
    if (activeTrackedOrder) return;
    let isCancelled = false;

    const discoverActiveOrder = async () => {
      let storedPhone = '';
      try {
        storedPhone =
          localStorage.getItem('sai_mess_customer_phone') ||
          localStorage.getItem('sai_mess_last_order_search') ||
          '';
      } catch {}

      const phone = customer?.phone || customer?.whatsapp_number || storedPhone;
      if (!customer?.id && !phone) return;

      const latest = await fetchLatestActiveOrderForCustomer({
        customerId: customer?.id,
        authUserId: customer?.auth_user_id,
        phone,
        email: customer?.email,
      });
      if (!isCancelled && latest) {
        syncActiveTrackedOrder(latest);
      }
    };

    discoverActiveOrder();
    return () => {
      isCancelled = true;
    };
  }, [activeTrackedOrder, customer?.id, customer?.auth_user_id, customer?.phone, customer?.whatsapp_number, customer?.email, syncActiveTrackedOrder]);

  // Real-time Supabase listener + 4s automatic polling + focus refresh for active customer order
  useEffect(() => {
    if (!activeTrackedOrder?.order_number) return;

    let isMounted = true;
    let realtimeChannel: any = null;

    let lastActiveRefreshAt = 0;
    const refreshActiveOrder = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastActiveRefreshAt < 15000) return;
      lastActiveRefreshAt = now;
      try {
        const fresh = await fetchLiveOrderByNumberOrId(
          activeTrackedOrder.order_number,
          activeTrackedOrder.id
        );
        if (isMounted && fresh) {
          syncActiveTrackedOrder(fresh);
        }
      } catch {}
    };

    refreshActiveOrder(true);

    import('./lib/supabaseClient')
      .then(async ({ getCustomerSupabaseClient }) => {
        const client = await getCustomerSupabaseClient();
        if (!client || !isMounted) return;

        realtimeChannel = client
          .channel(`customer-order-${activeTrackedOrder.id || activeTrackedOrder.order_number}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'orders',
              ...(activeTrackedOrder.id ? { filter: `id=eq.${activeTrackedOrder.id}` } : {}),
            },
            (payload: any) => {
              if (!isMounted || !payload?.new) return;
              const matchesOrder =
                payload.new.id === activeTrackedOrder.id ||
                payload.new.order_number === activeTrackedOrder.order_number;
              if (matchesOrder) {
                refreshActiveOrder(true);
              }
            }
          )
          .subscribe();
      })
      .catch(() => {});

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshActiveOrder(false);
      }
    };
    const handleFocus = () => refreshActiveOrder(false);
    const handleStatusEvent = () => refreshActiveOrder(true);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('sai_mess_order_status_updated', handleStatusEvent);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('sai_mess_order_status_updated', handleStatusEvent);
      if (realtimeChannel) {
        import('./lib/supabaseClient')
          .then(async ({ getCustomerSupabaseClient }) => {
            const client = await getCustomerSupabaseClient();
            if (client) client.removeChannel(realtimeChannel);
          })
          .catch(() => {});
      }
    };
  }, [
    activeTrackedOrder?.id,
    activeTrackedOrder?.order_number,
    activeTrackedOrder?.order_status,
    syncActiveTrackedOrder,
  ]);

  // Fetch Menu from Supabase database (uses 10-min cache + Realtime invalidation)
  const lastMenuFetchAtRef = React.useRef<number>(0);
  const fetchMenuData = async (forceRefresh = false) => {
    const now = Date.now();
    if (!forceRefresh && now - lastMenuFetchAtRef.current < 120000) {
      return;
    }
    lastMenuFetchAtRef.current = now;
    try {
      const [catsData, itemsData] = await Promise.all([
        loadFoodCategories({ forceRefresh }),
        loadFoodItems({ forceRefresh }),
      ]);

      if (catsData && catsData.length > 0) {
        setCategories(catsData);
      }
      if (itemsData && itemsData.length > 0) {
        setFoodItems(itemsData);
        syncCartWithMenu(itemsData);
      }
    } catch (err) {
      console.warn('Failed to fetch menu:', err);
    } finally {
      setIsLoadingMenu(false);
    }
  };

  // Check for one-time admin setup or recovery mode in URL
  const [allowAdminSetup, setAllowAdminSetup] = useState(false);

  // Initial fetch (cached) and automatic instant real-time synchronization via Supabase Realtime
  useEffect(() => {
    fetchMenuData(false);

    const handleMenuEvent = () => {
      fetchMenuData(true);
    };
    window.addEventListener('sai_mess_menu_updated', handleMenuEvent);

    let supabaseChannel: any = null;
    try {
      import('./supabaseClient').then(({ supabase }) => {
        if (!supabase) return;
        supabaseChannel = supabase
          .channel('realtime:menu_updates')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'menu_items' },
            () => {
              fetchMenuData(true);
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'food_items' },
            () => {
              fetchMenuData(true);
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'food_categories' },
            () => {
              fetchMenuData(true);
            }
          )
          .subscribe();
      });
    } catch (e) {
      console.warn('Supabase realtime subscription note:', e);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchMenuData(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const urlParams = new URLSearchParams(window.location.search);

    const isOnResetRoute =
      window.location.pathname === '/reset-password' ||
      window.location.pathname.startsWith('/reset-password/');

    if (isPasswordRecoveryMode && !isAdminDashboardOpen && !isOnResetRoute) {
      setAllowAdminSetup(false);
      setIsAdminLoginOpen(true);
    }

    if (urlParams.get('admin_setup') === '1' || window.location.hash === '#admin-setup') {
      setAllowAdminSetup(true);
      setIsAdminLoginOpen(true);
    }

    const customerResetToken = urlParams.get('customer_reset_token');
    if (customerResetToken) {
      openAuthModal('forgot');
    }

    return () => {
      window.removeEventListener('sai_mess_menu_updated', handleMenuEvent);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (supabaseChannel) {
        try {
          supabaseChannel.unsubscribe();
        } catch {
          // Ignore
        }
      }
    };
  }, [openAuthModal, isAuthenticated, isPasswordRecoveryMode, isAdminDashboardOpen]);

  // Admin access handler (always Admin-Only Login; never asks customers to create passwords)
  const handleOpenAdmin = () => {
    if (isAuthenticated) {
      setIsAdminDashboardOpen(true);
    } else {
      setAllowAdminSetup(false);
      setAdminLoginNotice('');
      setIsAdminLoginOpen(true);
    }
  };

  const handleOpenTrackOrder = (orderNumber?: string) => {
    if (orderNumber) {
      setTrackingReviewPromptOrder(orderNumber);
    }
    if (customer) {
      openAccountModal('orders');
    } else if (orderNumber) {
      setGuestTrackerOrderId(orderNumber);
      setIsGuestTrackerOpen(true);
    } else {
      openAuthModal('otp');
    }
  };

  const handleOpenReviewsSection = () => {
    setIsCartOpen(false);
    setIsCheckoutOpen(false);
    setSuccessOrder(null);
    setIsGuestTrackerOpen(false);
    setReviewsRefreshKey((prev) => prev + 1);
    setTimeout(() => {
      const el = document.getElementById('reviews');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const isResetPasswordRoute =
    currentPathname === '/reset-password' || currentPathname.startsWith('/reset-password/');
  const isOwnerAdminActive = isAdminLoginOpen || isAdminDashboardOpen || isResetPasswordRoute;

  if (isResetPasswordRoute) {
    return (
      <AdminResetPasswordPage
        onGoToAdminLogin={(postResetNotice) => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
          setCurrentPathname('/');
          setAllowAdminSetup(false);
          setIsAdminDashboardOpen(false);
          setAdminLoginNotice(postResetNotice || '');
          setIsAdminLoginOpen(true);
        }}
        onReturnHome={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
          setCurrentPathname('/');
          setIsAdminLoginOpen(false);
          setIsAdminDashboardOpen(false);
          setAdminLoginNotice('');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-artisanal-kitchen text-stone-900 flex flex-col font-sans overflow-x-clip w-full">
      {isMapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <LocationGate isBypassed={isOwnerAdminActive} onOpenAdmin={handleOpenAdmin} />
      <LocationPermissionModal />

      <div className="flex flex-col flex-1">
        <Navbar
          onOpenCart={handleGuardedOpenCart}
          onOpenAdmin={handleOpenAdmin}
          onOpenTrackOrder={() => handleOpenTrackOrder()}
          onOpenReviews={handleOpenReviewsSection}
          reviewCount={reviewCount}
          onOpenSearch={() => setIsItemSearchOpen(true)}
          onSelectCategory={(catId) => {
            setSelectedCategory(catId);
            const el = document.getElementById('menu');
            if (el) el.scrollIntoView({ behavior: 'smooth' });
          }}
        />

        {/* Returning Customer Auto-Login Welcome Banner */}
        {welcomeBackMessage && (
          <div className="bg-gradient-to-r from-[#2A1F15] via-[#3F3021] to-[#2A1F15] text-[#FBF0D8] border-b border-[#C8792C]/50 px-4 py-2.5 text-xs shadow-sm animate-fade-in">
            <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="font-semibold text-[#F4D9A0] truncate">{welcomeBackMessage}</span>
                <span className="hidden sm:inline text-[#EFE8DF]/80">
                  &mdash; Signed in automatically. You can order anytime.
                </span>
              </div>
              <button
                type="button"
                onClick={dismissWelcomeBack}
                className="p-1 text-stone-300 hover:text-white transition cursor-pointer shrink-0"
                aria-label="Dismiss welcome message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Prominent Restaurant Closed Today Announcement Banner (Homepage) */}
        {isClosedToday && (
          <aside className="bg-gradient-to-r from-amber-950 via-stone-900 to-amber-950 text-amber-50 border-b-2 border-amber-500 shadow-md px-4 py-3 sm:py-3.5 relative overflow-hidden animate-fade-in z-30">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0 text-amber-400">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center justify-center sm:justify-start gap-2">
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                    <h2 className="text-sm sm:text-base font-bold font-serif text-white tracking-wide">
                      Restaurant Will Be Closed Today
                    </h2>
                  </div>
                  <p className="text-xs text-amber-200/90 mt-0.5 leading-relaxed">
                    Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider bg-stone-900 text-amber-400 px-3 py-1.5 rounded-lg border border-stone-800">
                  Ordering Paused for Today
                </span>
              </div>
            </div>
          </aside>
        )}

        {/* Birthday Celebration Ribbon for Logged-In Customers */}
        {birthdayOffer?.has_birthday_offer && !isBirthdayBannerDismissed && (
          <div className="bg-gradient-to-r from-amber-600 via-amber-700 to-orange-700 text-white px-4 py-2.5 shadow-md border-b border-amber-500/50 flex items-center justify-between text-xs animate-fade-in">
            <div className="max-w-7xl mx-auto flex items-center justify-between w-full gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-xl animate-bounce">🎂</span>
                <div>
                  <span className="font-bold">{birthdayOffer.greeting_title}</span>
                  <span className="hidden sm:inline text-amber-100 ml-2">
                    Your special 1-person birthday gift <strong className="font-mono text-white bg-amber-800/60 px-1.5 py-0.5 rounded border border-amber-400/40">{birthdayOffer.coupon?.code}</strong> automatically applies at checkout!
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => openAccountModal('birthday')}
                  className="px-3 py-1 bg-white text-amber-950 rounded-lg font-bold text-[11px] hover:bg-amber-50 transition shadow-xs"
                >
                  View Offer
                </button>
                <button
                  onClick={dismissBirthdayBanner}
                  className="p-1 text-amber-200 hover:text-white transition"
                  aria-label="Dismiss banner"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1">
          {/* Hero Section */}
          <HeroSection
            searchQuery={menuSearchQuery}
            onSearchChange={setMenuSearchQuery}
            vegFilter={menuVegFilter}
            onVegFilterChange={setMenuVegFilter}
            onExploreMenu={() => {
              const el = document.getElementById('menu');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
          />

          {/* Full Menu Section */}
          <MenuSection
            categories={categories}
            foodItems={foodItems}
            selectedCategory={selectedCategory}
            onSelectCategory={(catId) => setSelectedCategory(catId)}
            searchQuery={menuSearchQuery}
            onSearchChange={setMenuSearchQuery}
            vegFilter={menuVegFilter}
            onVegFilterChange={setMenuVegFilter}
            isLoading={isLoadingMenu}
            lastOrder={lastOrderShortcut}
            onRepeatLastOrder={handleRepeatLastOrder}
          />

          {/* Customer Reviews & Feedback Section */}
          <CustomerReviewsSection
            onOpenReviewModal={() => {
              setReviewOrderNumber('');
              setReviewCustomerName(customer?.full_name || '');
              setReviewOrderedItems([]);
              setIsReviewModalOpen(true);
            }}
            refreshTrigger={reviewsRefreshKey}
            onReviewsCountChange={setReviewCount}
          />
        </main>

        {/* Modern Floating Bottom Cart Bar */}
        <FloatingBottomCartBar
          onOpenCart={handleGuardedOpenCart}
          isCartOpen={isCartOpen}
          isCheckoutOpen={isCheckoutOpen}
        />

        {/* Cart Drawer */}
        <CartDrawer
          isOpen={isCartOpen}
          onClose={() => setIsCartOpen(false)}
          onProceedToCheckout={handleGuardedProceedToCheckout}
        />

        {/* Checkout Modal */}
        <CheckoutModal
          isOpen={isCheckoutOpen}
          onClose={() => setIsCheckoutOpen(false)}
          onOrderSuccess={(order) => {
            setSuccessOrder(order);
            setRecentPlacedOrder(order);
            syncActiveTrackedOrder(order);
          }}
        />

        {/* Order Confirmation Screen */}
        <OrderSuccessModal
          order={successOrder}
          onClose={() => setSuccessOrder(null)}
          onTrackOrder={(orderNum) => {
            const targetOrder = successOrder;
            if (targetOrder) {
              setRecentPlacedOrder(targetOrder);
            }
            setSuccessOrder(null);
            handleOpenTrackOrder(orderNum || targetOrder?.order_number);
          }}
        />

        {/* Customer Review / Feedback Modal */}
        <CustomerReviewModal
          isOpen={isReviewModalOpen}
          onClose={() => setIsReviewModalOpen(false)}
          initialOrderNumber={reviewOrderNumber}
          initialCustomerName={reviewCustomerName}
          initialOrderedItems={reviewOrderedItems}
          onReviewSubmitted={() => {
            setReviewsRefreshKey((prev) => prev + 1);
          }}
        />

        {/* Guest Order Tracker Modal (when customer tracks immediately without login) */}
        <OrderTrackerModal
          isOpen={isGuestTrackerOpen}
          onClose={() => setIsGuestTrackerOpen(false)}
          initialOrderId={guestTrackerOrderId}
          onOpenReview={(ordNum, custName, orderedItems = []) => {
            setReviewOrderNumber(ordNum);
            setReviewCustomerName(custName);
            setReviewOrderedItems(orderedItems);
            setIsReviewModalOpen(true);
          }}
          onTrackedOrderChange={(ord) => {
            if (ord) syncActiveTrackedOrder(ord);
          }}
        />

        {/* Find Items Search Modal */}
        <ItemSearchModal
          isOpen={isItemSearchOpen}
          onClose={() => setIsItemSearchOpen(false)}
          foodItems={foodItems}
          categories={categories}
          onScrollToMenu={() => {
            const el = document.getElementById('menu');
            if (el) {
              el.scrollIntoView({ behavior: 'smooth' });
              const input = document.getElementById('menu-search-input');
              if (input) input.focus();
            }
          }}
        />

        {/* Location Modal (opens when customer clicks Add/Change Location) */}
        <MandatoryLocationModal
          isOpen={isLocationModalOpen && !isOwnerAdminActive}
          onClose={() => setIsLocationModalOpen(false)}
          onLocationGranted={() => setIsLocationModalOpen(false)}
        />

        {/* Customer Authentication Modal (Google Sign In & Details) */}
        <CustomerAuthModal />

        {/* Mandatory Customer Date of Birth (DOB) Collection Modal */}
        <CustomerDobModal />

        {/* Customer Account Dashboard (Orders, 1-Click Reorder, Birthday Rewards, Profile) */}
        <CustomerAccountModal
          recentPlacedOrder={recentPlacedOrder}
          promptReviewForOrderNumber={trackingReviewPromptOrder}
          onClearReviewPrompt={() => setTrackingReviewPromptOrder(null)}
          onReviewSubmitted={() => {
            setReviewsRefreshKey((prev) => prev + 1);
          }}
          onViewAllReviews={handleOpenReviewsSection}
        />

        {/* Footer */}
        <Footer
          onOpenAdmin={handleOpenAdmin}
          onOpenTrackOrder={() => handleOpenTrackOrder()}
        />

        {/* Global Fly-to-Add-Button Dish Animation Overlay */}
        <FlyToCartOverlay />
      </div>

      {/* Single Admin Login Page (Admin-only sign in; setup/change/recovery support) */}
      <SingleAdminAuthPage
        isOpen={isAdminLoginOpen}
        allowSetup={allowAdminSetup}
        isRecoveryMode={isPasswordRecoveryMode}
        initialNotice={adminLoginNotice}
        onClose={() => {
          setIsAdminLoginOpen(false);
          setAllowAdminSetup(false);
          setAdminLoginNotice('');
          clearPasswordRecoveryMode();
        }}
        onLoginSuccess={() => {
          setIsAdminLoginOpen(false);
          setAllowAdminSetup(false);
          setAdminLoginNotice('');
          clearPasswordRecoveryMode();
          setIsAdminDashboardOpen(true);
        }}
      />

      {/* Owner Admin Dashboard */}
      {isAdminDashboardOpen && (
        <AdminDashboard
          onClose={() => {
            setIsAdminDashboardOpen(false);
          }}
          categories={categories}
          foodItems={foodItems}
          onRefreshMenu={fetchMenuData}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <RestaurantStatusProvider>
        <CustomerAuthProvider>
          <LocationProvider>
            <CartProvider>
              <MainApp />
            </CartProvider>
          </LocationProvider>
        </CustomerAuthProvider>
      </RestaurantStatusProvider>
    </AuthProvider>
  );
}
