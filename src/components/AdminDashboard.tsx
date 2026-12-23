import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  handleImgError,
  PLACEHOLDER_IMAGE,
  resolveFoodImageUrl,
  sanitizeFoodImageUrlForDb,
} from '../utils/imageUrl';
import {
  ShieldCheck,
  RefreshCw,
  Volume2,
  VolumeX,
  Package,
  Clock,
  TrendingUp,
  DollarSign,
  AlertCircle,
  CheckCircle2,
  Phone,
  MapPin,
  ExternalLink,
  Plus,
  Edit2,
  Trash2,
  Eye,
  X,
  Search,
  Filter,
  MessageCircle,
  Database,
  KeyRound,
  Check,
  Star,
  MessageSquare,
  Send,
  CornerDownRight,
  Utensils,
  CreditCard,
  Bell,
  BellRing,
  Gift,
  Users,
  Calendar,
  Sparkles,
  CheckCheck,
  Tag,
  Power,
  AlertTriangle,
  Lock,
  EyeOff,
  ShieldAlert,
  Key,
  Upload,
  Camera,
  Image as ImageIcon,
  Cake,
  Mail,
  Navigation,
  Loader2,
  Ticket,
  Copy,
  Printer,
  FileText,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { supabase } from '../supabaseClient';
import { getOwnerSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient';
import {
  updateOrderStatusDetailed,
  updateOrderPaymentStatusDetailed,
  applyServerOrderStatusOverrides,
  deleteFoodItem,
  updateFoodItem,
  createFoodItem,
  createFoodCategory,
  normalizeOrderRecord,
  loadOrdersPage,
  loadLightweightOrderStats,
  loadSalesOrdersForRange,
  loadOrderItemsForOrder,
  OrderSummaryStatRow,
  getSafeOrderSelectClause,
} from '../services/supabaseService';
import { buildOwnerWhatsAppOrderUrl } from '../utils/whatsappOrder';
import {
  AdminOrderStats,
  computeAdminOrderStats,
  formatISTDateYYYYMMDD,
  isOrderCountableInRevenue,
  isOrderFromSalesStart,
  SALES_COUNT_START_ISO,
} from '../utils/orderStats';
import { isSyntheticPhoneEmail } from '../utils/validation';
import { GoogleDeliveryMap } from './GoogleDeliveryMap';

function formatISTDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatISTDateDDMMYYYY(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  return `${day}-${month}-${year}`;
}

function formatISTTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d
    .toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    .toUpperCase();
}

function formatISTDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatDobDDMMYYYY(dob?: string | null): string {
  if (!dob) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob).trim());
  if (!match) return String(dob);
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function computeCustomerBirthdayStatus(dobStr?: string | null) {
  if (!dobStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dobStr).trim().slice(0, 10));
  if (!match) return null;

  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  const istStr = formatISTDateYYYYMMDD(new Date().toISOString());
  if (!istStr) return null;
  const [curYear, curMonth, curDay] = istStr.split('-').map(Number);
  const todayUtc = Date.UTC(curYear, curMonth - 1, curDay);

  let targetYear = curYear;
  let bdayThisYear = Date.UTC(curYear, birthMonth - 1, birthDay);
  let diffDays = Math.round((bdayThisYear - todayUtc) / 86400000);
  if (diffDays < -7) {
    targetYear = curYear + 1;
    bdayThisYear = Date.UTC(targetYear, birthMonth - 1, birthDay);
    diffDays = Math.round((bdayThisYear - todayUtc) / 86400000);
  }

  return {
    isToday: diffDays === 0,
    isUpcoming3Days: diffDays > 0 && diffDays <= 3,
    isWithinValidity: diffDays <= 3 && diffDays >= -7,
    daysUntilBirthday: diffDays,
    birthdayThisYear: `${targetYear}-${String(birthMonth).padStart(2, '0')}-${String(birthDay).padStart(2, '0')}`,
    formattedDOB: `${match[3]}/${match[2]}/${match[1]}`,
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function addDaysToYYYYMMDD(dateStr: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return dateStr;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + Math.max(0, Math.round(days))));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function parseDateBreakdown(dateStr?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim().slice(0, 10));
  if (!m) {
    return {
      day: '—',
      monthNumber: '—',
      monthName: '—',
      year: '—',
      fullFormatted: '—',
      ddmmyyyy: '—',
    };
  }
  const year = m[1];
  const monthNumber = m[2];
  const day = m[3];
  const monthIdx = Math.max(0, Math.min(11, Number(monthNumber) - 1));
  const monthName = MONTH_NAMES[monthIdx] || monthNumber;
  return {
    day,
    monthNumber,
    monthName,
    year,
    fullFormatted: `${day} ${monthName} ${year}`,
    ddmmyyyy: `${day}/${monthNumber}/${year}`,
  };
}

import {
  FoodCategory,
  FoodItem,
  Order,
  OrderStatus,
  OrderReview,
  BirthdayOfferConfig,
  BirthdayCoupon,
  PromoCoupon,
  AdminNotification,
  ApiProviderKey,
  MaskedApiConfig,
  BirthdayReminder,
  DeliveryPricingConfig,
  RestaurantOriginConfig,
  CustomerLocationRecord,
} from '../types/restaurant';
import {
  playOrderNotificationSound,
  testOrderNotificationSound,
  unlockAudio,
} from '../utils/soundAlert';
import { NewOrderToast, OrderAlert } from './NewOrderToast';

interface AdminDashboardProps {
  onClose: () => void;
  categories: FoodCategory[];
  foodItems: FoodItem[];
  onRefreshMenu: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  onClose,
  categories,
  foodItems,
  onRefreshMenu,
}) => {
  const {
    token,
    isAuthenticated,
    user,
    changeAdminCredentials,
    isSlotClaimed,
    claimedAdminEmail,
  } = useAuth();

  // Protect the Owner Dashboard: Only authenticated owner can access
  useEffect(() => {
    if (!token && !isAuthenticated) {
      onClose();
    }
  }, [token, isAuthenticated, onClose]);

  // Active Tab
  const [activeTab, setActiveTab] = useState<
    | 'orders'
    | 'coupons'
    | 'delivery-settings'
    | 'birthday-reminders'
    | 'customers'
    | 'birthday-offers'
    | 'menu'
    | 'stats'
    | 'reviews'
    | 'integrations'
    | 'api-settings'
    | 'admin-account'
  >('orders');

  // Admin Account (Change Gmail & Password) State
  const [adminCurrentPassword, setAdminCurrentPassword] = useState('');
  const [adminNewEmail, setAdminNewEmail] = useState('');
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [showAdminCurrentPw, setShowAdminCurrentPw] = useState(false);
  const [showAdminNewPw, setShowAdminNewPw] = useState(false);
  const [isUpdatingAdminCreds, setIsUpdatingAdminCreds] = useState(false);
  const [adminCredsFeedback, setAdminCredsFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Birthday Reminders (Automated Daily 3-Days Before + Today) & WhatsApp Integration State
  const [birthdayReminders, setBirthdayReminders] = useState<BirthdayReminder[]>([]);
  const [pendingRemindersCount, setPendingRemindersCount] = useState<number>(0);
  const [birthdayRemindersStats, setBirthdayRemindersStats] = useState({
    total: 0,
    pending: 0,
    sent: 0,
    upcoming_3days: 0,
    today: 0,
  });
  const [remindersFilter, setRemindersFilter] = useState<'all' | 'upcoming_3days' | 'today' | 'pending' | 'sent'>('all');
  const [remindersSearch, setRemindersSearch] = useState<string>('');
  const [isLoadingReminders, setIsLoadingReminders] = useState<boolean>(false);
  const [isScanningBirthdays, setIsScanningBirthdays] = useState<boolean>(false);
  const [reminderToast, setReminderToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Owner-Only API Settings State
  const [apiConfigs, setApiConfigs] = useState<MaskedApiConfig[]>([]);
  const [loadingApiSettings, setLoadingApiSettings] = useState(false);
  const [selectedApiProvider, setSelectedApiProvider] = useState<ApiProviderKey>('razorpay');
  const [apiFormData, setApiFormData] = useState<Record<string, string>>({});
  const [isSavingApi, setIsSavingApi] = useState(false);
  const [isTestingApi, setIsTestingApi] = useState(false);
  const [isTogglingApi, setIsTogglingApi] = useState(false);
  const [apiTestResult, setApiTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [apiToast, setApiToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [apiDeleteConfirmProvider, setApiDeleteConfirmProvider] = useState<ApiProviderKey | null>(null);
  const [isDeletingApi, setIsDeletingApi] = useState(false);
  const [showSecretField, setShowSecretField] = useState<Record<string, boolean>>({});

  // Menu Management Feedback & Deletion Modal State
  const [menuFeedback, setMenuFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<FoodItem | null>(null);
  const [isDeletingItem, setIsDeletingItem] = useState(false);

  // Owner Promo Coupons Generator & Management State
  const [promoCoupons, setPromoCoupons] = useState<PromoCoupon[]>([]);
  const [loadingPromoCoupons, setLoadingPromoCoupons] = useState(false);
  const [isCreateCouponModalOpen, setIsCreateCouponModalOpen] = useState(false);
  const [creatingCoupon, setCreatingCoupon] = useState(false);
  const [couponModalError, setCouponModalError] = useState<string | null>(null);
  const [couponActionToast, setCouponActionToast] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [deletingCouponConfirm, setDeletingCouponConfirm] = useState<PromoCoupon | null>(null);
  const [isDeletingCoupon, setIsDeletingCoupon] = useState(false);
  const [copiedCouponCode, setCopiedCouponCode] = useState<string | null>(null);
  const [couponForm, setCouponForm] = useState<{
    code: string;
    offer_type: 'percentage' | 'fixed';
    offer_amount: string;
    valid_days: number;
    valid_from: string;
    min_order_value: string;
    max_discount_cap: string;
    max_uses: string;
    description: string;
  }>(() => ({
    code: 'SAIMESS20',
    offer_type: 'percentage',
    offer_amount: '',
    valid_days: 7,
    valid_from: formatISTDateYYYYMMDD(new Date().toISOString()),
    min_order_value: '',
    max_discount_cap: '',
    max_uses: '',
    description: '',
  }));

  // Customer Reviews Moderation State
  const [reviews, setReviews] = useState<OrderReview[]>([]);
  const [reviewsStats, setReviewsStats] = useState({
    total: 0,
    pending: 0,
    published: 0,
    rejected: 0,
    average_rating: 5.0,
  });
  const [reviewsStatusFilter, setReviewsStatusFilter] = useState<string>('all');
  const [isLoadingReviews, setIsLoadingReviews] = useState(false);
  const [replyingReviewId, setReplyingReviewId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  // Orders State (Paginated 25 per page)
  const ORDERS_PAGE_SIZE = 25;
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersPage, setOrdersPage] = useState(0);
  const [ordersTotalCount, setOrdersTotalCount] = useState(0);
  const [salesSummaryOrders, setSalesSummaryOrders] = useState<OrderSummaryStatRow[]>([]);
  const [salesDetailOrders, setSalesDetailOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [printReceiptState, setPrintReceiptState] = useState<{
    order: Order;
    mode: 'kot' | 'bill';
  } | null>(null);
  const [quickUpdatingOrderId, setQuickUpdatingOrderId] = useState<string | null>(null);
  const [isUpdatingOrderStatus, setIsUpdatingOrderStatus] = useState(false);
  const [orderStatusFeedback, setOrderStatusFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('all');
  const [searchOrderQuery, setSearchOrderQuery] = useState('');
  const [debouncedSearchOrderQuery, setDebouncedSearchOrderQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const loadedTabsRef = useRef<Set<string>>(new Set());

  // One-Click Restaurant Closure Today State
  const { isClosedToday, statusData, closeRestaurantToday, reopenRestaurantToday, refreshStatus: refreshClosureStatus } = useRestaurantStatus();
  const [isCloseConfirmOpen, setIsCloseConfirmOpen] = useState(false);
  const [isReopenConfirmOpen, setIsReopenConfirmOpen] = useState(false);
  const [isTogglingClosure, setIsTogglingClosure] = useState(false);
  const [closureActionError, setClosureActionError] = useState<string | null>(null);
  const [closureActionSuccess, setClosureActionSuccess] = useState<string | null>(null);

  // Sales & Stats View State (Today first, Calendar date picker, Month Sales picker)
  const [salesViewMode, setSalesViewMode] = useState<'today' | 'date' | 'month'>('today');
  const [selectedSalesDate, setSelectedSalesDate] = useState<string>(() =>
    formatISTDateYYYYMMDD(new Date().toISOString())
  );
  const [selectedSalesMonth, setSelectedSalesMonth] = useState<string>(() =>
    formatISTDateYYYYMMDD(new Date().toISOString()).slice(0, 7)
  );
  const salesDateInputRef = useRef<HTMLInputElement | null>(null);
  const salesMonthInputRef = useRef<HTMLInputElement | null>(null);

  // Configurable Delivery Pricing Slabs, Fixed Restaurant Origin & Customer Locations State
  const [deliveryPricing, setDeliveryPricing] = useState<DeliveryPricingConfig | null>(null);
  const [isPricingPanelOpen, setIsPricingPanelOpen] = useState(false);
  const [isLoadingPricing, setIsLoadingPricing] = useState(false);
  const [isSavingPricing, setIsSavingPricing] = useState(false);
  const [pricingToast, setPricingToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [restaurantConfig, setRestaurantConfig] = useState<RestaurantOriginConfig>({
    name: 'Sri Sathya Sai Mess – Veg & Non-Veg',
    address: 'Alair, Saigudem, Telangana – 508101, India.',
    latitude: 17.6529488,
    longitude: 79.072832,
    place_id: 'ChIJJaM8KwBfyzsRGP_ODhB1WrE',
    maps_url: 'https://maps.app.goo.gl/3qZboiWj8c8sk1PN7?g_st=ac',
    rate_per_km: 7,
  });
  const [isSavingOrigin, setIsSavingOrigin] = useState(false);
  const [isResolvingLink, setIsResolvingLink] = useState(false);
  const [originToast, setOriginToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [adminCustomerLocations, setAdminCustomerLocations] = useState<CustomerLocationRecord[]>([]);
  const [isLoadingLocations, setIsLoadingLocations] = useState(false);
  const [isRetryingWhatsAppId, setIsRetryingWhatsAppId] = useState<string | null>(null);
  const [whatsappRetryToast, setWhatsappRetryToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Dashboard Stats State
  const [stats, setStats] = useState<AdminOrderStats>({
    total_orders: 0,
    new_orders: 0,
    pending_orders: 0,
    confirmed_orders: 0,
    preparing_orders: 0,
    out_for_delivery_orders: 0,
    completed_orders: 0,
    cancelled_orders: 0,
    total_sales: 0,
    today_orders_count: 0,
    today_total_orders: 0,
    today_pending_orders: 0,
    today_cancelled_orders: 0,
    today_delivered_orders: 0,
    today_sales: 0,
    month_orders_count: 0,
    month_sales: 0,
    online_orders_count: 0,
    online_sales: 0,
    cod_orders_count: 0,
    cod_sales: 0,
    paid_orders_count: 0,
    pending_payment_orders_count: 0,
  });

  // Settings: Audio notifications
  const [isSoundEnabled, setIsSoundEnabled] = useState(true);

  // Real-time Notification & Sound System for Incoming Customer Orders
  const [orderAlerts, setOrderAlerts] = useState<OrderAlert[]>([]);
  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const isInitialFetchRef = useRef<boolean>(true);
  const [isSseConnected, setIsSseConnected] = useState<boolean>(false);

  // System Configuration State
  const [systemConfig, setSystemConfig] = useState<any>(null);

  // Menu Management Modal states
  const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FoodItem | null>(null);
  const [isAddCategoryModalOpen, setIsAddCategoryModalOpen] = useState(false);

  // Handler: Process a newly arrived customer order (plays kitchen bell sound & displays visual toast)
  const handleNewOrderAlert = useCallback(
    (newOrder: Order) => {
      if (!newOrder || !newOrder.id) return;
      if (!isOrderFromSalesStart(newOrder.created_at)) return;

      // Idempotency: skip if already alerted
      if (knownOrderIdsRef.current.has(newOrder.id)) return;
      knownOrderIdsRef.current.add(newOrder.id);

      // 1. Trigger authentic kitchen bell chime sound
      if (isSoundEnabled) {
        playOrderNotificationSound(0.4);
      }

      // 2. Display high-visibility visual toast banner
      const alertItem: OrderAlert = {
        id: `alert-${newOrder.id}-${Date.now()}`,
        order: newOrder,
        receivedAt: new Date(),
      };
      setOrderAlerts((prev) => [alertItem, ...prev.slice(0, 4)]);

      // 3. Prepend into current first page immediately without manual page reload
      setOrders((prev) => {
        const exists = prev.some((o) => o.id === newOrder.id);
        if (exists) return prev;
        return [newOrder, ...prev].slice(0, ORDERS_PAGE_SIZE);
      });
      setOrdersTotalCount((prev) => prev + 1);
      setSalesSummaryOrders((prev) => {
        if (prev.some((o) => o.id === newOrder.id)) return prev;
        return [
          {
            id: newOrder.id,
            order_number: newOrder.order_number,
            customer_name: newOrder.customer_name,
            customer_phone: newOrder.customer_phone,
            final_total: newOrder.final_total,
            order_status: newOrder.order_status,
            payment_method: newOrder.payment_method,
            payment_status: newOrder.payment_status,
            created_at: newOrder.created_at,
          },
          ...prev,
        ];
      });
      setSalesDetailOrders((prev) => {
        if (prev.length === 0 || prev.some((o) => o.id === newOrder.id)) return prev;
        return [newOrder, ...prev];
      });

      // 4. Recompute / increment order counters accurately (from SALES_COUNT_START_ISO onwards only)
      if (!isOrderFromSalesStart(newOrder.created_at)) {
        return;
      }
      const countable = isOrderCountableInRevenue(newOrder);
      const isOnline =
        newOrder.payment_method === 'razorpay_online' || newOrder.payment_method === 'upi';
      const isPaid = newOrder.payment_status === 'paid';
      const isCancelled = newOrder.order_status === 'cancelled';
      const isFailed =
        newOrder.payment_status === 'failed' || newOrder.payment_status === 'refunded';
      const total = Number(newOrder.final_total || 0);

      const orderIstDate = formatISTDateYYYYMMDD(newOrder.created_at);
      const nowIstDate = formatISTDateYYYYMMDD(new Date().toISOString());
      const isTodayNew = orderIstDate === nowIstDate;
      const isCurrentMonthNew = orderIstDate.slice(0, 7) === nowIstDate.slice(0, 7);

      setStats((prev) => ({
        ...prev,
        total_orders: (prev.total_orders || 0) + 1,
        new_orders: (prev.new_orders || 0) + 1,
        pending_orders:
          newOrder.order_status !== 'delivered' && !isCancelled
            ? (prev.pending_orders || 0) + 1
            : prev.pending_orders || 0,
        total_sales: (prev.total_sales || 0) + (countable ? total : 0),
        today_orders_count:
          isTodayNew && !isCancelled && !isFailed
            ? (prev.today_orders_count || 0) + 1
            : prev.today_orders_count || 0,
        today_total_orders: isTodayNew
          ? (prev.today_total_orders || 0) + 1
          : prev.today_total_orders || 0,
        today_pending_orders:
          isTodayNew && newOrder.order_status !== 'delivered' && !isCancelled
            ? (prev.today_pending_orders || 0) + 1
            : prev.today_pending_orders || 0,
        today_cancelled_orders:
          isTodayNew && isCancelled
            ? (prev.today_cancelled_orders || 0) + 1
            : prev.today_cancelled_orders || 0,
        today_delivered_orders:
          isTodayNew && newOrder.order_status === 'delivered'
            ? (prev.today_delivered_orders || 0) + 1
            : prev.today_delivered_orders || 0,
        today_sales: (prev.today_sales || 0) + (isTodayNew && countable ? total : 0),
        month_orders_count:
          isCurrentMonthNew && !isCancelled && !isFailed
            ? (prev.month_orders_count || 0) + 1
            : prev.month_orders_count || 0,
        month_sales: (prev.month_sales || 0) + (isCurrentMonthNew && countable ? total : 0),
        online_orders_count: isOnline
          ? (prev.online_orders_count || 0) + 1
          : prev.online_orders_count || 0,
        online_sales:
          isOnline && !isCancelled && isPaid
            ? (prev.online_sales || 0) + total
            : prev.online_sales || 0,
        cod_orders_count: !isOnline
          ? (prev.cod_orders_count || 0) + 1
          : prev.cod_orders_count || 0,
        cod_sales:
          !isOnline && !isCancelled && !isFailed
            ? (prev.cod_sales || 0) + total
            : prev.cod_sales || 0,
        paid_orders_count:
          isPaid && !isCancelled ? (prev.paid_orders_count || 0) + 1 : prev.paid_orders_count || 0,
        pending_payment_orders_count:
          newOrder.payment_status === 'pending' && !isCancelled
            ? (prev.pending_payment_orders_count || 0) + 1
            : prev.pending_payment_orders_count || 0,
      }));
    },
    [isSoundEnabled]
  );

  const getAdminDb = useCallback(async () => {
    const owner = await getOwnerSupabaseClient();
    return owner || supabase;
  }, []);

  const todayIstYYYYMMDD = formatISTDateYYYYMMDD(new Date().toISOString());
  const salesOrdersFromNow = useMemo(
    () => salesSummaryOrders.filter((o) => isOrderFromSalesStart(o.created_at)),
    [salesSummaryOrders]
  );

  const liveSalesStats = useMemo(
    () => computeAdminOrderStats(salesOrdersFromNow as unknown as Order[]),
    [salesOrdersFromNow]
  );

  const activeSalesOrders = useMemo(() => {
    const targetDate = salesViewMode === 'today' ? todayIstYYYYMMDD : selectedSalesDate;
    return salesDetailOrders.filter((o) => {
      if (!isOrderFromSalesStart(o.created_at)) return false;
      const orderDate = formatISTDateYYYYMMDD(o.created_at);
      if (!orderDate) return false;
      if (salesViewMode === 'month') {
        return orderDate.slice(0, 7) === selectedSalesMonth;
      }
      return orderDate === targetDate;
    });
  }, [salesDetailOrders, salesViewMode, todayIstYYYYMMDD, selectedSalesDate, selectedSalesMonth]);

  const activeSalesSummary = useMemo(() => {
    let revenue = 0;
    let pending = 0;
    let delivered = 0;
    let cancelled = 0;

    for (const o of activeSalesOrders) {
      if (o.order_status === 'delivered') delivered++;
      else if (o.order_status === 'cancelled') cancelled++;
      else pending++;

      if (isOrderCountableInRevenue(o)) {
        revenue += Number(o.final_total || 0);
      }
    }

    return {
      total: activeSalesOrders.length,
      pending,
      delivered,
      cancelled,
      revenue,
    };
  }, [activeSalesOrders]);

  const todayIstLabel = useMemo(
    () =>
      new Date().toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    []
  );

  const selectedDateLabel = useMemo(() => {
    if (!selectedSalesDate) return todayIstLabel;
    const d = new Date(`${selectedSalesDate}T00:00:00+05:30`);
    if (isNaN(d.getTime())) return selectedSalesDate;
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }, [selectedSalesDate, todayIstLabel]);

  const selectedMonthLabel = useMemo(() => {
    if (!selectedSalesMonth) {
      return new Date().toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        month: 'long',
        year: 'numeric',
      });
    }
    const d = new Date(`${selectedSalesMonth}-01T00:00:00+05:30`);
    if (isNaN(d.getTime())) return selectedSalesMonth;
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      month: 'long',
      year: 'numeric',
    });
  }, [selectedSalesMonth]);

  const fetchStatsSummary = useCallback(async () => {
    try {
      const summaryRows = await loadLightweightOrderStats(SALES_COUNT_START_ISO);
      const filteredSummary = summaryRows.filter((r) => isOrderFromSalesStart(r.created_at));
      setSalesSummaryOrders(filteredSummary);
      setStats(computeAdminOrderStats(filteredSummary as unknown as Order[]));
    } catch (err) {
      console.warn('Order stats summary fetch error:', err);
    }
  }, []);

  const fetchSalesDetailForView = useCallback(async () => {
    try {
      let startIst: Date;
      let endIst: Date;
      if (salesViewMode === 'month') {
        const ym = /^\d{4}-\d{2}$/.test(selectedSalesMonth)
          ? selectedSalesMonth
          : todayIstYYYYMMDD.slice(0, 7);
        const [y, m] = ym.split('-').map(Number);
        startIst = new Date(`${ym}-01T00:00:00+05:30`);
        const nextMonthY = m === 12 ? y + 1 : y;
        const nextMonthM = m === 12 ? 1 : m + 1;
        endIst = new Date(
          `${nextMonthY}-${String(nextMonthM).padStart(2, '0')}-01T00:00:00+05:30`
        );
      } else {
        const dayStr =
          salesViewMode === 'today' ? todayIstYYYYMMDD : selectedSalesDate || todayIstYYYYMMDD;
        startIst = new Date(`${dayStr}T00:00:00+05:30`);
        endIst = new Date(startIst.getTime() + 24 * 60 * 60 * 1000);
      }
      if (isNaN(startIst.getTime()) || isNaN(endIst.getTime())) return;
      const effectiveStart = new Date(
        Math.max(startIst.getTime(), Date.parse(SALES_COUNT_START_ISO))
      ).toISOString();
      const rows = await loadSalesOrdersForRange(effectiveStart, endIst.toISOString());
      setSalesDetailOrders(rows);
    } catch (err) {
      console.warn('Sales detail fetch error:', err);
    }
  }, [salesViewMode, selectedSalesDate, selectedSalesMonth, todayIstYYYYMMDD]);

  // Fetch paginated Kitchen Orders + lightweight stats directly from Supabase
  const fetchDashboardData = useCallback(
    async (showLoading = false, includeStats = true, pageOverride?: number) => {
      if (showLoading) setIsLoadingOrders(true);
      try {
        const targetPage = pageOverride !== undefined ? pageOverride : ordersPage;
        const [{ orders: pageOrders, totalCount }] = await Promise.all([
          loadOrdersPage({
            page: targetPage,
            pageSize: ORDERS_PAGE_SIZE,
            statusFilter,
            paymentStatusFilter,
            paymentMethodFilter,
            dateFilter,
            searchQuery: debouncedSearchOrderQuery,
            salesStartIso: SALES_COUNT_START_ISO,
          }),
          includeStats ? fetchStatsSummary() : Promise.resolve(),
        ]);

        setOrders(pageOrders);
        setOrdersTotalCount(totalCount);
        setSelectedOrder((prev) => {
          if (!prev) return prev;
          const refreshed = pageOrders.find((o) => o.id === prev.id);
          return refreshed || prev;
        });

        if (isInitialFetchRef.current) {
          pageOrders.forEach((o) => knownOrderIdsRef.current.add(o.id));
          isInitialFetchRef.current = false;
        } else {
          pageOrders.forEach((o) => {
            if (!knownOrderIdsRef.current.has(o.id)) {
              handleNewOrderAlert(o);
            }
          });
        }

        setSystemConfig({
          supabase_configured: isSupabaseConfigured(),
          razorpay_configured: false,
          whatsapp_configured: false,
          hosting: 'Netlify + Supabase',
        });
      } catch (err) {
        console.warn('Dashboard data fetch error:', err);
      } finally {
        if (showLoading) setIsLoadingOrders(false);
      }
    },
    [
      ordersPage,
      statusFilter,
      paymentStatusFilter,
      paymentMethodFilter,
      dateFilter,
      debouncedSearchOrderQuery,
      fetchStatsSummary,
      handleNewOrderAlert,
    ]
  );

  // Supabase Realtime channel for instant order alerts & live updates (replaces polling)
  useEffect(() => {
    if (!token) return;

    let isMounted = true;
    let channel: any = null;

    const setupRealtime = async () => {
      const db = await getAdminDb();
      if (!db || !isMounted) return;

      try {
        channel = db
          .channel('admin-orders-realtime')
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'orders' },
            async (payload: any) => {
              if (!isMounted || !payload?.new?.id) return;
              const itemsData = await loadOrderItemsForOrder(payload.new.id);
              const fullOrder = normalizeOrderRecord({
                ...payload.new,
                items: itemsData,
              });
              handleNewOrderAlert(fullOrder);
            }
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'orders' },
            (payload: any) => {
              if (!isMounted || !payload?.new?.id) return;
              const patch = payload.new;
              setOrders((prev) =>
                prev.map((o) => (o.id === patch.id ? { ...o, ...patch } : o))
              );
              setSelectedOrder((prev) =>
                prev && prev.id === patch.id ? { ...prev, ...patch } : prev
              );
              setSalesSummaryOrders((prev) => {
                const updated = prev.map((o) =>
                  o.id === patch.id
                    ? {
                        ...o,
                        order_status: patch.order_status ?? o.order_status,
                        payment_status: patch.payment_status ?? o.payment_status,
                        payment_method: patch.payment_method ?? o.payment_method,
                        final_total: patch.final_total ?? o.final_total,
                      }
                    : o
                );
                setStats(computeAdminOrderStats(updated as unknown as Order[]));
                return updated;
              });
              setSalesDetailOrders((prev) =>
                prev.map((o) => (o.id === patch.id ? { ...o, ...patch } : o))
              );
            }
          )
          .on(
            'postgres_changes',
            { event: 'DELETE', schema: 'public', table: 'orders' },
            (payload: any) => {
              const deletedId = payload?.old?.id;
              if (!isMounted || !deletedId) return;
              setOrders((prev) => prev.filter((o) => o.id !== deletedId));
              setOrdersTotalCount((c) => Math.max(0, c - 1));
              setSalesSummaryOrders((prev) => {
                const updated = prev.filter((o) => o.id !== deletedId);
                setStats(computeAdminOrderStats(updated as unknown as Order[]));
                return updated;
              });
              setSalesDetailOrders((prev) => prev.filter((o) => o.id !== deletedId));
            }
          )
          .subscribe((status: string) => {
            if (isMounted) {
              setIsSseConnected(status === 'SUBSCRIBED');
            }
          });
      } catch (err) {
        console.warn('Supabase orders realtime note:', err);
      }
    };

    setupRealtime();

    const unlockOnGesture = () => {
      unlockAudio();
      window.removeEventListener('click', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
    };
    window.addEventListener('click', unlockOnGesture, { passive: true });
    window.addEventListener('keydown', unlockOnGesture, { passive: true });

    return () => {
      isMounted = false;
      setIsSseConnected(false);
      if (channel) {
        getAdminDb().then((db) => {
          if (db && channel) db.removeChannel(channel);
        });
      }
      window.removeEventListener('click', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
    };
  }, [token, handleNewOrderAlert, getAdminDb]);

  const fetchReviews = async () => {
    setIsLoadingReviews(true);
    try {
      const merged = new Map<string, OrderReview>();

      // 1. Fetch from Express backend /api/reviews/all
      if (token) {
        try {
          const resp = await fetch('/api/reviews/all', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (resp.ok) {
            const json = await resp.json();
            if (Array.isArray(json?.reviews)) {
              for (const r of json.reviews as OrderReview[]) {
                if (r?.id) merged.set(r.id, r);
              }
            }
          }
        } catch {
          // Non-fatal
        }
      }

      // 2. Also merge from Supabase reviews table if present
      const db = await getAdminDb();
      if (db) {
        const { data, error } = await db
          .from('reviews')
          .select('id, order_id, order_number, ordered_items, customer_name, rating, comment, food_taste_rating, delivery_rating, status, owner_reply, created_at')
          .order('created_at', { ascending: false })
          .limit(100);

        if (!error && Array.isArray(data)) {
          for (const r of data as OrderReview[]) {
            if (r?.id && !merged.has(r.id)) {
              merged.set(r.id, r);
            }
          }
        }
      }

      const list = Array.from(merged.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setReviews(list);
      const published = list.filter((r) => r.status === 'published').length;
      const pending = list.filter((r) => r.status === 'pending').length;
      const rejected = list.filter((r) => r.status === 'rejected').length;
      const avg =
        list.length > 0
          ? Number(
              (list.reduce((s, r) => s + Number(r.rating || 5), 0) / list.length).toFixed(1)
            )
          : 0;
      setReviewsStats({
        total: list.length,
        pending,
        published,
        rejected,
        average_rating: avg,
      });
    } catch (e) {
      console.warn('Failed to fetch reviews', e);
    } finally {
      setIsLoadingReviews(false);
    }
  };

  const handleUpdateReviewStatus = async (reviewId: string, newStatus: 'published' | 'rejected' | 'pending') => {
    try {
      if (token) {
        await fetch(`/api/reviews/${encodeURIComponent(reviewId)}/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status: newStatus }),
        }).catch(() => {});
      }
      const db = await getAdminDb();
      if (db) {
        await db.from('reviews').update({ status: newStatus }).eq('id', reviewId);
      }
      fetchReviews();
    } catch (e) {
      console.error('Failed to update review status', e);
    }
  };

  const handleSendOwnerReply = async (reviewId: string) => {
    if (!replyText.trim()) return;
    try {
      if (token) {
        await fetch(`/api/reviews/${encodeURIComponent(reviewId)}/reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reply: replyText.trim() }),
        }).catch(() => {});
      }
      const db = await getAdminDb();
      if (db) {
        await db
          .from('reviews')
          .update({
            owner_reply: replyText.trim(),
            owner_replied_at: new Date().toISOString(),
          })
          .eq('id', reviewId);
      }
      setReplyingReviewId(null);
      setReplyText('');
      fetchReviews();
    } catch (e) {
      console.error('Failed to send reply', e);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    try {
      if (token) {
        await fetch(`/api/reviews/${encodeURIComponent(reviewId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
      const db = await getAdminDb();
      if (db) {
        await db.from('reviews').delete().eq('id', reviewId);
      }
      fetchReviews();
    } catch (e) {
      console.error('Failed to delete review', e);
    }
  };

  // -------------------------------------------------------------
  // CUSTOMERS, BIRTHDAY OFFERS & NOTIFICATIONS STATE
  // -------------------------------------------------------------
  const [adminCustomers, setAdminCustomers] = useState<any[]>([]);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [customerDateFilter, setCustomerDateFilter] = useState('');
  const [customerStatusFilter, setCustomerStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [customerBirthdayFilter, setCustomerBirthdayFilter] = useState<'all' | 'today' | 'upcoming'>('all');
  const [selectedCustomerOrdersModal, setSelectedCustomerOrdersModal] = useState<{
    customer: any;
    orders: Order[];
  } | null>(null);
  const [loadingCustomerOrders, setLoadingCustomerOrders] = useState(false);
  const [togglingStatusForId, setTogglingStatusForId] = useState<string | null>(null);
  const [deleteCustomerConfirm, setDeleteCustomerConfirm] = useState<{
    id: string;
    fullName: string;
    email: string;
  } | null>(null);
  const [isDeletingCustomer, setIsDeletingCustomer] = useState(false);
  const [sendingOfferForId, setSendingOfferForId] = useState<string | null>(null);
  const [offerSuccessToast, setOfferSuccessToast] = useState<string | null>(null);
  const [newCustomerAlert, setNewCustomerAlert] = useState<{
    customerId: string;
    fullName: string;
    email: string;
    phone: string;
    registrationDate?: string;
  } | null>(null);

  // Birthday Offers Config & Stats
  const [birthdayConfig, setBirthdayConfig] = useState<BirthdayOfferConfig | null>({
    id: 'default',
    is_active: true,
    is_enabled: true,
    offer_type: 'percentage',
    discount_percentage: 20,
    discount_value: 20,
    min_order_value: 199,
    min_order_amount: 199,
    max_discount_cap: 150,
    max_discount_amount: 150,
    free_item_name: '',
    validity_days: 7,
    validity_days_before: 0,
    validity_days_after: 7,
    description: 'Happy Birthday from Sri Sathya Sai Mess! Enjoy your special birthday feast discount.',
    custom_message: 'Happy Birthday from Sri Sathya Sai Mess! Enjoy your special birthday feast discount.',
  });
  const [birthdayStats, setBirthdayStats] = useState<any>({
    total_customers: 0,
    todays_birthdays: 0,
    upcoming_birthdays_7d: 0,
    active_coupons: 0,
    redeemed_coupons: 0,
  });
  const [birthdayCoupons, setBirthdayCoupons] = useState<BirthdayCoupon[]>([]);
  const [savingBirthdayConfig, setSavingBirthdayConfig] = useState(false);
  const [birthdayConfigToast, setBirthdayConfigToast] = useState<string | null>(null);

  // Notifications Center State
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [isNotifDropdownOpen, setIsNotifDropdownOpen] = useState(false);
  const fetchNotificationsRef = useRef<(() => void) | null>(null);

  const [googleOAuthStatus, setGoogleOAuthStatus] = useState<{
    google_oauth_enabled: boolean;
    supabase_callback_url?: string;
    redirect_urls?: string[];
  } | null>(null);

  const computeDaysUntilNextBirthday = (dobStr?: string | null): number | null => {
    if (!dobStr) return null;
    const match = /^\d{4}-(\d{2})-(\d{2})/.exec(String(dobStr).trim());
    if (!match) return null;
    const m = Number(match[1]);
    const d = Number(match[2]);
    const todayIso = formatISTDateYYYYMMDD(new Date().toISOString());
    if (!todayIso) return null;
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const todayUtc = Date.UTC(ty, tm - 1, td);
    let nextBdayUtc = Date.UTC(ty, m - 1, d);
    if (nextBdayUtc < todayUtc) {
      nextBdayUtc = Date.UTC(ty + 1, m - 1, d);
    }
    return Math.round((nextBdayUtc - todayUtc) / 86400000);
  };

  const fetchCustomers = async () => {
    try {
      const db = await getAdminDb();

      const [custRes, profRes, ordRes, apiRes] = await Promise.allSettled([
        db
          ? db
              .from('customers')
              .select('id, auth_user_id, full_name, email, phone, whatsapp_number, date_of_birth, avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at')
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: [] }),
        db
          ? db
              .from('customer_profiles')
              .select('id, user_id, google_user_id, full_name, email, phone_number, date_of_birth, profile_picture, avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at')
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: [] }),
        db
          ? db
              .from('orders')
              .select('id, customer_id, customer_name, customer_email, customer_phone, final_total, order_status, created_at')
              .gte('created_at', SALES_COUNT_START_ISO)
          : Promise.resolve({ data: [] }),
        token
          ? fetch('/api/admin/customers', {
              headers: { Authorization: `Bearer ${token}` },
            }).then((r) => (r.ok ? r.json() : []))
          : Promise.resolve([]),
      ]);

      const custRows = custRes.status === 'fulfilled' && Array.isArray(custRes.value?.data) ? custRes.value.data : [];
      const profRows = profRes.status === 'fulfilled' && Array.isArray(profRes.value?.data) ? profRes.value.data : [];
      const ordRows = ordRes.status === 'fulfilled' && Array.isArray(ordRes.value?.data) ? ordRes.value.data : [];
      const apiRows = apiRes.status === 'fulfilled' && Array.isArray(apiRes.value) ? apiRes.value : [];

      const mergedList: any[] = [];
      const indexByKey = new Map<string, number>();

      const pickNonEmpty = (nextVal: any, prevVal: any) => {
        if (nextVal !== undefined && nextVal !== null && String(nextVal).trim() !== '') {
          return nextVal;
        }
        return prevVal;
      };

      const pickBetterName = (nextName: any, prevName: any) => {
        const n = String(nextName || '').trim();
        const p = String(prevName || '').trim();
        if (n && n !== 'Customer') return n;
        if (p) return p;
        return n || 'Customer';
      };

      const pickBetterEmail = (nextEmail: any, prevEmail: any) => {
        const n = String(nextEmail || '').trim().toLowerCase();
        const p = String(prevEmail || '').trim().toLowerCase();
        if (n && !isSyntheticPhoneEmail(n)) return n;
        if (p && !isSyntheticPhoneEmail(p)) return p;
        return n || p;
      };

      const upsertMergedRow = (rawRow: any) => {
        const cleanEmail = String(rawRow.email || '').trim().toLowerCase();
        const cleanPhone = String(rawRow.phone || rawRow.whatsapp_number || rawRow.phone_number || '')
          .replace(/\D/g, '')
          .slice(-10);
        const rawId = String(rawRow.id || '').trim();
        const rawAuthId = String(rawRow.auth_user_id || rawRow.user_id || '').trim();

        const candidateKeys: string[] = [];
        if (rawId) candidateKeys.push(`id:${rawId}`);
        if (rawAuthId) candidateKeys.push(`auth:${rawAuthId}`);
        if (cleanPhone.length === 10) candidateKeys.push(`phone:${cleanPhone}`);
        if (cleanEmail) candidateKeys.push(`email:${cleanEmail}`);
        if (candidateKeys.length === 0) return;

        let targetIdx: number | undefined;
        for (const k of candidateKeys) {
          if (indexByKey.has(k)) {
            targetIdx = indexByKey.get(k);
            break;
          }
        }

        const prev = targetIdx !== undefined ? mergedList[targetIdx] : {};
        const prevLastLoginMs = new Date(prev.last_login || prev.last_login_at || 0).getTime();
        const nextLastLogin = rawRow.last_login || rawRow.last_login_at || rawRow.updated_at;
        const nextLastLoginMs = new Date(nextLastLogin || 0).getTime();
        const bestLastLogin =
          nextLastLoginMs >= prevLastLoginMs
            ? nextLastLogin || prev.last_login || prev.last_login_at
            : prev.last_login || prev.last_login_at;

        const mergedRecord = {
          ...prev,
          ...rawRow,
          id: rawId || prev.id || rawAuthId || `cust_${cleanPhone || Date.now()}`,
          auth_user_id: pickNonEmpty(rawRow.auth_user_id || rawRow.user_id, prev.auth_user_id),
          full_name: pickBetterName(rawRow.full_name || rawRow.first_name, prev.full_name),
          email: pickBetterEmail(cleanEmail, prev.email),
          phone: cleanPhone || prev.phone || '',
          whatsapp_number: cleanPhone || prev.whatsapp_number || '',
          date_of_birth: pickNonEmpty(rawRow.date_of_birth, prev.date_of_birth) || '',
          avatar_url: pickNonEmpty(rawRow.avatar_url || rawRow.profile_picture, prev.avatar_url),
          account_status: (rawRow.account_status || prev.account_status || 'active') === 'inactive' ? 'inactive' : 'active',
          registration_date: pickNonEmpty(prev.registration_date, rawRow.registration_date || rawRow.created_at),
          created_at: pickNonEmpty(prev.created_at, rawRow.created_at || rawRow.registration_date),
          last_login: bestLastLogin || pickNonEmpty(rawRow.created_at, prev.created_at),
          last_login_at: bestLastLogin || pickNonEmpty(rawRow.created_at, prev.created_at),
        };

        if (targetIdx === undefined) {
          targetIdx = mergedList.length;
          mergedList.push(mergedRecord);
        } else {
          mergedList[targetIdx] = mergedRecord;
        }

        for (const k of candidateKeys) {
          indexByKey.set(k, targetIdx);
        }
        if (mergedRecord.id) indexByKey.set(`id:${mergedRecord.id}`, targetIdx);
        if (mergedRecord.auth_user_id) indexByKey.set(`auth:${mergedRecord.auth_user_id}`, targetIdx);
        if (mergedRecord.email) indexByKey.set(`email:${String(mergedRecord.email).toLowerCase()}`, targetIdx);
        const finalPhone = String(mergedRecord.phone || '').replace(/\D/g, '').slice(-10);
        if (finalPhone.length === 10) indexByKey.set(`phone:${finalPhone}`, targetIdx);
      };

      for (const row of [...apiRows, ...profRows, ...custRows]) {
        upsertMergedRow(row);
      }

      const ordersList = ordRows.length > 0 ? ordRows : orders;
      for (const o of ordersList) {
        const oEmail = (o.customer_email || '').toLowerCase().trim();
        const oPhone = String(o.customer_phone || '').replace(/\D/g, '').slice(-10);
        const hasEmail = oEmail && indexByKey.has(`email:${oEmail}`);
        const hasPhone = oPhone.length === 10 && indexByKey.has(`phone:${oPhone}`);
        const hasId = o.customer_id && indexByKey.has(`id:${o.customer_id}`);
        if (hasEmail || hasPhone || hasId || (!oEmail && oPhone.length !== 10)) continue;
        upsertMergedRow({
          id: o.customer_id || `order_cust_${o.id}`,
          full_name: o.customer_name || 'Customer',
          email: oEmail,
          phone: oPhone,
          whatsapp_number: oPhone,
          account_status: 'active',
          registration_date: o.created_at,
          created_at: o.created_at,
          last_login: o.created_at,
          last_login_at: o.created_at,
        });
      }

      const enriched = mergedList
        .map((c) => {
          const cEmail = (c.email || '').toLowerCase().trim();
          const cPhone = String(c.phone || c.whatsapp_number || '').replace(/\D/g, '').slice(-10);
          const matchingOrders = ordersList.filter((o: any) => {
            if (o.customer_id && (o.customer_id === c.id || (c.auth_user_id && o.customer_id === c.auth_user_id))) {
              return true;
            }
            if (cEmail && !isSyntheticPhoneEmail(cEmail) && o.customer_email && o.customer_email.toLowerCase().trim() === cEmail) {
              return true;
            }
            if (cPhone.length === 10 && o.customer_phone && String(o.customer_phone).replace(/\D/g, '').slice(-10) === cPhone) {
              return true;
            }
            return false;
          });
          const validOrders = matchingOrders.filter((o: any) => o.order_status !== 'cancelled');
          const totalSpent = validOrders.reduce((sum: number, o: any) => sum + Number(o.final_total || 0), 0);
          const bdayStatus = computeCustomerBirthdayStatus(c.date_of_birth) || c.birthday_status || null;
          const daysUntil = bdayStatus?.daysUntilBirthday ?? computeDaysUntilNextBirthday(c.date_of_birth);
          return {
            ...c,
            total_orders: Math.max(matchingOrders.length, Number(c.total_orders || 0)),
            total_spent: matchingOrders.length > 0 ? totalSpent : Number(c.total_spent || 0),
            birthday_status: bdayStatus,
            days_until_birthday: daysUntil,
            is_birthday_today: bdayStatus?.isToday ?? daysUntil === 0,
            is_birthday_upcoming: bdayStatus?.isUpcoming3Days ?? (daysUntil !== null && daysUntil > 0 && daysUntil <= 3),
          };
        })
        .sort((a, b) => {
          const tA = new Date(a.registration_date || a.created_at || a.last_login || 0).getTime();
          const tB = new Date(b.registration_date || b.created_at || b.last_login || 0).getTime();
          return tB - tA;
        });

      setAdminCustomers(enriched);

      const sbUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      setGoogleOAuthStatus({
        google_oauth_enabled: isSupabaseConfigured(),
        supabase_callback_url: sbUrl ? `${sbUrl}/auth/v1/callback` : undefined,
        redirect_urls: origin ? [origin, `${origin}/`] : [],
      });
    } catch (e) {
      console.warn('Failed to fetch customers:', e);
    }
  };

  const fetchCustomersRef = useRef(fetchCustomers);
  fetchCustomersRef.current = fetchCustomers;

  const fetchBirthdayData = async () => {
    try {
      const db = await getAdminDb();
      if (!db) return;

      const [{ data: cfg }, { data: coupons }, { data: custs }] = await Promise.all([
        db
          .from('birthday_offer_config')
          .select('id, is_active, offer_type, discount_percentage, fixed_discount_amount, discount_value, min_order_value, min_order_amount, max_discount_cap, max_discount_amount, free_item_name, validity_days_before, validity_days_after, description, terms')
          .eq('id', 'default')
          .maybeSingle(),
        db
          .from('birthday_coupons')
          .select('id, code, customer_id, customer_name, customer_email, customer_phone, customer_dob, valid_from, valid_until, discount_value, offer_type, min_order_amount, min_order_value, max_discount_amount, max_discount_cap, status, created_at, redeemed_at')
          .order('created_at', { ascending: false }),
        db.from('customers').select('id, date_of_birth'),
      ]);

      if (cfg) {
        setBirthdayConfig(cfg as BirthdayOfferConfig);
      }
      const couponList = Array.isArray(coupons) ? (coupons as BirthdayCoupon[]) : [];
      setBirthdayCoupons(couponList);

      const allCusts = Array.isArray(custs) && custs.length > 0 ? custs : adminCustomers;
      let todaysBirthdays = 0;
      let upcomingBirthdays7d = 0;
      for (const c of allCusts) {
        const diff = computeDaysUntilNextBirthday(c.date_of_birth);
        if (diff === 0) todaysBirthdays++;
        else if (diff !== null && diff > 0 && diff <= 7) upcomingBirthdays7d++;
      }

      setBirthdayStats({
        total_customers: allCusts.length,
        todays_birthdays: todaysBirthdays,
        birthdays_today_count: todaysBirthdays,
        upcoming_birthdays_7d: upcomingBirthdays7d,
        active_coupons: couponList.filter((cp) => cp.status === 'active').length,
        redeemed_coupons: couponList.filter((cp) => cp.status === 'redeemed').length,
      });
    } catch (e) {
      console.warn('Failed to fetch birthday config/coupons:', e);
    }
  };

  const fetchNotifications = async () => {
    try {
      const db = await getAdminDb();
      const [supaRes, apiRes] = await Promise.allSettled([
        db
          ? db
              .from('customer_notifications')
              .select('id, type, title, message, customer_id, customer_name, customer_email, customer_phone, registration_date, is_read, created_at')
              .order('created_at', { ascending: false })
              .limit(30)
          : Promise.resolve({ data: [] }),
        token
          ? fetch('/api/admin/notifications', {
              headers: { Authorization: `Bearer ${token}` },
            }).then((r) => (r.ok ? r.json() : { notifications: [] }))
          : Promise.resolve({ notifications: [] }),
      ]);

      const supaList = supaRes.status === 'fulfilled' && Array.isArray(supaRes.value?.data) ? supaRes.value.data : [];
      const apiList =
        apiRes.status === 'fulfilled' && Array.isArray(apiRes.value?.notifications)
          ? apiRes.value.notifications
          : [];

      const byId = new Map<string, AdminNotification>();
      for (const n of [...apiList, ...supaList]) {
        if (!n?.id) continue;
        const prev = byId.get(n.id);
        byId.set(n.id, prev ? { ...prev, ...n, is_read: Boolean(prev.is_read || n.is_read) } : (n as AdminNotification));
      }

      const merged = Array.from(byId.values())
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
        .slice(0, 50);

      setNotifications(merged);
      setUnreadNotifCount(merged.filter((n) => !n.is_read).length);
    } catch (e) {
      console.warn('Failed to fetch notifications:', e);
    }
  };
  fetchNotificationsRef.current = fetchNotifications;

  const fetchBirthdayReminders = async () => {
    setIsLoadingReminders(true);
    try {
      const db = await getAdminDb();
      if (!db) return;
      const { data, error } = await db
        .from('birthday_reminders')
        .select('id, customer_id, customer_name, customer_email, whatsapp_number, date_of_birth, birthday_date, birthday_year, reminder_date, reminder_type, status, whatsapp_message, notes, sent_at, created_at')
        .order('reminder_date', { ascending: false });

      if (!error && Array.isArray(data)) {
        const list = (data as any[]).map((r) => ({
          ...r,
          message: r.whatsapp_message || r.notes || '',
          birthday_year: Number(r.birthday_year || new Date().getFullYear()),
          days_until_birthday: computeDaysUntilNextBirthday(r.date_of_birth) ?? 0,
        })) as BirthdayReminder[];
        setBirthdayReminders(list);
        const pending = list.filter((r) => r.status === 'pending').length;
        setPendingRemindersCount(pending);
        setBirthdayRemindersStats({
          total: list.length,
          pending,
          sent: list.filter((r) => r.status === 'sent').length,
          upcoming_3days: list.filter((r) => r.reminder_type === '3_days_before').length,
          today: list.filter((r) => r.reminder_type === 'today').length,
        });
      }
    } catch (err) {
      console.warn('Failed to load birthday reminders:', err);
    } finally {
      setIsLoadingReminders(false);
    }
  };

  const handleRunBirthdayScan = async () => {
    setIsScanningBirthdays(true);
    setReminderToast(null);
    try {
      const db = await getAdminDb();
      if (!db) throw new Error('Supabase is not configured.');

      const { data: custRows, error: custErr } = await db
        .from('customers')
        .select('id, full_name, email, whatsapp_number, phone, date_of_birth');
      const custs = custErr ? adminCustomers.filter((c) => Boolean(c.date_of_birth)) : (custRows || []);

      const todayIso = formatISTDateYYYYMMDD(new Date().toISOString());
      const currentYear = Number(todayIso.slice(0, 4)) || new Date().getFullYear();
      let createdCount = 0;

      for (const c of custs || []) {
        const diff = computeDaysUntilNextBirthday(c.date_of_birth);
        if (diff === 0 || diff === 3) {
          const reminderType: 'today' | '3_days_before' = diff === 0 ? 'today' : '3_days_before';
          const remId = `brem_${c.id}_${currentYear}_${reminderType}`;
          const m = String(c.date_of_birth).slice(5, 7);
          const d = String(c.date_of_birth).slice(8, 10);
          const bdayDate = `${currentYear}-${m}-${d}`;
          const cleanPhone = String(c.whatsapp_number || c.phone || '').replace(/\D/g, '').slice(-10);
          const greetingText =
            reminderType === 'today'
              ? `🎉 Happy Birthday! 🎂\n\nHello ${c.full_name},\n\nWarm wishes from Sri Sathya Sai Mess! ❤️\n\nToday is your special day! Order online and enjoy your special birthday discount!`
              : `🎉 Happy Birthday in Advance! 🎂\n\nHello ${c.full_name},\n\nYour birthday is coming up in 3 days! Warm wishes from Sri Sathya Sai Mess ❤️`;

          const { error: upErr } = await db
            .from('birthday_reminders')
            .upsert(
              [
                {
                  id: remId,
                  customer_id: c.id,
                  customer_name: c.full_name,
                  customer_email: c.email,
                  whatsapp_number: cleanPhone || '0000000000',
                  date_of_birth: c.date_of_birth,
                  birthday_date: bdayDate,
                  birthday_year: currentYear,
                  reminder_type: reminderType,
                  reminder_date: todayIso,
                  status: 'pending',
                  whatsapp_link: cleanPhone
                    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(greetingText)}`
                    : null,
                  notes: greetingText,
                },
              ],
              { onConflict: 'customer_id,birthday_year,reminder_type', ignoreDuplicates: true }
            );
          if (!upErr) createdCount++;
        }
      }

      setReminderToast({
        type: 'success',
        message: `Daily birthday scan completed! ${createdCount} matching customer reminder(s) synced.`,
      });
      await fetchBirthdayReminders();
      await fetchNotifications();
      setTimeout(() => setReminderToast(null), 5000);
    } catch (err: any) {
      setReminderToast({ type: 'error', message: err.message || 'Failed to run birthday scan.' });
    } finally {
      setIsScanningBirthdays(false);
    }
  };

  const handleUpdateReminderStatus = async (id: string, newStatus: 'sent' | 'pending' | 'dismissed') => {
    try {
      const db = await getAdminDb();
      if (!db) return;
      const { error } = await db
        .from('birthday_reminders')
        .update({
          status: newStatus,
          sent_at: newStatus === 'sent' ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (!error) {
        fetchBirthdayReminders();
      }
    } catch (err) {
      console.warn('Failed to update reminder status:', err);
    }
  };

  const createBirthdayCouponInDb = async (customerObj: any): Promise<BirthdayCoupon | null> => {
    const db = await getAdminDb();
    if (!db) return null;
    const year = new Date().getFullYear();
    const couponCode = `SAIBDAY-${String(customerObj.full_name || 'VIP')
      .replace(/[^A-Za-z]/g, '')
      .toUpperCase()
      .slice(0, 4)}-${year.toString().slice(-2)}`;
    const now = new Date();
    const validDays = birthdayConfig?.validity_days || 7;
    const validUntil = new Date(now.getTime() + validDays * 86400000);
    const row: BirthdayCoupon = {
      id: `bcp_${customerObj.id}_${year}`,
      coupon_code: couponCode,
      code: couponCode,
      customer_id: customerObj.id,
      customer_name: customerObj.full_name,
      customer_email: customerObj.email,
      offer_type: birthdayConfig?.offer_type || 'percentage',
      discount_value: birthdayConfig?.discount_value || 20,
      min_order_amount: birthdayConfig?.min_order_amount || 199,
      max_discount_amount: birthdayConfig?.max_discount_amount || 150,
      free_item_name: birthdayConfig?.free_item_name || '',
      valid_from: now.toISOString(),
      valid_until: validUntil.toISOString(),
      birthday_year: year,
      status: 'active',
      created_at: now.toISOString(),
    };
    await db
      .from('birthday_coupons')
      .upsert([row], { onConflict: 'id' });
    return row;
  };

  const handleSendWhatsAppGreeting = async (rem: BirthdayReminder) => {
    const cleanPhone = (rem.whatsapp_number || '').replace(/\D/g, '').slice(-10);
    if (!cleanPhone || cleanPhone.length !== 10) {
      setReminderToast({
        type: 'error',
        message: `Please add customer's 10-digit mobile number first before opening WhatsApp.`,
      });
      setTimeout(() => setReminderToast(null), 4000);
      return;
    }

    try {
      const coupon = await createBirthdayCouponInDb({
        id: rem.customer_id,
        full_name: rem.customer_name,
        email: rem.customer_email,
      });

      const greetingText =
        rem.whatsapp_message ||
        (rem.reminder_type === 'today'
          ? `🎉 Happy Birthday! 🎂\n\nHello ${rem.customer_name},\n\nWarm wishes from Sri Sathya Sai Mess! ❤️\n\nToday is your special day! Use your exclusive birthday coupon ${coupon?.code || ''} when ordering online.\n\nWith love,\nSri Sathya Sai Mess 🍽️`
          : `🎉 Happy Birthday in Advance! 🎂\n\nHello ${rem.customer_name},\n\nWarm wishes from Sri Sathya Sai Mess! ❤️\n\nYour birthday is coming up in 3 days! Use code ${coupon?.code || ''} when ordering online.\n\nWith love,\nSri Sathya Sai Mess 🍽️`);

      const waUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(greetingText)}`;
      const a = document.createElement('a');
      a.href = waUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();

      await handleUpdateReminderStatus(rem.id, 'sent');
      fetchBirthdayData();
      setReminderToast({
        type: 'success',
        message: `Generated coupon (${coupon?.code || 'Birthday'}) & opened WhatsApp for ${rem.customer_name}!`,
      });
      setTimeout(() => setReminderToast(null), 4000);
    } catch (err) {
      console.warn('Error opening WhatsApp greeting:', err);
    }
  };

  const handleOpenCustomerOrders = async (customerId: string) => {
    setLoadingCustomerOrders(true);
    try {
      const targetCustomer = adminCustomers.find((c) => c.id === customerId) || { id: customerId };
      const cEmail = (targetCustomer.email || '').toLowerCase().trim();
      const cPhone = String(targetCustomer.phone || targetCustomer.whatsapp_number || '')
        .replace(/\D/g, '')
        .slice(-10);

      const db = await getAdminDb();
      let ordRows: any[] = [];
      if (db) {
        const custFilters: string[] = [`customer_id.eq.${customerId}`];
        if (targetCustomer.auth_user_id) custFilters.push(`customer_id.eq.${targetCustomer.auth_user_id}`);
        if (cEmail && !isSyntheticPhoneEmail(cEmail)) custFilters.push(`customer_email.ilike.${cEmail}`);
        if (cPhone.length === 10) custFilters.push(`customer_phone.ilike.%${cPhone}%`);

        const { data } = await db
          .from('orders')
          .select(getSafeOrderSelectClause(true))
          .or(custFilters.join(','))
          .order('created_at', { ascending: false })
          .limit(30);
        if (Array.isArray(data)) ordRows = data;
      }
      const sourceOrders = ordRows.length > 0 ? ordRows.map(normalizeOrderRecord) : orders;

      const matched = sourceOrders.filter((o: any) => {
        if (o.customer_id && (o.customer_id === customerId || (targetCustomer.auth_user_id && o.customer_id === targetCustomer.auth_user_id))) {
          return true;
        }
        if (cEmail && !isSyntheticPhoneEmail(cEmail) && o.customer_email && o.customer_email.toLowerCase().trim() === cEmail) {
          return true;
        }
        if (cPhone.length === 10 && o.customer_phone && String(o.customer_phone).replace(/\D/g, '').slice(-10) === cPhone) {
          return true;
        }
        return false;
      });

      setSelectedCustomerOrdersModal({
        customer: targetCustomer,
        orders: matched,
      });
    } catch (e) {
      console.warn('Failed to fetch customer orders:', e);
    } finally {
      setLoadingCustomerOrders(false);
    }
  };

  const handleToggleCustomerStatus = async (customerId: string, nextStatus: 'active' | 'inactive') => {
    setTogglingStatusForId(customerId);
    try {
      const db = await getAdminDb();
      const target = adminCustomers.find((c) => c.id === customerId);
      const ops: PromiseLike<any>[] = [];
      if (db) {
        ops.push(db.from('customers').update({ account_status: nextStatus }).eq('id', customerId));
        ops.push(db.from('customer_profiles').update({ account_status: nextStatus }).eq('id', customerId));
        if (target?.email) {
          ops.push(db.from('customers').update({ account_status: nextStatus }).eq('email', target.email));
          ops.push(db.from('customer_profiles').update({ account_status: nextStatus }).eq('email', target.email));
        }
      }
      if (token) {
        ops.push(
          fetch(`/api/admin/customers/${encodeURIComponent(customerId)}/status`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ account_status: nextStatus }),
          }).catch(() => {})
        );
      }
      await Promise.allSettled(ops);
      setOfferSuccessToast(`Customer account marked ${nextStatus}.`);
      fetchCustomers();
      if (selectedCustomerOrdersModal?.customer?.id === customerId) {
        setSelectedCustomerOrdersModal((prev) =>
          prev ? { ...prev, customer: { ...prev.customer, account_status: nextStatus } } : null
        );
      }
      setTimeout(() => setOfferSuccessToast(null), 4000);
    } catch (e) {
      console.warn('Failed to toggle customer status:', e);
    } finally {
      setTogglingStatusForId(null);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteCustomerConfirm) return;
    setIsDeletingCustomer(true);
    try {
      const targetId = deleteCustomerConfirm.id;
      const targetEmail = deleteCustomerConfirm.email;
      const db = await getAdminDb();
      const ops: PromiseLike<any>[] = [];
      if (db) {
        ops.push(db.from('customers').delete().eq('id', targetId));
        ops.push(db.from('customer_profiles').delete().eq('id', targetId));
        if (targetEmail) {
          ops.push(db.from('customers').delete().eq('email', targetEmail));
          ops.push(db.from('customer_profiles').delete().eq('email', targetEmail));
        }
      }
      if (token) {
        ops.push(
          fetch(`/api/admin/customers/${encodeURIComponent(targetId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {})
        );
      }
      await Promise.allSettled(ops);
      setOfferSuccessToast('Customer permanently deleted.');
      setDeleteCustomerConfirm(null);
      if (selectedCustomerOrdersModal?.customer?.id === targetId) {
        setSelectedCustomerOrdersModal(null);
      }
      fetchCustomers();
      setTimeout(() => setOfferSuccessToast(null), 4500);
    } catch (e) {
      console.warn('Failed to delete customer:', e);
    } finally {
      setIsDeletingCustomer(false);
    }
  };

  const handleSendManualBirthdayOffer = async (customerId: string) => {
    setSendingOfferForId(customerId);
    setOfferSuccessToast(null);
    try {
      const cust = adminCustomers.find((c) => c.id === customerId);
      if (!cust) return;
      const coupon = await createBirthdayCouponInDb(cust);
      setOfferSuccessToast(
        `Birthday coupon ${coupon?.code || ''} activated for ${cust.full_name}!`
      );
      fetchCustomers();
      fetchBirthdayData();
      setTimeout(() => setOfferSuccessToast(null), 5000);
    } catch (e: any) {
      console.warn('Failed to send offer:', e);
    } finally {
      setSendingOfferForId(null);
    }
  };

  const handleSaveBirthdayConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!birthdayConfig) return;
    setSavingBirthdayConfig(true);
    setBirthdayConfigToast(null);
    try {
      const db = await getAdminDb();
      if (!db) return;
      const { data, error } = await db
        .from('birthday_offer_config')
        .upsert([{ ...birthdayConfig, id: 'default' }], { onConflict: 'id' })
        .select('id, is_active, offer_type, discount_percentage, fixed_discount_amount, discount_value, min_order_value, min_order_amount, max_discount_cap, max_discount_amount, free_item_name, validity_days_before, validity_days_after, description, terms')
        .single();
      if (!error) {
        setBirthdayConfigToast('Birthday offer configuration saved successfully!');
        if (data) setBirthdayConfig(data as BirthdayOfferConfig);
        fetchBirthdayData();
        setTimeout(() => setBirthdayConfigToast(null), 4000);
      }
    } catch (e) {
      console.warn('Failed to save birthday config:', e);
    } finally {
      setSavingBirthdayConfig(false);
    }
  };

  const handleMarkNotifRead = async (id: string) => {
    try {
      const db = await getAdminDb();
      if (!db) return;
      await db.from('customer_notifications').update({ is_read: true }).eq('id', id);
      fetchNotifications();
    } catch (e) {
      console.warn('Error marking notif read:', e);
    }
  };

  const handleMarkAllNotifsRead = async () => {
    try {
      const db = await getAdminDb();
      if (!db) return;
      await db.from('customer_notifications').update({ is_read: true }).eq('is_read', false);
      fetchNotifications();
    } catch (e) {
      console.warn('Error marking all notifs read:', e);
    }
  };

  const handleDeleteNotif = async (id: string) => {
    try {
      const db = await getAdminDb();
      if (!db) return;
      await db.from('customer_notifications').delete().eq('id', id);
      fetchNotifications();
    } catch (e) {
      console.warn('Error deleting notif:', e);
    }
  };

  const fetchApiSettings = async () => {
    setLoadingApiSettings(true);
    try {
      setApiConfigs([
        {
          provider: 'supabase',
          display_name: 'Supabase Database & Auth',
          is_enabled: isSupabaseConfigured(),
          is_configured: isSupabaseConfigured(),
          masked_fields: {
            VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL ? 'Configured' : 'Missing',
            VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY ? 'Configured' : 'Missing',
          },
          source: isSupabaseConfigured() ? 'environment' : 'not_configured',
        },
        {
          provider: 'razorpay',
          display_name: 'Razorpay Gateway (Netlify Functions)',
          is_enabled: true,
          is_configured: false,
          masked_fields: {
            RAZORPAY_KEY_ID: 'Set in Netlify Site Settings -> Environment Variables',
            RAZORPAY_KEY_SECRET: 'Set in Netlify Site Settings -> Environment Variables (Server Only)',
          },
          source: 'environment',
        },
        {
          provider: 'google_maps',
          display_name: 'Google Maps Distance & Places',
          is_enabled: true,
          is_configured: Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY),
          masked_fields: {
            VITE_GOOGLE_MAPS_API_KEY: import.meta.env.VITE_GOOGLE_MAPS_API_KEY ? 'Configured' : 'Using OpenStreetMap/OSRM Fallback',
          },
          source: import.meta.env.VITE_GOOGLE_MAPS_API_KEY ? 'environment' : 'not_configured',
        },
      ]);
    } finally {
      setLoadingApiSettings(false);
    }
  };

  const handleSaveApi = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingApi(true);
    setApiToast({
      type: 'success',
      message:
        'For static Netlify hosting, secret API keys (RAZORPAY_KEY_SECRET, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_MAPS_API_KEY) must be configured in Netlify Site settings > Environment variables.',
    });
    setApiFormData({});
    setIsSavingApi(false);
  };

  const handleToggleApi = async (_provider: ApiProviderKey, _currentStatus: boolean) => {
    setIsTogglingApi(false);
    setApiToast({
      type: 'success',
      message: 'API keys are managed via Netlify Environment Variables for production security.',
    });
  };

  const handleTestApi = async (provider: ApiProviderKey) => {
    setIsTestingApi(true);
    setApiTestResult(null);
    try {
      if (provider === 'supabase') {
        const db = await getAdminDb();
        const { error } = db ? await db.from('restaurants').select('id').limit(1) : { error: { message: 'Missing env vars' } };
        setApiTestResult({
          success: !error,
          message: !error ? 'Supabase connection verified!' : `Supabase check failed: ${error.message}`,
        });
      } else {
        setApiTestResult({
          success: true,
          message: 'Configured via Netlify Environment Variables & Netlify Functions.',
        });
      }
    } finally {
      setIsTestingApi(false);
    }
  };

  const handleDeleteApi = async () => {
    setApiDeleteConfirmProvider(null);
    setApiToast({
      type: 'success',
      message: 'Manage or remove keys directly in Netlify Site settings > Environment variables.',
    });
  };

  const fetchDeliveryPricing = async () => {
    setIsLoadingPricing(true);
    try {
      const db = await getAdminDb();
      if (!db) return;

      let data: any = null;
      let restData: any = null;

      try {
        const [pRes, rRes] = await Promise.all([
          db
            .from('delivery_pricing_config')
            .select(
              'id, tiers, above_10km_mode, above_10km_flat_fee, above_10km_per_km_rate, above_10km_message, delivery_charge, max_delivery_km, radius_restriction_enabled, updated_at'
            )
            .eq('id', 'default')
            .maybeSingle(),
          db
            .from('restaurants')
            .select('max_delivery_meters, max_delivery_km, delivery_charge, rate_per_km')
            .limit(1)
            .maybeSingle(),
        ]);
        if (!pRes.error) data = pRes.data;
        if (!rRes.error) restData = rRes.data;
      } catch {}

      if (!data) {
        const [pLegacy, rLegacy] = await Promise.all([
          db
            .from('delivery_pricing_config')
            .select(
              'id, tiers, above_10km_mode, above_10km_flat_fee, above_10km_per_km_rate, above_10km_message, updated_at'
            )
            .eq('id', 'default')
            .maybeSingle(),
          db
            .from('restaurants')
            .select('max_delivery_meters, rate_per_km')
            .limit(1)
            .maybeSingle(),
        ]);
        data = pLegacy.data;
        restData = restData || rLegacy.data;
      }

      const resolvedFlatCharge = Number(
        data?.delivery_charge ??
          data?.above_10km_flat_fee ??
          restData?.delivery_charge ??
          39
      );
      const resolvedMaxKm = Number(
        data?.max_delivery_km ??
          restData?.max_delivery_km ??
          (restData?.max_delivery_meters > 0
            ? Number(restData.max_delivery_meters) / 1000
            : 10)
      );

      setDeliveryPricing({
        ...(data || {
          id: 'default',
          tiers: [],
          above_10km_mode: 'flat_fee',
          above_10km_flat_fee: 39,
          above_10km_per_km_rate: 0,
        }),
        delivery_charge: Number.isFinite(resolvedFlatCharge) && resolvedFlatCharge >= 0 ? Math.round(resolvedFlatCharge) : 39,
        flat_delivery_charge: Number.isFinite(resolvedFlatCharge) && resolvedFlatCharge >= 0 ? Math.round(resolvedFlatCharge) : 39,
        max_delivery_km: Number.isFinite(resolvedMaxKm) && resolvedMaxKm > 0 ? resolvedMaxKm : 10,
        max_delivery_radius_km: Number.isFinite(resolvedMaxKm) && resolvedMaxKm > 0 ? resolvedMaxKm : 10,
        radius_restriction_enabled: true,
        pricing_mode: 'flat',
        rate_per_km: 0,
      } as DeliveryPricingConfig);
    } catch (err) {
      console.warn('Failed to load delivery pricing config:', err);
    } finally {
      setIsLoadingPricing(false);
    }
  };

  const handleSaveDeliveryPricing = async () => {
    if (!deliveryPricing) return;
    setIsSavingPricing(true);
    setPricingToast(null);
    try {
      const db = await getAdminDb();
      if (!db) throw new Error('Supabase is not configured.');
      const nextFlatCharge = Math.max(
        0,
        Math.round(
          Number(
            (deliveryPricing as any).delivery_charge ??
              (deliveryPricing as any).flat_delivery_charge ??
              deliveryPricing.above_10km_flat_fee ??
              39
          )
        )
      );
      const nextMaxKmRaw = Number(
        (deliveryPricing as any).max_delivery_km ??
          deliveryPricing.max_delivery_radius_km ??
          10
      );
      const nextMaxKm = Number.isFinite(nextMaxKmRaw) && nextMaxKmRaw > 0 ? nextMaxKmRaw : 10;
      const now = new Date().toISOString();

      // Sync via Express server endpoint if available so disk config + Supabase stay aligned
      if (token) {
        try {
          await fetch('/api/admin/delivery-pricing', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
          body: JSON.stringify({
            delivery_charge: 0,
            flat_delivery_charge: 0,
            rate_per_km:
              Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km) > 0
                ? Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km)
                : 7,
            max_delivery_km: 0,
            max_delivery_radius_km: 0,
            radius_restriction_enabled: false,
            above_10km_flat_fee: 0,
            above_10km_per_km_rate:
              Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km) > 0
                ? Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km)
                : 7,
            above_10km_mode: 'per_km',
            pricing_mode: 'per_km_round',
            tiers: [],
            above_10km_message:
              'Doorstep delivery available from Alair at ₹7 per km (no distance limit).',
          }),
        });
        } catch {}
      }

      let savedData: any = null;
      let saveError: any = null;

      const effectiveSaveRate =
        Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km) > 0
          ? Number(deliveryPricing.above_10km_per_km_rate || deliveryPricing.rate_per_km)
          : 7;

      const extendedRow = {
        id: 'default',
        tiers: [],
        above_10km_mode: 'per_km',
        above_10km_flat_fee: 0,
        above_10km_per_km_rate: effectiveSaveRate,
        above_10km_message:
          `Doorstep delivery available from Alair at ₹${effectiveSaveRate} per km (no distance limit).`,
        delivery_charge: 0,
        max_delivery_km: null,
        radius_restriction_enabled: false,
        updated_at: now,
      };

      const extRes = await db
        .from('delivery_pricing_config')
        .upsert([extendedRow], { onConflict: 'id' })
        .select('*')
        .single();

      if (!extRes.error && extRes.data) {
        savedData = extRes.data;
      } else {
        // Fallback if new SQL migration columns aren't applied yet in Supabase
        const legacyRes = await db
          .from('delivery_pricing_config')
          .upsert(
            [
              {
                id: 'default',
                tiers: deliveryPricing.tiers || [],
                above_10km_mode: 'flat_fee',
                above_10km_flat_fee: nextFlatCharge,
                above_10km_per_km_rate: 0,
                above_10km_message: extendedRow.above_10km_message,
                updated_at: now,
              },
            ],
            { onConflict: 'id' }
          )
          .select(
            'id, tiers, above_10km_mode, above_10km_flat_fee, above_10km_per_km_rate, above_10km_message, updated_at'
          )
          .single();
        savedData = legacyRes.data;
        saveError = legacyRes.error;
      }

      // Sync restaurants table max_delivery_meters & delivery_charge
      try {
        const { data: restRow } = await db.from('restaurants').select('id').limit(1).maybeSingle();
        if (restRow?.id) {
          const restExt = await db
            .from('restaurants')
            .update({
              delivery_charge: nextFlatCharge,
              max_delivery_km: nextMaxKm,
              max_delivery_meters: Math.round(nextMaxKm * 1000),
              rate_per_km: 0,
              updated_at: now,
            })
            .eq('id', restRow.id);
          if (restExt.error) {
            await db
              .from('restaurants')
              .update({
                max_delivery_meters: Math.round(nextMaxKm * 1000),
                rate_per_km: 0,
                updated_at: now,
              })
              .eq('id', restRow.id);
          }
        }
      } catch {}

      if (!saveError && savedData) {
        setDeliveryPricing({
          ...(savedData as DeliveryPricingConfig),
          delivery_charge: nextFlatCharge,
          flat_delivery_charge: nextFlatCharge,
          max_delivery_km: nextMaxKm,
          max_delivery_radius_km: nextMaxKm,
          radius_restriction_enabled: true,
          pricing_mode: 'flat',
          rate_per_km: 0,
        } as DeliveryPricingConfig);
        window.dispatchEvent(new CustomEvent('sai_mess_delivery_config_updated'));
        setPricingToast({
          type: 'success',
          message: `Saved! Flat delivery charge ₹${nextFlatCharge} within ${nextMaxKm} km radius.`,
        });
        setTimeout(() => setPricingToast(null), 5000);
      } else {
        setPricingToast({
          type: 'error',
          message: saveError?.message || 'Failed to save delivery settings.',
        });
      }
    } catch (err: any) {
      setPricingToast({
        type: 'error',
        message: err.message || 'Error saving delivery settings.',
      });
    } finally {
      setIsSavingPricing(false);
    }
  };

  const fetchRestaurantOriginConfig = async () => {
    try {
      const db = await getAdminDb();
      if (!db) return;
      const { data } = await db
        .from('restaurants')
        .select('id, name, address, place_id, maps_url, latitude, longitude, max_delivery_meters, rate_per_km, is_active, updated_at')
        .limit(1)
        .maybeSingle();
      if (data) {
        setRestaurantConfig((prev) => ({ ...prev, ...data }));
      }
    } catch (err) {
      console.warn('Failed to fetch restaurant origin config:', err);
    }
  };

  const fetchAdminLocations = async () => {
    setIsLoadingLocations(true);
    try {
      const db = await getAdminDb();
      if (!db) return;
      const { data } = await db
        .from('customer_locations')
        .select('id, customer_id, device_id, customer_name, mobile_number, latitude, longitude, delivery_address, city, pincode, state, gps_accuracy, location_permission_status, location_updated_at, google_maps_url, source')
        .order('location_updated_at', { ascending: false })
        .limit(100);
      if (Array.isArray(data)) {
        setAdminCustomerLocations(data as CustomerLocationRecord[]);
      }
    } catch (err) {
      console.warn('Failed to fetch saved customer locations:', err);
    } finally {
      setIsLoadingLocations(false);
    }
  };

  const handleResolveMapsLink = async () => {
    if (!restaurantConfig.maps_url?.trim()) return;
    setIsResolvingLink(true);
    setOriginToast(null);
    try {
      const urlText = restaurantConfig.maps_url.trim();
      const atMatch = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(urlText);
      const qMatch = /[?&](?:q|ll|center)=(-?\d+\.\d+),(-?\d+\.\d+)/.exec(urlText);
      const match = atMatch || qMatch;

      if (match) {
        const lat = parseFloat(match[1]);
        const lng = parseFloat(match[2]);
        setRestaurantConfig((prev) => ({
          ...prev,
          latitude: lat,
          longitude: lng,
        }));
        setOriginToast({
          type: 'success',
          message: `Coordinates extracted (${lat.toFixed(6)}, ${lng.toFixed(6)}). Click Save Restaurant Location to persist.`,
        });
      } else {
        setOriginToast({
          type: 'error',
          message:
            'Short URLs cannot be expanded client-side. Click or drag the amber pin on the map (or paste full Google Maps URL with @lat,lng) and click Save.',
        });
      }
    } finally {
      setIsResolvingLink(false);
    }
  };

  const handleSaveRestaurantOrigin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSavingOrigin(true);
    setOriginToast(null);
    try {
      const db = await getAdminDb();
      if (!db) throw new Error('Supabase is not configured.');
      const { data: existing } = await db.from('restaurants').select('id').limit(1).maybeSingle();
      const targetId = existing?.id || restaurantConfig.id || 'sri-sathya-sai-mess';
      const now = new Date().toISOString();

      const { data, error } = await db
        .from('restaurants')
        .upsert(
          [
            {
              id: targetId,
              name: restaurantConfig.name,
              address: restaurantConfig.address,
              place_id: restaurantConfig.place_id || null,
              maps_url: restaurantConfig.maps_url || null,
              latitude: Number(restaurantConfig.latitude),
              longitude: Number(restaurantConfig.longitude),
              rate_per_km: Number(restaurantConfig.rate_per_km || 7),
              is_active: true,
              updated_at: now,
            },
          ],
          { onConflict: 'id' }
        )
        .select('id, name, address, place_id, maps_url, latitude, longitude, max_delivery_meters, rate_per_km, is_active, updated_at')
        .single();

      if (!error && data) {
        setRestaurantConfig((prev) => ({ ...prev, ...data }));
        window.dispatchEvent(new CustomEvent('sai_mess_delivery_config_updated'));
        setOriginToast({
          type: 'success',
          message: 'Restaurant fixed location saved permanently in Supabase!',
        });
        setTimeout(() => setOriginToast(null), 5000);
      } else {
        setOriginToast({
          type: 'error',
          message: error?.message || 'Failed to save restaurant location.',
        });
      }
    } catch (err: any) {
      setOriginToast({
        type: 'error',
        message: err?.message || 'Error saving restaurant location.',
      });
    } finally {
      setIsSavingOrigin(false);
    }
  };

  const handleRetryWhatsApp = async (orderId: string) => {
    setIsRetryingWhatsAppId(orderId);
    setWhatsappRetryToast(null);
    try {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (!targetOrder) return;
      const waUrl = buildOwnerWhatsAppOrderUrl(targetOrder);
      const a = document.createElement('a');
      a.href = waUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();

      const db = await getAdminDb();
      const now = new Date().toISOString();
      if (db) {
        await db
          .from('orders')
          .update({ whatsapp_status: 'sent', whatsapp_sent_at: now, updated_at: now })
          .eq('id', orderId);
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, whatsapp_status: 'sent', whatsapp_sent_at: now } : o
        )
      );
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder((prev) =>
          prev ? { ...prev, whatsapp_status: 'sent', whatsapp_sent_at: now } : prev
        );
      }
      setWhatsappRetryToast({
        type: 'success',
        message: 'WhatsApp notification opened with order details & Google Maps pin!',
      });
    } catch (err: any) {
      setWhatsappRetryToast({
        type: 'error',
        message: err.message || 'Error opening WhatsApp notification.',
      });
    } finally {
      setIsRetryingWhatsAppId(null);
    }
  };

  // Owner Promo Coupons: Fetch, Generate, Create, Toggle Status, Delete
  const fetchPromoCoupons = async (showLoading = false) => {
    if (showLoading) setLoadingPromoCoupons(true);
    try {
      if (token) {
        const res = await fetch('/api/admin/promo-coupons', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setPromoCoupons(data);
            return;
          }
        }
      }
      const db = await getAdminDb();
      if (db) {
        const { data } = await db
          .from('promo_coupons')
          .select('id, code, description, offer_type, discount_value, min_order_value, max_discount_cap, valid_from, valid_until, valid_days, max_uses, usage_count, status, created_at')
          .order('created_at', { ascending: false });
        if (Array.isArray(data)) {
          setPromoCoupons(data as PromoCoupon[]);
        }
      }
    } catch (err) {
      console.warn('Failed to fetch promo coupons:', err);
    } finally {
      if (showLoading) setLoadingPromoCoupons(false);
    }
  };

  const openCreateCouponModal = () => {
    const todayIst = formatISTDateYYYYMMDD(new Date().toISOString());
    setCouponModalError(null);
    setCouponForm({
      code: '',
      offer_type: 'percentage',
      offer_amount: '',
      valid_days: 7,
      valid_from: todayIst,
      min_order_value: '',
      max_discount_cap: '',
      max_uses: '',
      description: '',
    });
    setIsCreateCouponModalOpen(true);
  };

  const calculatedExpiryYYYYMMDD = useMemo(
    () => addDaysToYYYYMMDD(couponForm.valid_from, Math.max(1, Number(couponForm.valid_days) || 1)),
    [couponForm.valid_from, couponForm.valid_days]
  );

  const calculatedStartBreakdown = useMemo(
    () => parseDateBreakdown(couponForm.valid_from),
    [couponForm.valid_from]
  );

  const calculatedExpiryBreakdown = useMemo(
    () => parseDateBreakdown(calculatedExpiryYYYYMMDD),
    [calculatedExpiryYYYYMMDD]
  );

  const handleCreatePromoCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCouponModalError(null);

    const cleanCode = couponForm.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2) {
      setCouponModalError('Please enter a coupon code (at least 2 letters or numbers).');
      return;
    }

    const parsedOffer = Number(couponForm.offer_amount);
    if (!couponForm.offer_amount.trim() || !Number.isFinite(parsedOffer) || parsedOffer <= 0) {
      setCouponModalError('Please enter how much offer to give in the offer blank.');
      return;
    }
    if (couponForm.offer_type === 'percentage' && parsedOffer > 100) {
      setCouponModalError('Percentage offer cannot exceed 100%.');
      return;
    }

    const parsedDays = Math.round(Number(couponForm.valid_days));
    if (!Number.isFinite(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
      setCouponModalError('Please select validity between 1 and 3650 days.');
      return;
    }

    setCreatingCoupon(true);
    try {
      const res = await fetch('/api/admin/promo-coupons', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          code: cleanCode,
          offer_type: couponForm.offer_type,
          discount_value: parsedOffer,
          valid_days: parsedDays,
          valid_from: couponForm.valid_from,
          min_order_value: couponForm.min_order_value ? Number(couponForm.min_order_value) : 0,
          max_discount_cap:
            couponForm.offer_type === 'percentage' && couponForm.max_discount_cap
              ? Number(couponForm.max_discount_cap)
              : 0,
          max_uses: couponForm.max_uses ? Number(couponForm.max_uses) : null,
          description: couponForm.description.trim(),
        }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        setCouponModalError(
          `Server returned an invalid response (HTTP ${res.status}). Check that /api routes are deployed on Vercel.`
        );
        return;
      }
      if (!res.ok) {
        setCouponModalError(data?.error || `Could not create coupon (HTTP ${res.status}).`);
        return;
      }

      if (data?.coupon) {
        setPromoCoupons((prev) => [data.coupon, ...prev.filter((c) => c.id !== data.coupon.id)]);
      } else {
        await fetchPromoCoupons(false);
      }

      setIsCreateCouponModalOpen(false);
      setActiveTab('coupons');
      setCouponActionToast({
        type: 'success',
        message: `Coupon ${cleanCode} created! Valid for ${parsedDays} days until ${calculatedExpiryBreakdown.fullFormatted}.`,
      });
      setTimeout(() => setCouponActionToast(null), 5000);
    } catch (err: any) {
      setCouponModalError(err?.message || 'Failed to create coupon.');
    } finally {
      setCreatingCoupon(false);
    }
  };

  const handleTogglePromoCouponStatus = async (coupon: PromoCoupon) => {
    const nextStatus = coupon.status === 'active' ? 'inactive' : 'active';
    try {
      const res = await fetch(`/api/admin/promo-coupons/${encodeURIComponent(coupon.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        setCouponActionToast({
          type: 'error',
          message: `Server returned an invalid response (HTTP ${res.status}).`,
        });
        setTimeout(() => setCouponActionToast(null), 4000);
        return;
      }
      if (res.ok && data?.coupon) {
        setPromoCoupons((prev) => prev.map((c) => (c.id === coupon.id ? data.coupon : c)));
        setCouponActionToast({
          type: 'success',
          message: `Coupon ${coupon.code} marked ${data.coupon.status}.`,
        });
        setTimeout(() => setCouponActionToast(null), 3500);
      } else {
        setCouponActionToast({
          type: 'error',
          message: data?.error || 'Could not update coupon status.',
        });
        setTimeout(() => setCouponActionToast(null), 4000);
      }
    } catch (err) {
      console.warn('Failed to toggle coupon status:', err);
    }
  };

  const handleConfirmDeleteCoupon = async () => {
    if (!deletingCouponConfirm) return;
    setIsDeletingCoupon(true);
    try {
      const res = await fetch(
        `/api/admin/promo-coupons/${encodeURIComponent(deletingCouponConfirm.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (res.ok) {
        const deletedCode = deletingCouponConfirm.code;
        setPromoCoupons((prev) => prev.filter((c) => c.id !== deletingCouponConfirm.id));
        setDeletingCouponConfirm(null);
        setCouponActionToast({
          type: 'success',
          message: `Coupon ${deletedCode} deleted permanently.`,
        });
        setTimeout(() => setCouponActionToast(null), 4000);
      }
    } catch (err) {
      console.warn('Failed to delete coupon:', err);
    } finally {
      setIsDeletingCoupon(false);
    }
  };

  const handleCopyCouponCode = (code: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(code);
      setCopiedCouponCode(code);
      setTimeout(() => setCopiedCouponCode(null), 2000);
    }
  };

  // Debounce order search query to avoid querying on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchOrderQuery(searchOrderQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchOrderQuery]);

  // Reset pagination to page 0 when filters change
  useEffect(() => {
    setOrdersPage(0);
  }, [statusFilter, paymentStatusFilter, paymentMethodFilter, dateFilter, debouncedSearchOrderQuery]);

  // Initial mount: load only lightweight stats, initial notifications, and delivery/origin config
  useEffect(() => {
    fetchNotifications();
    fetchDeliveryPricing();
    fetchRestaurantOriginConfig();
  }, []);

  // Load paginated orders when page or filters change
  useEffect(() => {
    fetchDashboardData(true, true);
  }, [ordersPage, statusFilter, paymentStatusFilter, paymentMethodFilter, dateFilter, debouncedSearchOrderQuery]);

  // Lazy-load secondary tabs only when opened (and stats detail when viewing Sales & Stats)
  useEffect(() => {
    if (activeTab === 'stats') {
      fetchSalesDetailForView();
      return;
    }
    if (loadedTabsRef.current.has(activeTab)) return;
    loadedTabsRef.current.add(activeTab);

    if (activeTab === 'reviews') {
      fetchReviews();
    } else if (activeTab === 'customers') {
      fetchCustomers();
    } else if (activeTab === 'birthday-offers') {
      fetchBirthdayData();
    } else if (activeTab === 'coupons') {
      fetchPromoCoupons(true);
    } else if (activeTab === 'birthday-reminders') {
      fetchBirthdayReminders();
    } else if (activeTab === 'delivery-settings') {
      fetchAdminLocations();
    } else if (activeTab === 'api-settings') {
      fetchApiSettings();
    }
  }, [activeTab, fetchSalesDetailForView]);

  // Supabase Realtime listener on customer_profiles, customers & customer_notifications
  useEffect(() => {
    if (!token) return;
    let isMounted = true;
    let channel: any = null;

    const setupCustomerRealtime = async () => {
      const db = await getAdminDb();
      if (!db || !isMounted) return;
      try {
        channel = db
          .channel('admin-customer-management-realtime')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'customer_profiles' },
            () => {
              fetchCustomersRef.current();
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'customers' },
            () => {
              fetchCustomersRef.current();
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'customer_notifications' },
            (payload: any) => {
              fetchNotificationsRef.current?.();
              if (payload?.eventType === 'INSERT' && payload?.new?.type === 'new_customer') {
                setNewCustomerAlert({
                  customerId: payload.new.customer_id || '',
                  fullName: payload.new.customer_name || 'New Customer',
                  email: payload.new.customer_email || '',
                  phone: payload.new.customer_phone || '',
                  registrationDate: payload.new.registration_date || payload.new.created_at,
                });
              }
            }
          )
          .subscribe();
      } catch {
        // ignore realtime note
      }
    };

    setupCustomerRealtime();

    return () => {
      isMounted = false;
      if (channel) {
        getAdminDb().then((db) => {
          if (db && channel) db.removeChannel(channel);
        });
      }
    };
  }, [token, getAdminDb]);

  useEffect(() => {
    setOrderStatusFeedback(null);
  }, [selectedOrder?.id]);

  // Update Order Status Handler (Verified hybrid Supabase + server persistence)
  const handleUpdateOrderStatus = async (orderId: string, newStatus: OrderStatus) => {
    setIsUpdatingOrderStatus(true);
    setOrderStatusFeedback(null);
    try {
      const targetOrder =
        orders.find((o) => o.id === orderId) ||
        (selectedOrder?.id === orderId ? selectedOrder : null);
      const res = await updateOrderStatusDetailed(
        orderId,
        newStatus,
        targetOrder?.order_number
      );
      if (res.ok) {
        const now = new Date().toISOString();
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, order_status: newStatus, updated_at: now } : o
          )
        );
        setSalesSummaryOrders((prev) => {
          const updated = prev.map((o) =>
            o.id === orderId ? { ...o, order_status: newStatus } : o
          );
          setStats(computeAdminOrderStats(updated as unknown as Order[]));
          return updated;
        });
        setSalesDetailOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, order_status: newStatus, updated_at: now } : o
          )
        );
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder((prev) =>
            prev ? { ...prev, order_status: newStatus, updated_at: now } : prev
          );
        }
        setOrderStatusFeedback({
          type: 'success',
          message: `Order status updated to "${newStatus.replace(/_/g, ' ')}" — customer view synced.`,
        });
      } else {
        setOrderStatusFeedback({
          type: 'error',
          message: res.error || 'Could not update order status in database.',
        });
      }
    } catch (e: any) {
      console.error('Failed to update status', e);
      setOrderStatusFeedback({
        type: 'error',
        message: e?.message || 'Failed to update order status.',
      });
    } finally {
      setIsUpdatingOrderStatus(false);
    }
  };

  const handleQuickStatusAdvance = async (ord: Order, nextStatus: OrderStatus) => {
    if (quickUpdatingOrderId) return;
    setQuickUpdatingOrderId(ord.id);
    try {
      await handleUpdateOrderStatus(ord.id, nextStatus);
    } finally {
      setQuickUpdatingOrderId(null);
    }
  };

  const openPrintReceipt = async (ord: Order, mode: 'kot' | 'bill') => {
    let enrichedOrder = ord;
    if (!ord.items || ord.items.length === 0) {
      try {
        const itemsData = await loadOrderItemsForOrder(ord.id);
        if (itemsData.length > 0) {
          enrichedOrder = { ...ord, items: itemsData };
        }
      } catch {}
    }
    setPrintReceiptState({ order: enrichedOrder, mode });
  };

  // Update Payment Status Handler
  const handleUpdatePaymentStatus = async (
    orderId: string,
    newPaymentStatus: 'pending' | 'paid' | 'failed' | 'refunded'
  ) => {
    try {
      const targetOrder =
        orders.find((o) => o.id === orderId) ||
        (selectedOrder?.id === orderId ? selectedOrder : null);
      const res = await updateOrderPaymentStatusDetailed(
        orderId,
        newPaymentStatus,
        targetOrder?.order_number
      );

      if (res.ok) {
        const now = new Date().toISOString();
        const verifiedAt = newPaymentStatus === 'paid' ? now : undefined;
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  payment_status: newPaymentStatus,
                  ...(verifiedAt ? { payment_verified_at: verifiedAt } : {}),
                  updated_at: now,
                }
              : o
          )
        );
        setSalesSummaryOrders((prev) => {
          const updated = prev.map((o) =>
            o.id === orderId ? { ...o, payment_status: newPaymentStatus } : o
          );
          setStats(computeAdminOrderStats(updated as unknown as Order[]));
          return updated;
        });
        setSalesDetailOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  payment_status: newPaymentStatus,
                  ...(verifiedAt ? { payment_verified_at: verifiedAt } : {}),
                  updated_at: now,
                }
              : o
          )
        );
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder((prev) =>
            prev
              ? {
                  ...prev,
                  payment_status: newPaymentStatus,
                  ...(verifiedAt ? { payment_verified_at: verifiedAt } : {}),
                  updated_at: now,
                }
              : prev
          );
        }
      }
    } catch (e) {
      console.error('Failed to update payment status', e);
    }
  };

  const handleCopyId = (text: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedId(text);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  // Toggle Food Item Availability with live database persistence
  const handleToggleItemAvailability = async (item: FoodItem) => {
    try {
      await updateFoodItem(item.id, { is_available: !item.is_available }, token || undefined);
      setMenuFeedback({
        type: 'success',
        message: `"${item.name}" availability updated to ${!item.is_available ? 'Available' : 'Sold Out'}. Saved permanently to database.`,
      });
      setTimeout(() => setMenuFeedback(null), 4000);
      onRefreshMenu();
    } catch (e: any) {
      setMenuFeedback({ type: 'error', message: e.message || 'Failed to update availability.' });
    }
  };

  // Open Delete Confirmation Modal
  const handleDeleteItem = (item: FoodItem) => {
    setDeleteConfirmItem(item);
  };

  // Permanent Delete Food Item from Database
  const handleConfirmDeleteItem = async () => {
    if (!deleteConfirmItem) return;
    const target = deleteConfirmItem;
    setIsDeletingItem(true);
    try {
      await deleteFoodItem(target.id, token || undefined);
      setMenuFeedback({
        type: 'success',
        message: `Dish "${target.name}" deleted permanently from database.`,
      });
      setDeleteConfirmItem(null);
      setTimeout(() => setMenuFeedback(null), 5000);
      onRefreshMenu();
    } catch (e: any) {
      setMenuFeedback({ type: 'error', message: e.message || 'Failed to delete food item.' });
    } finally {
      setIsDeletingItem(false);
    }
  };

  // Close Restaurant Today Confirmation Handler
  const handleConfirmCloseToday = async () => {
    setIsTogglingClosure(true);
    setClosureActionError(null);
    try {
      const res = await closeRestaurantToday();
      if (res.success) {
        setIsCloseConfirmOpen(false);
        setClosureActionSuccess('Restaurant successfully closed for today. Customer ordering has been disabled.');
        setTimeout(() => setClosureActionSuccess(null), 5000);
        fetchNotifications();
      } else {
        setClosureActionError(res.error || 'Failed to close restaurant.');
      }
    } catch (err: any) {
      setClosureActionError(err.message || 'Error occurred while closing restaurant.');
    } finally {
      setIsTogglingClosure(false);
    }
  };

  // Reopen Restaurant Today Confirmation Handler
  const handleConfirmReopenToday = async () => {
    setIsTogglingClosure(true);
    setClosureActionError(null);
    try {
      const res = await reopenRestaurantToday();
      if (res.success) {
        setIsReopenConfirmOpen(false);
        setClosureActionSuccess('Restaurant successfully reopened! Customer ordering and checkout have resumed.');
        setTimeout(() => setClosureActionSuccess(null), 5000);
        fetchNotifications();
      } else {
        setClosureActionError(res.error || 'Failed to reopen restaurant.');
      }
    } catch (err: any) {
      setClosureActionError(err.message || 'Error occurred while reopening restaurant.');
    } finally {
      setIsTogglingClosure(false);
    }
  };

  // Filtered Orders (new orders from now onwards only)
  const filteredOrders = orders.filter((o) => {
    if (!isOrderFromSalesStart(o.created_at)) return false;
    if (statusFilter !== 'all' && o.order_status !== statusFilter) return false;
    if (paymentStatusFilter !== 'all' && o.payment_status !== paymentStatusFilter) return false;
    if (paymentMethodFilter !== 'all' && o.payment_method !== paymentMethodFilter) return false;
    if (dateFilter && !o.created_at.startsWith(dateFilter)) return false;
    if (searchOrderQuery.trim()) {
      const q = searchOrderQuery.toLowerCase();
      const matchNum = o.order_number.toLowerCase().includes(q);
      const matchPhone = o.customer_phone.includes(q);
      const matchName = o.customer_name.toLowerCase().includes(q);
      const matchPaymentId = o.razorpay_payment_id ? o.razorpay_payment_id.toLowerCase().includes(q) : false;
      const matchOrderId = o.razorpay_order_id ? o.razorpay_order_id.toLowerCase().includes(q) : false;
      if (!matchNum && !matchPhone && !matchName && !matchPaymentId && !matchOrderId) return false;
    }
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 bg-white text-slate-900 flex flex-col overflow-hidden">
      {/* Real-time Order Alert Toast Notifications */}
      <NewOrderToast
        alerts={orderAlerts}
        onDismiss={(id) => setOrderAlerts((prev) => prev.filter((a) => a.id !== id))}
        onViewOrder={(alertOrder) => {
          setActiveTab('orders');
          setSelectedOrder(alertOrder);
          setSearchOrderQuery(alertOrder.order_number);
        }}
        isSoundEnabled={isSoundEnabled}
        onToggleSound={() => setIsSoundEnabled(!isSoundEnabled)}
      />

      {/* Top Header */}
      <header className="px-2.5 sm:px-6 py-2 sm:py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2 max-w-full overflow-hidden">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
          <div className="p-1.5 sm:p-2 rounded-lg bg-amber-50 border border-amber-200 text-[#C8792C] shrink-0">
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h1 className="text-sm sm:text-lg font-serif font-bold text-slate-900 tracking-tight truncate">
                Sri Sathya Sai Mess
              </h1>
              <span className="text-[10px] sm:text-[11px] font-bold text-amber-800 uppercase tracking-wider bg-amber-50 px-1.5 sm:px-2 py-0.5 rounded border border-amber-200 shrink-0 hidden xs:inline-block whitespace-nowrap">
                Owner Portal
              </span>
            </div>
            <p className="text-[10px] sm:text-[11px] text-slate-500 truncate hidden md:block">
              Kitchen Orders · Menu Management · Live Sales
            </p>
          </div>
        </div>

        {/* Top Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Notifications Center Bell */}
          <div className="relative">
            <button
              onClick={() => setIsNotifDropdownOpen(!isNotifDropdownOpen)}
              className={`p-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer relative ${
                unreadNotifCount > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
              }`}
              title="Notifications Center"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-red-600 text-white font-bold text-[10px] w-4 h-4 rounded-full flex items-center justify-center animate-pulse">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            {/* Notification Dropdown */}
            {isNotifDropdownOpen && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden text-xs">
                <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Bell className="w-3.5 h-3.5 text-amber-600" />
                    <span>Owner Notifications</span>
                    {unreadNotifCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-red-600 text-white font-mono tabular-nums">
                        {unreadNotifCount} new
                      </span>
                    )}
                  </div>
                  {notifications.length > 0 && (
                    <button
                      onClick={handleMarkAllNotifsRead}
                      className="text-[11px] text-amber-700 hover:text-amber-800 hover:underline flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" />
                      Mark all read
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-200">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-slate-500">
                      No notifications right now
                    </div>
                  ) : (
                    notifications.map((notif) => (
                      <div
                        key={notif.id}
                        className={`p-3 transition-colors ${
                          !notif.is_read ? 'bg-amber-50/70' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            <span>{notif.title}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!notif.is_read && (
                              <button
                                onClick={() => handleMarkNotifRead(notif.id)}
                                className="text-[10px] text-amber-700 hover:text-amber-800 font-semibold cursor-pointer"
                                title="Mark read"
                              >
                                Mark read
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteNotif(notif.id)}
                              className="text-slate-400 hover:text-red-600 p-0.5 cursor-pointer"
                              title="Delete notification"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        {notif.type === 'new_customer' ? (
                          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2">
                            <div><span className="text-slate-500">Customer Name:</span> <strong className="text-slate-900">{notif.customer_name || '—'}</strong></div>
                            <div><span className="text-slate-500">Mobile Number:</span> <span className="font-mono tabular-nums">{notif.customer_phone || '—'}</span></div>
                            <div><span className="text-slate-500">Registration Date:</span> <span className="font-mono tabular-nums">{formatISTDateDDMMYYYY(notif.registration_date || notif.created_at)}</span></div>
                            <div><span className="text-slate-500">Registration Time:</span> <span className="font-mono tabular-nums">{formatISTTime(notif.registration_date || notif.created_at)}</span></div>
                          </div>
                        ) : (
                          <p className="text-slate-600 mt-1 text-[11px] leading-relaxed">{notif.message}</p>
                        )}
                        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                          <span className="tabular-nums">{formatISTTime(notif.created_at)}</span>
                          <div className="flex items-center gap-2">
                            {notif.customer_id && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleOpenCustomerOrders(notif.customer_id!);
                                  if (!notif.is_read) handleMarkNotifRead(notif.id);
                                  setIsNotifDropdownOpen(false);
                                }}
                                className="px-2 py-0.5 rounded bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-[10px] cursor-pointer transition-colors"
                              >
                                View Customer
                              </button>
                            )}
                            {notif.customer_phone && notif.type !== 'new_customer' && (
                              <a
                                href={`https://api.whatsapp.com/send?phone=91${notif.customer_phone}&text=${encodeURIComponent(`Hello ${notif.customer_name || 'Customer'}, Sri Sathya Sai Mess wishes you a Happy Birthday!`)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-emerald-700 hover:underline font-medium flex items-center gap-0.5"
                              >
                                <span>WhatsApp</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Restaurant Closure Control */}
          {!isClosedToday ? (
            <button
              onClick={() => {
                setClosureActionError(null);
                setIsCloseConfirmOpen(true);
              }}
              className="px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg bg-red-600 hover:bg-red-700 active:scale-95 text-white text-[11px] sm:text-xs font-bold flex items-center gap-1 transition-all cursor-pointer shadow-xs border border-red-600 shrink-0 whitespace-nowrap"
              title="Close restaurant for today in Asia/Kolkata (IST)"
            >
              <Power className="w-3.5 h-3.5 shrink-0" />
              <span>Close Today</span>
            </button>
          ) : (
            <div className="flex items-center gap-1 shrink-0">
              <span className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 border border-red-200 text-[10px] sm:text-[11px] font-bold text-red-700 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />
                <span>Closed</span>
              </span>
              <button
                onClick={() => {
                  setClosureActionError(null);
                  setIsReopenConfirmOpen(true);
                }}
                className="px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-[11px] sm:text-xs font-bold flex items-center gap-1 transition-all cursor-pointer shadow-xs border border-emerald-600 shrink-0 whitespace-nowrap"
                title="Reopen restaurant for today"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Reopen Today</span>
              </button>
            </div>
          )}

          {/* Exit to Website */}
          <button
            onClick={onClose}
            className="px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white text-[11px] sm:text-xs font-bold transition-all cursor-pointer shadow-xs shrink-0 whitespace-nowrap flex items-center gap-1"
            title="Exit to Website"
          >
            <span>Exit to Website</span>
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <div className="bg-slate-50 border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between overflow-x-auto scrollbar-none">
        <div className="flex items-center gap-1.5 py-2">
          <button
            onClick={() => setActiveTab('orders')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'orders'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Package className={`w-4 h-4 ${activeTab === 'orders' ? 'text-white' : 'text-amber-600'}`} />
            <span>Kitchen Orders</span>
            {liveSalesStats.new_orders > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-red-600 text-white animate-pulse tabular-nums">
                {liveSalesStats.new_orders} NEW
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('birthday-reminders')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'birthday-reminders'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Cake className={`w-4 h-4 ${activeTab === 'birthday-reminders' ? 'text-white' : 'text-amber-600'}`} />
            <span>🎂 Birthday Reminders</span>
            {pendingRemindersCount > 0 ? (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-red-600 text-white animate-pulse tabular-nums">
                {pendingRemindersCount} PENDING
              </span>
            ) : (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                  activeTab === 'birthday-reminders'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {birthdayReminders.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('customers')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'customers'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Users className={`w-4 h-4 ${activeTab === 'customers' ? 'text-white' : 'text-amber-600'}`} />
            <span>Customer Management ({adminCustomers.length})</span>
            {(() => {
              const todayCount =
                adminCustomers.filter((c) => c.birthday_status?.isToday).length ||
                birthdayStats?.birthdays_today_count ||
                0;
              return todayCount > 0 ? (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-amber-600 text-white animate-bounce tabular-nums">
                  🎂 {todayCount} Today
                </span>
              ) : null;
            })()}
          </button>

          <button
            onClick={() => setActiveTab('coupons')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'coupons'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Ticket className={`w-4 h-4 ${activeTab === 'coupons' ? 'text-white' : 'text-amber-600'}`} />
            <span>Coupons</span>
            {promoCoupons.filter((c) => c.status === 'active').length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white tabular-nums">
                {promoCoupons.filter((c) => c.status === 'active').length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('birthday-offers')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'birthday-offers'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Gift className={`w-4 h-4 ${activeTab === 'birthday-offers' ? 'text-white' : 'text-amber-600'}`} />
            <span>Birthday Offers</span>
            {birthdayConfig?.is_active && (
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('menu')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'menu'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Edit2 className={`w-4 h-4 ${activeTab === 'menu' ? 'text-white' : 'text-amber-600'}`} />
            <span>Food Menu ({foodItems.length})</span>
          </button>

          <button
            onClick={() => {
              const todayStr = formatISTDateYYYYMMDD(new Date().toISOString());
              setSalesViewMode('today');
              setSelectedSalesDate(todayStr);
              setSelectedSalesMonth(todayStr.slice(0, 7));
              setActiveTab('stats');
            }}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'stats'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <TrendingUp className={`w-4 h-4 ${activeTab === 'stats' ? 'text-white' : 'text-amber-600'}`} />
            <span>Sales & Stats</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('admin-account');
              setAdminCredsFeedback(null);
            }}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'admin-account'
                ? 'bg-[#C8792C] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Lock className={`w-4 h-4 ${activeTab === 'admin-account' ? 'text-white' : 'text-amber-600'}`} />
            <span>Admin Account</span>
          </button>
        </div>

        {/* Integration status indicators */}
        <div className="hidden lg:flex items-center gap-4 text-[11px] text-slate-600 pr-2 shrink-0 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                systemConfig?.supabase_configured ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span>
              {systemConfig?.supabase_configured ? 'Supabase Connected' : 'Local Fallback Storage'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                systemConfig?.razorpay_configured ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span>
              {systemConfig?.razorpay_configured ? 'Razorpay Live' : 'Razorpay Sandbox'}
            </span>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto bg-white p-4 sm:p-6 space-y-6">
        {newCustomerAlert && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                <BellRing className="w-5 h-5 text-emerald-700 animate-bounce" />
              </div>
              <div className="text-xs space-y-1">
                <span className="font-extrabold tracking-wider uppercase text-emerald-800 block text-[11px]">
                  NEW CUSTOMER REGISTERED!
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-0.5 text-emerald-800">
                  <div><span className="text-emerald-700">Customer Name:</span> <strong className="text-emerald-950">{newCustomerAlert.fullName}</strong></div>
                  <div><span className="text-emerald-700">Mobile Number:</span> <span className="font-mono tabular-nums">{newCustomerAlert.phone || '—'}</span></div>
                  <div>
                    <span className="text-emerald-700">Registration Date:</span>{' '}
                    <span className="font-mono tabular-nums">{formatISTDateDDMMYYYY(newCustomerAlert.registrationDate)}</span>
                    {' · '}
                    <span className="text-emerald-700">Time:</span>{' '}
                    <span className="font-mono tabular-nums">{formatISTTime(newCustomerAlert.registrationDate)}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (newCustomerAlert.customerId) {
                    handleOpenCustomerOrders(newCustomerAlert.customerId);
                  } else {
                    setActiveTab('customers');
                    fetchCustomers();
                  }
                }}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer transition-colors flex items-center gap-1.5 shadow-xs"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>View Customer</span>
              </button>
              <button
                type="button"
                onClick={() => setNewCustomerAlert(null)}
                className="p-1.5 rounded-lg text-emerald-700 hover:text-emerald-950 hover:bg-emerald-100 cursor-pointer"
                aria-label="Dismiss new customer alert"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        {/* Restaurant Closed Status Banner for Owner */}
        {isClosedToday && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-red-900 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Power className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping inline-block" />
                  <h3 className="font-bold text-sm text-red-950">Restaurant Closed for Today ({statusData?.today_ist || 'IST'})</h3>
                </div>
                <p className="text-xs text-red-700 mt-0.5">
                  Online ordering is currently suspended across the customer website. It will stay closed until you click "Reopen Today".
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                setClosureActionError(null);
                setIsReopenConfirmOpen(true);
              }}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg shadow-xs transition cursor-pointer shrink-0"
            >
              Reopen Restaurant Today
            </button>
          </div>
        )}

        {/* Action feedback notifications */}
        {closureActionSuccess && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{closureActionSuccess}</span>
            </div>
            <button onClick={() => setClosureActionSuccess(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">✕</button>
          </div>
        )}

        {closureActionError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{closureActionError}</span>
            </div>
            <button onClick={() => setClosureActionError(null)} className="text-red-600 hover:text-red-900 cursor-pointer">✕</button>
          </div>
        )}

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Orders</span>
            <span className="text-xl font-bold text-slate-900 tabular-nums">{liveSalesStats.total_orders}</span>
          </div>

          <div className="p-3.5 bg-red-50/70 rounded-xl border border-red-200">
            <span className="text-[10px] uppercase font-bold text-red-700 block">New Orders</span>
            <span className="text-xl font-bold text-red-900 tabular-nums">{liveSalesStats.new_orders}</span>
          </div>

          <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200">
            <span className="text-[10px] uppercase font-bold text-amber-700 block">Preparing</span>
            <span className="text-xl font-bold text-amber-900 tabular-nums">{liveSalesStats.preparing_orders}</span>
          </div>

          <div className="p-3.5 bg-blue-50/70 rounded-xl border border-blue-200">
            <span className="text-[10px] uppercase font-bold text-blue-700 block">Out for Delivery</span>
            <span className="text-xl font-bold text-blue-900 tabular-nums">{liveSalesStats.out_for_delivery_orders}</span>
          </div>

          <div className="p-3.5 bg-emerald-50/70 rounded-xl border border-emerald-200">
            <span className="text-[10px] uppercase font-bold text-emerald-700 block">Delivered</span>
            <span className="text-xl font-bold text-emerald-900 tabular-nums">{liveSalesStats.completed_orders}</span>
          </div>

          <div className="p-3.5 bg-amber-50/50 rounded-xl border border-amber-200">
            <span className="text-[10px] uppercase font-bold text-amber-700 block">Total Sales</span>
            <span className="text-xl font-bold text-amber-900 tabular-nums">₹{liveSalesStats.total_sales}</span>
          </div>
        </div>

        {/* ------------------------------------------------------------- */}
        {/* TAB 1: ORDERS & LIVE KITCHEN */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            {/* Filter Bar */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                {/* Kitchen Status Filters */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-600 font-semibold mr-1 flex items-center gap-1">
                    <Filter className="w-3 h-3" />
                    Kitchen:
                  </span>
                  {[
                    { key: 'all', label: 'All Kitchen' },
                    { key: 'new', label: 'New' },
                    { key: 'confirmed', label: 'Confirmed' },
                    { key: 'preparing', label: 'Preparing' },
                    { key: 'out_for_delivery', label: 'Out for Delivery' },
                    { key: 'delivered', label: 'Delivered' },
                    { key: 'cancelled', label: 'Cancelled' },
                  ].map((s) => (
                    <button
                      key={s.key}
                      onClick={() => setStatusFilter(s.key)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        statusFilter === s.key
                          ? 'bg-[#C8792C] text-white shadow-xs'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                {/* Search input */}
                <div className="relative flex-1 sm:w-72">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search Order #, Phone, Name, or Razorpay ID..."
                    value={searchOrderQuery}
                    onChange={(e) => setSearchOrderQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Payment Status & Method Filters */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                <span className="text-[11px] text-slate-600 font-semibold mr-1 flex items-center gap-1">
                  <CreditCard className="w-3 h-3 text-amber-600" />
                  Payment Status:
                </span>
                {[
                  { key: 'all', label: 'All Payments' },
                  { key: 'paid', label: 'Paid ✓' },
                  { key: 'pending', label: 'Pending ⏳' },
                  { key: 'failed', label: 'Failed ✕' },
                ].map((p) => (
                  <button
                    key={p.key}
                    onClick={() => setPaymentStatusFilter(p.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      paymentStatusFilter === p.key
                        ? 'bg-blue-600 text-white font-bold shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}

                <span className="text-[11px] text-slate-300 mx-1">|</span>

                <span className="text-[11px] text-slate-600 font-semibold mr-1">Method:</span>
                {[
                  { key: 'all', label: 'All Methods' },
                  { key: 'razorpay_online', label: 'Razorpay Online' },
                  { key: 'cash_on_delivery', label: 'Cash on Delivery (COD)' },
                ].map((m) => (
                  <button
                    key={m.key}
                    onClick={() => setPaymentMethodFilter(m.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      paymentMethodFilter === m.key
                        ? 'bg-[#C8792C] text-white font-bold shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}

                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPricingPanelOpen((v) => !v)}
                    className={`px-3 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs ${
                      isPricingPanelOpen
                        ? 'bg-[#C8792C] text-white border-[#C8792C] font-bold'
                        : 'bg-white hover:bg-amber-50 text-amber-800 border-amber-300'
                    }`}
                    title="Configure distance-based delivery charge slabs"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Delivery Pricing Slabs</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Configurable Delivery Pricing Slabs Panel */}
            {isPricingPanelOpen && (
              <div className="p-4 sm:p-5 bg-slate-50 rounded-xl border border-amber-200 space-y-4 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-amber-600" />
                      <span>Delivery Pricing Slabs &amp; Distance Zone Rules</span>
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Fixed Origin: <strong className="text-amber-800">{restaurantConfig.name} ({restaurantConfig.latitude.toFixed(6)}, {restaurantConfig.longitude.toFixed(6)})</strong> &bull; Calculated using Google Maps driving distance.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPricingPanelOpen(false)}
                    className="self-end sm:self-auto px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                {pricingToast && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                      pricingToast.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {pricingToast.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    <span>{pricingToast.message}</span>
                  </div>
                )}

                {isLoadingPricing && !deliveryPricing ? (
                  <div className="py-6 text-center text-xs text-slate-500">Loading delivery pricing configuration...</div>
                ) : deliveryPricing ? (
                  <div className="space-y-4 text-xs">
                    {/* Primary Flat Delivery Charge & Max Delivery Radius */}
                    <div className="p-3 bg-white rounded-lg border border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-amber-700 uppercase font-bold mb-1">
                          Flat Delivery Charge (₹ per order)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={(deliveryPricing as any).delivery_charge ?? deliveryPricing.above_10km_flat_fee ?? 39}
                          onChange={(e) => {
                            const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                            setDeliveryPricing({
                              ...deliveryPricing,
                              delivery_charge: val,
                              flat_delivery_charge: val,
                              above_10km_flat_fee: val,
                              pricing_mode: 'flat',
                            } as DeliveryPricingConfig);
                          }}
                          className="w-full px-2.5 py-2 bg-white border border-amber-400 rounded text-amber-800 font-bold text-xs tabular-nums focus:outline-hidden focus:border-amber-600"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Example: Item total ₹250 + Delivery charge ₹{(deliveryPricing as any).delivery_charge ?? 39} = Grand total ₹{250 + Number((deliveryPricing as any).delivery_charge ?? 39)}.
                        </p>
                      </div>

                      <div>
                        <label className="block text-[10px] text-amber-700 uppercase font-bold mb-1">
                          Max Delivery Radius (km from Alair)
                        </label>
                        <input
                          type="number"
                          min="0.5"
                          step="0.5"
                          value={(deliveryPricing as any).max_delivery_km ?? deliveryPricing.max_delivery_radius_km ?? 10}
                          onChange={(e) => {
                            const val = Math.max(0.5, Number(e.target.value) || 10);
                            setDeliveryPricing({
                              ...deliveryPricing,
                              max_delivery_km: val,
                              max_delivery_radius_km: val,
                              radius_restriction_enabled: true,
                            } as DeliveryPricingConfig);
                          }}
                          className="w-full px-2.5 py-2 bg-white border border-amber-400 rounded text-amber-800 font-bold text-xs tabular-nums focus:outline-hidden focus:border-amber-600"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Orders beyond {(deliveryPricing as any).max_delivery_km ?? 10} km are blocked on both frontend and server.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                          Distance Slabs (KM){(deliveryPricing.pricing_mode || 'per_km_round') !== 'slabs' ? ' (Optional when using Per-KM mode)' : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const lastMax =
                              deliveryPricing.tiers.length > 0
                                ? deliveryPricing.tiers[deliveryPricing.tiers.length - 1].max_km
                                : 0;
                            setDeliveryPricing({
                              ...deliveryPricing,
                              tiers: [
                                ...deliveryPricing.tiers,
                                {
                                  id: `tier-${Date.now()}`,
                                  label: `${lastMax}–${lastMax + 2} KM`,
                                  min_km: lastMax,
                                  max_km: lastMax + 2,
                                  charge: 100,
                                },
                              ],
                            });
                          }}
                          className="px-2.5 py-1 rounded bg-white hover:bg-amber-50 border border-amber-300 text-amber-800 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Slab</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {deliveryPricing.tiers.map((tier, idx) => (
                          <div
                            key={tier.id || idx}
                            className="p-3 bg-white rounded-lg border border-slate-200 grid grid-cols-12 gap-2 items-end"
                          >
                            <div className="col-span-4">
                              <label className="block text-[10px] text-slate-500 mb-1">Label</label>
                              <input
                                type="text"
                                value={tier.label}
                                onChange={(e) => {
                                  const next = [...deliveryPricing.tiers];
                                  next[idx] = { ...tier, label: e.target.value };
                                  setDeliveryPricing({ ...deliveryPricing, tiers: next });
                                }}
                                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-900 text-xs focus:outline-hidden focus:border-amber-500"
                              />
                            </div>
                            <div className="col-span-2">
                              <label className="block text-[10px] text-slate-500 mb-1">Min KM</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={tier.min_km}
                                onChange={(e) => {
                                  const next = [...deliveryPricing.tiers];
                                  next[idx] = { ...tier, min_km: Number(e.target.value) };
                                  setDeliveryPricing({ ...deliveryPricing, tiers: next });
                                }}
                                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-900 text-xs tabular-nums focus:outline-hidden focus:border-amber-500"
                              />
                            </div>
                            <div className="col-span-2">
                              <label className="block text-[10px] text-slate-500 mb-1">Max KM</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                value={tier.max_km}
                                onChange={(e) => {
                                  const next = [...deliveryPricing.tiers];
                                  next[idx] = { ...tier, max_km: Number(e.target.value) };
                                  setDeliveryPricing({ ...deliveryPricing, tiers: next });
                                }}
                                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-900 text-xs tabular-nums focus:outline-hidden focus:border-amber-500"
                              />
                            </div>
                            <div className="col-span-3">
                              <label className="block text-[10px] text-amber-700 font-bold mb-1">Fee (₹)</label>
                              <input
                                type="number"
                                step="1"
                                min="0"
                                value={tier.charge}
                                onChange={(e) => {
                                  const next = [...deliveryPricing.tiers];
                                  next[idx] = { ...tier, charge: Number(e.target.value) };
                                  setDeliveryPricing({ ...deliveryPricing, tiers: next });
                                }}
                                className="w-full px-2 py-1.5 bg-white border border-amber-400 rounded text-amber-800 font-bold text-xs tabular-nums focus:outline-hidden focus:border-amber-600"
                              />
                            </div>
                            <div className="col-span-1 flex justify-end">
                              <button
                                type="button"
                                disabled={deliveryPricing.tiers.length <= 1}
                                onClick={() => {
                                  const next = deliveryPricing.tiers.filter((_, i) => i !== idx);
                                  setDeliveryPricing({ ...deliveryPricing, tiers: next });
                                }}
                                className="p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                                title="Remove slab"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Above 8 KM Rule */}
                    <div className="p-3 bg-white rounded-lg border border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                          Above Max Distance Rule (&gt;8 KM / 8,000m)
                        </label>
                        <select
                          value={deliveryPricing.above_10km_mode}
                          onChange={(e) =>
                            setDeliveryPricing({
                              ...deliveryPricing,
                              above_10km_mode: e.target.value as DeliveryPricingConfig['above_10km_mode'],
                            })
                          }
                          className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded text-slate-900 text-xs focus:outline-hidden focus:border-amber-500"
                        >
                          <option value="per_km">Allow with Per-KM Rate</option>
                          <option value="flat">Allow with Flat Delivery Fee</option>
                        </select>
                      </div>

                      {deliveryPricing.above_10km_mode === 'flat' && (
                        <div>
                          <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                            Flat Fee Above 8 KM (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={deliveryPricing.above_10km_flat_fee}
                            onChange={(e) =>
                              setDeliveryPricing({
                                ...deliveryPricing,
                                above_10km_flat_fee: Number(e.target.value),
                              })
                            }
                            className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded text-slate-900 text-xs tabular-nums focus:outline-hidden focus:border-amber-500"
                          />
                        </div>
                      )}

                      {deliveryPricing.above_10km_mode === 'per_km' && (
                        <div>
                          <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                            Per-KM Rate Above 8 KM (₹/KM)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={deliveryPricing.above_10km_per_km_rate}
                            onChange={(e) =>
                              setDeliveryPricing({
                                ...deliveryPricing,
                                above_10km_per_km_rate: Number(e.target.value),
                              })
                            }
                            className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded text-slate-900 text-xs tabular-nums focus:outline-hidden focus:border-amber-500"
                          />
                        </div>
                      )}

                      <div className={deliveryPricing.above_10km_mode === 'check_availability' ? 'md:col-span-2' : ''}>
                        <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                          Customer Message Above 8 KM
                        </label>
                        <input
                          type="text"
                          value={deliveryPricing.above_10km_message}
                          onChange={(e) =>
                            setDeliveryPricing({
                              ...deliveryPricing,
                              above_10km_message: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded text-slate-900 text-xs focus:outline-hidden focus:border-amber-500"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleSaveDeliveryPricing}
                        disabled={isSavingPricing}
                        className="px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSavingPricing ? 'animate-spin' : ''}`} />
                        <span>{isSavingPricing ? 'Saving Slabs...' : 'Save Delivery Pricing'}</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}

            {/* Orders Table */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Order ID &amp; Date / Time</th>
                      <th className="py-3 px-4 font-semibold">Customer</th>
                      <th className="py-3 px-4 font-semibold">Delivery GPS &amp; Distance</th>
                      <th className="py-3 px-4 font-semibold">Ordered Items</th>
                      <th className="py-3 px-4 font-semibold">Total Amount</th>
                      <th className="py-3 px-4 font-semibold">Payment &amp; WhatsApp</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredOrders.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-500">
                          No orders found matching the filter criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredOrders.map((ord) => (
                        <tr
                          key={ord.id}
                          className={`hover:bg-slate-50 transition-colors ${
                            ord.order_status === 'new' ? 'bg-red-50/40' : ''
                          }`}
                        >
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className="font-mono font-bold text-amber-700 block tabular-nums">
                              #{ord.order_number}
                            </span>
                            <span className="text-[11px] text-slate-700 font-medium block mt-0.5 tabular-nums">
                              {formatISTDate(ord.created_at)} ({formatISTDateDDMMYYYY(ord.created_at)})
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono block tabular-nums">
                              {formatISTTime(ord.created_at)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="font-bold text-slate-900 block">{ord.customer_name}</span>
                            <span className="text-slate-600 text-[11px] tabular-nums block">
                              {ord.customer_phone}
                            </span>
                            {ord.customer_email && !isSyntheticPhoneEmail(ord.customer_email) && (
                              <span className="text-slate-500 text-[10px] font-mono block truncate max-w-[180px]" title={ord.customer_email}>
                                {ord.customer_email}
                              </span>
                            )}
                            {(ord.auth_user_id || ord.customer_id) && (
                              <span
                                className="text-[10px] font-mono text-amber-700 block truncate max-w-[180px]"
                                title={`Customer ID: ${ord.auth_user_id || ord.customer_id}`}
                              >
                                ID: {(ord.auth_user_id || ord.customer_id || '').slice(0, 12)}
                                {(ord.auth_user_id || ord.customer_id || '').length > 12 ? '...' : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 max-w-[200px]">
                            <div className="space-y-1">
                              <span className="text-[11px] text-slate-700 line-clamp-1 block">
                                {ord.delivery_address}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                {ord.distance_km !== null && ord.distance_km !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold tabular-nums">
                                    {Number(ord.distance_km).toFixed(1)} KM &bull; ₹{ord.delivery_fee}
                                  </span>
                                )}
                                {(ord.google_maps_url || (ord.customer_latitude && ord.customer_longitude)) && (
                                  <a
                                    href={
                                      ord.google_maps_url ||
                                      `https://www.google.com/maps?q=${ord.customer_latitude},${ord.customer_longitude}`
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline font-bold"
                                  >
                                    <MapPin className="w-3 h-3" />
                                    <span>Maps Pin</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 max-w-xs">
                            <div className="line-clamp-2 text-slate-700">
                              {ord.items.map((i) => `${i.item_name} ×${i.quantity}`).join(', ')}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            ₹{ord.final_total}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="space-y-1">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                  ord.payment_method === 'razorpay_online'
                                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}
                              >
                                {ord.payment_method === 'razorpay_online' ? 'Razorpay Online' : 'Cash on Delivery'}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`text-[11px] font-extrabold uppercase ${
                                    ord.payment_status === 'paid'
                                      ? 'text-emerald-700'
                                      : ord.payment_status === 'failed'
                                      ? 'text-red-700'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {ord.payment_status === 'paid' ? 'PAID ✓' : ord.payment_status.toUpperCase()}
                                </span>
                                {ord.razorpay_payment_id && (
                                  <button
                                    onClick={() => handleCopyId(ord.razorpay_payment_id!)}
                                    title="Click to copy Razorpay Payment ID"
                                    className="text-[10px] font-mono text-slate-600 hover:text-slate-900 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded cursor-pointer"
                                  >
                                    {copiedId === ord.razorpay_payment_id
                                      ? 'Copied!'
                                      : ord.razorpay_payment_id.slice(0, 11) + '...'}
                                  </button>
                                )}
                              </div>
                              <div>
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    ord.whatsapp_status === 'sent'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : ord.whatsapp_status === 'failed'
                                      ? 'bg-red-50 text-red-700 border border-red-200'
                                      : ord.whatsapp_status === 'skipped_no_consent'
                                      ? 'bg-slate-100 text-slate-600 border border-slate-200'
                                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  <MessageCircle className="w-2.5 h-2.5" />
                                  <span>
                                    WA:{' '}
                                    {ord.whatsapp_status === 'sent'
                                      ? 'Sent'
                                      : ord.whatsapp_status === 'failed'
                                      ? 'Failed'
                                      : ord.whatsapp_status === 'skipped_no_consent'
                                      ? 'No Consent'
                                      : 'Pending'}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                                ord.order_status === 'new'
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : ord.order_status === 'confirmed'
                                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                  : ord.order_status === 'preparing'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : ord.order_status === 'out_for_delivery'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : ord.order_status === 'delivered'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : ord.order_status === 'cancelled'
                                  ? 'bg-red-50 text-red-800 border border-red-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {ord.order_status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {(() => {
                              const nextAction =
                                ord.order_status === 'new'
                                  ? {
                                      status: 'confirmed' as OrderStatus,
                                      label: 'Confirm',
                                      btnClass:
                                        'bg-[#C8792C] hover:bg-[#B46A21] text-white border-[#C8792C]',
                                    }
                                  : ord.order_status === 'confirmed'
                                  ? {
                                      status: 'preparing' as OrderStatus,
                                      label: 'Start Prep',
                                      btnClass:
                                        'bg-amber-600 hover:bg-amber-700 text-white border-amber-600',
                                    }
                                  : ord.order_status === 'preparing'
                                  ? {
                                      status: 'out_for_delivery' as OrderStatus,
                                      label: 'Dispatch',
                                      btnClass:
                                        'bg-blue-600 hover:bg-blue-700 text-white border-blue-600',
                                    }
                                  : ord.order_status === 'out_for_delivery'
                                  ? {
                                      status: 'delivered' as OrderStatus,
                                      label: 'Delivered',
                                      btnClass:
                                        'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600',
                                    }
                                  : null;
                              const isQuickLoading = quickUpdatingOrderId === ord.id;
                              return (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {nextAction && (
                                    <button
                                      type="button"
                                      disabled={isQuickLoading}
                                      onClick={() =>
                                        handleQuickStatusAdvance(ord, nextAction.status)
                                      }
                                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60 ${nextAction.btnClass}`}
                                      title={`Mark order as ${nextAction.status.replace(/_/g, ' ')}`}
                                    >
                                      {isQuickLoading ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Check className="w-3 h-3" />
                                      )}
                                      <span>{nextAction.label}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openPrintReceipt(ord, 'kot')}
                                    className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                                    title="Print KOT or Customer Bill"
                                  >
                                    <Printer className="w-3.5 h-3.5 text-slate-600" />
                                    <span className="hidden xl:inline">Print</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedOrder(ord)}
                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-amber-600" />
                                    <span>Details</span>
                                  </button>
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Orders Pagination Controls */}
              {(() => {
                const totalPages = Math.max(1, Math.ceil(ordersTotalCount / ORDERS_PAGE_SIZE));
                const startRow = ordersTotalCount === 0 ? 0 : ordersPage * ORDERS_PAGE_SIZE + 1;
                const endRow = Math.min(ordersTotalCount, ordersPage * ORDERS_PAGE_SIZE + filteredOrders.length);
                return (
                  <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="tabular-nums">
                        Showing <strong className="text-slate-900">{startRow}–{endRow}</strong> of{' '}
                        <strong className="text-amber-700">{ordersTotalCount}</strong> orders
                      </span>
                      <button
                        type="button"
                        onClick={() => fetchDashboardData(true, true)}
                        disabled={isLoadingOrders}
                        className="px-2 py-1 rounded bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Refresh orders"
                      >
                        <RefreshCw className={`w-3 h-3 ${isLoadingOrders ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={ordersPage <= 0 || isLoadingOrders}
                        onClick={() => setOrdersPage((p) => Math.max(0, p - 1))}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Previous
                      </button>
                      <span className="text-slate-700 font-mono tabular-nums px-1">
                        Page {ordersPage + 1} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={ordersPage + 1 >= totalPages || isLoadingOrders}
                        onClick={() => setOrdersPage((p) => p + 1)}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 2: FOOD MENU MANAGEMENT */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'menu' && (
          <div className="space-y-4">
            {/* Feedback notification banner */}
            {menuFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 animate-in fade-in duration-150 ${
                  menuFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  {menuFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span className="font-semibold">{menuFeedback.message}</span>
                </div>
                <button
                  onClick={() => setMenuFeedback(null)}
                  className="p-1 hover:text-slate-900 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-serif font-bold text-slate-900">Menu &amp; Dish Catalog</h3>
                <p className="text-xs text-slate-600">
                  Update dish prices, toggle availability in real-time, upload photos, or add special curries. All changes save permanently to cloud database.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsAddCategoryModalOpen(true)}
                  className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg border border-slate-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-600" />
                  <span>Add Category</span>
                </button>
                <button
                  onClick={() => {
                    setEditingItem(null);
                    setIsAddItemModalOpen(true);
                  }}
                  className="px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Food Item</span>
                </button>
              </div>
            </div>

            {/* Menu Items Table */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Dish</th>
                      <th className="py-3 px-4 font-semibold">Category</th>
                      <th className="py-3 px-4 font-semibold">Type</th>
                      <th className="py-3 px-4 font-semibold">Price (INR)</th>
                      <th className="py-3 px-4 font-semibold">Availability</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {foodItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3.5 px-4 flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-slate-100 overflow-hidden shrink-0 border border-slate-200">
                            <img
                              src={resolveFoodImageUrl(item.image_url, item.name, item.category_name)}
                              alt={item.name}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={handleImgError}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div>
                            <span className="font-bold text-slate-900 block">{item.name}</span>
                            <span className="text-slate-500 text-[11px] line-clamp-1">
                              {item.description}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-medium text-slate-700">
                          {item.category_name}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              item.is_veg
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {item.is_veg ? 'VEG' : 'NON-VEG'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-bold text-amber-700 tabular-nums">
                          ₹{item.price}
                        </td>
                        <td className="py-3.5 px-4">
                          <button
                            onClick={() => handleToggleItemAvailability(item)}
                            className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                              item.is_available
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                            }`}
                          >
                            {item.is_available ? 'Available' : 'Sold Out'}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            onClick={() => {
                              setEditingItem(item);
                              setIsAddItemModalOpen(true);
                            }}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer"
                            title="Edit Item"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteItem(item)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-700 transition-colors cursor-pointer"
                            title="Delete Item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 3: STATS & ANALYTICS */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'stats' && (
          <div className="space-y-6">
            {/* Sales View Toolbar: Today's Sales (First), Calendar Date Picker, Month Sales */}
            <div className="p-4 sm:p-5 bg-slate-50 rounded-xl border border-slate-200 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm sm:text-base font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-amber-600" />
                    <span>
                      {salesViewMode === 'today'
                        ? `Today's Sales (${todayIstLabel})`
                        : salesViewMode === 'date'
                        ? `Sales on ${selectedDateLabel}`
                        : `Month Sales (${selectedMonthLabel})`}
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Counting new orders from now onwards only (IST)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Today's Sales Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setSalesViewMode('today');
                      setSelectedSalesDate(todayIstYYYYMMDD);
                    }}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      salesViewMode === 'today'
                        ? 'bg-[#C8792C] text-white shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Today&apos;s Sales</span>
                  </button>

                  {/* Calendar Date Picker Button */}
                  <div
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-colors border ${
                      salesViewMode === 'date'
                        ? 'bg-[#C8792C] text-white border-[#C8792C] shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSalesViewMode('date');
                        try {
                          (salesDateInputRef.current as any)?.showPicker?.();
                        } catch {
                          // fallback focus
                        }
                        salesDateInputRef.current?.focus();
                      }}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <Calendar className={`w-3.5 h-3.5 ${salesViewMode === 'date' ? 'text-white' : 'text-amber-600'}`} />
                      <span>Calendar</span>
                    </button>
                    <input
                      ref={salesDateInputRef}
                      type="date"
                      value={selectedSalesDate}
                      max={todayIstYYYYMMDD}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSelectedSalesDate(e.target.value);
                          setSalesViewMode('date');
                        }
                      }}
                      aria-label="Choose date to view orders"
                      className="bg-white text-slate-900 text-[11px] font-semibold px-2 py-1 rounded border border-slate-300 focus:outline-none focus:border-amber-500 cursor-pointer [color-scheme:light]"
                    />
                  </div>

                  {/* Month Sales Button & Month Picker */}
                  <div
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-colors border ${
                      salesViewMode === 'month'
                        ? 'bg-[#C8792C] text-white border-[#C8792C] shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSalesViewMode('month');
                        try {
                          (salesMonthInputRef.current as any)?.showPicker?.();
                        } catch {
                          // fallback focus
                        }
                        salesMonthInputRef.current?.focus();
                      }}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <TrendingUp className={`w-3.5 h-3.5 ${salesViewMode === 'month' ? 'text-white' : 'text-amber-600'}`} />
                      <span>Month Sales</span>
                    </button>
                    <input
                      ref={salesMonthInputRef}
                      type="month"
                      value={selectedSalesMonth}
                      max={todayIstYYYYMMDD.slice(0, 7)}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSelectedSalesMonth(e.target.value);
                          setSalesViewMode('month');
                        }
                      }}
                      aria-label="Choose month to view sales orders"
                      className="bg-white text-slate-900 text-[11px] font-semibold px-2 py-1 rounded border border-slate-300 focus:outline-none focus:border-amber-500 cursor-pointer [color-scheme:light]"
                    />
                  </div>
                </div>
              </div>

              {/* Active Selection KPI Cards (Revenue, Total Orders, Pending, Delivered, Cancelled) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="col-span-2 sm:col-span-1 p-4 bg-amber-50 rounded-xl border border-amber-300 space-y-1">
                  <span className="text-[11px] uppercase font-bold text-amber-800 block">
                    {salesViewMode === 'month'
                      ? 'Month Sales'
                      : salesViewMode === 'date'
                      ? 'Date Sales'
                      : "Today's Sales"}
                  </span>
                  <span className="text-2xl font-bold text-amber-950 tabular-nums block">
                    ₹{activeSalesSummary.revenue}
                  </span>
                  <span className="text-[11px] text-amber-700 block">
                    {salesViewMode === 'month'
                      ? selectedMonthLabel
                      : salesViewMode === 'date'
                      ? selectedDateLabel
                      : todayIstLabel}
                  </span>
                </div>

                <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-1">
                  <span className="text-[11px] uppercase font-bold text-slate-500 block">
                    {salesViewMode === 'today' ? 'Today Total Orders' : 'Total Orders'}
                  </span>
                  <span className="text-2xl font-bold text-slate-900 tabular-nums block">
                    {activeSalesSummary.total}
                  </span>
                  <span className="text-[11px] text-slate-500 block">
                    {salesViewMode === 'month'
                      ? `Month orders (${liveSalesStats.month_orders_count} countable)`
                      : 'Orders placed'}
                  </span>
                </div>

                <div className="p-4 bg-amber-50/60 rounded-xl border border-amber-200 space-y-1">
                  <span className="text-[11px] uppercase font-bold text-amber-700 block">
                    Pending
                  </span>
                  <span className="text-2xl font-bold text-amber-900 tabular-nums block">
                    {activeSalesSummary.pending}
                  </span>
                  <span className="text-[11px] text-amber-700 block">
                    Active / in progress
                  </span>
                </div>

                <div className="p-4 bg-emerald-50/60 rounded-xl border border-emerald-200 space-y-1">
                  <span className="text-[11px] uppercase font-bold text-emerald-700 block">
                    Delivered
                  </span>
                  <span className="text-2xl font-bold text-emerald-900 tabular-nums block">
                    {activeSalesSummary.delivered}
                  </span>
                  <span className="text-[11px] text-emerald-700 block">
                    Completed orders
                  </span>
                </div>

                <div className="p-4 bg-red-50/60 rounded-xl border border-red-200 space-y-1">
                  <span className="text-[11px] uppercase font-bold text-red-700 block">
                    Cancelled
                  </span>
                  <span className="text-2xl font-bold text-red-900 tabular-nums block">
                    {activeSalesSummary.cancelled}
                  </span>
                  <span className="text-[11px] text-red-700 block">
                    Cancelled orders
                  </span>
                </div>
              </div>
            </div>

            {/* Orders List for Selected Today / Calendar Date / Month */}
            <div className="p-5 bg-white rounded-xl border border-slate-200 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <Package className="w-4 h-4 text-amber-600" />
                  <span>
                    {salesViewMode === 'today'
                      ? `Today's Orders (${todayIstLabel})`
                      : salesViewMode === 'date'
                      ? `All Orders on ${selectedDateLabel}`
                      : `All Sales Orders in ${selectedMonthLabel}`}
                  </span>
                </h4>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800 tabular-nums">
                  {activeSalesOrders.length} {activeSalesOrders.length === 1 ? 'order' : 'orders'}
                </span>
              </div>

              {activeSalesOrders.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-300 rounded-xl bg-slate-50">
                  <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">
                    No new orders found for{' '}
                    {salesViewMode === 'month'
                      ? selectedMonthLabel
                      : salesViewMode === 'date'
                      ? selectedDateLabel
                      : `Today (${todayIstLabel})`}
                    .
                  </p>
                  <p className="text-xs text-slate-500">
                    Only new orders placed from now onwards are counted and listed here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Date &amp; Time (IST)</th>
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Items</th>
                        <th className="py-2.5 px-3">Payment</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {activeSalesOrders.map((order) => (
                        <tr
                          key={order.id}
                          onClick={() => setSelectedOrder(order)}
                          className="hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <td className="py-3 px-3 font-mono font-bold text-amber-700 whitespace-nowrap tabular-nums">
                            {order.order_number}
                          </td>
                          <td className="py-3 px-3 text-slate-600 whitespace-nowrap tabular-nums">
                            {formatISTDateDDMMYYYY(order.created_at)} · {formatISTTime(order.created_at)}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{order.customer_name}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">{order.customer_phone}</div>
                          </td>
                          <td className="py-3 px-3 text-slate-700 max-w-xs truncate">
                            {(order.items || [])
                              .map((i) => `${i.item_name} x${i.quantity}`)
                              .join(', ') || '—'}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className="text-[11px] font-semibold text-slate-700 uppercase">
                              {order.payment_method === 'cash_on_delivery' ? 'COD' : 'Online'}
                            </span>
                            <span
                              className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                order.payment_status === 'paid'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : order.payment_status === 'failed' || order.payment_status === 'refunded'
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {order.payment_status}
                            </span>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                order.order_status === 'delivered'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : order.order_status === 'cancelled'
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {order.order_status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                            ₹{Number(order.final_total || 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: CUSTOMER REVIEWS & FEEDBACK MODERATION */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'reviews' && (
          <div className="space-y-6">
            {/* Review KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Reviews</span>
                <span className="text-xl font-bold text-slate-900 tabular-nums">{reviewsStats.total}</span>
              </div>

              <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200">
                <span className="text-[10px] uppercase font-bold text-amber-700 block">Avg Rating</span>
                <div className="flex items-center gap-1.5">
                  <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
                  <span className="text-xl font-bold text-amber-900 tabular-nums">{reviewsStats.average_rating}</span>
                </div>
              </div>

              <div className="p-3.5 bg-emerald-50/70 rounded-xl border border-emerald-200">
                <span className="text-[10px] uppercase font-bold text-emerald-700 block">Published</span>
                <span className="text-xl font-bold text-emerald-900 tabular-nums">{reviewsStats.published}</span>
              </div>

              <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200">
                <span className="text-[10px] uppercase font-bold text-amber-700 block">Pending Review</span>
                <span className="text-xl font-bold text-amber-900 tabular-nums">{reviewsStats.pending}</span>
              </div>

              <div className="p-3.5 bg-red-50/70 rounded-xl border border-red-200">
                <span className="text-[10px] uppercase font-bold text-red-700 block">Rejected / Hidden</span>
                <span className="text-xl font-bold text-red-900 tabular-nums">{reviewsStats.rejected}</span>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-600 font-semibold mr-1">Filter by Status:</span>
                {[
                  { key: 'all', label: `All (${reviews.length})` },
                  { key: 'published', label: `Published (${reviewsStats.published})` },
                  { key: 'pending', label: `Pending (${reviewsStats.pending})` },
                  { key: 'rejected', label: `Rejected (${reviewsStats.rejected})` },
                ].map((s) => (
                  <button
                    key={s.key}
                    onClick={() => setReviewsStatusFilter(s.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      reviewsStatusFilter === s.key
                        ? 'bg-[#C8792C] text-white shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <button
                onClick={fetchReviews}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingReviews ? 'animate-spin' : ''}`} />
                <span>Refresh Reviews</span>
              </button>
            </div>

            {/* Reviews List */}
            <div className="space-y-4">
              {reviews.filter((r) => reviewsStatusFilter === 'all' || r.status === reviewsStatusFilter).length === 0 ? (
                <div className="p-12 text-center bg-slate-50 rounded-xl border border-slate-200 text-slate-500 text-xs">
                  No reviews found matching this filter.
                </div>
              ) : (
                reviews
                  .filter((r) => reviewsStatusFilter === 'all' || r.status === reviewsStatusFilter)
                  .map((rev) => (
                    <div
                      key={rev.id}
                      className="p-5 bg-white rounded-xl border border-slate-200 space-y-4 shadow-2xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-1 text-amber-500">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`w-4 h-4 ${
                                  s <= rev.rating ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                                }`}
                              />
                            ))}
                          </div>
                          <div>
                            <span className="font-bold text-slate-900 text-sm block">
                              {rev.customer_name}
                            </span>
                            <span className="text-[11px] text-amber-700 font-mono">
                              {rev.order_number ? `Verified Order #${rev.order_number}` : 'Verified Customer'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                              rev.status === 'published'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : rev.status === 'pending'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {rev.status.toUpperCase()}
                          </span>

                          <span className="text-slate-500 text-[11px] tabular-nums">
                            {new Date(rev.created_at).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>

                      {/* Ordered Food Items */}
                      {Array.isArray(rev.ordered_items) && rev.ordered_items.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {rev.ordered_items.map((dish, dIdx) => (
                            <span
                              key={dIdx}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800"
                            >
                              <Utensils className="w-2.5 h-2.5 text-amber-600" />
                              <span>{dish}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Comment text */}
                      <p className="text-xs text-slate-700 leading-relaxed italic">
                        "{rev.comment}"
                      </p>

                      {/* Sub-ratings */}
                      {(rev.food_taste_rating || rev.delivery_rating) && (
                        <div className="flex items-center gap-4 text-[11px] text-slate-600">
                          {rev.food_taste_rating && (
                            <span className="flex items-center gap-1">
                              <Utensils className="w-3.5 h-3.5 text-amber-600" />
                              Taste: <strong className="text-slate-900">{rev.food_taste_rating}/5</strong>
                            </span>
                          )}
                          {rev.delivery_rating && (
                            <span className="flex items-center gap-1">
                              <Package className="w-3.5 h-3.5 text-amber-600" />
                              Delivery: <strong className="text-slate-900">{rev.delivery_rating}/5</strong>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Owner Reply Display */}
                      {rev.owner_reply && (
                        <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs space-y-1">
                          <div className="flex items-center justify-between text-amber-700 font-bold text-[11px]">
                            <span className="flex items-center gap-1">
                              <CornerDownRight className="w-3.5 h-3.5" />
                              Owner Response:
                            </span>
                            <span className="text-slate-500 text-[10px]">
                              {rev.owner_replied_at &&
                                new Date(rev.owner_replied_at).toLocaleDateString('en-IN', {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                            </span>
                          </div>
                          <p className="text-slate-700 leading-relaxed">{rev.owner_reply}</p>
                        </div>
                      )}

                      {/* Reply Input Box */}
                      {replyingReviewId === rev.id && (
                        <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                          <label className="block text-[11px] font-bold text-amber-800">
                            Reply as Sri Sathya Sai Mess Owner:
                          </label>
                          <textarea
                            rows={2}
                            placeholder="Thank the customer or address feedback..."
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 text-xs focus:outline-hidden focus:border-amber-500"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => {
                                setReplyingReviewId(null);
                                setReplyText('');
                              }}
                              className="px-3 py-1 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => handleSendOwnerReply(rev.id)}
                              className="px-3 py-1 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded text-xs flex items-center gap-1 cursor-pointer"
                            >
                              <Send className="w-3 h-3" />
                              <span>Post Reply</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Action Moderation Buttons */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 text-xs">
                        <div className="flex items-center gap-2">
                          {rev.status !== 'published' && (
                            <button
                              onClick={() => handleUpdateReviewStatus(rev.id, 'published')}
                              className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-semibold transition-colors cursor-pointer"
                            >
                              Approve &amp; Publish
                            </button>
                          )}
                          {rev.status !== 'rejected' && (
                            <button
                              onClick={() => handleUpdateReviewStatus(rev.id, 'rejected')}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-red-50 text-slate-700 hover:text-red-700 border border-slate-200 hover:border-red-200 rounded-lg font-semibold transition-colors cursor-pointer"
                            >
                              Hide / Reject
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setReplyingReviewId(rev.id);
                              setReplyText(rev.owner_reply || '');
                            }}
                            className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>{rev.owner_reply ? 'Edit Reply' : 'Reply to Customer'}</span>
                          </button>
                        </div>

                        <button
                          onClick={() => handleDeleteReview(rev.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          title="Delete Review"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 4: DATABASE & CLOUD SETUP GUIDE */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'integrations' && (
          <div className="space-y-6">
            <div className="p-5 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center gap-2.5">
                <Database className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900">Live Integrations &amp; Cloud Setup</h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Sri Sathya Sai Mess is engineered for complete production operation. It operates seamlessly in both AI Studio sandbox mode and with live external credentials.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Supabase Box */}
              <div className="p-5 bg-white rounded-xl border border-slate-200 space-y-3 flex flex-col justify-between shadow-2xs">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Database className="w-4 h-4 text-emerald-600" />
                      Supabase Cloud DB
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        systemConfig?.supabase_configured
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {systemConfig?.supabase_configured ? 'CONNECTED' : 'LOCAL FALLBACK'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Uses Postgres with Row Level Security (RLS) for owner profiles, categories, items, orders, payment records, and notification logs.
                  </p>
                  <div className="pt-2 text-[11px] text-slate-600 space-y-1">
                    <p>• Script: <code className="text-amber-700 font-semibold">supabase-schema.sql</code></p>
                    <p>• Storage: <code className="text-amber-700 font-semibold">food-images</code> bucket</p>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 text-[11px] text-slate-500">
                  Configure via <code className="text-slate-700">SUPABASE_URL</code> &amp; <code className="text-slate-700">SUPABASE_ANON_KEY</code>
                </div>
              </div>

              {/* Payment Mode Box */}
              <div className="p-5 bg-white rounded-xl border border-slate-200 space-y-3 flex flex-col justify-between shadow-2xs">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <DollarSign className="w-4 h-4 text-emerald-600" />
                      Payment Mode
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                      COD ONLY ACTIVE
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Cash on Delivery (COD) is active for all customer orders. No Razorpay API keys are required on Vercel.
                  </p>
                </div>
                <div className="pt-3 border-t border-slate-200 text-[11px] text-slate-500">
                  API routes hosted at <code className="text-slate-700">/api/*</code> via Vercel Serverless Function
                </div>
              </div>

              {/* WhatsApp Box */}
              <div className="p-5 bg-white rounded-xl border border-slate-200 space-y-3 flex flex-col justify-between shadow-2xs">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4 text-emerald-600" />
                      WhatsApp Business API
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        systemConfig?.whatsapp_configured
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {systemConfig?.whatsapp_configured ? 'API ACTIVE' : 'MANUAL FALLBACK READY'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Direct automated alerts to restaurant phone: <strong className="text-slate-900">+91 97015 76804</strong>. Generates pre-formatted click-to-chat links with full order details.
                  </p>
                </div>
                <div className="pt-3 border-t border-slate-200 text-[11px] text-slate-500">
                  Configure via <code className="text-slate-700">WHATSAPP_ACCESS_TOKEN</code> &amp; <code className="text-slate-700">WHATSAPP_PHONE_NUMBER_ID</code>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: BIRTHDAY REMINDERS & ONE-CLICK WHATSAPP INTEGRATION */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'birthday-reminders' && (
          <div className="space-y-5 animate-fade-in">
            {/* Feedback Toast */}
            {reminderToast && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between shadow-sm ${
                  reminderToast.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${reminderToast.type === 'success' ? 'text-emerald-600' : 'text-red-600'}`} />
                  <span className="font-medium">{reminderToast.message}</span>
                </div>
                <button
                  onClick={() => setReminderToast(null)}
                  className="text-slate-500 hover:text-slate-900 p-1 rounded-sm cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Header & Automated Daily Scan Control */}
            <div className="p-5 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-[#C8792C]">
                    <Cake className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 flex flex-wrap items-center gap-2">
                      <span>Customer Birthday Reminders</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700">
                        DAILY AUTOMATION ACTIVE
                      </span>
                    </h3>
                    <p className="text-xs text-slate-600">
                      Scans dates of birth daily. Exactly 3 days before a customer's birthday, generates an alert with a 1-click WhatsApp message.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={handleRunBirthdayScan}
                  disabled={isScanningBirthdays}
                  className="w-full sm:w-auto px-4 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  title="Run automated daily check right now"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanningBirthdays ? 'animate-spin' : ''}`} />
                  <span>{isScanningBirthdays ? 'Scanning...' : 'Run Daily Birthday Scan'}</span>
                </button>
              </div>
            </div>

            {/* KPI Metric Summary Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="p-4 bg-orange-50/70 rounded-xl border border-orange-200">
                <span className="text-[10px] uppercase font-bold text-orange-700 block tracking-wider">
                  ⏳ 3-Days Before Alerts
                </span>
                <span className="text-2xl sm:text-3xl font-extrabold text-orange-950 tabular-nums block mt-1">
                  {birthdayRemindersStats.upcoming_3days}
                </span>
                <span className="text-[11px] text-orange-700 block mt-0.5">
                  Advance greeting window
                </span>
              </div>

              <div className="p-4 bg-amber-50/70 rounded-xl border border-amber-200">
                <span className="text-[10px] uppercase font-bold text-amber-700 block tracking-wider">
                  🎂 Today's Birthdays
                </span>
                <span className="text-2xl sm:text-3xl font-extrabold text-amber-950 tabular-nums block mt-1">
                  {birthdayRemindersStats.today}
                </span>
                <span className="text-[11px] text-amber-700 block mt-0.5">
                  Celebrations happening today
                </span>
              </div>

              <div className="p-4 bg-red-50/70 rounded-xl border border-red-200">
                <span className="text-[10px] uppercase font-bold text-red-700 block tracking-wider">
                  🔔 Pending Reminders
                </span>
                <span className="text-2xl sm:text-3xl font-extrabold text-red-950 tabular-nums block mt-1">
                  {birthdayRemindersStats.pending}
                </span>
                <span className="text-[11px] text-red-700 block mt-0.5">
                  Awaiting WhatsApp message
                </span>
              </div>

              <div className="p-4 bg-emerald-50/70 rounded-xl border border-emerald-200">
                <span className="text-[10px] uppercase font-bold text-emerald-700 block tracking-wider">
                  ✅ Reminders Sent
                </span>
                <span className="text-2xl sm:text-3xl font-extrabold text-emerald-950 tabular-nums block mt-1">
                  {birthdayRemindersStats.sent}
                </span>
                <span className="text-[11px] text-emerald-700 block mt-0.5">
                  Delivered greetings
                </span>
              </div>
            </div>

            {/* Filter Pills and Search Bar */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setRemindersFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    remindersFilter === 'all'
                      ? 'bg-[#C8792C] text-white'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                  }`}
                >
                  All ({birthdayReminders.length})
                </button>

                <button
                  onClick={() => setRemindersFilter('upcoming_3days')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    remindersFilter === 'upcoming_3days'
                      ? 'bg-orange-600 text-white'
                      : 'bg-white hover:bg-orange-50 text-orange-700 border border-orange-200'
                  }`}
                >
                  <span>⏳ Upcoming Birthdays (3 Days Before)</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${remindersFilter === 'upcoming_3days' ? 'bg-white/20 text-white' : 'bg-orange-100 text-orange-800'}`}>
                    {birthdayReminders.filter((r) => r.reminder_type === '3_days_before').length}
                  </span>
                </button>

                <button
                  onClick={() => setRemindersFilter('today')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    remindersFilter === 'today'
                      ? 'bg-[#C8792C] text-white'
                      : 'bg-white hover:bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  <span>🎂 Today's Birthdays</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${remindersFilter === 'today' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>
                    {birthdayReminders.filter((r) => r.reminder_type === 'today').length}
                  </span>
                </button>

                <button
                  onClick={() => setRemindersFilter('pending')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    remindersFilter === 'pending'
                      ? 'bg-red-600 text-white'
                      : 'bg-white hover:bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  <span>🔔 Pending Reminders</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${remindersFilter === 'pending' ? 'bg-white/20 text-white' : 'bg-red-100 text-red-800'}`}>
                    {birthdayReminders.filter((r) => r.status === 'pending').length}
                  </span>
                </button>

                <button
                  onClick={() => setRemindersFilter('sent')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    remindersFilter === 'sent'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  <span>✅ Reminder Sent</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${remindersFilter === 'sent' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                    {birthdayReminders.filter((r) => r.status === 'sent').length}
                  </span>
                </button>
              </div>

              <div className="relative w-full md:w-64">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search name, phone, email..."
                  value={remindersSearch}
                  onChange={(e) => setRemindersSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-amber-500"
                />
              </div>
            </div>

            {/* Birthday Reminders Table / Cards */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
              {isLoadingReminders ? (
                <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-amber-600" />
                  <span className="text-xs">Loading customer birthday reminders...</span>
                </div>
              ) : birthdayReminders.length === 0 ? (
                <div className="p-12 text-center text-slate-600 space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-2xl">
                    🎂
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">No Birthday Reminders Right Now</h4>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    When customers register their Date of Birth (DOB), this system automatically checks daily and prepares a 1-click WhatsApp message exactly 3 days before their birthday.
                  </p>
                  <button
                    onClick={handleRunBirthdayScan}
                    className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Run Automated Check Now
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4">Customer Details</th>
                        <th className="py-3 px-4">WhatsApp Number</th>
                        <th className="py-3 px-4">Date of Birth (DOB)</th>
                        <th className="py-3 px-4">Birthday Date</th>
                        <th className="py-3 px-4">Alert Trigger</th>
                        <th className="py-3 px-4">Reminder Status</th>
                        <th className="py-3 px-4 text-right">One-Click WhatsApp Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {birthdayReminders
                        .filter((rem) => {
                          if (remindersFilter === 'upcoming_3days' && rem.reminder_type !== '3_days_before') return false;
                          if (remindersFilter === 'today' && rem.reminder_type !== 'today') return false;
                          if (remindersFilter === 'pending' && rem.status !== 'pending') return false;
                          if (remindersFilter === 'sent' && rem.status !== 'sent') return false;

                          if (remindersSearch.trim()) {
                            const q = remindersSearch.toLowerCase();
                            const matchName = rem.customer_name?.toLowerCase().includes(q);
                            const matchPhone = rem.whatsapp_number?.includes(q);
                            const matchEmail = rem.customer_email?.toLowerCase().includes(q);
                            if (!matchName && !matchPhone && !matchEmail) return false;
                          }
                          return true;
                        })
                        .map((rem) => {
                          const is3DaysBefore = rem.reminder_type === '3_days_before';
                          const isToday = rem.reminder_type === 'today';
                          const isSent = rem.status === 'sent';

                          return (
                            <tr
                              key={rem.id}
                              className={`hover:bg-slate-50 transition-colors ${
                                isToday ? 'bg-amber-50/50' : is3DaysBefore ? 'bg-orange-50/40' : ''
                              }`}
                            >
                              {/* Customer Details */}
                              <td className="py-3.5 px-4">
                                <div className="font-bold text-slate-900 text-sm flex items-center gap-2">
                                  <span>{rem.customer_name}</span>
                                  {isToday && <span className="animate-bounce">🎂</span>}
                                  {is3DaysBefore && <span title="Birthday in 3 days">⏳</span>}
                                </div>
                              </td>

                              {/* WhatsApp Number */}
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-1.5 font-mono font-medium text-emerald-700 tabular-nums">
                                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>+91 {rem.whatsapp_number}</span>
                                </div>
                              </td>

                              {/* Date of Birth */}
                              <td className="py-3.5 px-4 font-mono text-slate-700 tabular-nums">
                                <div className="flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                  <span>{rem.date_of_birth}</span>
                                </div>
                              </td>

                              {/* Birthday Date this Year */}
                              <td className="py-3.5 px-4 font-semibold text-amber-800 tabular-nums">
                                <span>{rem.birthday_date}</span>
                              </td>

                              {/* Reminder Trigger Type */}
                              <td className="py-3.5 px-4">
                                {is3DaysBefore ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-orange-50 border border-orange-200 text-orange-800">
                                    <span>⏳ In Exactly 3 Days</span>
                                  </span>
                                ) : isToday ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 border border-amber-300 text-amber-900 animate-pulse">
                                    <span>🎂 Birthday Today!</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-500 text-xs">Upcoming</span>
                                )}
                                <span className="text-[10px] text-slate-500 block mt-0.5 font-mono tabular-nums">
                                  Checked: {rem.reminder_date}
                                </span>
                              </td>

                              {/* Status */}
                              <td className="py-3.5 px-4">
                                {isSent ? (
                                  <div>
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-700">
                                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                      <span>Message Sent</span>
                                    </span>
                                    {rem.sent_at && (
                                      <span className="text-[10px] text-slate-500 block mt-0.5 font-mono tabular-nums">
                                        {new Date(rem.sent_at).toLocaleDateString([], {
                                          month: 'short',
                                          day: 'numeric',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-50 border border-red-200 text-red-700">
                                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                                    <span>Pending Greeting</span>
                                  </span>
                                )}
                              </td>

                              {/* One-Click WhatsApp Action */}
                              <td className="py-3.5 px-4 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => handleSendWhatsAppGreeting(rem)}
                                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                                    title="Open WhatsApp with personalized greeting message"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5 fill-current" />
                                    <span>Send WhatsApp Message</span>
                                  </button>

                                  <button
                                    onClick={() =>
                                      handleUpdateReminderStatus(rem.id, isSent ? 'pending' : 'sent')
                                    }
                                    className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-200 text-xs transition-colors cursor-pointer"
                                    title={isSent ? 'Mark as Pending' : 'Mark as Sent'}
                                  >
                                    {isSent ? 'Mark Pending' : 'Mark Sent'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 5: CUSTOMER MANAGEMENT & BIRTHDAYS */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'customers' && (() => {
          const filteredAdminCustomers = [...adminCustomers]
            .sort((a, b) => {
              const tA = new Date(a.registration_date || a.created_at || 0).getTime();
              const tB = new Date(b.registration_date || b.created_at || 0).getTime();
              return tB - tA;
            })
            .filter((c) => {
              if (customerBirthdayFilter === 'today' && !c.birthday_status?.isToday) return false;
              if (customerBirthdayFilter === 'upcoming' && !c.birthday_status?.isUpcoming3Days) return false;
              const statusVal = (c.account_status || 'active') === 'inactive' ? 'inactive' : 'active';
              if (customerStatusFilter !== 'all' && statusVal !== customerStatusFilter) return false;
              if (customerDateFilter) {
                const regYmd = formatISTDateYYYYMMDD(c.registration_date || c.created_at);
                if (regYmd !== customerDateFilter) return false;
              }
              if (customerSearchQuery.trim()) {
                const q = customerSearchQuery.toLowerCase().trim();
                const qDigits = q.replace(/\D/g, '');
                const matchId = (c.auth_user_id || c.id || '').toLowerCase().includes(q);
                const matchName = c.full_name?.toLowerCase().includes(q);
                const rawPhone = String(c.phone || c.whatsapp_number || '');
                const matchPhone =
                  rawPhone.toLowerCase().includes(q) ||
                  (qDigits.length >= 3 && rawPhone.replace(/\D/g, '').includes(qDigits));
                const matchEmail = c.email?.toLowerCase().includes(q);
                if (!matchId && !matchName && !matchPhone && !matchEmail) return false;
              }
              return true;
            });

          return (
          <div className="space-y-5">
            {/* Section Title Header */}
            <div className="p-4 sm:p-5 bg-slate-50 rounded-xl border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-700 block">
                  Permanent Customer Registry
                </span>
                <h2 className="text-lg sm:text-xl font-serif font-bold text-slate-900 tracking-tight mt-0.5">
                  CUSTOMER MANAGEMENT
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Sorted by latest registrations first · Timestamps in Indian Standard Time (Asia/Kolkata) · Click any customer row for complete profile &amp; orders.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  isSseConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}>
                  <span className={`w-2 h-2 rounded-full ${isSseConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                  <span>{isSseConnected ? 'Realtime Live Sync' : 'Realtime Reconnecting'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => fetchCustomers()}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-amber-800 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {offerSuccessToast && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  {offerSuccessToast}
                </span>
                <button onClick={() => setOfferSuccessToast(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Customers KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Customers</span>
                <span className="text-2xl font-bold text-slate-900 tabular-nums">{adminCustomers.length}</span>
                <span className="text-[10px] text-slate-500 block mt-1">
                  {adminCustomers.filter((c) => (c.account_status || 'active') !== 'inactive').length} Active accounts
                </span>
              </div>

              <div className="p-4 bg-amber-50/70 rounded-xl border border-amber-200">
                <span className="text-[10px] uppercase font-bold text-amber-700 block">🎂 Birthdays Today</span>
                <span className="text-2xl font-bold text-amber-950 tabular-nums">
                  {adminCustomers.filter((c) => c.birthday_status?.isToday).length}
                </span>
                <span className="text-[10px] text-amber-700 block mt-1">Active birthday celebrations</span>
              </div>

              <div className="p-4 bg-orange-50/70 rounded-xl border border-orange-200">
                <span className="text-[10px] uppercase font-bold text-orange-700 block">⏳ Upcoming (in 3 Days)</span>
                <span className="text-2xl font-bold text-orange-950 tabular-nums">
                  {adminCustomers.filter((c) => c.birthday_status?.isUpcoming3Days).length}
                </span>
                <span className="text-[10px] text-orange-700 block mt-1">Approaching celebrations</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-emerald-700 block">Active Birthday Offer</span>
                <span className="text-sm font-bold text-slate-900 block mt-1">
                  {birthdayConfig?.is_active ? (
                    birthdayConfig.offer_type === 'percentage'
                      ? `${birthdayConfig.discount_percentage}% OFF`
                      : `₹${birthdayConfig.fixed_discount_amount} OFF`
                  ) : (
                    'Paused'
                  )}
                </span>
                <span className="text-[10px] text-slate-500 block">
                  Min order: ₹{birthdayConfig?.min_order_value || 0}
                </span>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setCustomerBirthdayFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    customerBirthdayFilter === 'all'
                      ? 'bg-[#C8792C] text-white'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                  }`}
                >
                  All ({adminCustomers.length})
                </button>
                <button
                  onClick={() => setCustomerBirthdayFilter('today')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                    customerBirthdayFilter === 'today'
                      ? 'bg-[#C8792C] text-white'
                      : 'bg-white hover:bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  <span>🎂 Today&apos;s Birthdays</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${customerBirthdayFilter === 'today' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>
                    {adminCustomers.filter((c) => c.birthday_status?.isToday).length}
                  </span>
                </button>
                <button
                  onClick={() => setCustomerBirthdayFilter('upcoming')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                    customerBirthdayFilter === 'upcoming'
                      ? 'bg-[#C8792C] text-white'
                      : 'bg-white hover:bg-orange-50 text-orange-700 border border-orange-200'
                  }`}
                >
                  <span>⏳ Approaching in 3 Days</span>
                  <span className={`px-1.5 py-0.2 text-[10px] rounded-full tabular-nums ${customerBirthdayFilter === 'upcoming' ? 'bg-white/20 text-white' : 'bg-orange-100 text-orange-800'}`}>
                    {adminCustomers.filter((c) => c.birthday_status?.isUpcoming3Days).length}
                  </span>
                </button>

                <select
                  value={customerStatusFilter}
                  onChange={(e) => setCustomerStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:border-amber-500"
                  aria-label="Filter by account status"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active Only</option>
                  <option value="inactive">Inactive Only</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1">
                  <Calendar className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">Reg. Date:</span>
                  <input
                    type="date"
                    value={customerDateFilter}
                    onChange={(e) => setCustomerDateFilter(e.target.value)}
                    className="bg-transparent text-xs text-slate-900 focus:outline-hidden [color-scheme:light]"
                    aria-label="Filter customers by registration date"
                  />
                  {customerDateFilter && (
                    <button
                      type="button"
                      onClick={() => setCustomerDateFilter('')}
                      className="text-slate-400 hover:text-slate-900 p-0.5 cursor-pointer"
                      title="Clear registration date filter"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search name, mobile, ID..."
                    value={customerSearchQuery}
                    onChange={(e) => setCustomerSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Customers Table */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4 whitespace-nowrap">Customer ID</th>
                      <th className="py-3 px-4 whitespace-nowrap">Customer Name</th>
                      <th className="py-3 px-4 whitespace-nowrap">Mobile Number</th>
                      <th className="py-3 px-4 whitespace-nowrap">Date of Birth</th>
                      <th className="py-3 px-4 whitespace-nowrap">Registration Date</th>
                      <th className="py-3 px-4 whitespace-nowrap">Registration Time</th>
                      <th className="py-3 px-4 whitespace-nowrap">Last Login</th>
                      <th className="py-3 px-4 whitespace-nowrap">Account Status</th>
                      <th className="py-3 px-4 whitespace-nowrap">Orders</th>
                      <th className="py-3 px-4 whitespace-nowrap">Spending</th>
                      <th className="py-3 px-4 whitespace-nowrap">Birthday</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Owner Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredAdminCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-10 text-center text-slate-500">
                          No matching customer records found for the current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredAdminCustomers.map((customer) => {
                        const isToday = customer.birthday_status?.isToday;
                        const isUpcoming = customer.birthday_status?.isUpcoming3Days;
                        const isWithinWeek = customer.birthday_status?.isWithinValidity;
                        const displayPhone = (customer.phone || customer.whatsapp_number || '').replace(/\D/g, '').slice(-10);
                        const displayCustomerId = customer.auth_user_id || customer.id;
                        const regTimestamp = customer.registration_date || customer.created_at;
                        const lastLoginTimestamp = customer.last_login || customer.last_login_at;
                        const isInactive = (customer.account_status || 'active') === 'inactive';

                        return (
                          <tr
                            key={customer.id}
                            onClick={() => handleOpenCustomerOrders(customer.id)}
                            className={`hover:bg-slate-50 transition-colors cursor-pointer ${
                              isInactive ? 'opacity-70 bg-red-50/40' : isToday ? 'bg-amber-50/50' : isUpcoming ? 'bg-orange-50/40' : ''
                            }`}
                          >
                            <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap" title={displayCustomerId}>
                              <span
                                onClick={(e) => e.stopPropagation()}
                                className="px-2 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 select-all"
                              >
                                {displayCustomerId.length > 14 ? `${displayCustomerId.slice(0, 8)}...${displayCustomerId.slice(-4)}` : displayCustomerId}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-2.5">
                                {customer.avatar_url ? (
                                  <img
                                    src={customer.avatar_url}
                                    alt={customer.full_name}
                                    loading="lazy"
                                    onError={handleImgError}
                                    referrerPolicy="no-referrer"
                                    className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-full bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center font-bold text-xs shrink-0">
                                    {(customer.full_name || 'C').charAt(0).toUpperCase()}
                                  </div>
                                )}
                                <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                                  <span>{customer.full_name}</span>
                                  {isToday && <span className="text-base animate-bounce">🎂</span>}
                                </div>
                              </div>
                            </td>

                            <td className="py-3.5 px-4 font-mono font-medium text-slate-800 whitespace-nowrap tabular-nums">
                              {displayPhone ? (
                                <a
                                  href={`tel:${displayPhone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="hover:text-amber-700 hover:underline flex items-center gap-1"
                                >
                                  <Phone className="w-3 h-3 text-amber-600" />
                                  +91 {displayPhone}
                                </a>
                              ) : (
                                <span className="text-slate-400 italic font-sans">Pending</span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 font-mono whitespace-nowrap tabular-nums">
                              <span className="flex items-center gap-1.5 text-slate-800 font-semibold">
                                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                                {formatDobDDMMYYYY(customer.date_of_birth)}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px] text-slate-700 tabular-nums">
                              {formatISTDateDDMMYYYY(regTimestamp)}
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatISTTime(regTimestamp)}
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px] text-emerald-700 tabular-nums">
                              {formatISTDateTime(lastLoginTimestamp)}
                            </td>

                            <td
                              onClick={(e) => e.stopPropagation()}
                              className="py-3.5 px-4 whitespace-nowrap"
                            >
                              <button
                                type="button"
                                disabled={togglingStatusForId === customer.id}
                                onClick={() =>
                                  handleToggleCustomerStatus(customer.id, isInactive ? 'active' : 'inactive')
                                }
                                className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider border transition cursor-pointer disabled:opacity-50 ${
                                  isInactive
                                    ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                }`}
                                title="Click to toggle Active / Inactive status"
                              >
                                {togglingStatusForId === customer.id
                                  ? 'Updating...'
                                  : isInactive
                                    ? 'Inactive'
                                    : 'Active'}
                              </button>
                            </td>

                            <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                              {customer.total_orders || 0} orders
                            </td>

                            <td className="py-3.5 px-4 font-bold text-amber-700 tabular-nums whitespace-nowrap">
                              ₹{customer.total_spent || 0}
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {!customer.date_of_birth ? (
                                <span className="text-[11px] text-slate-400 italic">DOB pending</span>
                              ) : isToday ? (
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-[#C8792C] text-white flex items-center gap-1 w-max animate-pulse">
                                  🎂 BIRTHDAY TODAY!
                                </span>
                              ) : isUpcoming ? (
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-orange-50 text-orange-800 border border-orange-200 flex items-center gap-1 w-max">
                                  ⏳ In 3 Days ({customer.birthday_status?.birthdayThisYear})
                                </span>
                              ) : isWithinWeek ? (
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-max">
                                  ✨ Birthday Week
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-500 tabular-nums">
                                  In {customer.birthday_status?.daysUntilBirthday} days
                                </span>
                              )}
                            </td>

                            <td
                              onClick={(e) => e.stopPropagation()}
                              className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap"
                            >
                              <button
                                onClick={() => handleOpenCustomerOrders(customer.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-semibold transition cursor-pointer inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3 text-amber-600" />
                                <span>View Customer</span>
                              </button>

                              <button
                                onClick={() => handleSendManualBirthdayOffer(customer.id)}
                                disabled={sendingOfferForId === customer.id || !customer.date_of_birth}
                                className="px-2.5 py-1.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white text-[11px] font-bold transition inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                title="Send celebratory birthday offer coupon via WhatsApp & Email"
                              >
                                {sendingOfferForId === customer.id ? (
                                  'Sending...'
                                ) : (
                                  <>
                                    <span>🎂 Wish &amp; Offer</span>
                                  </>
                                )}
                              </button>

                              <button
                                onClick={() =>
                                  setDeleteCustomerConfirm({
                                    id: customer.id,
                                    fullName: customer.full_name,
                                    email: customer.email,
                                  })
                                }
                                className="p-1.5 rounded-lg bg-red-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 transition cursor-pointer inline-flex items-center"
                                title="Delete customer record permanently"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          );
        })()}

        {/* ------------------------------------------------------------- */}
        {/* TAB 6: BIRTHDAY OFFERS & COUPONS CONFIGURATION */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'birthday-offers' && (
          <div className="space-y-6">
            {birthdayConfigToast && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  {birthdayConfigToast}
                </span>
                <button onClick={() => setBirthdayConfigToast(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Birthday Stats Overview */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Total Issued Coupons</span>
                <span className="text-2xl font-bold text-amber-700 tabular-nums">
                  {birthdayStats?.total_coupons_issued || birthdayCoupons.length}
                </span>
                <span className="text-[10px] text-slate-500 block">Annual celebratory coupons</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Redeemed Coupons</span>
                <span className="text-2xl font-bold text-emerald-700 tabular-nums">
                  {birthdayStats?.total_coupons_redeemed || birthdayCoupons.filter((c) => c.status === 'redeemed').length}
                </span>
                <span className="text-[10px] text-slate-500 block">Single-use redemptions</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Redemption Rate</span>
                <span className="text-2xl font-bold text-slate-900 tabular-nums">
                  {birthdayStats?.redemption_rate || '0%'}
                </span>
                <span className="text-[10px] text-slate-500 block">Customer birthday engagement</span>
              </div>

              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Upcoming Birthdays</span>
                <span className="text-2xl font-bold text-orange-700 tabular-nums">
                  {birthdayStats?.birthdays_upcoming_3days_count || 0}
                </span>
                <span className="text-[10px] text-slate-500 block">Next 3 days celebrations</span>
              </div>
            </div>

            {/* Birthday Offer Settings Form */}
            {birthdayConfig && (
              <div className="p-6 bg-slate-50 rounded-2xl border border-slate-200 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-4">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-slate-900 flex items-center gap-2">
                      <Gift className="w-5 h-5 text-amber-600" />
                      Automatic Birthday Offer Rules
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Configure celebratory discounts, validity windows, and terms automatically granted to patrons.
                    </p>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer bg-white border border-slate-300 px-3 py-1.5 rounded-xl">
                    <input
                      type="checkbox"
                      checked={birthdayConfig.is_active}
                      onChange={(e) => setBirthdayConfig({ ...birthdayConfig, is_active: e.target.checked })}
                      className="rounded accent-amber-600"
                    />
                    <span className="text-xs font-bold text-slate-900">
                      {birthdayConfig.is_active ? 'Status: Active ✓' : 'Status: Disabled'}
                    </span>
                  </label>
                </div>

                <form onSubmit={handleSaveBirthdayConfig} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                        Offer Type
                      </label>
                      <select
                        value={birthdayConfig.offer_type}
                        onChange={(e) =>
                          setBirthdayConfig({
                            ...birthdayConfig,
                            offer_type: e.target.value as any,
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-hidden focus:border-amber-500"
                      >
                        <option value="percentage">Percentage Discount (% OFF)</option>
                        <option value="fixed">Fixed Rupee Discount (₹ OFF)</option>
                        <option value="free_item">Complimentary Free Dish</option>
                      </select>
                    </div>

                    {birthdayConfig.offer_type === 'percentage' && (
                      <div>
                        <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                          Discount Percentage (%)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="100"
                          value={birthdayConfig.discount_percentage}
                          onChange={(e) =>
                            setBirthdayConfig({
                              ...birthdayConfig,
                              discount_percentage: Number(e.target.value),
                            })
                          }
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                        />
                      </div>
                    )}

                    {birthdayConfig.offer_type === 'fixed' && (
                      <div>
                        <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                          Fixed Discount Amount (₹)
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={birthdayConfig.fixed_discount_amount}
                          onChange={(e) =>
                            setBirthdayConfig({
                              ...birthdayConfig,
                              fixed_discount_amount: Number(e.target.value),
                            })
                          }
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                        Minimum Order Value (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={birthdayConfig.min_order_value}
                        onChange={(e) =>
                          setBirthdayConfig({
                            ...birthdayConfig,
                            min_order_value: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                        Max Discount Cap (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={birthdayConfig.max_discount_cap}
                        onChange={(e) =>
                          setBirthdayConfig({
                            ...birthdayConfig,
                            max_discount_cap: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                        Validity Days Before Birthday
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="30"
                        value={birthdayConfig.validity_days_before}
                        onChange={(e) =>
                          setBirthdayConfig({
                            ...birthdayConfig,
                            validity_days_before: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                        Validity Days After Birthday
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="30"
                        value={birthdayConfig.validity_days_after}
                        onChange={(e) =>
                          setBirthdayConfig({
                            ...birthdayConfig,
                            validity_days_after: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-600 font-bold mb-1 uppercase tracking-wider text-[10px]">
                      Complimentary Free Item Name
                    </label>
                    <input
                      type="text"
                      value={birthdayConfig.free_item_name}
                      onChange={(e) =>
                        setBirthdayConfig({
                          ...birthdayConfig,
                          free_item_name: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-hidden focus:border-amber-500"
                    />
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingBirthdayConfig}
                      className="px-5 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-xl transition shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {savingBirthdayConfig ? 'Saving Settings...' : 'Save Birthday Offer Rules'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Issued Birthday Coupons & Redemption History Table */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden space-y-3 p-5 shadow-2xs">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-serif font-bold text-slate-900 text-base">Issued Birthday Coupons &amp; Redemption Log</h4>
                  <p className="text-xs text-slate-500">Every coupon is single-use and prevented from duplicate redemption.</p>
                </div>
                <span className="text-xs text-slate-600 font-mono tabular-nums">
                  {birthdayCoupons.length} coupons recorded
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-3">Coupon Code</th>
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3">Offer Type</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3">Redeemed Order</th>
                      <th className="py-3 px-3">Valid Until</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {birthdayCoupons.map((coupon) => (
                      <tr key={coupon.id} className="hover:bg-slate-50">
                        <td className="py-3 px-3 font-mono font-bold text-amber-700">
                          {coupon.code}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-semibold text-slate-900 block">{coupon.customer_name}</span>
                          <span className="text-[10px] text-slate-500 font-mono tabular-nums">+91 {coupon.customer_phone}</span>
                        </td>
                        <td className="py-3 px-3 capitalize">
                          {coupon.offer_type === 'percentage'
                            ? `${coupon.discount_value}% OFF`
                            : `₹${coupon.discount_value} OFF`}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                              coupon.status === 'redeemed'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : coupon.status === 'expired'
                                ? 'bg-slate-100 text-slate-500 border border-slate-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {coupon.status.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums">
                          {coupon.redeemed_order_number ? (
                            <span className="text-emerald-700 font-bold">
                              #{coupon.redeemed_order_number}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-600 text-[11px] tabular-nums">
                          {new Date(coupon.valid_until).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 8: OWNER-ONLY SECURE API KEY SETTINGS */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'api-settings' && (
          <div className="space-y-6">
            {/* Toast Alert */}
            {apiToast && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between shadow-sm animate-fade-in ${
                  apiToast.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {apiToast.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span className="font-medium">{apiToast.message}</span>
                </div>
                <button
                  onClick={() => setApiToast(null)}
                  className="text-slate-500 hover:text-slate-900 p-1 rounded hover:bg-slate-200/60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Header & Security Guarantee Banner */}
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-[#C8792C] flex items-center justify-center shrink-0">
                    <KeyRound className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base sm:text-lg font-bold font-serif text-slate-900 tracking-wide">
                        Owner API Key & Secret Management
                      </h3>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                        Owner Only
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Encrypted server-side storage with AES-256-GCM. Live payment, WhatsApp, and database keys.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={fetchApiSettings}
                    disabled={loadingApiSettings}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold border border-slate-200 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[#C8792C] ${loadingApiSettings ? 'animate-spin' : ''}`} />
                    <span>Refresh Status</span>
                  </button>
                </div>
              </div>

              {/* Security Shield Note */}
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-900 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong className="text-slate-900">Security Guarantee: </strong>
                  API keys and secrets are encrypted on the server using AES-256-GCM with SHA-256 authenticated tags. Raw secrets are never sent to browser clients, stored in local storage, or printed in application logs. Masked placeholders (<code className="text-amber-800 font-mono">••••</code>) prevent shoulder-surfing. Only verified owners can view or update these settings.
                </div>
              </div>

              {/* Zero API Keys Needed Reassurance Banner */}
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-sm text-emerald-800 flex items-center gap-1.5">
                    <span>Zero API Keys Needed • Ready to Use Immediately</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase border border-emerald-300">
                      100% Working
                    </span>
                  </p>
                  <p className="text-slate-700 leading-relaxed text-xs">
                    You do not need to configure any API keys. Your Sri Sathya Sai Mess website is 100% fully active right now. Customers can place Cash on Delivery orders, sign in with Google, track their food, and all orders appear live in your dashboard without needing any payment gateway or third-party keys.
                  </p>
                </div>
              </div>
            </div>

            {/* Provider Selection Tabs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {[
                {
                  key: 'razorpay' as ApiProviderKey,
                  name: 'Razorpay Gateway',
                  icon: CreditCard,
                  desc: 'UPI & Card Checkout',
                },
                {
                  key: 'whatsapp' as ApiProviderKey,
                  name: 'WhatsApp Cloud API',
                  icon: MessageCircle,
                  desc: 'Order Alerts via Meta',
                },
                {
                  key: 'smtp' as ApiProviderKey,
                  name: 'Email SMTP',
                  icon: Send,
                  desc: 'Password Resets & Reports',
                },
                {
                  key: 'supabase' as ApiProviderKey,
                  name: 'Supabase Cloud DB',
                  icon: Database,
                  desc: 'PostgreSQL Sync',
                },
                {
                  key: 'google_maps' as ApiProviderKey,
                  name: 'Google Maps API',
                  icon: MapPin,
                  desc: 'Delivery Geocoding',
                },
              ].map((p) => {
                const conf = apiConfigs.find((c) => c.provider === p.key);
                const isSelected = selectedApiProvider === p.key;
                const isConfigured = conf && Object.values(conf.has_credentials || {}).some(Boolean);
                const isEnabled = conf?.is_enabled;
                const testStatus = conf?.test_status;

                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => {
                      setSelectedApiProvider(p.key);
                      setApiFormData({});
                      setApiTestResult(null);
                    }}
                    className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                      isSelected
                        ? 'bg-amber-50 border-[#C8792C] shadow-sm ring-1 ring-[#C8792C]/40'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <p.icon className={`w-4 h-4 ${isSelected ? 'text-[#C8792C]' : 'text-slate-500'}`} />
                        <span className={`text-xs font-bold ${isSelected ? 'text-slate-900' : 'text-slate-700'}`}>
                          {p.name}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] text-slate-500 line-clamp-1">{p.desc}</p>
                      <div className="flex items-center gap-1.5 flex-wrap pt-1">
                        {/* Enabled / Disabled status */}
                        {isConfigured ? (
                          isEnabled ? (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              ENABLED
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              DISABLED
                            </span>
                          )
                        ) : (
                          <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            UNCONFIGURED
                          </span>
                        )}

                        {/* Test Status Pill */}
                        {testStatus === 'success' && (
                          <span className="text-[10px] text-emerald-700 flex items-center gap-0.5 font-semibold">
                            ✓ Verified
                          </span>
                        )}
                        {testStatus === 'failed' && (
                          <span className="text-[10px] text-red-700 flex items-center gap-0.5 font-semibold">
                            ✗ Failed
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Provider Details & Edit Form */}
            {(() => {
              const currentConfig = apiConfigs.find((c) => c.provider === selectedApiProvider) || {
                provider: selectedApiProvider,
                is_enabled: false,
                masked_credentials: {},
                has_credentials: {},
                updated_at: new Date().toISOString(),
                test_status: 'untested',
              };

              // Provider field configurations
              const providerFields = {
                razorpay: [
                  {
                    key: 'key_id',
                    label: 'Razorpay Key ID',
                    placeholder: 'rzp_live_... or rzp_test_...',
                    isSecret: false,
                    help: 'Your public identifier key from Razorpay Dashboard.',
                  },
                  {
                    key: 'key_secret',
                    label: 'Razorpay Key Secret',
                    placeholder: 'Enter Key Secret to update...',
                    isSecret: true,
                    help: 'Private API secret used for payment signature verification (never shared with browsers).',
                  },
                  {
                    key: 'webhook_secret',
                    label: 'Razorpay Webhook Secret (Optional)',
                    placeholder: 'Enter Webhook Secret...',
                    isSecret: true,
                    help: 'Used to verify webhook payloads if configured in Razorpay Settings.',
                  },
                ],
                whatsapp: [
                  {
                    key: 'phone_number_id',
                    label: 'WhatsApp Phone Number ID',
                    placeholder: 'e.g. 104829104857291',
                    isSecret: false,
                    help: 'From Meta Developer App -> WhatsApp -> API Setup.',
                  },
                  {
                    key: 'access_token',
                    label: 'System User Permanent Access Token',
                    placeholder: 'EAAG...',
                    isSecret: true,
                    help: 'Permanent system user token with whatsapp_business_messaging permissions.',
                  },
                  {
                    key: 'recipient_phone',
                    label: 'Restaurant Owner Alert Phone Number',
                    placeholder: 'e.g. 919390876804 (with country code)',
                    isSecret: false,
                    help: 'The owner WhatsApp number where incoming orders will be sent.',
                  },
                ],
                smtp: [
                  {
                    key: 'smtp_host',
                    label: 'SMTP Host',
                    placeholder: 'smtp.gmail.com',
                    isSecret: false,
                    help: 'SMTP server hostname (e.g. smtp.gmail.com or sendgrid.net).',
                  },
                  {
                    key: 'smtp_port',
                    label: 'SMTP Port',
                    placeholder: '587 (TLS) or 465 (SSL)',
                    isSecret: false,
                    help: 'Port 587 with STARTTLS or Port 465 with direct SSL.',
                  },
                  {
                    key: 'smtp_user',
                    label: 'SMTP Username / Email',
                    placeholder: 'owner@gmail.com',
                    isSecret: false,
                    help: 'Email address used to authenticate with the SMTP server.',
                  },
                  {
                    key: 'smtp_pass',
                    label: 'SMTP Password / Google App Password',
                    placeholder: 'Enter 16-character App Password...',
                    isSecret: true,
                    help: 'For Gmail: Generate a 16-character Google App Password in your Google Account Security.',
                  },
                  {
                    key: 'smtp_from',
                    label: 'Sender Display Header (From)',
                    placeholder: '"Sri Sathya Sai Mess" <no-reply@srisathyasaimess.com>',
                    isSecret: false,
                    help: 'The name and address displayed on outgoing emails.',
                  },
                ],
                supabase: [
                  {
                    key: 'supabase_url',
                    label: 'Supabase Project URL',
                    placeholder: 'https://xxxxxxxx.supabase.co',
                    isSecret: false,
                    help: 'Found under Supabase Dashboard -> Project Settings -> API.',
                  },
                  {
                    key: 'supabase_anon_key',
                    label: 'Supabase Anon / Public Key',
                    placeholder: 'eyJhbGciOiJIUzI1Ni...',
                    isSecret: false,
                    help: 'Public client key.',
                  },
                  {
                    key: 'supabase_service_role_key',
                    label: 'Supabase Service Role Secret Key',
                    placeholder: 'Enter service_role secret key to update...',
                    isSecret: true,
                    help: 'Super-admin key that bypasses RLS for server-side order and menu syncing. Never exposed to clients.',
                  },
                ],
                google_maps: [
                  {
                    key: 'google_maps_api_key',
                    label: 'Google Maps API Key',
                    placeholder: 'AIzaSy...',
                    isSecret: true,
                    help: 'Used for geocoding customer addresses and directions on kitchen tickets.',
                  },
                ],
              }[selectedApiProvider] || [];

              return (
                <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6 shadow-sm">
                  {/* Provider Header Toolbar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-200 gap-4">
                    <div>
                      <h4 className="font-serif font-bold text-slate-900 text-base sm:text-lg capitalize flex items-center gap-2">
                        <span>{selectedApiProvider.replace(/_/g, ' ').toUpperCase()} Configuration</span>
                        {currentConfig.is_enabled ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Active & Enabled
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-600 border border-slate-200">
                            Disabled / Inactive
                          </span>
                        )}
                      </h4>
                      <p className="text-xs text-slate-500 mt-1">
                        Last updated:{' '}
                        <span className="text-slate-700 font-mono">
                          {currentConfig.updated_at
                            ? new Date(currentConfig.updated_at).toLocaleString('en-IN', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Not configured'}
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Enable/Disable Toggle */}
                      <button
                        type="button"
                        onClick={() => handleToggleApi(selectedApiProvider, currentConfig.is_enabled)}
                        disabled={isTogglingApi}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                          currentConfig.is_enabled
                            ? 'bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800'
                            : 'bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{currentConfig.is_enabled ? 'Disable Integration' : 'Enable Integration'}</span>
                      </button>

                      {/* Test Connection Button */}
                      <button
                        type="button"
                        onClick={() => handleTestApi(selectedApiProvider)}
                        disabled={isTestingApi}
                        className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 hover:border-[#C8792C] text-slate-800 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-[#C8792C] ${isTestingApi ? 'animate-spin' : ''}`} />
                        <span>{isTestingApi ? 'Testing Connection...' : 'Test Connection'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Live Supabase Google Customer OAuth Provider Status */}
                  {selectedApiProvider === 'supabase' && googleOAuthStatus && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                        googleOAuthStatus.google_oauth_enabled
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">
                          Customer Google OAuth Provider:{' '}
                          {googleOAuthStatus.google_oauth_enabled
                            ? 'Enabled in Supabase'
                            : 'Not Yet Enabled in Supabase'}
                        </span>
                      </div>
                      {!googleOAuthStatus.google_oauth_enabled && googleOAuthStatus.supabase_callback_url && (
                        <div className="text-[11px] text-amber-900 space-y-1 font-mono break-all">
                          <p className="font-sans">
                            Enable Google under Supabase Dashboard &rarr; Authentication &rarr; Providers &rarr; Google using your Google Client ID &amp; Secret:
                          </p>
                          <p>Authorized Callback URL: {googleOAuthStatus.supabase_callback_url}</p>
                          {googleOAuthStatus.redirect_urls?.[0] && (
                            <p>Site Redirect URL: {googleOAuthStatus.redirect_urls[0]}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Test Result Message Box */}
                  {(apiTestResult || currentConfig.test_message) && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                        (apiTestResult ? apiTestResult.success : currentConfig.test_status === 'success')
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {(apiTestResult ? apiTestResult.success : currentConfig.test_status === 'success') ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-0.5">
                        <span className="font-bold block">
                          {(apiTestResult ? apiTestResult.success : currentConfig.test_status === 'success')
                            ? 'Connection Test Succeeded'
                            : 'Connection Test Failed'}
                        </span>
                        <p className="leading-relaxed">
                          {apiTestResult ? apiTestResult.message : currentConfig.test_message}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Key Management Form */}
                  <form onSubmit={handleSaveApi} className="space-y-4">
                    <div className="space-y-4">
                      {providerFields.map((f) => {
                        const hasExisting = Boolean(currentConfig.has_credentials?.[f.key]);
                        const maskedVal = currentConfig.masked_credentials?.[f.key];
                        const showSecret = showSecretField[f.key];

                        return (
                          <div key={f.key} className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label className="block text-xs font-bold text-slate-800">
                                {f.label}
                              </label>
                              {hasExisting && (
                                <span className="text-[11px] text-amber-800 font-mono bg-amber-50 px-2 py-0.5 rounded border border-amber-200 flex items-center gap-1">
                                  <Lock className="w-3 h-3 text-emerald-600" />
                                  <span>Saved: {maskedVal}</span>
                                </span>
                              )}
                            </div>

                            <div className="relative">
                              <input
                                type={f.isSecret && !showSecret ? 'password' : 'text'}
                                value={apiFormData[f.key] || ''}
                                onChange={(e) =>
                                  setApiFormData({
                                    ...apiFormData,
                                    [f.key]: e.target.value,
                                  })
                                }
                                placeholder={
                                  hasExisting
                                    ? 'Leave blank to keep existing encrypted secret'
                                    : f.placeholder
                                }
                                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-xl text-slate-900 text-xs font-mono placeholder:text-slate-400 transition-colors pr-10"
                              />

                              {f.isSecret && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowSecretField({
                                      ...showSecretField,
                                      [f.key]: !showSecret,
                                    })
                                  }
                                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 p-1 rounded"
                                  title={showSecret ? 'Hide secret' : 'Show secret'}
                                >
                                  {showSecret ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>

                            <p className="text-[11px] text-slate-500">{f.help}</p>
                          </div>
                        );
                      })}
                    </div>

                    {/* Action Buttons */}
                    <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div>
                        {Object.values(currentConfig.has_credentials || {}).some(Boolean) && (
                          <button
                            type="button"
                            onClick={() => setApiDeleteConfirmProvider(selectedApiProvider)}
                            className="text-xs font-bold text-red-700 hover:text-red-800 hover:bg-red-50 px-3 py-2 rounded-lg border border-red-200 transition flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Stored Configuration</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          type="submit"
                          disabled={isSavingApi}
                          className="px-6 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {isSavingApi ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Encrypting & Saving...</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-4 h-4" />
                              <span>Save / Update API Keys</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              );
            })()}
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: DELIVERY SETTINGS, RESTAURANT PIN & CUSTOMER LOCATIONS   */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'delivery-settings' && (
          <div className="space-y-6">
            {/* Section A: Fixed Restaurant Location Setup */}
            <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-[#C8792C]" />
                    <span>Fixed Restaurant Location (Google Maps Origin)</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every delivery route starts strictly from this saved restaurant pin — customer GPS is never used as origin.
                  </p>
                </div>
                {restaurantConfig.maps_url && (
                  <a
                    href={restaurantConfig.maps_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:border-[#C8792C] text-[#C8792C] text-xs font-semibold shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Official Link</span>
                  </a>
                )}
              </div>

              {originToast && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    originToast.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {originToast.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span>{originToast.message}</span>
                </div>
              )}

              <form onSubmit={handleSaveRestaurantOrigin} className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
                <div className="space-y-3">
                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                      Restaurant Name
                    </label>
                    <input
                      type="text"
                      value={restaurantConfig.name}
                      onChange={(e) => setRestaurantConfig({ ...restaurantConfig, name: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-lg text-slate-900 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                      Restaurant Address
                    </label>
                    <textarea
                      rows={2}
                      value={restaurantConfig.address}
                      onChange={(e) => setRestaurantConfig({ ...restaurantConfig, address: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-lg text-slate-900 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                      Official Google Maps Location Link
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={restaurantConfig.maps_url}
                        onChange={(e) => setRestaurantConfig({ ...restaurantConfig, maps_url: e.target.value })}
                        placeholder="https://maps.app.goo.gl/..."
                        className="flex-1 px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-lg text-amber-800 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleResolveMapsLink}
                        disabled={isResolvingLink}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-amber-800 font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {isResolvingLink ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Navigation className="w-3.5 h-3.5" />
                        )}
                        <span>{isResolvingLink ? 'Resolving...' : 'Resolve Short Link'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                        Latitude
                      </label>
                      <input
                        type="number"
                        step="0.0000001"
                        value={restaurantConfig.latitude}
                        onChange={(e) =>
                          setRestaurantConfig({
                            ...restaurantConfig,
                            latitude: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-lg text-slate-900 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-600 uppercase font-bold mb-1">
                        Longitude
                      </label>
                      <input
                        type="number"
                        step="0.0000001"
                        value={restaurantConfig.longitude}
                        onChange={(e) =>
                          setRestaurantConfig({
                            ...restaurantConfig,
                            longitude: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] outline-none rounded-lg text-slate-900 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="pt-1 flex justify-end">
                    <button
                      type="submit"
                      disabled={isSavingOrigin}
                      className="px-4 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isSavingOrigin ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isSavingOrigin ? 'Saving Coordinates...' : 'Save Restaurant Location'}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <GoogleDeliveryMap
                    mode="admin-restaurant-picker"
                    restaurantLocation={restaurantConfig}
                    darkTheme={false}
                    height="265px"
                    interactive={true}
                    onRestaurantPinMove={(nextCoords) =>
                      setRestaurantConfig((prev) => ({
                        ...prev,
                        latitude: Number(nextCoords.latitude.toFixed(7)),
                        longitude: Number(nextCoords.longitude.toFixed(7)),
                      }))
                    }
                  />
                </div>
              </form>
            </div>

            {/* Section B: Flat Delivery Charge & Max Delivery Radius */}
            <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-[#C8792C]" />
                    <span>Flat Delivery Charge &amp; Delivery Radius Limit</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Set the flat delivery charge (default ₹39) and maximum delivery radius in kilometers (default 10 km from Alair).
                  </p>
                </div>
              </div>

              {pricingToast && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    pricingToast.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {pricingToast.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span>{pricingToast.message}</span>
                </div>
              )}

              {deliveryPricing && (
                <div className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div>
                      <label className="block text-[10px] text-[#C8792C] uppercase font-bold mb-1">
                        Flat Delivery Charge (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={(deliveryPricing as any).delivery_charge ?? deliveryPricing.above_10km_flat_fee ?? 39}
                        onChange={(e) => {
                          const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                          setDeliveryPricing({
                            ...deliveryPricing,
                            delivery_charge: val,
                            flat_delivery_charge: val,
                            above_10km_flat_fee: val,
                            pricing_mode: 'flat',
                          } as DeliveryPricingConfig);
                        }}
                        className="w-full px-3 py-2 bg-white border border-amber-300 focus:border-[#C8792C] outline-none rounded-lg text-amber-800 font-bold text-xs tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-[#C8792C] uppercase font-bold mb-1">
                        Max Delivery Radius (km)
                      </label>
                      <input
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={(deliveryPricing as any).max_delivery_km ?? deliveryPricing.max_delivery_radius_km ?? 10}
                        onChange={(e) => {
                          const val = Math.max(0.5, Number(e.target.value) || 10);
                          setDeliveryPricing({
                            ...deliveryPricing,
                            max_delivery_km: val,
                            max_delivery_radius_km: val,
                            radius_restriction_enabled: true,
                          } as DeliveryPricingConfig);
                        }}
                        className="w-full px-3 py-2 bg-white border border-amber-300 focus:border-[#C8792C] outline-none rounded-lg text-amber-800 font-bold text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                    <div>
                      <span className="font-bold text-emerald-700 block">
                        Radius Restriction Active (Within {(deliveryPricing as any).max_delivery_km ?? 10} km of Alair)
                      </span>
                      <span className="text-[11px] text-slate-600">
                        Customers within {(deliveryPricing as any).max_delivery_km ?? 10} km pay a flat ₹{(deliveryPricing as any).delivery_charge ?? 39} delivery charge. Outside orders are rejected.
                      </span>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-[11px] text-slate-700">
                        <span className="text-slate-500 block text-[10px]">Sample Bill (₹250):</span>
                        <strong className="text-amber-800 tabular-nums">
                          ₹250 + ₹{(deliveryPricing as any).delivery_charge ?? 39} = ₹{250 + Number((deliveryPricing as any).delivery_charge ?? 39)}
                        </strong>
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveDeliveryPricing}
                        disabled={isSavingPricing}
                        className="px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSavingPricing ? 'animate-spin' : ''}`} />
                        <span>{isSavingPricing ? 'Saving...' : 'Save Delivery Settings'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Section C: Customer Saved Delivery Addresses & GPS Locations */}
            <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-600" />
                    <span>Customer Saved GPS Locations ({adminCustomerLocations.length})</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live GPS &amp; searched delivery pins persisted across customer sessions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchAdminLocations}
                  disabled={isLoadingLocations}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLocations ? 'animate-spin text-[#C8792C]' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-100 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Delivery Address &amp; City/PIN</th>
                      <th className="py-2.5 px-3">GPS Coordinates</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Updated</th>
                      <th className="py-2.5 px-3 text-right">Maps</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {adminCustomerLocations.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          No customer GPS locations recorded yet.
                        </td>
                      </tr>
                    ) : (
                      adminCustomerLocations.slice(0, 50).map((loc) => (
                        <tr key={loc.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-slate-900 block">{loc.customer_name || 'Guest Customer'}</span>
                            <span className="text-[11px] text-slate-500 font-mono">{loc.mobile_number || '—'}</span>
                          </td>
                          <td className="py-2.5 px-3 max-w-xs">
                            <span className="text-slate-800 block break-words">{loc.delivery_address}</span>
                            {(loc.city || loc.pincode) && (
                              <span className="text-[10px] text-amber-800">
                                {[loc.city, loc.pincode ? `PIN ${loc.pincode}` : null].filter(Boolean).join(' • ')}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                            {Number(loc.latitude).toFixed(5)}, {Number(loc.longitude).toFixed(5)}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold uppercase">
                              {loc.source || 'gps'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-500 whitespace-nowrap">
                            {formatISTDateTime(loc.location_updated_at)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <a
                              href={`https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold"
                            >
                              <MapPin className="w-3 h-3" />
                              <span>Open Pin</span>
                            </a>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Section D: Orders Distance & Delivery Charge Audit */}
            <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#C8792C]" />
                  <span>Orders Delivery Distance &amp; Fee Breakdown</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Verified road distances (km &amp; miles), proportional delivery charges, and totals across orders.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-100 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Order #</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Delivery Address</th>
                      <th className="py-2.5 px-3">Distance (km / mi)</th>
                      <th className="py-2.5 px-3">Delivery Fee</th>
                      <th className="py-2.5 px-3">Food Subtotal</th>
                      <th className="py-2.5 px-3">Final Total</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {orders.slice(0, 50).map((ord) => {
                      const dKm = ord.distance_km;
                      const dMi =
                        ord.distance_miles ??
                        (dKm !== null && dKm !== undefined ? Number((dKm * 0.621371).toFixed(2)) : null);
                      return (
                        <tr key={ord.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#C8792C] whitespace-nowrap">
                            #{ord.order_number}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-slate-900 block">{ord.customer_name}</span>
                            <span className="text-[11px] text-slate-500 font-mono">{ord.customer_phone}</span>
                          </td>
                          <td className="py-2.5 px-3 max-w-xs text-[11px] text-slate-700 break-words">
                            {ord.delivery_address}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                            {dKm !== null && dKm !== undefined ? (
                              <span className="text-amber-800 font-bold">
                                {Number(dKm).toFixed(2)} km / {Number(dMi ?? 0).toFixed(2)} mi
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                            ₹{ord.delivery_fee ?? 0}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                            ₹{ord.subtotal}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            ₹{ord.final_total}
                          </td>
                          <td className="py-2.5 px-3 uppercase text-[10px] font-bold text-slate-700">
                            {ord.order_status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: ADMIN ACCOUNT (CHANGE ADMIN GMAIL & PASSWORD)            */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'admin-account' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-[#C8792C]" />
                    <span>Admin Gmail &amp; Password Settings</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Update your restaurant Admin Gmail address or change your login password securely via Supabase Auth.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-amber-50 border border-amber-200 text-amber-800 shrink-0">
                  {isSlotClaimed ? 'Single Admin Locked' : 'Supabase Auth Active'}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-slate-500 block text-[11px]">Current Admin Gmail</span>
                  <span className="font-bold text-slate-900 font-mono">
                    {user?.email || claimedAdminEmail || 'Not set'}
                  </span>
                </div>
                <span className="text-[11px] text-emerald-700 font-semibold">
                  Verified Owner Session
                </span>
              </div>

              {adminCredsFeedback && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    adminCredsFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {adminCredsFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span className="leading-relaxed">{adminCredsFeedback.message}</span>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setAdminCredsFeedback(null);
                  setIsUpdatingAdminCreds(true);
                  const res = await changeAdminCredentials({
                    currentEmail: user?.email || claimedAdminEmail || '',
                    currentPassword: adminCurrentPassword,
                    newEmail: adminNewEmail || undefined,
                    newPassword: adminNewPassword || undefined,
                    confirmPassword: adminConfirmPassword || undefined,
                  });
                  setIsUpdatingAdminCreds(false);

                  if (res.success) {
                    setAdminCredsFeedback({
                      type: 'success',
                      message: res.message || 'Admin Gmail & password updated successfully!',
                    });
                    setAdminCurrentPassword('');
                    setAdminNewPassword('');
                    setAdminConfirmPassword('');
                    if (!res.emailChangePending) {
                      setAdminNewEmail('');
                    }
                  } else {
                    setAdminCredsFeedback({
                      type: 'error',
                      message: res.error || 'Could not update admin credentials.',
                    });
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Current Password (Required to Verify)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#C8792C]" />
                    <input
                      type={showAdminCurrentPw ? 'text' : 'password'}
                      required
                      placeholder="Enter your current password"
                      value={adminCurrentPassword}
                      onChange={(e) => setAdminCurrentPassword(e.target.value)}
                      disabled={isUpdatingAdminCreds}
                      className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:border-[#C8792C] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminCurrentPw(!showAdminCurrentPw)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      {showAdminCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-amber-800 uppercase tracking-wider">
                    New Admin Gmail (Optional)
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#C8792C]" />
                    <input
                      type="email"
                      placeholder="newadmin@gmail.com (leave blank to keep current Gmail)"
                      value={adminNewEmail}
                      onChange={(e) => setAdminNewEmail(e.target.value)}
                      disabled={isUpdatingAdminCreds}
                      className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:border-[#C8792C] outline-none"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    When changing Gmail, Supabase sends a confirmation email to your new Gmail address to finalize the switch.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-amber-800 uppercase tracking-wider">
                      New Password (Optional)
                    </label>
                    <div className="relative">
                      <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#C8792C]" />
                      <input
                        type={showAdminNewPw ? 'text' : 'password'}
                        placeholder="Min 6 characters"
                        value={adminNewPassword}
                        onChange={(e) => setAdminNewPassword(e.target.value)}
                        disabled={isUpdatingAdminCreds}
                        className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:border-[#C8792C] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminNewPw(!showAdminNewPw)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {showAdminNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <Key className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#C8792C]" />
                      <input
                        type={showAdminNewPw ? 'text' : 'password'}
                        placeholder="Re-enter new password"
                        value={adminConfirmPassword}
                        onChange={(e) => setAdminConfirmPassword(e.target.value)}
                        disabled={isUpdatingAdminCreds || !adminNewPassword}
                        className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:border-[#C8792C] outline-none disabled:opacity-50 disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={
                    isUpdatingAdminCreds ||
                    !adminCurrentPassword ||
                    (!adminNewEmail && !adminNewPassword)
                  }
                  className="w-full sm:w-auto px-6 py-3 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUpdatingAdminCreds ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Updating Admin Account...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Update Admin Gmail &amp; Password</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: OWNER COUPON GENERATOR & PROMO OFFERS                    */}
        {/* ------------------------------------------------------------- */}
        {activeTab === 'coupons' && (
          <div className="space-y-6">
            {/* Top Banner & Action */}
            <div className="p-5 sm:p-6 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Ticket className="w-5 h-5 text-[#C8792C]" />
                  <span>Owner Coupon Generator &amp; Discount Offers</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Create discount coupons valid for selected days with exact Date, Month &amp; Year calculation. Customers enter the coupon code in the coupon blank while ordering.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fetchPromoCoupons(true)}
                  disabled={loadingPromoCoupons}
                  className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPromoCoupons ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateCouponModal}
                  className="px-4 py-2 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Coupon</span>
                </button>
              </div>
            </div>

            {couponActionToast && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                  couponActionToast.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {couponActionToast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>{couponActionToast.message}</span>
              </div>
            )}

            {/* KPI Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
                  Active Coupons
                </span>
                <span className="text-2xl font-bold text-emerald-700 font-mono mt-1 block">
                  {promoCoupons.filter((c) => c.status === 'active').length}
                </span>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
                  Total Customer Uses
                </span>
                <span className="text-2xl font-bold text-[#C8792C] font-mono mt-1 block">
                  {promoCoupons.reduce((acc, c) => acc + Number(c.usage_count || 0), 0)}
                </span>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
                  Paused / Expired
                </span>
                <span className="text-2xl font-bold text-slate-700 font-mono mt-1 block">
                  {promoCoupons.filter((c) => c.status !== 'active').length}
                </span>
              </div>
            </div>

            {/* Coupons List Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Generated Coupons ({promoCoupons.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Only the Owner can create, pause, or delete coupons
                </span>
              </div>

              {loadingPromoCoupons && promoCoupons.length === 0 ? (
                <div className="p-10 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C8792C]" />
                  <span>Loading coupons...</span>
                </div>
              ) : promoCoupons.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <Ticket className="w-10 h-10 text-slate-400 mx-auto" />
                  <div>
                    <p className="text-sm font-bold text-slate-900">No Coupons Created Yet</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Click <strong className="text-[#C8792C]">New Coupon</strong> to create an offer coupon with validity days and Date/Month/Year expiry calculation.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openCreateCouponModal}
                    className="px-4 py-2 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create First Coupon</span>
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 border-b border-slate-200 uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Coupon Code</th>
                        <th className="py-3 px-4">Offer</th>
                        <th className="py-3 px-4">Valid Days &amp; Date / Month / Year</th>
                        <th className="py-3 px-4">Uses</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {promoCoupons.map((cp) => {
                        const startInfo = parseDateBreakdown(cp.valid_from);
                        const endInfo = parseDateBreakdown(cp.valid_until);
                        return (
                          <tr key={cp.id} className="hover:bg-slate-50 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2">
                                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-mono font-bold tracking-wider">
                                  {cp.code}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyCouponCode(cp.code)}
                                  className="p-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                                  title="Copy coupon code"
                                >
                                  {copiedCouponCode === cp.code ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                              {cp.description && (
                                <p className="text-[11px] text-slate-500 mt-1">{cp.description}</p>
                              )}
                            </td>

                            <td className="py-3.5 px-4">
                              <span className="font-bold text-slate-900 text-sm">
                                {cp.offer_type === 'percentage'
                                  ? `${cp.discount_value}% OFF`
                                  : `₹${cp.discount_value} OFF`}
                              </span>
                              <div className="text-[11px] text-slate-500 space-y-0.5 mt-0.5">
                                {Number(cp.min_order_value || 0) > 0 && (
                                  <div>Min Order: ₹{cp.min_order_value}</div>
                                )}
                                {cp.offer_type === 'percentage' && Number(cp.max_discount_cap || 0) > 0 && (
                                  <div>Max Cap: ₹{cp.max_discount_cap}</div>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[11px] mb-1">
                                <Calendar className="w-3 h-3" />
                                <span>{cp.valid_days} {cp.valid_days === 1 ? 'Day' : 'Days'}</span>
                              </span>
                              <div className="text-[11px] text-slate-700">
                                <span className="text-slate-500">From:</span> {startInfo.fullFormatted}
                              </div>
                              <div className="text-[11px] text-emerald-700 font-semibold">
                                <span className="text-slate-500 font-normal">Until:</span> {endInfo.fullFormatted} ({endInfo.ddmmyyyy})
                              </div>
                            </td>

                            <td className="py-3.5 px-4 font-mono text-slate-700">
                              {cp.usage_count || 0}
                              {cp.max_uses ? ` / ${cp.max_uses}` : ' uses'}
                            </td>

                            <td className="py-3.5 px-4">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                                  cp.status === 'active'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : cp.status === 'expired'
                                    ? 'bg-red-50 text-red-700 border-red-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {cp.status}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-2">
                                {cp.status !== 'expired' && (
                                  <button
                                    type="button"
                                    onClick={() => handleTogglePromoCouponStatus(cp)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                                      cp.status === 'active'
                                        ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800'
                                        : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                                    }`}
                                  >
                                    {cp.status === 'active' ? 'Pause' : 'Activate'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDeletingCouponConfirm(cp)}
                                  className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 cursor-pointer"
                                  title="Delete coupon"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------- */}
      {/* DRAWER: SINGLE ORDER DETAILS & ACTIONS */}
      {/* ------------------------------------------------------------- */}
      {selectedOrder && (
        <div className="fixed inset-0 z-60 overflow-hidden">
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={() => setSelectedOrder(null)}
          />
          <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
            <div className="w-screen max-w-lg bg-white border-l border-slate-200 text-slate-900 flex flex-col justify-between shadow-2xl">
              {/* Header */}
              <div className="p-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-[#C8792C] block">
                    Order Details
                  </span>
                  <h3 className="text-lg font-bold font-mono text-slate-900">
                    #{selectedOrder.order_number}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono block mt-0.5">
                    {formatISTDate(selectedOrder.created_at)} ({formatISTDateDDMMYYYY(selectedOrder.created_at)}) &bull; {formatISTTime(selectedOrder.created_at)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openPrintReceipt(selectedOrder, 'kot')}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Print Kitchen Order Ticket"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#C8792C]" />
                    <span>KOT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPrintReceipt(selectedOrder, 'bill')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Print Customer Bill Receipt"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Bill</span>
                  </button>
                  <button
                    onClick={() => setSelectedOrder(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
                {/* Status Switcher Action Buttons */}
                <div className="space-y-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px] block">
                    Update Kitchen Lifecycle Status
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={isUpdatingOrderStatus}
                      onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'confirmed')}
                      className={`p-2 rounded-lg font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                        selectedOrder.order_status === 'confirmed'
                          ? 'bg-[#C8792C] text-white font-black'
                          : 'bg-white border border-slate-200 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      Confirm Order
                    </button>
                    <button
                      disabled={isUpdatingOrderStatus}
                      onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'preparing')}
                      className={`p-2 rounded-lg font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                        selectedOrder.order_status === 'preparing'
                          ? 'bg-[#C8792C] text-white font-black'
                          : 'bg-white border border-slate-200 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      Mark Preparing
                    </button>
                    <button
                      disabled={isUpdatingOrderStatus}
                      onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'out_for_delivery')}
                      className={`p-2 rounded-lg font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                        selectedOrder.order_status === 'out_for_delivery'
                          ? 'bg-blue-600 text-white font-black'
                          : 'bg-white border border-slate-200 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      Out for Delivery
                    </button>
                    <button
                      disabled={isUpdatingOrderStatus}
                      onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'delivered')}
                      className={`p-2 rounded-lg font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                        selectedOrder.order_status === 'delivered'
                          ? 'bg-emerald-600 text-white font-black'
                          : 'bg-white border border-slate-200 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      Mark Delivered
                    </button>
                  </div>
                  <button
                    disabled={isUpdatingOrderStatus}
                    onClick={() => handleUpdateOrderStatus(selectedOrder.id, 'cancelled')}
                    className="w-full mt-1 py-1.5 text-center text-red-600 hover:text-red-700 text-xs font-semibold hover:bg-red-50 rounded cursor-pointer transition-colors disabled:opacity-50"
                  >
                    Reject / Cancel Order
                  </button>
                  {orderStatusFeedback && (
                    <div
                      className={`mt-2 p-2 rounded-lg text-[11px] font-semibold border ${
                        orderStatusFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {orderStatusFeedback.message}
                    </div>
                  )}
                </div>

                {/* Customer Contact */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px] block">
                    Customer Information
                  </span>
                  <div className="space-y-1">
                    <p className="font-bold text-slate-900 text-sm">{selectedOrder.customer_name}</p>
                    <div className="flex items-center gap-3 pt-1">
                      <a
                        href={`tel:${selectedOrder.customer_phone}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-md text-xs font-semibold"
                      >
                        <Phone className="w-3.5 h-3.5 text-[#C8792C]" />
                        <span>Call Customer</span>
                      </a>
                      <a
                        href={`https://api.whatsapp.com/send?phone=91${selectedOrder.customer_phone.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-md text-xs font-semibold"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                        <span>WhatsApp Chat</span>
                      </a>
                    </div>
                  </div>
                </div>

                {/* Delivery Location & Map Pin */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px]">
                      Delivery Location &amp; GPS Distance
                    </span>
                    {selectedOrder.google_maps_url ||
                    (selectedOrder.customer_latitude && selectedOrder.customer_longitude) ? (
                      <a
                        href={
                          selectedOrder.google_maps_url ||
                          `https://www.google.com/maps?q=${selectedOrder.customer_latitude},${selectedOrder.customer_longitude}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded bg-amber-50 border border-amber-200 text-[#C8792C] font-bold hover:bg-amber-100 flex items-center gap-1"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Navigate in Google Maps</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-[10px] text-slate-500">
                        GPS coordinates unavailable
                      </span>
                    )}
                  </div>
                  <p className="text-slate-700 leading-relaxed">
                    {selectedOrder.delivery_address}
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                    <div className="p-2 bg-white rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Distance from Alair</span>
                      <span className="font-bold text-amber-800 tabular-nums">
                        {selectedOrder.distance_km !== null && selectedOrder.distance_km !== undefined
                          ? `${Number(selectedOrder.distance_km).toFixed(1)} km`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="p-2 bg-white rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Delivery charge</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        ₹{Number((selectedOrder as any).delivery_charge ?? selectedOrder.delivery_fee ?? 0)}
                      </span>
                    </div>
                  </div>
                  {selectedOrder.customer_latitude && selectedOrder.customer_longitude && (
                    <p className="text-[10px] text-slate-500 tabular-nums">
                      GPS: {selectedOrder.customer_latitude.toFixed(6)}, {selectedOrder.customer_longitude.toFixed(6)}
                      {selectedOrder.gps_accuracy ? ` (±${Math.round(selectedOrder.gps_accuracy)} m)` : ''}
                    </p>
                  )}
                  {selectedOrder.notes && (
                    <div className="mt-2 p-2 bg-amber-50 rounded border border-amber-200 text-amber-900">
                      <strong>Cooking Note:</strong> {selectedOrder.notes}
                    </div>
                  )}
                </div>

                {/* Owner WhatsApp Notification Status & Retry */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                      <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Owner WhatsApp Notification</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        selectedOrder.whatsapp_status === 'sent'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : selectedOrder.whatsapp_status === 'failed'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : selectedOrder.whatsapp_status === 'skipped_no_consent'
                          ? 'bg-slate-100 text-slate-600 border border-slate-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {selectedOrder.whatsapp_status === 'sent'
                        ? 'SENT ✓'
                        : selectedOrder.whatsapp_status === 'failed'
                        ? 'FAILED'
                        : selectedOrder.whatsapp_status === 'skipped_no_consent'
                        ? 'NO CONSENT'
                        : 'PENDING'}
                    </span>
                  </div>

                  {whatsappRetryToast && (
                    <div
                      className={`p-2 rounded border text-[11px] ${
                        whatsappRetryToast.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {whatsappRetryToast.message}
                    </div>
                  )}

                  {selectedOrder.whatsapp_sent_at && (
                    <p className="text-[10px] text-slate-500">
                      Sent at: {new Date(selectedOrder.whatsapp_sent_at).toLocaleString()}
                      {selectedOrder.whatsapp_message_id ? ` • ID: ${selectedOrder.whatsapp_message_id}` : ''}
                    </p>
                  )}

                  {selectedOrder.whatsapp_error && (
                    <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
                      {selectedOrder.whatsapp_error}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {selectedOrder.location_share_consent !== false && (
                      <button
                        type="button"
                        onClick={() => handleRetryWhatsApp(selectedOrder.id)}
                        disabled={isRetryingWhatsAppId === selectedOrder.id}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-amber-800 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isRetryingWhatsAppId === selectedOrder.id ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {isRetryingWhatsAppId === selectedOrder.id
                            ? 'Retrying...'
                            : 'Retry WhatsApp Notification'}
                        </span>
                      </button>
                    )}

                    {selectedOrder.location_share_consent !== false && (
                      <a
                        href={buildOwnerWhatsAppOrderUrl(selectedOrder)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold text-[11px] flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open in WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Payment & Transaction Verification */}
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5 text-[#C8792C]" />
                      Payment & Transaction Details
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        selectedOrder.payment_status === 'paid'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : selectedOrder.payment_status === 'failed'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {selectedOrder.payment_status === 'paid'
                        ? 'PAID ✓ (Verified)'
                        : selectedOrder.payment_status.toUpperCase()}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 bg-white rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Payment Method</span>
                      <span className="font-bold text-slate-900">
                        {selectedOrder.payment_method === 'razorpay_online'
                          ? 'Razorpay Online (UPI/Cards)'
                          : 'Cash on Delivery (COD)'}
                      </span>
                    </div>

                    <div className="p-2 bg-white rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px]">Amount Paid / Payable</span>
                      <span className="font-bold text-[#C8792C] font-mono">₹{selectedOrder.final_total}.00</span>
                    </div>
                  </div>

                  {/* Razorpay Transaction IDs if available */}
                  {selectedOrder.razorpay_payment_id && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-200 text-[11px]">
                      <div className="flex items-center justify-between bg-white p-2 rounded border border-slate-200">
                        <div>
                          <span className="text-slate-500 text-[10px] block">Razorpay Payment ID</span>
                          <span className="font-mono text-emerald-700 font-bold text-xs select-all">
                            {selectedOrder.razorpay_payment_id}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyId(selectedOrder.razorpay_payment_id!)}
                          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-semibold cursor-pointer"
                        >
                          {copiedId === selectedOrder.razorpay_payment_id ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      {selectedOrder.razorpay_order_id && (
                        <div className="flex items-center justify-between bg-white p-2 rounded border border-slate-200">
                          <div>
                            <span className="text-slate-500 text-[10px] block">Razorpay Order ID</span>
                            <span className="font-mono text-blue-700 font-bold text-xs select-all">
                              {selectedOrder.razorpay_order_id}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyId(selectedOrder.razorpay_order_id!)}
                            className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-semibold cursor-pointer"
                          >
                            {copiedId === selectedOrder.razorpay_order_id ? 'Copied!' : 'Copy'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Owner Payment Status Control (e.g. mark COD as Paid) */}
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-slate-500 text-[10px]">Change Payment Status:</span>
                    <div className="flex items-center gap-1.5">
                      {selectedOrder.payment_status !== 'paid' && (
                        <button
                          onClick={() => handleUpdatePaymentStatus(selectedOrder.id, 'paid')}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded text-[10px] font-bold cursor-pointer"
                        >
                          {selectedOrder.payment_method === 'cash_on_delivery'
                            ? 'Confirm COD Cash Collected ✓'
                            : 'Mark as Paid ✓'}
                        </button>
                      )}
                      {selectedOrder.payment_status !== 'pending' && (
                        <button
                          onClick={() => handleUpdatePaymentStatus(selectedOrder.id, 'pending')}
                          className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded text-[10px] font-bold cursor-pointer"
                        >
                          Mark as Pending
                        </button>
                      )}
                      {selectedOrder.payment_status !== 'refunded' && (
                        <button
                          onClick={() => handleUpdatePaymentStatus(selectedOrder.id, 'refunded')}
                          className="px-2.5 py-1 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded text-[10px] font-bold cursor-pointer"
                        >
                          Refund
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Ordered Items List */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <span className="font-bold text-slate-600 uppercase tracking-wider text-[10px] block">
                    Food Items ({selectedOrder.items.length})
                  </span>
                  <div className="divide-y divide-slate-200">
                    {selectedOrder.items.map((i, idx) => (
                      <div key={idx} className="py-2 flex justify-between items-center">
                        <div>
                          <span className="font-bold text-slate-900 block">{i.item_name}</span>
                          <span className="text-slate-500 text-[11px]">
                            ₹{i.unit_price} × {i.quantity}
                          </span>
                        </div>
                        <span className="font-bold text-slate-900 tabular-nums">
                          ₹{i.total_price}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-1 text-slate-600">
                    <div className="flex justify-between">
                      <span>Item total (subtotal)</span>
                      <span className="tabular-nums text-slate-900 font-semibold">₹{selectedOrder.subtotal}</span>
                    </div>
                    {Number(selectedOrder.discount_amount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Discount{selectedOrder.coupon_code ? ` (${selectedOrder.coupon_code})` : ''}</span>
                        <span className="tabular-nums">-₹{selectedOrder.discount_amount}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Delivery charge</span>
                      <span className="tabular-nums text-slate-900 font-semibold">
                        ₹{Number((selectedOrder as any).delivery_charge ?? selectedOrder.delivery_fee ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between text-base font-bold text-[#C8792C] pt-1 border-t border-slate-200">
                      <span>Grand total</span>
                      <span className="tabular-nums">
                        ₹{Number((selectedOrder as any).total_amount ?? selectedOrder.final_total ?? 0)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Owner Printable KOT & Customer Bill Actions */}
                <div className="pt-3 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openPrintReceipt(selectedOrder, 'kot')}
                    className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-xl text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-[#C8792C]" />
                    <span>Print Kitchen KOT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPrintReceipt(selectedOrder, 'bill')}
                    className="px-4 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-xl text-xs transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <FileText className="w-4 h-4" />
                    <span>Print Customer Bill</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: PRINTABLE KOT & CUSTOMER BILL RECEIPT PREVIEW */}
      {/* ------------------------------------------------------------- */}
      {printReceiptState && (
        <div className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto print-receipt-root">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto">
            {/* Non-printable Mode Switcher & Controls */}
            <div className="no-print px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setPrintReceiptState((prev) => (prev ? { ...prev, mode: 'kot' } : prev))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                    printReceiptState.mode === 'kot'
                      ? 'bg-[#C8792C] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Kitchen KOT
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPrintReceiptState((prev) => (prev ? { ...prev, mode: 'bill' } : prev))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                    printReceiptState.mode === 'bill'
                      ? 'bg-[#C8792C] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Customer Bill
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 bg-[#C8792C] hover:bg-[#B46A21] text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintReceiptState(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200 cursor-pointer"
                  aria-label="Close receipt preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Printable Receipt Body */}
            {(() => {
              const receiptOrder = printReceiptState.order;
              const isKot = printReceiptState.mode === 'kot';
              const discountAmt = Number(receiptOrder.discount_amount || 0);
              return (
                <div className="p-5 sm:p-6 bg-white text-slate-900 font-mono text-xs space-y-4">
                  <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-1">
                    <h4 className="text-base font-bold uppercase tracking-wide font-sans">
                      {restaurantConfig.name || 'Sri Sathya Sai Mess'}
                    </h4>
                    {!isKot && (
                      <p className="text-[11px] text-slate-600 font-sans">
                        {restaurantConfig.address}
                      </p>
                    )}
                    <div className="inline-block mt-1 px-2.5 py-0.5 border border-slate-800 font-bold text-[11px] uppercase tracking-wider">
                      {isKot ? 'KITCHEN ORDER TICKET (KOT)' : 'TAX / ORDER BILL RECEIPT'}
                    </div>
                  </div>

                  <div className="space-y-1 border-b border-dashed border-slate-400 pb-3 tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Order No:</span>
                      <span className="font-bold">#{receiptOrder.order_number}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Date &amp; Time:</span>
                      <span>
                        {formatISTDateDDMMYYYY(receiptOrder.created_at)} &bull;{' '}
                        {formatISTTime(receiptOrder.created_at)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Customer:</span>
                      <span className="font-bold text-right">{receiptOrder.customer_name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Phone:</span>
                      <span>{receiptOrder.customer_phone}</span>
                    </div>
                    {!isKot && receiptOrder.delivery_address && (
                      <div className="pt-1 text-[11px] text-slate-700 font-sans">
                        <span className="font-bold">Address:</span> {receiptOrder.delivery_address}
                      </div>
                    )}
                  </div>

                  {isKot ? (
                    <div className="space-y-2 border-b border-dashed border-slate-400 pb-3">
                      <div className="flex justify-between font-bold text-[11px] uppercase text-slate-600 border-b border-slate-200 pb-1">
                        <span>Dish</span>
                        <span>Qty</span>
                      </div>
                      {receiptOrder.items.map((item, idx) => (
                        <div key={idx} className="flex justify-between items-start gap-3 py-1 border-b border-slate-100 last:border-b-0">
                          <span className="font-bold text-sm font-sans leading-snug">
                            [ ] {item.item_name}
                          </span>
                          <span className="font-bold text-base tabular-nums shrink-0">
                            ×{item.quantity}
                          </span>
                        </div>
                      ))}
                      {receiptOrder.notes && (
                        <div className="mt-2 p-2.5 border border-slate-800 rounded bg-slate-50 font-sans">
                          <span className="font-bold uppercase text-[10px] block">
                            Kitchen / Cooking Note:
                          </span>
                          <span className="text-xs font-semibold">{receiptOrder.notes}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="border-b border-dashed border-slate-400 pb-3">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-300 text-[10px] uppercase text-slate-600">
                              <th className="py-1 font-bold">Item</th>
                              <th className="py-1 font-bold text-center">Qty</th>
                              <th className="py-1 font-bold text-right">Rate</th>
                              <th className="py-1 font-bold text-right">Amt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 tabular-nums">
                            {receiptOrder.items.map((item, idx) => (
                              <tr key={idx}>
                                <td className="py-1.5 pr-2 font-sans font-semibold">
                                  {item.item_name}
                                </td>
                                <td className="py-1.5 text-center">{item.quantity}</td>
                                <td className="py-1.5 text-right">₹{item.unit_price}</td>
                                <td className="py-1.5 text-right font-bold">
                                  ₹{item.total_price}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="space-y-1 border-b border-dashed border-slate-400 pb-3 tabular-nums">
                        <div className="flex justify-between">
                          <span>Item total (subtotal)</span>
                          <span>₹{receiptOrder.subtotal}</span>
                        </div>
                        {discountAmt > 0 && (
                          <div className="flex justify-between text-emerald-700 font-semibold">
                            <span>
                              Discount
                              {receiptOrder.coupon_code ? ` (${receiptOrder.coupon_code})` : ''}
                            </span>
                            <span>-₹{discountAmt}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span>Delivery charge</span>
                          <span>
                            ₹{Number((receiptOrder as any).delivery_charge ?? receiptOrder.delivery_fee ?? 0)}
                          </span>
                        </div>
                        <div className="flex justify-between text-sm font-bold pt-1.5 border-t border-slate-300">
                          <span>GRAND TOTAL</span>
                          <span>
                            ₹{Number((receiptOrder as any).total_amount ?? receiptOrder.final_total ?? 0)}
                          </span>
                        </div>
                      </div>

                      <div className="flex justify-between text-[11px] pt-0.5">
                        <span>
                          Payment:{' '}
                          <strong>
                            {receiptOrder.payment_method === 'razorpay_online' ? 'Online' : 'COD'}
                          </strong>
                        </span>
                        <span className="font-bold uppercase">
                          {receiptOrder.payment_status === 'paid'
                            ? 'PAID'
                            : receiptOrder.payment_status.toUpperCase()}
                        </span>
                      </div>
                    </>
                  )}

                  <p className="text-center text-[11px] text-slate-500 pt-2 border-t border-dashed border-slate-300 font-sans">
                    Thank you for ordering from Sri Sathya Sai Mess!
                  </p>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: ADD / EDIT FOOD ITEM */}
      {/* ------------------------------------------------------------- */}
      {isAddItemModalOpen && (
        <AddItemModal
          item={editingItem}
          categories={categories}
          token={token!}
          onClose={() => {
            setIsAddItemModalOpen(false);
            setEditingItem(null);
          }}
          onSuccess={(msg) => {
            setIsAddItemModalOpen(false);
            setEditingItem(null);
            if (msg) {
              setMenuFeedback({ type: 'success', message: msg });
              setTimeout(() => setMenuFeedback(null), 5000);
            }
            onRefreshMenu();
          }}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: ADD FOOD CATEGORY */}
      {/* ------------------------------------------------------------- */}
      {isAddCategoryModalOpen && (
        <AddCategoryModal
          token={token!}
          onClose={() => setIsAddCategoryModalOpen(false)}
          onSuccess={(msg) => {
            setIsAddCategoryModalOpen(false);
            if (msg) {
              setMenuFeedback({ type: 'success', message: msg });
              setTimeout(() => setMenuFeedback(null), 5000);
            }
            onRefreshMenu();
          }}
        />
      )}
      {/* ------------------------------------------------------------- */}
      {/* MODAL: CUSTOMER DETAILS & ORDER HISTORY (ADMIN VIEW) */}
      {/* ------------------------------------------------------------- */}
      {selectedCustomerOrdersModal && (
        <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col text-slate-900 shadow-2xl overflow-hidden">
            <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                {selectedCustomerOrdersModal.customer.avatar_url ? (
                  <img
                    src={selectedCustomerOrdersModal.customer.avatar_url}
                    alt={selectedCustomerOrdersModal.customer.full_name}
                    loading="lazy"
                    onError={handleImgError}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-full border border-[#C8792C]/60 object-cover shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-amber-50 border border-amber-200 text-[#C8792C] flex items-center justify-center font-bold text-base shrink-0">
                    {(selectedCustomerOrdersModal.customer.full_name || 'C').charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#C8792C] block">
                    Customer Management &bull; Customer Details
                  </span>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 flex flex-wrap items-center gap-2">
                    <span>{selectedCustomerOrdersModal.customer.full_name}</span>
                    <span className="text-xs font-mono text-slate-500">
                      (+91 {(selectedCustomerOrdersModal.customer.phone || selectedCustomerOrdersModal.customer.whatsapp_number || '').replace(/\D/g, '').slice(-10) || '—'})
                    </span>
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setSelectedCustomerOrdersModal(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              {/* Complete Customer Details Card */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Full Name</span>
                  <span className="text-sm font-bold text-slate-900 mt-0.5 block">
                    {selectedCustomerOrdersModal.customer.full_name}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Mobile Number</span>
                  <span className="text-xs font-mono font-bold text-slate-800 mt-0.5 block">
                    {(selectedCustomerOrdersModal.customer.phone || selectedCustomerOrdersModal.customer.whatsapp_number)
                      ? `+91 ${String(selectedCustomerOrdersModal.customer.phone || selectedCustomerOrdersModal.customer.whatsapp_number).replace(/\D/g, '').slice(-10)}`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Date of Birth</span>
                  <span className="text-xs font-mono font-bold text-[#C8792C] mt-0.5 block">
                    🎂 {formatDobDDMMYYYY(selectedCustomerOrdersModal.customer.date_of_birth)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Registration Date (IST)</span>
                  <span className="text-xs font-mono text-slate-800 mt-0.5 block">
                    {formatISTDate(selectedCustomerOrdersModal.customer.registration_date || selectedCustomerOrdersModal.customer.created_at)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Registration Time (IST)</span>
                  <span className="text-xs font-mono text-slate-700 mt-0.5 block">
                    {formatISTTime(selectedCustomerOrdersModal.customer.registration_date || selectedCustomerOrdersModal.customer.created_at)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Last Login (IST)</span>
                  <span className="text-xs font-mono text-emerald-700 mt-0.5 block">
                    {formatISTDateTime(selectedCustomerOrdersModal.customer.last_login || selectedCustomerOrdersModal.customer.last_login_at)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Total Number of Orders</span>
                  <span className="text-sm font-bold text-slate-900 mt-0.5 block tabular-nums">
                    {selectedCustomerOrdersModal.orders.length} order{selectedCustomerOrdersModal.orders.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block font-semibold">Total Amount Spent</span>
                  <span className="text-sm font-bold text-[#C8792C] mt-0.5 block tabular-nums">
                    ₹
                    {selectedCustomerOrdersModal.orders
                      .filter((o) => o.order_status !== 'cancelled')
                      .reduce((sum, o) => sum + (o.final_total || 0), 0)}
                  </span>
                </div>
                <div className="sm:col-span-2 lg:col-span-3 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      Customer ID:{' '}
                      <strong className="text-slate-800 font-mono">
                        {selectedCustomerOrdersModal.customer.auth_user_id || selectedCustomerOrdersModal.customer.id}
                      </strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                        (selectedCustomerOrdersModal.customer.account_status || 'active') === 'inactive'
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {(selectedCustomerOrdersModal.customer.account_status || 'active') === 'inactive' ? 'Inactive' : 'Active'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={togglingStatusForId === selectedCustomerOrdersModal.customer.id}
                      onClick={() =>
                        handleToggleCustomerStatus(
                          selectedCustomerOrdersModal.customer.id,
                          (selectedCustomerOrdersModal.customer.account_status || 'active') === 'inactive'
                            ? 'active'
                            : 'inactive'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      {(selectedCustomerOrdersModal.customer.account_status || 'active') === 'inactive'
                        ? 'Activate Account'
                        : 'Set Inactive'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteCustomerConfirm({
                          id: selectedCustomerOrdersModal.customer.id,
                          fullName: selectedCustomerOrdersModal.customer.full_name,
                          email: selectedCustomerOrdersModal.customer.email,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold text-[11px] cursor-pointer flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete Customer</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#C8792C]">
                  Customer Order History ({selectedCustomerOrdersModal.orders.length})
                </h4>
              </div>

              {selectedCustomerOrdersModal.orders.length === 0 ? (
                <div className="p-8 text-center text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                  This customer has not placed any orders yet.
                </div>
              ) : (
                selectedCustomerOrdersModal.orders.map((ord) => (
                  <div key={ord.id} className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#C8792C]">#{ord.order_number}</span>
                        <span className="text-slate-500 text-[11px]">
                          {formatISTDateTime(ord.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-white border border-slate-200 text-slate-700">
                          {ord.order_status.replace(/_/g, ' ')}
                        </span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                          ord.payment_status === 'paid' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                          {ord.payment_status}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1 text-slate-700">
                      {ord.items.map((it, idx) => (
                        <div key={idx} className="flex justify-between text-[11px]">
                          <span>{it.quantity}x {it.item_name}</span>
                          <span className="font-mono">₹{it.total_price}</span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex justify-between items-center text-xs">
                      <span className="text-slate-500 truncate max-w-xs">{ord.delivery_address}</span>
                      <span className="font-bold text-slate-900">
                        Total: <span className="font-mono text-[#C8792C]">₹{ord.final_total}</span>
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL: DELETE CUSTOMER RECORD */}
      {deleteCustomerConfirm && (
        <div className="fixed inset-0 z-80 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Customer Permanently?</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  This removes <strong>{deleteCustomerConfirm.fullName}</strong> from permanent storage and revokes active sessions.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={() => setDeleteCustomerConfirm(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={handleConfirmDeleteCustomer}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {isDeletingCustomer ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ------------------------------------------------------------- */}
      {/* CONFIRMATION MODAL: CLOSE RESTAURANT TODAY */}
      {/* ------------------------------------------------------------- */}
      {isCloseConfirmOpen && (
        <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-serif">
                  Close Restaurant Today
                </h3>
                <span className="text-[11px] text-red-700 font-mono">
                  Date: {statusData?.today_ist || 'Today'} (Asia/Kolkata IST)
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Are you sure you want to close the restaurant for today?
              </p>
              <ul className="text-xs text-slate-700 space-y-1.5 list-disc list-inside">
                <li>Immediately displays <strong className="text-amber-800">"Restaurant Will Be Closed Today"</strong> announcement across homepage, menu, and checkout.</li>
                <li>Disables "Add to Cart" and "Place Order" buttons for all customers.</li>
                <li>Shows "Closed Today" in place of the Order button on all menu items.</li>
                <li>Stays closed until you manually click "Reopen Today" in the Admin Dashboard.</li>
              </ul>
            </div>

            {closureActionError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {closureActionError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsCloseConfirmOpen(false)}
                disabled={isTogglingClosure}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmCloseToday}
                disabled={isTogglingClosure}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isTogglingClosure ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Closing...</span>
                  </>
                ) : (
                  <>
                    <Power className="w-3.5 h-3.5" />
                    <span>Yes, Close Restaurant Today</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* CONFIRMATION MODAL: REOPEN RESTAURANT TODAY */}
      {/* ------------------------------------------------------------- */}
      {isReopenConfirmOpen && (
        <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-emerald-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-serif">
                  Reopen Restaurant Today
                </h3>
                <span className="text-[11px] text-emerald-700 font-mono">
                  Date: {statusData?.today_ist || 'Today'} (Asia/Kolkata IST)
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Are you sure you want to reopen the restaurant for today?
              </p>
              <ul className="text-xs text-slate-700 space-y-1.5 list-disc list-inside">
                <li>Removes the closure announcement across all customer screens.</li>
                <li>Re-enables "Add to Cart" and checkout buttons immediately.</li>
                <li>Allows customers to place online orders and use payment methods.</li>
              </ul>
            </div>

            {closureActionError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {closureActionError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsReopenConfirmOpen(false)}
                disabled={isTogglingClosure}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReopenToday}
                disabled={isTogglingClosure}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isTogglingClosure ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Reopening...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Yes, Reopen Restaurant Today</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ------------------------------------------------------------- */}
      {/* MODAL: DELETE API CONFIGURATION CONFIRMATION */}
      {/* ------------------------------------------------------------- */}
      {apiDeleteConfirmProvider && (
        <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-serif">
                  Delete {apiDeleteConfirmProvider.toUpperCase()} Credentials?
                </h3>
                <span className="text-[11px] text-red-700">
                  Permanent removal from encrypted vault
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Are you sure you want to delete this integration's API configuration?
              </p>
              <ul className="text-xs text-slate-700 space-y-1.5 list-disc list-inside">
                <li>Permanently wipes encrypted keys from server-side vault storage.</li>
                <li>Reverts this provider to unconfigured / sandbox mode.</li>
                <li>Cannot be undone without re-entering the original credentials.</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setApiDeleteConfirmProvider(null)}
                disabled={isDeletingApi}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteApi}
                disabled={isDeletingApi}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingApi ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Yes, Delete API Configuration</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: DELETE FOOD ITEM PERMANENT CONFIRMATION */}
      {/* ------------------------------------------------------------- */}
      {deleteConfirmItem && (
        <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 font-serif">
                  Delete "{deleteConfirmItem.name}"?
                </h3>
                <span className="text-[11px] text-red-700">
                  Permanent removal from database
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Are you sure you want to permanently delete this item?
              </p>
              <ul className="text-xs text-slate-700 space-y-1.5 list-disc list-inside">
                <li>Permanently removes this food item from the cloud database and customer menu.</li>
                <li>Current price: ₹{deleteConfirmItem.price} · Category: {deleteConfirmItem.category_name}.</li>
                <li>Existing past completed orders will continue to retain the order record.</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmItem(null)}
                disabled={isDeletingItem}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteItem}
                disabled={isDeletingItem}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingItem ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Yes, Delete Item Permanently</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: CREATE NEW COUPON (OWNER ONLY)                         */}
      {/* ------------------------------------------------------------- */}
      {isCreateCouponModalOpen && (
        <div className="fixed inset-0 z-80 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl text-slate-900 shadow-2xl overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[#C8792C]">
                  <Ticket className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-serif">
                    Create New Coupon
                  </h3>
                  <p className="text-[11px] text-amber-800">
                    Owner Only · Set validity days &amp; offer for customers
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateCouponModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreatePromoCoupon} className="p-4 sm:p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
              {couponModalError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{couponModalError}</span>
                </div>
              )}

              {/* Coupon Code Blank */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                  Coupon Code
                </label>
                <input
                  type="text"
                  required
                  value={couponForm.code}
                  onChange={(e) =>
                    setCouponForm((prev) => ({
                      ...prev,
                      code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                    }))
                  }
                  placeholder="e.g. SAIMESS20"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-300 text-amber-800 font-mono font-bold tracking-wider text-sm placeholder:text-slate-400 focus:border-[#C8792C] outline-none uppercase"
                />
              </div>

              {/* Offer Selection & Offer Blank */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-amber-800 uppercase tracking-wider text-[11px]">
                    Select Offer &amp; Enter Offer Amount
                  </label>
                  <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200">
                    <button
                      type="button"
                      onClick={() =>
                        setCouponForm((prev) => ({ ...prev, offer_type: 'percentage' }))
                      }
                      className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        couponForm.offer_type === 'percentage'
                          ? 'bg-[#C8792C] text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      % Percentage Off
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCouponForm((prev) => ({ ...prev, offer_type: 'fixed' }))
                      }
                      className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        couponForm.offer_type === 'fixed'
                          ? 'bg-[#C8792C] text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ₹ Flat Off
                    </button>
                  </div>
                </div>

                {/* Offer Blank Input */}
                <div className="relative">
                  <input
                    type="number"
                    min={1}
                    max={couponForm.offer_type === 'percentage' ? 100 : 10000}
                    step="1"
                    required
                    value={couponForm.offer_amount}
                    onChange={(e) =>
                      setCouponForm((prev) => ({ ...prev, offer_amount: e.target.value }))
                    }
                    placeholder={
                      couponForm.offer_type === 'percentage'
                        ? 'Enter percentage offer (e.g. 20)'
                        : 'Enter flat discount amount in ₹ (e.g. 50)'
                    }
                    className="w-full pl-4 pr-14 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 font-bold text-sm focus:border-[#C8792C] outline-none"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-extrabold text-[#C8792C]">
                    {couponForm.offer_type === 'percentage' ? '% OFF' : '₹ OFF'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-semibold mb-1">
                      Min Order (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={couponForm.min_order_value}
                      onChange={(e) =>
                        setCouponForm((prev) => ({ ...prev, min_order_value: e.target.value }))
                      }
                      placeholder="0 (No min)"
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 text-xs focus:border-[#C8792C] outline-none"
                    />
                  </div>
                  {couponForm.offer_type === 'percentage' && (
                    <div>
                      <label className="block text-[10px] text-slate-600 uppercase font-semibold mb-1">
                        Max Discount Cap (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={couponForm.max_discount_cap}
                        onChange={(e) =>
                          setCouponForm((prev) => ({ ...prev, max_discount_cap: e.target.value }))
                        }
                        placeholder="No cap"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 text-xs focus:border-[#C8792C] outline-none"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-semibold mb-1">
                      Max Uses (Optional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={couponForm.max_uses}
                      onChange={(e) =>
                        setCouponForm((prev) => ({ ...prev, max_uses: e.target.value }))
                      }
                      placeholder="Unlimited"
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 text-xs focus:border-[#C8792C] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Select Valid Days + Live Date, Month & Year Calculation */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="block font-bold text-amber-800 uppercase tracking-wider text-[11px]">
                  Select How Many Days Valid (Auto-Calculates Date, Month &amp; Year)
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-semibold mb-1">
                      Validity Days
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      required
                      value={couponForm.valid_days}
                      onChange={(e) =>
                        setCouponForm((prev) => ({
                          ...prev,
                          valid_days: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-bold text-xs focus:border-[#C8792C] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 uppercase font-semibold mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      required
                      value={couponForm.valid_from}
                      onChange={(e) =>
                        setCouponForm((prev) => ({ ...prev, valid_from: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs focus:border-[#C8792C] outline-none [color-scheme:light]"
                    />
                  </div>
                </div>

                {/* Live Calculated Date, Month & Year Display */}
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-emerald-800 font-bold uppercase tracking-wider flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Calculated Coupon Expiry</span>
                    </span>
                    <span className="text-slate-600">
                      Duration: <strong className="text-slate-900">{couponForm.valid_days} {couponForm.valid_days === 1 ? 'Day' : 'Days'}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-white border border-emerald-200">
                      <span className="text-[10px] text-slate-500 uppercase block">Date</span>
                      <span className="text-sm font-extrabold text-slate-900 font-mono">
                        {calculatedExpiryBreakdown.day}
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-emerald-200">
                      <span className="text-[10px] text-slate-500 uppercase block">Month</span>
                      <span className="text-sm font-extrabold text-[#C8792C]">
                        {calculatedExpiryBreakdown.monthName} ({calculatedExpiryBreakdown.monthNumber})
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-emerald-200">
                      <span className="text-[10px] text-slate-500 uppercase block">Year</span>
                      <span className="text-sm font-extrabold text-emerald-700 font-mono">
                        {calculatedExpiryBreakdown.year}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-700 border-t border-emerald-200">
                    <span>
                      Starts: <strong className="text-slate-900">{calculatedStartBreakdown.fullFormatted}</strong>
                    </span>
                    <span>
                      Expires On: <strong className="text-emerald-700">{calculatedExpiryBreakdown.fullFormatted} ({calculatedExpiryBreakdown.ddmmyyyy})</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateCouponModalOpen(false)}
                  disabled={creatingCoupon}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCoupon}
                  className="px-5 py-2.5 rounded-xl bg-[#C8792C] hover:bg-[#B46A21] text-white font-extrabold text-xs shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {creatingCoupon ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Creating Coupon...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Create Coupon</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: DELETE PROMO COUPON CONFIRMATION                       */}
      {/* ------------------------------------------------------------- */}
      {deletingCouponConfirm && (
        <div className="fixed inset-0 z-80 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-2xl w-full max-w-md p-6 text-slate-900 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Delete Coupon "{deletingCouponConfirm.code}"?
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Customers will no longer be able to apply this coupon code during checkout.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingCoupon}
                onClick={() => setDeletingCouponConfirm(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingCoupon}
                onClick={handleConfirmDeleteCoupon}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {isDeletingCoupon ? 'Deleting...' : 'Delete Coupon'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Sub-component: Add or Edit Item Modal with Permanent Database Storage & Image Upload
const AddItemModal: React.FC<{
  item: FoodItem | null;
  categories: FoodCategory[];
  token: string;
  onClose: () => void;
  onSuccess: (message?: string) => void;
}> = ({ item, categories, token, onClose, onSuccess }) => {
  const [name, setName] = useState(item ? item.name : '');
  const [categoryId, setCategoryId] = useState(
    item ? item.category_id : categories[0]?.id || ''
  );
  const [description, setDescription] = useState(item ? item.description : '');
  const [price, setPrice] = useState(item ? item.price.toString() : '');
  const [imageUrl, setImageUrl] = useState(
    item ? resolveFoodImageUrl(item.image_url, item.name, item.category_name) : '/images/south-indian-meals.jpg'
  );
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string>('');
  const [isVeg, setIsVeg] = useState(item ? item.is_veg : false);
  const [isAvailable, setIsAvailable] = useState(item ? item.is_available : true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Preset Authentic Dishes Photos
  const imagePresets = [
    { label: 'Chapati + Boti', url: '/images/chapati-boti-curry.jpg' },
    { label: 'Leaf Meals', url: '/images/south-indian-meals.jpg' },
    { label: 'Chicken Biryani', url: '/images/chicken-biryani.jpg' },
    { label: 'Mutton Curry', url: '/images/mutton-curry.jpg' },
    { label: 'Boti Curry', url: '/images/boti-curry.jpg' },
    { label: 'Egg Masala', url: '/images/egg-masala-curry.jpg' },
    { label: 'Masala Omelette', url: '/images/masala-omelette.jpg' },
    { label: 'Water Bottle', url: '/images/mineral-water.jpg' },
    { label: 'Cake / Bakery', url: '/images/dish-cake.jpg' },
  ];

  const previewUrlRef = useRef<string>('');

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
      }
    };
  }, []);

  const clearUploadPreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setUploadPreviewUrl('');
  };

  // In-browser compression to binary JPEG Blob + transient object URL preview
  const compressImageToBlob = (
    file: File
  ): Promise<{ blob: Blob; previewObjectUrl: string }> => {
    return new Promise((resolve, reject) => {
      const sourceObjectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let { width, height } = img;
          const maxDim = 640;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(sourceObjectUrl);
            reject(new Error('Could not initialize image canvas.'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          URL.revokeObjectURL(sourceObjectUrl);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error('Failed to encode compressed JPEG image.'));
                return;
              }
              const previewObjectUrl = URL.createObjectURL(blob);
              resolve({ blob, previewObjectUrl });
            },
            'image/jpeg',
            0.78
          );
        } catch (err) {
          URL.revokeObjectURL(sourceObjectUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(sourceObjectUrl);
        reject(new Error('Could not decode selected image file.'));
      };
      img.src = sourceObjectUrl;
    });
  };

  // Handle local file upload strictly to Supabase Storage `food-images` bucket
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('Please select a valid image file (JPG, PNG, or WebP).');
      return;
    }

    if (file.size > 12 * 1024 * 1024) {
      setError('Image file is too large. Please select an image under 12MB.');
      return;
    }

    setIsUploading(true);
    setError('');

    compressImageToBlob(file)
      .then(async ({ blob, previewObjectUrl }) => {
        clearUploadPreview();
        previewUrlRef.current = previewObjectUrl;
        setUploadPreviewUrl(previewObjectUrl);

        const safeName = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}.jpg`;
        const ownerClient = (await getOwnerSupabaseClient()) || supabase;
        let activeToken = token;
        if (ownerClient) {
          try {
            const { data: sessionData } = await ownerClient.auth.getSession();
            if (sessionData?.session?.access_token) {
              activeToken = sessionData.session.access_token;
            }
          } catch {
            // Keep existing prop token
          }
        }

        // Primary path: upload binary Blob through Express backend (auto-provisions bucket when configured)
        try {
          const uploadRes = await fetch('/api/upload', {
            method: 'POST',
            headers: {
              'Content-Type': blob.type || 'image/jpeg',
              'X-Filename': safeName,
              ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
            },
            body: blob,
          });

          const contentType = uploadRes.headers.get('content-type') || '';
          const uploadJson = contentType.includes('application/json') ? await uploadRes.json() : null;

          if (uploadRes.ok && uploadJson?.url && /^https?:\/\//i.test(uploadJson.url)) {
            setImageUrl(uploadJson.url);
            clearUploadPreview();
            return;
          }

          // If Express route isn't hosted (e.g., static deploy) or lacks service_role, try direct authenticated Storage upload
          if (uploadRes.status !== 404 && uploadJson?.code !== 'BUCKET_NOT_FOUND' && uploadJson?.error) {
            throw new Error(uploadJson.error);
          }
        } catch (serverErr: any) {
          // Proceed to direct Supabase Storage client fallback below if server upload failed
          if (!ownerClient) {
            throw serverErr;
          }
        }

        if (!ownerClient) {
          throw new Error('Supabase client is not initialized.');
        }

        const { data: uploadData, error: uploadErr } = await ownerClient.storage
          .from('food-images')
          .upload(safeName, blob, {
            contentType: 'image/jpeg',
            cacheControl: '31536000',
            upsert: true,
          });

        if (uploadErr || !uploadData?.path) {
          throw new Error(uploadErr?.message || 'Storage bucket "food-images" rejected upload.');
        }

        const { data: urlData } = ownerClient.storage
          .from('food-images')
          .getPublicUrl(uploadData.path);

        if (!urlData?.publicUrl) {
          throw new Error('Could not resolve hosted HTTPS URL after upload.');
        }

        setImageUrl(urlData.publicUrl);
        clearUploadPreview();
      })
      .catch((err) => {
        clearUploadPreview();
        const reason = String(err?.message || 'Upload failed');
        const isBucketMissing = reason.toLowerCase().includes('bucket not found');
        setError(
          isBucketMissing
            ? 'Supabase Storage bucket "food-images" was not found. Configure SUPABASE_SERVICE_ROLE_KEY on the server or run the food-images storage SQL migration in Supabase SQL Editor.'
            : `Image upload to Supabase Storage failed: ${reason}. Please try again or enter a hosted HTTPS URL.`
        );
      })
      .finally(() => {
        setIsUploading(false);
        e.target.value = '';
      });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Food item name is required.');
      return;
    }

    const parsedPrice = parseFloat(price);
    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      setError('Please provide a valid price in INR (e.g. 150).');
      return;
    }

    const matchedCategory = categories.find((c) => c.id === categoryId);
    const categoryName = matchedCategory ? matchedCategory.name : 'Curry';

    const trimmedImageInput = imageUrl.trim();
    const lowerImageInput = trimmedImageInput.toLowerCase();
    if (trimmedImageInput && (lowerImageInput.startsWith('data:') || lowerImageInput.startsWith('javascript:'))) {
      setError('Please upload an image to Supabase Storage, pick a preset, or enter a hosted HTTPS URL.');
      return;
    }

    setIsSaving(true);
    try {
      const resolvedImageUrl = sanitizeFoodImageUrlForDb(
        trimmedImageInput,
        trimmedName,
        categoryName
      );

      const payload = {
        name: trimmedName,
        category_id: categoryId,
        category_name: categoryName,
        description: description.trim(),
        price: parsedPrice,
        image_url: resolvedImageUrl,
        is_veg: isVeg,
        is_available: isAvailable,
      };

      if (item) {
        await updateFoodItem(item.id, payload, token);
      } else {
        await createFoodItem(payload, token);
      }

      onSuccess(
        item
          ? `Item updated successfully!`
          : `Item added successfully!`
      );
    } catch (err: any) {
      setError(err.message || 'Error occurred while saving item to database.');
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 text-slate-900 shadow-2xl space-y-4 my-8">
        <div className="flex justify-between items-center pb-2 border-b border-slate-200">
          <div>
            <span className="text-[10px] uppercase font-bold text-[#C8792C] block tracking-wider">
              Permanent Database Storage
            </span>
            <h3 className="text-base font-bold text-slate-900">
              {item ? `Edit: ${item.name}` : 'Add New Food Item'}
            </h3>
          </div>
          <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <label className="block text-slate-700 font-semibold mb-1">
              Food Item Name <span className="text-[#C8792C]">*</span>
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Telangana Mutton Chukka"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 placeholder:text-slate-400 text-xs outline-hidden transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Category <span className="text-[#C8792C]">*</span>
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 text-xs outline-hidden transition-colors"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Price (₹ INR) <span className="text-[#C8792C]">*</span>
              </label>
              <input
                type="number"
                required
                min="1"
                placeholder="220"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 placeholder:text-slate-400 text-xs font-mono outline-hidden transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Description</label>
            <textarea
              rows={2}
              placeholder="Aromatic spices, preparation style, cuts used, leaf service..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 placeholder:text-slate-400 text-xs outline-hidden transition-colors resize-none"
            />
          </div>

          {/* Dish Image Management */}
          <div className="space-y-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
            <div className="flex items-center justify-between">
              <label className="block text-slate-700 font-semibold">Food Photo</label>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="text-[11px] font-bold text-[#C8792C] hover:text-[#B46A21] bg-white border border-slate-300 hover:border-[#C8792C] px-2.5 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{isUploading ? 'Uploading...' : 'Upload Image'}</span>
              </button>
            </div>

            {/* Image Preview & URL */}
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-lg bg-white border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                {uploadPreviewUrl || imageUrl ? (
                  <img
                    src={uploadPreviewUrl || resolveFoodImageUrl(imageUrl, name) || PLACEHOLDER_IMAGE}
                    alt="Preview"
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className="w-full h-full object-cover"
                    onError={handleImgError}
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-400" />
                )}
              </div>
              <div className="flex-1 space-y-1">
                <input
                  type="text"
                  placeholder="/images/south-indian-meals.jpg or https://"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 font-mono text-[10px] outline-hidden"
                />
                <span className="text-[10px] text-slate-500 block">
                  Select a preset below or enter a custom URL / uploaded photo path.
                </span>
              </div>
            </div>

            {/* Presets */}
            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              <span className="text-[10px] text-slate-600 font-semibold">Presets:</span>
              {imagePresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setImageUrl(preset.url)}
                  className={`px-2 py-0.5 rounded text-[10px] transition border cursor-pointer ${
                    imageUrl === preset.url
                      ? 'bg-[#C8792C] text-white font-bold border-[#C8792C]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isVeg}
                onChange={(e) => setIsVeg(e.target.checked)}
                className="rounded text-[#C8792C] accent-[#C8792C]"
              />
              <span className="text-slate-700 font-medium">Pure Vegetarian</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="rounded text-[#C8792C] accent-[#C8792C]"
              />
              <span className="text-slate-700 font-medium">Available for Ordering</span>
            </label>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || isUploading}
              className="px-5 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-lg transition cursor-pointer flex items-center gap-2 disabled:opacity-50 shadow-sm"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving to Database...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{item ? 'Save Changes' : 'Save to Database'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Sub-component: Add Category Modal with Permanent Database Storage
const AddCategoryModal: React.FC<{
  token: string;
  onClose: () => void;
  onSuccess: (message?: string) => void;
}> = ({ token, onClose, onSuccess }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsSaving(true);
    setError('');

    try {
      await createFoodCategory({
        name: name.trim(),
        description: description.trim(),
        display_order: 99,
        is_active: true,
      });

      onSuccess(`New food category "${name.trim()}" permanently saved to database.`);
    } catch (err: any) {
      setError(err.message || 'Error occurred');
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-70 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-sm p-5 text-slate-900 shadow-2xl space-y-4">
        <div className="flex justify-between items-center pb-2 border-b border-slate-200">
          <div>
            <span className="text-[10px] uppercase font-bold text-[#C8792C] block tracking-wider">
              Permanent Database Storage
            </span>
            <h3 className="text-sm font-bold text-slate-900">Add Food Category</h3>
          </div>
          <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-700 font-semibold mb-1">Category Name</label>
            <input
              type="text"
              required
              placeholder="e.g. Fish Fry & Curries"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 placeholder:text-slate-400 outline-hidden"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Description</label>
            <input
              type="text"
              placeholder="Brief summary..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-[#C8792C] rounded-lg text-slate-900 placeholder:text-slate-400 outline-hidden"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-4 py-1.5 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold rounded-lg cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                'Add Category'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
