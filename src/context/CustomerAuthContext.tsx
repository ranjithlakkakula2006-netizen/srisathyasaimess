import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  CustomerProfile,
  BirthdayCoupon,
  BirthdayOfferConfig,
  CustomerCoinsSummary,
  CoinRewardCoupon,
  CoinOrderFeedback,
} from '../types/restaurant';
import {
  buildCustomerCoinKey,
  buildOrderCoinFeedback,
  createEmptyCoinsSummary,
  getDateIST,
  getOrderDaysRemaining,
  loadCoinsSummaryCache,
  saveCoinsSummaryCache,
} from '../utils/rewardCoins';
import {
  getCustomerSupabaseClient,
  getSupabaseConfigError,
  isSupabaseConfigured,
} from '../lib/supabaseClient';
import {
  isSyntheticPhoneEmail,
  makePhonePlaceholderEmail,
  normalizePhone10,
  validateDateOfBirth,
  validateEmailAddress,
  validateFirstName,
  validatePhone10Digits,
} from '../utils/validation';

export interface BirthdayOfferData {
  has_birthday_offer: boolean;
  greeting_title: string;
  greeting_message: string;
  birthday_status?: {
    isToday: boolean;
    isUpcoming3Days: boolean;
    isWithinValidity: boolean;
    daysUntilBirthday: number;
    birthdayThisYear: string;
    formattedDOB: string;
  };
  coupon: BirthdayCoupon | null;
}

export type AuthTabType = 'otp' | 'login' | 'signup' | 'forgot';

export interface GoogleOAuthStartResult {
  success: boolean;
  error?: string;
  google_not_configured?: boolean;
  direct_registration_required?: boolean;
  supabase_callback_url?: string;
  redirect_urls?: string[];
  opened_external_tab?: boolean;
}

export type AuthModalStep = 'choose_google' | 'register_profile' | 'registration_success';

interface CustomerAuthContextType {
  customer: CustomerProfile | null;
  token: string | null;
  supabaseAccessToken: string | null;
  isAuthenticated: boolean;
  isProfileComplete: boolean;
  needsRegistration: boolean;
  isLoading: boolean;
  welcomeBackMessage: string | null;
  dismissWelcomeBack: () => void;
  birthdayOffer: BirthdayOfferData | null;
  isBirthdayBannerDismissed: boolean;
  dismissBirthdayBanner: () => void;
  isAuthModalOpen: boolean;
  authModalTab: AuthTabType;
  authModalStep: AuthModalStep;
  isAccountModalOpen: boolean;
  accountModalTab: 'orders' | 'birthday' | 'profile';
  openAuthModal: (tab?: AuthTabType, step?: AuthModalStep) => void;
  openRegistrationModal: () => void;
  closeAuthModal: () => void;
  openAccountModal: (tab?: 'orders' | 'birthday' | 'profile') => void;
  closeAccountModal: () => void;
  sendOtp: (phone: string, mode?: 'supabase' | 'server') => Promise<{
    success: boolean;
    message?: string;
    error?: string;
    dev_otp?: string;
    isSupabaseError?: boolean;
    isSupabaseMissing?: boolean;
  }>;
  verifyOtp: (phone: string, otp: string) => Promise<{
    success: boolean;
    is_existing?: boolean;
    temp_token?: string;
    error?: string;
  }>;
  completeSignup: (payload: {
    phone: string;
    temp_token: string;
    first_name: string;
    date_of_birth: string;
    email: string;
  }) => Promise<{ success: boolean; error?: string }>;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (payload: {
    full_name: string;
    email: string;
    phone: string;
    date_of_birth: string;
    password: string;
  }) => Promise<{ success: boolean; error?: string }>;
  startGoogleOAuthLogin: () => Promise<GoogleOAuthStartResult>;
  signInWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  checkGoogleLogin: () => Promise<{
    success: boolean;
    is_registered?: boolean;
    email?: string;
    full_name?: string;
    avatar_url?: string;
    error?: string;
    google_not_configured?: boolean;
    supabase_callback_url?: string;
    redirect_urls?: string[];
    opened_external_tab?: boolean;
  }>;
  registerWithGoogle: (payload: {
    email?: string;
    full_name: string;
    date_of_birth: string;
    whatsapp_number: string;
    avatar_url?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  quickSignInWithDetails: (payload: {
    email?: string;
    whatsapp_number: string;
  }) => Promise<{ success: boolean; error?: string }>;
  updateCustomerProfile: (payload: {
    phone?: string;
    full_name?: string;
    date_of_birth?: string;
    avatar_url?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  isDobModalOpen: boolean;
  openDobModal: () => void;
  closeDobModal: () => void;
  saveCustomerDob: (dob: string, phone?: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshBirthdayOffer: () => Promise<void>;
  coinsSummary: CustomerCoinsSummary | null;
  lastCoinFeedback: CoinOrderFeedback | null;
  clearLastCoinFeedback: () => void;
  refreshCoinsSummary: () => Promise<CustomerCoinsSummary | null>;
  awardCoinsForOrder: (
    orderNumber: string,
    createdAt?: string,
    options?: { redeemedCoins?: number; orderId?: string }
  ) => Promise<{
    awarded: boolean;
    coins_added: number;
    reason?: string;
    newly_issued_coupons: CoinRewardCoupon[];
    feedback: CoinOrderFeedback | null;
    summary: CustomerCoinsSummary | null;
  }>;
  redeemCoinsForOrder: (
    orderNumber: string,
    orderId?: string
  ) => Promise<{
    ok: boolean;
    redeemed_coins: number;
    error?: string;
    summary: CustomerCoinsSummary | null;
  }>;
  refreshCustomerProfile: () => Promise<void>;
  getCustomerAuthHeaders: (extra?: Record<string, string>) => Record<string, string>;
}

const CustomerAuthContext = createContext<CustomerAuthContextType | undefined>(undefined);

const DEFAULT_BIRTHDAY_CONFIG: BirthdayOfferConfig = {
  id: 'default',
  is_active: true,
  offer_type: 'percentage',
  discount_percentage: 20,
  min_order_value: 300,
  max_discount_cap: 150,
  validity_days_before: 3,
  validity_days_after: 7,
  description: '20% OFF (up to ₹150) on orders ₹300+',
};

const CUSTOMERS_SELECT_COLS =
  'id, auth_user_id, full_name, email, phone, whatsapp_number, date_of_birth, avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at';
const CUSTOMER_PROFILES_SELECT_COLS =
  'id, user_id, google_user_id, full_name, email, phone_number, date_of_birth, profile_picture, avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at';
const BIRTHDAY_CONFIG_SELECT_COLS =
  'id, is_active, offer_type, discount_percentage, fixed_discount_amount, min_order_value, max_discount_cap, validity_days_before, validity_days_after, description';
let cachedBirthdayConfig: { data: BirthdayOfferConfig; expiresAt: number } | null = null;

function extractMissingColumnName(err: any): string | null {
  if (!err) return null;
  const msg = String(err.message || err.details || '');
  // PostgREST PGRST204: "Could not find the 'account_status' column of 'customers' in the schema cache"
  const pgrstMatch = /could not find the ['"]([^'"]+)['"] column/i.exec(msg);
  if (pgrstMatch?.[1]) return pgrstMatch[1];
  // Postgres 42703: column "auth_user_id" does not exist / column customers.auth_user_id does not exist
  const pgMatch = /column\s+(?:[a-zA-Z0-9_]+\.)?["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i.exec(msg);
  if (pgMatch?.[1]) return pgMatch[1];
  return null;
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  return code === 'PGRST204' || code === '42703' || Boolean(extractMissingColumnName(err));
}

function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

function isMissingRpcError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    (msg.includes('function') && msg.includes('does not exist'))
  );
}

function isMissingTableOrRpcError(err: any): boolean {
  return isMissingTableError(err) || isMissingRpcError(err);
}

async function findCustomerRowByAuthOrEmail(
  supabase: any,
  authUserId: string | null | undefined,
  email: string | null | undefined,
  phone?: string | null | undefined
): Promise<{ row: any; tableMissing: boolean; error: any }> {
  if (authUserId) {
    const { data: byAuthId, error: byAuthErr } = await supabase
      .from('customers')
      .select(CUSTOMERS_SELECT_COLS)
      .eq('auth_user_id', authUserId)
      .limit(1)
      .maybeSingle();

    if (!byAuthErr && byAuthId) {
      return { row: byAuthId, tableMissing: false, error: null };
    }
    if (byAuthErr && isMissingTableError(byAuthErr)) {
      return { row: null, tableMissing: true, error: byAuthErr };
    }
    if (byAuthErr && !isMissingColumnError(byAuthErr)) {
      console.warn('[CUSTOMER AUTH] auth_user_id lookup note:', byAuthErr.message);
    }
  }

  const cleanPhone = normalizePhone10(phone);
  if (cleanPhone.length === 10) {
    const { data: byPhoneRows, error: byPhoneErr } = await supabase
      .from('customers')
      .select(CUSTOMERS_SELECT_COLS)
      .or(`whatsapp_number.ilike.%${cleanPhone}%,phone.ilike.%${cleanPhone}%`)
      .limit(5);

    if (!byPhoneErr && Array.isArray(byPhoneRows)) {
      const matched = byPhoneRows.find(
        (r: any) => normalizePhone10(r.whatsapp_number || r.phone || r.phone_number) === cleanPhone
      );
      if (matched) return { row: matched, tableMissing: false, error: null };
    } else if (byPhoneErr && isMissingTableError(byPhoneErr)) {
      return { row: null, tableMissing: true, error: byPhoneErr };
    } else if (byPhoneErr && isMissingColumnError(byPhoneErr)) {
      const { data: byWaRows, error: byWaErr } = await supabase
        .from('customers')
        .select('id, auth_user_id, full_name, email, whatsapp_number, date_of_birth, avatar_url, account_status, created_at, updated_at')
        .ilike('whatsapp_number', `%${cleanPhone}%`)
        .limit(5);
      if (!byWaErr && Array.isArray(byWaRows)) {
        const matched = byWaRows.find((r: any) => normalizePhone10(r.whatsapp_number) === cleanPhone);
        if (matched) return { row: matched, tableMissing: false, error: null };
      }
    }
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    const { data: byEmail, error: byEmailErr } = await supabase
      .from('customers')
      .select(CUSTOMERS_SELECT_COLS)
      .ilike('email', cleanEmail)
      .limit(1)
      .maybeSingle();

    if (!byEmailErr) {
      return { row: byEmail || null, tableMissing: false, error: null };
    }
    if (isMissingTableError(byEmailErr)) {
      return { row: null, tableMissing: true, error: byEmailErr };
    }
    return { row: null, tableMissing: false, error: byEmailErr };
  }

  return { row: null, tableMissing: false, error: null };
}

async function writeTableRowWithSchemaAdaptation(
  supabase: any,
  table: string,
  mode: 'insert' | 'update',
  payload: Record<string, any>,
  matchId?: string
): Promise<{ data: any; error: any }> {
  const workingPayload: Record<string, any> = { ...payload };
  const strippedColumns = new Set<string>();
  const selectCols =
    table === 'customers'
      ? CUSTOMERS_SELECT_COLS
      : table === 'customer_profiles'
      ? CUSTOMER_PROFILES_SELECT_COLS
      : 'id';

  for (let attempt = 0; attempt < 20; attempt++) {
    if (mode === 'update' && Object.keys(workingPayload).length === 0) {
      const { data: currentRow, error: fetchErr } = await supabase
        .from(table)
        .select(selectCols)
        .eq('id', matchId)
        .limit(1)
        .maybeSingle();
      return { data: currentRow, error: fetchErr };
    }

    const query =
      mode === 'update'
        ? supabase.from(table).update(workingPayload).eq('id', matchId).select(selectCols).maybeSingle()
        : supabase.from(table).insert(workingPayload).select(selectCols).maybeSingle();

    const { data, error } = await query;
    if (!error) {
      return { data, error: null };
    }

    const missingCol = extractMissingColumnName(error);
    if (missingCol && missingCol in workingPayload && !strippedColumns.has(missingCol)) {
      strippedColumns.add(missingCol);
      delete workingPayload[missingCol];
      continue;
    }

    const errCode = String(error.code || '').toUpperCase();
    const errMsg = String(error.message || '').toLowerCase();
    if (
      mode === 'insert' &&
      'id' in workingPayload &&
      (errCode === '22P02' || errCode === '22003' || errMsg.includes('invalid input syntax'))
    ) {
      delete workingPayload.id;
      continue;
    }

    if (
      mode === 'insert' &&
      !('id' in workingPayload) &&
      (errCode === '23502' || (errMsg.includes('null value in column') && errMsg.includes('"id"')))
    ) {
      workingPayload.id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
      continue;
    }

    return { data: null, error };
  }

  return { data: null, error: { message: 'Could not adapt write payload to database columns.' } };
}

async function writeCustomerRowWithSchemaAdaptation(
  supabase: any,
  mode: 'insert' | 'update',
  payload: Record<string, any>,
  matchId?: string
): Promise<{ data: any; error: any }> {
  return writeTableRowWithSchemaAdaptation(supabase, 'customers', mode, payload, matchId);
}

async function syncCustomerProfileMirrorInSupabase(
  supabase: any,
  row: {
    id?: string;
    auth_user_id?: string | null;
    full_name: string;
    email: string;
    phone: string;
    date_of_birth?: string | null;
    avatar_url?: string | null;
    registration_date?: string;
    last_login?: string;
  }
): Promise<void> {
  if (!supabase) return;
  try {
    const nowIso = new Date().toISOString();
    const cleanPhone = normalizePhone10(row.phone);
    const cleanEmail = (row.email || makePhonePlaceholderEmail(cleanPhone)).trim().toLowerCase();
    const hasDob = Boolean(row.date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(String(row.date_of_birth)));

    let existing: any = null;
    if (cleanPhone.length === 10) {
      const { data: byPh } = await supabase
        .from('customer_profiles')
        .select(CUSTOMER_PROFILES_SELECT_COLS)
        .ilike('phone_number', `%${cleanPhone}%`)
        .limit(5);
      if (Array.isArray(byPh)) {
        existing = byPh.find((p: any) => normalizePhone10(p.phone_number) === cleanPhone) || null;
      }
    }
    if (!existing && cleanEmail) {
      const { data: byEm } = await supabase
        .from('customer_profiles')
        .select(CUSTOMER_PROFILES_SELECT_COLS)
        .ilike('email', cleanEmail)
        .limit(1)
        .maybeSingle();
      existing = byEm || null;
    }

    const basePayload: Record<string, any> = {
      user_id: row.auth_user_id || existing?.user_id || null,
      full_name: row.full_name,
      email: cleanEmail,
      google_user_id: row.auth_user_id || row.id || null,
      profile_picture: row.avatar_url || null,
      avatar_url: row.avatar_url || null,
      phone_number: cleanPhone || null,
      ...(hasDob ? { date_of_birth: String(row.date_of_birth).slice(0, 10) } : {}),
      profile_completed: Boolean(hasDob && cleanPhone.length === 10 && row.full_name.trim().length >= 2),
      account_status: 'active',
      last_login: row.last_login || nowIso,
      last_login_at: row.last_login || nowIso,
      updated_at: nowIso,
    };

    if (existing?.id) {
      await writeTableRowWithSchemaAdaptation(supabase, 'customer_profiles', 'update', basePayload, existing.id);
    } else {
      await writeTableRowWithSchemaAdaptation(supabase, 'customer_profiles', 'insert', {
        id: row.id || (cleanPhone ? `cust_${cleanPhone}` : `cust_${Date.now()}`),
        ...basePayload,
        registration_date: row.registration_date || nowIso,
        created_at: row.registration_date || nowIso,
      });
    }
  } catch {
    // non-blocking mirror to customer_profiles
  }
}

const MISSING_CUSTOMERS_TABLE_MSG =
  "Database table 'public.customers' is missing in Supabase. Please run supabase/migrations/20261211_fix_customers_table.sql in Supabase SQL Editor and refresh the schema cache.";

const persistCustomerLocally = (cust: CustomerProfile | null) => {
  if (!cust) return;
  try {
    localStorage.setItem('sai_mess_customer_profile', JSON.stringify(cust));
    if (cust.full_name) {
      localStorage.setItem('sai_mess_customer_name', cust.full_name);
    }
    const ph = normalizePhone10(cust.phone || cust.whatsapp_number);
    if (ph) {
      localStorage.setItem('sai_mess_customer_phone', ph);
    }
    if (cust.email) {
      localStorage.setItem('sai_mess_customer_email', cust.email);
    }
  } catch {
    // ignore storage errors
  }
};

function mapRowToCustomerProfile(row: any): CustomerProfile {
  const dob = row?.date_of_birth ? String(row.date_of_birth).trim().slice(0, 10) : undefined;
  const phone10 = normalizePhone10(row?.phone || row?.whatsapp_number || row?.phone_number);
  const fullName = String(row?.full_name || row?.first_name || '').trim();
  const hasValidDob = Boolean(dob && /^\d{4}-\d{2}-\d{2}$/.test(dob));
  const hasValidPhone = phone10.length === 10;

  return {
    id: String(row?.id || row?.auth_user_id || ''),
    auth_user_id: row?.auth_user_id || row?.user_id || undefined,
    full_name: fullName || 'Customer',
    email: String(row?.email || '').trim().toLowerCase(),
    phone: phone10 || undefined,
    whatsapp_number: phone10 || undefined,
    date_of_birth: dob,
    avatar_url: row?.avatar_url || row?.profile_picture || undefined,
    auth_provider: row?.auth_user_id ? 'google' : 'email',
    profile_completed: Boolean(row?.profile_completed ?? (hasValidDob && hasValidPhone && fullName.length >= 2)),
    account_status: row?.account_status === 'inactive' ? 'inactive' : 'active',
    registration_date: row?.registration_date || row?.created_at || new Date().toISOString(),
    last_login: row?.last_login || row?.last_login_at || new Date().toISOString(),
    created_at: row?.created_at || new Date().toISOString(),
    updated_at: row?.updated_at || new Date().toISOString(),
    last_login_at: row?.last_login_at || row?.last_login || new Date().toISOString(),
  };
}

function computeBirthdayOfferForCustomer(
  cust: CustomerProfile | null,
  config: BirthdayOfferConfig = DEFAULT_BIRTHDAY_CONFIG
): BirthdayOfferData | null {
  if (!cust?.date_of_birth || !config.is_active) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(cust.date_of_birth).trim().slice(0, 10));
  if (!match) return null;

  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  const now = new Date();
  const istStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [curYear, curMonth, curDay] = istStr.split('-').map(Number);
  const todayUtc = Date.UTC(curYear, curMonth - 1, curDay);

  let bdayThisYear = Date.UTC(curYear, birthMonth - 1, birthDay);
  let targetYear = curYear;
  let diffDays = Math.round((bdayThisYear - todayUtc) / 86400000);

  if (diffDays < -(config.validity_days_after ?? 7)) {
    targetYear = curYear + 1;
    bdayThisYear = Date.UTC(targetYear, birthMonth - 1, birthDay);
    diffDays = Math.round((bdayThisYear - todayUtc) / 86400000);
  }

  const beforeWindow = config.validity_days_before ?? 3;
  const afterWindow = config.validity_days_after ?? 7;
  const isToday = diffDays === 0;
  const isUpcoming3Days = diffDays > 0 && diffDays <= beforeWindow;
  const isWithinValidity = diffDays <= beforeWindow && diffDays >= -afterWindow;

  const birthdayThisYear = `${targetYear}-${String(birthMonth).padStart(2, '0')}-${String(birthDay).padStart(2, '0')}`;
  const formattedDOB = `${match[3]}/${match[2]}/${match[1]}`;

  if (!isWithinValidity) {
    return {
      has_birthday_offer: false,
      greeting_title: '',
      greeting_message: '',
      birthday_status: {
        isToday: false,
        isUpcoming3Days: false,
        isWithinValidity: false,
        daysUntilBirthday: diffDays,
        birthdayThisYear,
        formattedDOB,
      },
      coupon: null,
    };
  }

  const phoneDigits = normalizePhone10(cust.phone || cust.whatsapp_number) || 'VIP';
  const code = `BDAY-${phoneDigits.slice(-4)}-${targetYear}`;
  const validFromDate = new Date(bdayThisYear - beforeWindow * 86400000);
  const validUntilDate = new Date(bdayThisYear + afterWindow * 86400000);

  const coupon: BirthdayCoupon = {
    id: `bday-${cust.id}-${targetYear}`,
    code,
    customer_id: cust.id,
    customer_name: cust.full_name,
    customer_phone: phoneDigits,
    customer_email: cust.email,
    customer_dob: cust.date_of_birth,
    year: targetYear,
    offer_type: config.offer_type,
    discount_value: config.discount_percentage || config.fixed_discount_amount || 20,
    free_item_name: config.free_item_name,
    min_order_value: config.min_order_value || 300,
    max_discount_cap: config.max_discount_cap || 150,
    status: 'active',
    valid_from: validFromDate.toISOString().slice(0, 10),
    valid_until: validUntilDate.toISOString().slice(0, 10),
  };

  return {
    has_birthday_offer: true,
    greeting_title: isToday
      ? `Happy Birthday, ${cust.full_name}! 🎂`
      : `Happy Birthday in Advance, ${cust.full_name}! 🎉`,
    greeting_message: isToday
      ? `Celebrate your special day with Sri Sathya Sai Mess! Enjoy ${config.description} using your personal birthday code.`
      : `Your birthday is in ${diffDays} day${diffDays === 1 ? '' : 's'}! Enjoy ${config.description} early.`,
    birthday_status: {
      isToday,
      isUpcoming3Days,
      isWithinValidity,
      daysUntilBirthday: diffDays,
      birthdayThisYear,
      formattedDOB,
    },
    coupon,
  };
}

export const CustomerAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('sai_mess_customer_token'));
  const [supabaseAccessToken, setSupabaseAccessToken] = useState<string | null>(null);
  const [customer, setCustomer] = useState<CustomerProfile | null>(() => {
    try {
      const saved = localStorage.getItem('sai_mess_customer_profile');
      if (saved) {
        const parsed = JSON.parse(saved);
        persistCustomerLocally(parsed);
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isLoading, setIsLoading] = useState(true);
  const [welcomeBackMessage, setWelcomeBackMessage] = useState<string | null>(null);
  const [birthdayOffer, setBirthdayOffer] = useState<BirthdayOfferData | null>(null);
  const [coinsSummary, setCoinsSummary] = useState<CustomerCoinsSummary | null>(null);
  const [lastCoinFeedback, setLastCoinFeedback] = useState<CoinOrderFeedback | null>(null);
  const [isBirthdayBannerDismissed, setIsBirthdayBannerDismissed] = useState(false);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AuthTabType>('otp');
  const [authModalStep, setAuthModalStep] = useState<AuthModalStep>('choose_google');
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<'orders' | 'birthday' | 'profile'>('orders');
  const [isDobModalOpen, setIsDobModalOpen] = useState(false);

  const lastSyncedUserIdRef = useRef<string | null>(null);
  const tokenRef = useRef<string | null>(token);
  const supabaseAccessTokenRef = useRef<string | null>(supabaseAccessToken);
  const welcomeBackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasShownSessionWelcomeRef = useRef<boolean>(false);
  const manualLogoutRef = useRef<boolean>(false);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    supabaseAccessTokenRef.current = supabaseAccessToken;
  }, [supabaseAccessToken]);

  const dismissWelcomeBack = useCallback(() => {
    setWelcomeBackMessage(null);
    if (welcomeBackTimerRef.current) {
      clearTimeout(welcomeBackTimerRef.current);
      welcomeBackTimerRef.current = null;
    }
  }, []);

  const showWelcomeBackToast = useCallback((fullName?: string | null) => {
    const cleanName = (fullName || '').trim();
    if (!cleanName) return;
    setWelcomeBackMessage(`Welcome Back, ${cleanName}`);
    if (welcomeBackTimerRef.current) {
      clearTimeout(welcomeBackTimerRef.current);
    }
    welcomeBackTimerRef.current = setTimeout(() => {
      setWelcomeBackMessage(null);
      welcomeBackTimerRef.current = null;
    }, 6500);
  }, []);

  const normalizedDob = customer?.date_of_birth ? String(customer.date_of_birth).trim().slice(0, 10) : '';
  const isProfileComplete = Boolean(
    customer &&
      (customer.profile_completed ||
        (normalizedDob &&
          /^\d{4}-\d{2}-\d{2}$/.test(normalizedDob) &&
          normalizePhone10(customer.phone || customer.whatsapp_number).length === 10))
  );
  const needsRegistration = Boolean(customer && !isProfileComplete);

  const openAuthModal = useCallback((tab: AuthTabType = 'otp', step: AuthModalStep = 'choose_google') => {
    setAuthModalTab(tab);
    setAuthModalStep(step);
    setIsAuthModalOpen(true);
  }, []);

  const openRegistrationModal = useCallback(() => {
    setAuthModalTab('otp');
    setAuthModalStep('register_profile');
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
  }, []);

  const openAccountModal = useCallback((tab: 'orders' | 'birthday' | 'profile' = 'orders') => {
    setAccountModalTab(tab);
    setIsAccountModalOpen(true);
  }, []);

  const closeAccountModal = useCallback(() => {
    setIsAccountModalOpen(false);
  }, []);

  const openDobModal = useCallback(() => {
    setIsDobModalOpen(true);
  }, []);

  const closeDobModal = useCallback(() => {
    setIsDobModalOpen(false);
  }, []);

  const dismissBirthdayBanner = useCallback(() => {
    setIsBirthdayBannerDismissed(true);
  }, []);

  const getCustomerAuthHeaders = useCallback(
    (extra: Record<string, string> = {}): Record<string, string> => {
      const headers: Record<string, string> = { ...extra };
      const customerToken = tokenRef.current || localStorage.getItem('sai_mess_customer_token');
      const currentToken = customerToken || supabaseAccessTokenRef.current;
      if (currentToken) {
        headers['Authorization'] = `Bearer ${currentToken}`;
      }
      if (customerToken) {
        headers['X-Customer-Token'] = customerToken;
      }
      if (supabaseAccessTokenRef.current) {
        headers['X-Supabase-Token'] = supabaseAccessTokenRef.current;
      }
      return headers;
    },
    []
  );

  const refreshBirthdayOffer = useCallback(async (custOverride?: CustomerProfile | null) => {
    const activeCust = custOverride || customer;
    if (!activeCust?.date_of_birth) {
      setBirthdayOffer(null);
      return;
    }

    let config = DEFAULT_BIRTHDAY_CONFIG;
    if (cachedBirthdayConfig && cachedBirthdayConfig.expiresAt > Date.now()) {
      config = cachedBirthdayConfig.data;
    } else {
      try {
        const supabase = await getCustomerSupabaseClient();
        if (supabase) {
          const { data } = await supabase
            .from('birthday_offer_config')
            .select(BIRTHDAY_CONFIG_SELECT_COLS)
            .limit(1)
            .maybeSingle();
          if (data) {
            config = data as BirthdayOfferConfig;
            cachedBirthdayConfig = { data: config, expiresAt: Date.now() + 5 * 60 * 1000 };
          }
        }
      } catch {
        // use default birthday config if optional config table isn't created
      }
    }

    setBirthdayOffer(computeBirthdayOfferForCustomer(activeCust, config));
  }, [customer]);

  const clearLastCoinFeedback = useCallback(() => {
    setLastCoinFeedback(null);
  }, []);

  const parseCoinsSummaryPayload = useCallback(
    (data: any, fallbackKey: string): CustomerCoinsSummary => {
      const balance = Math.max(0, Math.floor(Number(data?.coins_balance || 0)));
      const target = Number(data?.coins_target || 100);
      return {
        customer_key: data?.customer_key || fallbackKey,
        coins_balance: balance,
        total_coins_earned: Number(data?.total_coins_earned || 0),
        total_orders_awarded: Number(data?.total_orders_awarded || 0),
        coins_per_order: Number(data?.coins_per_order || 10),
        coins_target: target,
        reward_discount_amount: Number(data?.reward_discount_amount || 100),
        coins_to_next_reward: Number(data?.coins_to_next_reward ?? Math.max(0, target - balance)),
        order_days_remaining: Number(data?.order_days_remaining ?? getOrderDaysRemaining(balance)),
        earned_today: Boolean(data?.earned_today),
        today_date_ist: String(data?.today_date_ist || getDateIST()),
        can_redeem_100: Boolean(data?.can_redeem_100 ?? balance >= target),
        active_coupons: Array.isArray(data?.active_coupons) ? data.active_coupons : [],
        redeemed_coupons: Array.isArray(data?.redeemed_coupons) ? data.redeemed_coupons : [],
        history: Array.isArray(data?.history) ? data.history : [],
      };
    },
    []
  );

  const refreshCoinsSummary = useCallback(
    async (custOverride?: CustomerProfile | null): Promise<CustomerCoinsSummary | null> => {
      const activeCust = custOverride || customer;
      if (!activeCust) {
        setCoinsSummary(null);
        return null;
      }
      const coinKey = buildCustomerCoinKey({
        id: activeCust.id,
        email: activeCust.email,
        phone: activeCust.phone || activeCust.whatsapp_number,
      });
      const cached = loadCoinsSummaryCache(coinKey);
      if (cached) {
        setCoinsSummary((prev) => prev || cached);
      }

      try {
        const res = await fetch('/api/customer/coins', {
          method: 'GET',
          headers: getCustomerAuthHeaders(),
        });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (data && typeof data.coins_balance === 'number') {
            const summary = parseCoinsSummaryPayload(data, coinKey);
            saveCoinsSummaryCache(summary);
            setCoinsSummary(summary);
            return summary;
          }
        }
      } catch {
        // Keep cached summary if server unreachable
      }

      const fallback = cached || createEmptyCoinsSummary(coinKey);
      setCoinsSummary((prev) => prev || fallback);
      return fallback;
    },
    [customer, getCustomerAuthHeaders, parseCoinsSummaryPayload]
  );

  const awardCoinsForOrder = useCallback(
    async (
      orderNumber: string,
      createdAt?: string,
      options?: { redeemedCoins?: number; orderId?: string }
    ): Promise<{
      awarded: boolean;
      coins_added: number;
      reason?: string;
      newly_issued_coupons: CoinRewardCoupon[];
      feedback: CoinOrderFeedback | null;
      summary: CustomerCoinsSummary | null;
    }> => {
      if (!customer || !orderNumber) {
        return {
          awarded: false,
          coins_added: 0,
          newly_issued_coupons: [],
          feedback: null,
          summary: coinsSummary,
        };
      }
      const fallbackKey = buildCustomerCoinKey({
        id: customer.id,
        email: customer.email,
        phone: customer.phone || customer.whatsapp_number,
      });
      try {
        const res = await fetch('/api/customer/coins/award', {
          method: 'POST',
          headers: getCustomerAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            order_number: orderNumber,
            order_id: options?.orderId,
            created_at: createdAt,
          }),
        });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          const summary = parseCoinsSummaryPayload(data, fallbackKey);
          saveCoinsSummaryCache(summary);
          setCoinsSummary(summary);
          const feedback = buildOrderCoinFeedback({
            orderNumber,
            awarded: Boolean(data.awarded),
            coinsAdded: Number(data.coins_added || 0),
            coinsBalance: summary.coins_balance,
            redeemedCoins: Number(options?.redeemedCoins || 0),
          });
          setLastCoinFeedback(feedback);
          return {
            awarded: Boolean(data.awarded),
            coins_added: Number(data.coins_added || 0),
            reason: data.reason,
            newly_issued_coupons: Array.isArray(data.newly_issued_coupons)
              ? data.newly_issued_coupons
              : [],
            feedback,
            summary,
          };
        }
      } catch {
        // Ignore network failure and return current state
      }
      return {
        awarded: false,
        coins_added: 0,
        newly_issued_coupons: [],
        feedback: null,
        summary: coinsSummary,
      };
    },
    [customer, coinsSummary, getCustomerAuthHeaders, parseCoinsSummaryPayload]
  );

  const redeemCoinsForOrder = useCallback(
    async (
      orderNumber: string,
      orderId?: string
    ): Promise<{
      ok: boolean;
      redeemed_coins: number;
      error?: string;
      summary: CustomerCoinsSummary | null;
    }> => {
      if (!customer || !orderNumber) {
        return {
          ok: false,
          redeemed_coins: 0,
          error: 'Please log in to redeem loyalty coins.',
          summary: coinsSummary,
        };
      }
      const fallbackKey = buildCustomerCoinKey({
        id: customer.id,
        email: customer.email,
        phone: customer.phone || customer.whatsapp_number,
      });
      try {
        const res = await fetch('/api/customer/coins/redeem', {
          method: 'POST',
          headers: getCustomerAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            order_number: orderNumber,
            order_id: orderId,
            coins_to_redeem: 100,
          }),
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json();
          if (res.ok && data?.ok !== false) {
            const summary = parseCoinsSummaryPayload(data, fallbackKey);
            saveCoinsSummaryCache(summary);
            setCoinsSummary(summary);
            return {
              ok: true,
              redeemed_coins: Number(data.redeemed_coins || 100),
              summary,
            };
          }
          return {
            ok: false,
            redeemed_coins: 0,
            error: data?.error || 'Could not redeem loyalty coins.',
            summary: coinsSummary,
          };
        }
      } catch (err: any) {
        return {
          ok: false,
          redeemed_coins: 0,
          error: err?.message || 'Network error while redeeming coins.',
          summary: coinsSummary,
        };
      }
      return {
        ok: false,
        redeemed_coins: 0,
        error: 'Could not redeem loyalty coins.',
        summary: coinsSummary,
      };
    },
    [customer, coinsSummary, getCustomerAuthHeaders, parseCoinsSummaryPayload]
  );

  // Auto-load reward coins summary whenever customer signs in or changes
  useEffect(() => {
    if (customer?.id) {
      refreshCoinsSummary(customer).catch(() => {});
    } else {
      setCoinsSummary(null);
      setLastCoinFeedback(null);
    }
  }, [customer?.id, token, supabaseAccessToken]);

  const syncSupabaseSession = useCallback(
    async (session: Session, isNewLogin: boolean = false) => {
      const supabase = await getCustomerSupabaseClient();
      if (!supabase || !session?.user) return null;

      const accessToken = session.access_token;
      supabaseAccessTokenRef.current = accessToken;
      setSupabaseAccessToken(accessToken);
      tokenRef.current = accessToken;
      setToken(accessToken);
      try {
        localStorage.setItem('sai_mess_customer_token', accessToken);
      } catch {}

      const userId = session.user.id;
      const userEmail = String(session.user.email || '').trim().toLowerCase();
      const metaName =
        session.user.user_metadata?.full_name ||
        session.user.user_metadata?.name ||
        session.user.user_metadata?.first_name ||
        (userEmail ? userEmail.split('@')[0] : 'Customer');
      const metaAvatar =
        session.user.user_metadata?.avatar_url ||
        session.user.user_metadata?.picture ||
        undefined;

      try {
        const lookup = await findCustomerRowByAuthOrEmail(supabase, userId, userEmail);
        if (lookup.tableMissing) {
          console.error('[CUSTOMER AUTH] Missing public.customers table:', lookup.error?.message);
        }
        const existingRow = lookup.row;

        if (existingRow) {
          if (existingRow.account_status === 'inactive') {
            await supabase.auth.signOut().catch(() => {});
            setCustomer(null);
            setToken(null);
            setBirthdayOffer(null);
            localStorage.removeItem('sai_mess_customer_token');
            localStorage.removeItem('sai_mess_customer_profile');
            return null;
          }

          const nowIso = new Date().toISOString();
          await writeCustomerRowWithSchemaAdaptation(
            supabase,
            'update',
            {
              auth_user_id: existingRow.auth_user_id || userId,
              avatar_url: existingRow.avatar_url || metaAvatar || null,
              last_login: nowIso,
              last_login_at: nowIso,
              updated_at: nowIso,
            },
            existingRow.id
          ).catch(() => {});

          const mapped = mapRowToCustomerProfile({
            ...existingRow,
            auth_user_id: existingRow.auth_user_id || userId,
            avatar_url: existingRow.avatar_url || metaAvatar,
          });

          setCustomer(mapped);
          persistCustomerLocally(mapped);
          setIsBirthdayBannerDismissed(false);
          refreshBirthdayOffer(mapped);

          if (isNewLogin) {
            setIsDobModalOpen(false);
            if (mapped.profile_completed) {
              setAuthModalStep('choose_google');
              setIsAuthModalOpen(false);
              hasShownSessionWelcomeRef.current = true;
              showWelcomeBackToast(mapped.full_name);
            } else {
              setAuthModalStep('register_profile');
              setIsAuthModalOpen(true);
            }
          } else if (mapped.profile_completed && !hasShownSessionWelcomeRef.current) {
            hasShownSessionWelcomeRef.current = true;
            showWelcomeBackToast(mapped.full_name);
          }
          return mapped;
        }

        // Brand-new Google OAuth user: open profile completion with prefilled Google info
        const partialProfile: CustomerProfile = {
          id: userId,
          auth_user_id: userId,
          full_name: String(metaName).trim(),
          email: userEmail,
          avatar_url: metaAvatar,
          auth_provider: 'google',
          profile_completed: false,
          account_status: 'active',
          created_at: new Date().toISOString(),
        };

        setCustomer(partialProfile);
        persistCustomerLocally(partialProfile);
        setAuthModalStep('register_profile');
        setIsAuthModalOpen(true);
        return partialProfile;
      } catch (err) {
        console.warn('[CUSTOMER AUTH] Error hydrating Supabase customer session:', err);
        return null;
      } finally {
        lastSyncedUserIdRef.current = userId;
        setIsLoading(false);
      }
    },
    [refreshBirthdayOffer, showWelcomeBackToast]
  );

  const refreshCustomerProfile = useCallback(async () => {
    try {
      const supabase = await getCustomerSupabaseClient();
      if (supabase) {
        // Handle OAuth PKCE code callback cleanly if still present in URL
        const searchParams = new URLSearchParams(window.location.search);
        const code = searchParams.get('code');
        if (code) {
          const { data: exchangeData } = await supabase.auth.exchangeCodeForSession(code).catch(() => ({ data: null }));
          try {
            window.history.replaceState({}, document.title, window.location.pathname || '/');
          } catch {}
          if (exchangeData?.session) {
            manualLogoutRef.current = false;
            await syncSupabaseSession(exchangeData.session, true);
            return;
          }
        }

        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData?.session?.user) {
          manualLogoutRef.current = false;
          await syncSupabaseSession(sessionData.session, false);
          return;
        }
      }

      // Restore persisted non-OAuth customer profile from Supabase if stored locally
      const savedRaw = localStorage.getItem('sai_mess_customer_profile');
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        const savedEmail = String(parsed?.email || '').trim().toLowerCase();
        const savedPhone = normalizePhone10(parsed?.whatsapp_number || parsed?.phone);
        const lookupEmail = savedEmail || (savedPhone.length === 10 ? makePhonePlaceholderEmail(savedPhone) : '');

        if (savedPhone.length === 10) {
          let row: any = null;
          let clearLocal = false;

          if (supabase && lookupEmail) {
            const { data: rpcData, error: rpcErr } = await supabase.rpc('quick_signin_customer', {
              p_email: lookupEmail,
              p_phone: savedPhone,
            });

            if (!rpcErr && rpcData) {
              row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
            } else if (rpcErr && isMissingRpcError(rpcErr)) {
              const { data: directRow, error: directErr } = await supabase
                .from('customers')
                .select(CUSTOMERS_SELECT_COLS)
                .ilike('email', lookupEmail)
                .limit(1)
                .maybeSingle();
              if (!directErr && directRow) {
                const rowPhone = normalizePhone10(
                  directRow.whatsapp_number || directRow.phone
                );
                if (rowPhone === savedPhone) {
                  row = directRow;
                } else {
                  clearLocal = true;
                }
              } else if (directErr && isMissingTableError(directErr)) {
                clearLocal = true;
              }
            }
          }

          if (!row) {
            try {
              const apiRes = await fetch('/api/customer/google/quick-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  whatsapp_number: savedPhone,
                  ...(savedEmail ? { email: savedEmail } : {}),
                }),
              });
              if (apiRes.ok) {
                const apiData = await apiRes.json().catch(() => null);
                if (apiData?.success && apiData?.customer) {
                  row = apiData.customer;
                  clearLocal = false;
                }
              } else if (apiRes.status === 401 || apiRes.status === 403) {
                clearLocal = true;
              }
            } catch {
              // ignore network fallback issues on reload
            }
          }

          if (row && row.account_status !== 'inactive') {
            const restored = mapRowToCustomerProfile(row);
            setCustomer(restored);
            persistCustomerLocally(restored);
            refreshBirthdayOffer(restored);
            if (restored.profile_completed && !hasShownSessionWelcomeRef.current) {
              hasShownSessionWelcomeRef.current = true;
              showWelcomeBackToast(restored.full_name);
            }
            return;
          }

          if (clearLocal || (row && row.account_status === 'inactive')) {
            localStorage.removeItem('sai_mess_customer_profile');
            localStorage.removeItem('sai_mess_customer_token');
            setCustomer(null);
            setToken(null);
          }
        }
      }
    } catch (err) {
      console.warn('[CUSTOMER AUTH] Refresh profile note:', err);
    } finally {
      setIsLoading(false);
    }
  }, [refreshBirthdayOffer, showWelcomeBackToast, syncSupabaseSession]);

  useEffect(() => {
    let isMounted = true;
    let authSubscription: { unsubscribe: () => void } | null = null;
    let channel: BroadcastChannel | null = null;

    const processOAuthCallbackPayload = async (payload: {
      type?: string;
      search?: string;
      hash?: string;
    }) => {
      if (!payload || payload.type !== 'SUPABASE_GOOGLE_OAUTH_CALLBACK') return;
      const supabase = await getCustomerSupabaseClient();
      if (!supabase) return;

      const searchParams = new URLSearchParams(payload.search || '');
      const hashParams = new URLSearchParams((payload.hash || '').replace(/^#/, ''));
      const code = searchParams.get('code');
      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token');

      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error && data?.session && isMounted) {
          manualLogoutRef.current = false;
          await syncSupabaseSession(data.session, true);
        }
      } else if (accessToken && refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (!error && data?.session && isMounted) {
          manualLogoutRef.current = false;
          await syncSupabaseSession(data.session, true);
        }
      }
    };

    const init = async () => {
      if (isMounted) {
        await refreshCustomerProfile();
      }

      const supabase = await getCustomerSupabaseClient();
      if (supabase && isMounted) {
        const { data: subData } = supabase.auth.onAuthStateChange((event, session) => {
          if (!isMounted || event === 'INITIAL_SESSION') return;

          if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') && session) {
            const hasOAuthUrlParams =
              window.location.search.includes('code=') ||
              window.location.hash.includes('access_token=');
            const isNew = event === 'SIGNED_IN' && (hasOAuthUrlParams || !lastSyncedUserIdRef.current);
            syncSupabaseSession(session, isNew);

            if (hasOAuthUrlParams) {
              try {
                window.history.replaceState({}, document.title, window.location.pathname || '/');
              } catch {}
            }
          } else if (event === 'SIGNED_OUT') {
            supabaseAccessTokenRef.current = null;
            setSupabaseAccessToken(null);
            lastSyncedUserIdRef.current = null;
            if (manualLogoutRef.current) {
              tokenRef.current = null;
              setToken(null);
              setCustomer(null);
              setBirthdayOffer(null);
            }
          }
        });
        authSubscription = subData.subscription;
      }
    };

    init();

    if ('BroadcastChannel' in window) {
      try {
        channel = new BroadcastChannel('sai_mess_supabase_oauth');
        channel.onmessage = (event) => {
          processOAuthCallbackPayload(event.data);
        };
      } catch {}
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin) {
        processOAuthCallbackPayload(event.data);
      }
    };

    window.addEventListener('message', handleMessage);

    return () => {
      isMounted = false;
      authSubscription?.unsubscribe();
      channel?.close();
      window.removeEventListener('message', handleMessage);
    };
  }, [refreshCustomerProfile, syncSupabaseSession]);

  // Helper to persist customer profile directly in Supabase (customers + optional customer_profiles & admin notification)
  const persistCustomerInSupabase = async (params: {
    firstName: string;
    dateOfBirth: string;
    phone: string;
    email: string;
    avatarUrl?: string;
  }): Promise<{ success: boolean; customer?: CustomerProfile; error?: string }> => {
    if (!isSupabaseConfigured()) {
      return { success: false, error: getSupabaseConfigError() };
    }

    const supabase = await getCustomerSupabaseClient();
    if (!supabase) {
      return { success: false, error: getSupabaseConfigError() };
    }

    const cleanFirstName = params.firstName.trim();
    const cleanDob = params.dateOfBirth.trim().slice(0, 10);
    const cleanPhone = normalizePhone10(params.phone);
    const cleanEmail = params.email.trim().toLowerCase();
    const nowIso = new Date().toISOString();

    const { data: sessionData } = await supabase.auth.getSession();
    const authUserId = sessionData?.session?.user?.id || customer?.auth_user_id || null;

    let savedRow: any = null;
    let wasExistingRow = false;

    if (sessionData?.session?.user && authUserId) {
      // Sync user_metadata in Supabase Auth alongside public.customers
      await supabase.auth
        .updateUser({
          data: {
            first_name: cleanFirstName,
            full_name: cleanFirstName,
            phone: cleanPhone,
            whatsapp_number: cleanPhone,
            date_of_birth: cleanDob,
            avatar_url: params.avatarUrl || customer?.avatar_url || null,
            profile_completed: true,
            registration_date: customer?.registration_date || nowIso,
          },
        })
        .catch(() => {});

      // Check existing customer row cleanly (tolerates missing auth_user_id or optional columns)
      const lookup = await findCustomerRowByAuthOrEmail(supabase, authUserId, cleanEmail, cleanPhone);
      if (lookup.tableMissing) {
        return { success: false, error: MISSING_CUSTOMERS_TABLE_MSG };
      }
      if (lookup.error) {
        return {
          success: false,
          error: lookup.error.message || 'Failed to look up customer profile in Supabase.',
        };
      }

      const existingRow = lookup.row;
      wasExistingRow = Boolean(existingRow?.id);

      if (existingRow?.id) {
        const { data: updatedData, error: updateErr } = await writeCustomerRowWithSchemaAdaptation(
          supabase,
          'update',
          {
            auth_user_id: existingRow.auth_user_id || authUserId,
            first_name: cleanFirstName,
            full_name: cleanFirstName,
            date_of_birth: cleanDob,
            phone: cleanPhone,
            whatsapp_number: cleanPhone,
            avatar_url: params.avatarUrl || customer?.avatar_url || null,
            account_status: 'active',
            profile_completed: true,
            last_login: nowIso,
            last_login_at: nowIso,
            updated_at: nowIso,
          },
          existingRow.id
        );

        if (updateErr) {
          return {
            success: false,
            error: isMissingTableError(updateErr)
              ? MISSING_CUSTOMERS_TABLE_MSG
              : updateErr.message || 'Failed to update customer profile in Supabase.',
          };
        }
        savedRow = updatedData || existingRow;
      } else {
        const { data: insertedData, error: insertErr } = await writeCustomerRowWithSchemaAdaptation(
          supabase,
          'insert',
          {
            id: authUserId,
            auth_user_id: authUserId,
            first_name: cleanFirstName,
            full_name: cleanFirstName,
            email: cleanEmail,
            date_of_birth: cleanDob,
            phone: cleanPhone,
            whatsapp_number: cleanPhone,
            avatar_url: params.avatarUrl || customer?.avatar_url || null,
            account_status: 'active',
            profile_completed: true,
            registration_date: nowIso,
            last_login: nowIso,
            last_login_at: nowIso,
            created_at: nowIso,
            updated_at: nowIso,
          }
        );

        if (insertErr) {
          const isRlsErr =
            String(insertErr.code || '') === '42501' ||
            /row-level security|permission denied/i.test(String(insertErr.message || ''));
          if (isRlsErr) {
            const { data: rpcFallback, error: rpcFallbackErr } = await supabase.rpc('upsert_customer_account', {
              p_first_name: cleanFirstName,
              p_full_name: cleanFirstName,
              p_date_of_birth: cleanDob,
              p_phone: cleanPhone,
              p_email: cleanEmail,
              p_avatar_url: params.avatarUrl || customer?.avatar_url || null,
            });
            if (!rpcFallbackErr && rpcFallback) {
              savedRow = Array.isArray(rpcFallback) ? rpcFallback[0] : rpcFallback;
            }
          }
          if (!savedRow) {
            return {
              success: false,
              error: isMissingTableError(insertErr)
                ? MISSING_CUSTOMERS_TABLE_MSG
                : insertErr.message || 'Failed to save customer profile in Supabase.',
            };
          }
        } else {
          savedRow = insertedData;
        }
      }
    } else {
      const preLookup = await findCustomerRowByAuthOrEmail(supabase, null, cleanEmail, cleanPhone);
      wasExistingRow = Boolean(preLookup.row?.id);
      const effectiveLookupEmail = preLookup.row?.email ? String(preLookup.row.email).trim().toLowerCase() : cleanEmail;

      // Direct Create Account form without prior OAuth redirect:
      // Try SECURITY DEFINER RPC `upsert_customer_account` first; if RPC is not installed, adaptively write to public.customers
      const { data: rpcData, error: rpcErr } = await supabase.rpc('upsert_customer_account', {
        p_first_name: cleanFirstName,
        p_full_name: cleanFirstName,
        p_date_of_birth: cleanDob,
        p_phone: cleanPhone,
        p_email: effectiveLookupEmail,
        p_avatar_url: params.avatarUrl || null,
      });

      if (!rpcErr && rpcData) {
        savedRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      } else if (rpcErr && isMissingRpcError(rpcErr)) {
        if (preLookup.tableMissing) {
          return { success: false, error: MISSING_CUSTOMERS_TABLE_MSG };
        }
        if (preLookup.error) {
          return {
            success: false,
            error: preLookup.error.message || 'Could not look up customer record in Supabase.',
          };
        }

        if (preLookup.row?.id) {
          const { data: updatedData, error: updateErr } = await writeCustomerRowWithSchemaAdaptation(
            supabase,
            'update',
            {
              first_name: cleanFirstName,
              full_name: cleanFirstName,
              date_of_birth: cleanDob,
              phone: cleanPhone,
              whatsapp_number: cleanPhone,
              avatar_url: params.avatarUrl || customer?.avatar_url || null,
              account_status: 'active',
              profile_completed: true,
              last_login: nowIso,
              last_login_at: nowIso,
              updated_at: nowIso,
            },
            preLookup.row.id
          );
          if (updateErr) {
            return {
              success: false,
              error: updateErr.message || 'Could not update your account in Supabase.',
            };
          }
          savedRow = updatedData || preLookup.row;
        } else {
          const { data: insertedData, error: insertErr } = await writeCustomerRowWithSchemaAdaptation(
            supabase,
            'insert',
            {
              first_name: cleanFirstName,
              full_name: cleanFirstName,
              email: cleanEmail,
              date_of_birth: cleanDob,
              phone: cleanPhone,
              whatsapp_number: cleanPhone,
              avatar_url: params.avatarUrl || null,
              account_status: 'active',
              profile_completed: true,
              registration_date: nowIso,
              last_login: nowIso,
              last_login_at: nowIso,
              created_at: nowIso,
              updated_at: nowIso,
            }
          );
          if (insertErr) {
            return {
              success: false,
              error: isMissingTableError(insertErr)
                ? MISSING_CUSTOMERS_TABLE_MSG
                : insertErr.message || 'Could not save your account to Supabase.',
            };
          }
          savedRow = insertedData;
        }
      } else {
        return {
          success: false,
          error: isMissingTableError(rpcErr)
            ? MISSING_CUSTOMERS_TABLE_MSG
            : rpcErr?.message || 'Could not save your account to Supabase.',
        };
      }
    }

    if (!savedRow) {
      savedRow = {
        id: authUserId || `cust_${Date.now()}`,
        auth_user_id: authUserId || undefined,
        first_name: cleanFirstName,
        full_name: cleanFirstName,
        email: cleanEmail,
        date_of_birth: cleanDob,
        phone: cleanPhone,
        whatsapp_number: cleanPhone,
        avatar_url: params.avatarUrl || customer?.avatar_url || null,
        account_status: 'active',
        profile_completed: true,
        registration_date: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      };
    }

    // Best-effort mirror to customer_profiles so both Supabase tables stay complete
    await syncCustomerProfileMirrorInSupabase(supabase, {
      id: savedRow.id,
      auth_user_id: savedRow.auth_user_id || authUserId,
      full_name: savedRow.full_name || cleanFirstName,
      email: savedRow.email || cleanEmail,
      phone: savedRow.whatsapp_number || savedRow.phone || cleanPhone,
      date_of_birth: savedRow.date_of_birth || cleanDob,
      avatar_url: savedRow.avatar_url || params.avatarUrl || null,
      registration_date: savedRow.registration_date || savedRow.created_at || nowIso,
      last_login: savedRow.last_login || savedRow.last_login_at || nowIso,
    });

    // Best-effort admin notification record for new registrations
    if (!wasExistingRow) {
      const displayContact = isSyntheticPhoneEmail(savedRow.email || cleanEmail)
        ? `+91 ${cleanPhone}`
        : savedRow.email || cleanEmail;
      try {
        await supabase.from('customer_notifications').insert([
          {
            id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'new_customer',
            title: 'New Customer Registered',
            message: `${cleanFirstName} (${displayContact}) registered an account.`,
            customer_id: savedRow.id,
            customer_name: cleanFirstName,
            customer_email: isSyntheticPhoneEmail(savedRow.email || cleanEmail) ? null : savedRow.email || cleanEmail,
            customer_phone: cleanPhone,
            customer_dob: cleanDob,
            registration_date: savedRow.registration_date || nowIso,
            is_read: false,
            created_at: nowIso,
          },
        ]);
      } catch {
        // non-blocking
      }
    }

    const mapped = mapRowToCustomerProfile(savedRow);
    const activeSessionToken = sessionData?.session?.access_token || `sb_cust_${mapped.id}`;

    manualLogoutRef.current = false;
    tokenRef.current = activeSessionToken;
    setToken(activeSessionToken);
    setCustomer(mapped);
    try {
      localStorage.setItem('sai_mess_customer_token', activeSessionToken);
    } catch {}
    persistCustomerLocally(mapped);
    setIsBirthdayBannerDismissed(false);
    refreshBirthdayOffer(mapped);

    return { success: true, customer: mapped };
  };

  // Save Customer Date of Birth (DOB)
  const saveCustomerDob = async (dob: string, phone?: string): Promise<{ success: boolean; error?: string }> => {
    const dobCheck = validateDateOfBirth(dob);
    if (!dobCheck.valid) {
      return { success: false, error: dobCheck.error };
    }

    const effectivePhone = phone || customer?.phone || customer?.whatsapp_number || '';
    const phoneCheck = validatePhone10Digits(effectivePhone);
    if (!phoneCheck.valid) {
      return { success: false, error: phoneCheck.error };
    }

    if (!customer) {
      return { success: false, error: 'Customer session missing. Please sign in first.' };
    }

    const res = await persistCustomerInSupabase({
      firstName: customer.full_name,
      dateOfBirth: dobCheck.value,
      phone: phoneCheck.value,
      email: customer.email || makePhonePlaceholderEmail(phoneCheck.value),
      avatarUrl: customer.avatar_url,
    });

    if (!res.success) {
      return { success: false, error: res.error };
    }

    fetch('/api/customer/google/direct-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: customer.full_name,
        date_of_birth: dobCheck.value,
        whatsapp_number: phoneCheck.value,
        email: customer.email || makePhonePlaceholderEmail(phoneCheck.value),
        avatar_url: customer.avatar_url,
      }),
    }).catch(() => {});

    setIsDobModalOpen(false);
    return { success: true };
  };

  // Send OTP via Supabase Phone Auth
  const sendOtp = async (
    phone: string
  ): Promise<{
    success: boolean;
    message?: string;
    error?: string;
    dev_otp?: string;
    isSupabaseError?: boolean;
    isSupabaseMissing?: boolean;
  }> => {
    const phoneCheck = validatePhone10Digits(phone);
    if (!phoneCheck.valid) {
      return { success: false, error: phoneCheck.error };
    }

    const supabase = await getCustomerSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        isSupabaseMissing: true,
        error: getSupabaseConfigError(),
      };
    }

    const formattedPhone = `+91${phoneCheck.value}`;
    const { error } = await supabase.auth.signInWithOtp({ phone: formattedPhone });
    if (error) {
      return {
        success: false,
        isSupabaseError: true,
        error: error.message || 'Failed to send OTP via Supabase.',
      };
    }
    return {
      success: true,
      message: `OTP sent via Supabase SMS to ${formattedPhone}.`,
    };
  };

  // Verify OTP via Supabase Phone Auth
  const verifyOtp = async (
    phone: string,
    otp: string
  ): Promise<{ success: boolean; is_existing?: boolean; temp_token?: string; error?: string }> => {
    const phoneCheck = validatePhone10Digits(phone);
    if (!phoneCheck.valid) {
      return { success: false, error: phoneCheck.error };
    }

    const supabase = await getCustomerSupabaseClient();
    if (!supabase) {
      return { success: false, error: getSupabaseConfigError() };
    }

    const { data, error } = await supabase.auth.verifyOtp({
      phone: `+91${phoneCheck.value}`,
      token: otp.trim(),
      type: 'sms',
    });

    if (error || !data?.user) {
      return { success: false, error: error?.message || 'Invalid OTP.' };
    }

    if (data.session) {
      const synced = await syncSupabaseSession(data.session, true);
      if (synced?.profile_completed) {
        setIsAuthModalOpen(false);
        return { success: true, is_existing: true };
      }
    }

    return {
      success: true,
      is_existing: false,
      temp_token: data.session?.access_token || data.user.id,
    };
  };

  // Complete Signup directly via Supabase
  const completeSignup = async (payload: {
    phone: string;
    temp_token: string;
    first_name: string;
    date_of_birth: string;
    email: string;
  }): Promise<{ success: boolean; error?: string }> => {
    const nameCheck = validateFirstName(payload.first_name);
    if (!nameCheck.valid) return { success: false, error: nameCheck.error };

    const dobCheck = validateDateOfBirth(payload.date_of_birth);
    if (!dobCheck.valid) return { success: false, error: dobCheck.error };

    const phoneCheck = validatePhone10Digits(payload.phone);
    if (!phoneCheck.valid) return { success: false, error: phoneCheck.error };

    const emailCheck = validateEmailAddress(payload.email);
    if (!emailCheck.valid) return { success: false, error: emailCheck.error };

    const res = await persistCustomerInSupabase({
      firstName: nameCheck.value,
      dateOfBirth: dobCheck.value,
      phone: phoneCheck.value,
      email: emailCheck.value,
    });

    if (!res.success) return { success: false, error: res.error };

    setIsAuthModalOpen(false);
    setIsAccountModalOpen(true);
    return { success: true };
  };

  // Supabase Email + Password Sign In
  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return { success: false, error: emailCheck.error };

    const supabase = await getCustomerSupabaseClient();
    if (!supabase) return { success: false, error: getSupabaseConfigError() };

    const { data, error } = await supabase.auth.signInWithPassword({
      email: emailCheck.value,
      password,
    });

    if (error || !data?.session) {
      return { success: false, error: error?.message || 'Login failed. Please check your credentials.' };
    }

    await syncSupabaseSession(data.session, true);
    return { success: true };
  };

  // Supabase Email + Password Sign Up
  const register = async (payload: {
    full_name: string;
    email: string;
    phone: string;
    date_of_birth: string;
    password: string;
  }): Promise<{ success: boolean; error?: string }> => {
    const nameCheck = validateFirstName(payload.full_name);
    if (!nameCheck.valid) return { success: false, error: nameCheck.error };

    const dobCheck = validateDateOfBirth(payload.date_of_birth);
    if (!dobCheck.valid) return { success: false, error: dobCheck.error };

    const phoneCheck = validatePhone10Digits(payload.phone);
    if (!phoneCheck.valid) return { success: false, error: phoneCheck.error };

    const emailCheck = validateEmailAddress(payload.email);
    if (!emailCheck.valid) return { success: false, error: emailCheck.error };

    const supabase = await getCustomerSupabaseClient();
    if (!supabase) return { success: false, error: getSupabaseConfigError() };

    const { data, error } = await supabase.auth.signUp({
      email: emailCheck.value,
      password: payload.password,
      options: {
        data: {
          full_name: nameCheck.value,
          first_name: nameCheck.value,
          phone: phoneCheck.value,
          date_of_birth: dobCheck.value,
        },
      },
    });

    if (error) {
      return { success: false, error: error.message || 'Registration failed.' };
    }

    if (data?.session) {
      tokenRef.current = data.session.access_token;
      setToken(data.session.access_token);
    }

    const saved = await persistCustomerInSupabase({
      firstName: nameCheck.value,
      dateOfBirth: dobCheck.value,
      phone: phoneCheck.value,
      email: emailCheck.value,
    });

    if (!saved.success) return { success: false, error: saved.error };

    setIsAuthModalOpen(false);
    return { success: true };
  };

  // Official Google OAuth Sign-In directly via Supabase Auth
  const startGoogleOAuthLogin = useCallback(async (): Promise<GoogleOAuthStartResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return {
          success: false,
          error: getSupabaseConfigError(),
        };
      }

      const supabase = await getCustomerSupabaseClient();
      if (!supabase) {
        return {
          success: false,
          error: getSupabaseConfigError(),
        };
      }

      const isInsideIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

      if (!isInsideIframe) {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: window.location.origin,
            queryParams: {
              prompt: 'select_account',
              access_type: 'offline',
            },
          },
        });

        if (error) {
          return {
            success: false,
            error: error.message || 'Failed to launch Google Sign-In.',
          };
        }

        return { success: true };
      }

      // Inside embedded preview iframe: open Google OAuth chooser in a new tab
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
            access_type: 'offline',
          },
        },
      });

      if (error || !data?.url) {
        return {
          success: false,
          error: error?.message || 'Unable to create Google OAuth sign-in URL.',
        };
      }

      const anchor = document.createElement('a');
      anchor.href = data.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      return { success: true, opened_external_tab: true };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to start Google Sign-In.',
      };
    }
  }, []);

  const signInWithGoogle = async (): Promise<{ success: boolean; error?: string }> => {
    const res = await startGoogleOAuthLogin();
    return { success: res.success, error: res.error };
  };

  const checkGoogleLogin = async () => {
    const res = await startGoogleOAuthLogin();
    return {
      success: res.success,
      is_registered: false,
      error: res.error,
      google_not_configured: res.google_not_configured,
      supabase_callback_url: res.supabase_callback_url,
      redirect_urls: res.redirect_urls,
      opened_external_tab: res.opened_external_tab,
    };
  };

  // Create Account / Complete Profile (No Email ID required; syncs to Supabase + backend)
  const registerWithGoogle = async (payload: {
    email?: string;
    full_name: string;
    date_of_birth: string;
    whatsapp_number: string;
    avatar_url?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    const nameCheck = validateFirstName(payload.full_name);
    if (!nameCheck.valid) return { success: false, error: nameCheck.error };

    const dobCheck = validateDateOfBirth(payload.date_of_birth);
    if (!dobCheck.valid) return { success: false, error: dobCheck.error };

    const phoneCheck = validatePhone10Digits(payload.whatsapp_number);
    if (!phoneCheck.valid) return { success: false, error: phoneCheck.error };

    let effectiveEmail = makePhonePlaceholderEmail(phoneCheck.value);
    if (payload.email && payload.email.trim()) {
      const emailCheck = validateEmailAddress(payload.email);
      if (!emailCheck.valid) return { success: false, error: emailCheck.error };
      effectiveEmail = emailCheck.value;
    } else if (customer?.email && customer.email.trim()) {
      effectiveEmail = customer.email.trim().toLowerCase();
    }

    setIsLoading(true);
    try {
      const saved = await persistCustomerInSupabase({
        firstName: nameCheck.value,
        dateOfBirth: dobCheck.value,
        phone: phoneCheck.value,
        email: effectiveEmail,
        avatarUrl: payload.avatar_url || customer?.avatar_url,
      });

      if (!saved.success || !saved.customer) {
        // Fallback to backend registration endpoint if direct Supabase RPC/table is unavailable
        try {
          const apiRes = await fetch('/api/customer/google/direct-register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              full_name: nameCheck.value,
              date_of_birth: dobCheck.value,
              whatsapp_number: phoneCheck.value,
              ...(payload.email?.trim() ? { email: effectiveEmail } : {}),
              avatar_url: payload.avatar_url || customer?.avatar_url,
            }),
          });
          const apiData = await apiRes.json().catch(() => null);
          if (apiRes.ok && apiData?.success && apiData?.customer) {
            const mapped = mapRowToCustomerProfile(apiData.customer);
            const sessionToken = apiData.token || `sb_cust_${mapped.id}`;
            manualLogoutRef.current = false;
            tokenRef.current = sessionToken;
            setToken(sessionToken);
            setCustomer(mapped);
            try {
              localStorage.setItem('sai_mess_customer_token', sessionToken);
            } catch {}
            persistCustomerLocally(mapped);
            setIsBirthdayBannerDismissed(false);
            refreshBirthdayOffer(mapped);
            hasShownSessionWelcomeRef.current = true;
            setAuthModalStep('choose_google');
            setIsAuthModalOpen(false);
            setIsDobModalOpen(false);
            showWelcomeBackToast(mapped.full_name);
            return { success: true };
          }
          return {
            success: false,
            error: apiData?.error || saved.error || 'Failed to save your account.',
          };
        } catch {
          return { success: false, error: saved.error || 'Failed to save your account.' };
        }
      }

      // Ensure server memory, customer_profiles, and AdminDashboard receive all details synchronously
      try {
        await fetch('/api/customer/google/direct-register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: nameCheck.value,
            date_of_birth: dobCheck.value,
            whatsapp_number: phoneCheck.value,
            email: saved.customer.email || effectiveEmail,
            avatar_url: payload.avatar_url || customer?.avatar_url,
          }),
        });
      } catch {
        // Supabase save already succeeded
      }

      hasShownSessionWelcomeRef.current = true;
      setAuthModalStep('choose_google');
      setIsAuthModalOpen(false);
      setIsDobModalOpen(false);
      showWelcomeBackToast(saved.customer.full_name);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unable to save your account.' };
    } finally {
      setIsLoading(false);
    }
  };

  // Quick Sign In via 10-digit Phone Number (Email optional)
  const quickSignInWithDetails = async (payload: {
    email?: string;
    whatsapp_number: string;
  }): Promise<{ success: boolean; error?: string }> => {
    const phoneCheck = validatePhone10Digits(payload.whatsapp_number);
    if (!phoneCheck.valid) return { success: false, error: phoneCheck.error };

    let optionalEmail = '';
    if (payload.email && payload.email.trim()) {
      const emailCheck = validateEmailAddress(payload.email);
      if (!emailCheck.valid) return { success: false, error: emailCheck.error };
      optionalEmail = emailCheck.value;
    }

    setIsLoading(true);
    try {
      let foundRow: any = null;
      let serverToken: string | null = null;
      let foundFromServer = false;

      // 1. Check backend API (matches existing customers by 10-digit mobile number across memory + Supabase)
      try {
        const apiRes = await fetch('/api/customer/google/quick-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            whatsapp_number: phoneCheck.value,
            ...(optionalEmail ? { email: optionalEmail } : {}),
          }),
        });
        const apiData = await apiRes.json().catch(() => null);
        if (apiRes.status === 403 && apiData?.error) {
          return { success: false, error: apiData.error };
        }
        if (apiRes.ok && apiData?.success && apiData?.customer) {
          foundRow = apiData.customer;
          serverToken = apiData.token || null;
          foundFromServer = true;
        }
      } catch {
        // Continue to direct Supabase lookup
      }

      // 2. Direct Supabase RPC / table lookup (works even if server cache hasn't hydrated yet)
      if (!foundRow && isSupabaseConfigured()) {
        const supabase = await getCustomerSupabaseClient();
        if (supabase) {
          const lookupEmail = optionalEmail || makePhonePlaceholderEmail(phoneCheck.value);

          const { data: rpcPhoneData, error: rpcPhoneErr } = await supabase.rpc(
            'quick_signin_customer_by_phone',
            { p_phone: phoneCheck.value }
          );

          if (!rpcPhoneErr && rpcPhoneData) {
            foundRow = Array.isArray(rpcPhoneData) ? rpcPhoneData[0] : rpcPhoneData;
          } else {
            const { data: rpcData, error: rpcErr } = await supabase.rpc('quick_signin_customer', {
              p_email: lookupEmail,
              p_phone: phoneCheck.value,
            });

            if (!rpcErr && rpcData) {
              foundRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
            } else {
              const { data: directRows } = await supabase
                .from('customers')
                .select(CUSTOMERS_SELECT_COLS)
                .or(`whatsapp_number.ilike.%${phoneCheck.value}%,phone.ilike.%${phoneCheck.value}%`)
                .limit(5);

              if (Array.isArray(directRows) && directRows.length > 0) {
                const matched = directRows.find((r: any) => {
                  const rowPhone = normalizePhone10(r.whatsapp_number || r.phone || r.phone_number);
                  if (rowPhone !== phoneCheck.value) return false;
                  if (optionalEmail) {
                    return String(r.email || '').trim().toLowerCase() === optionalEmail;
                  }
                  return true;
                });
                if (matched) foundRow = matched;
              }

              if (!foundRow) {
                const { data: profileRows } = await supabase
                  .from('customer_profiles')
                  .select(CUSTOMER_PROFILES_SELECT_COLS)
                  .ilike('phone_number', `%${phoneCheck.value}%`)
                  .limit(5);
                if (Array.isArray(profileRows) && profileRows.length > 0) {
                  const matched = profileRows.find((r: any) => {
                    const rowPhone = normalizePhone10(r.phone_number);
                    if (rowPhone !== phoneCheck.value) return false;
                    if (optionalEmail) {
                      return String(r.email || '').trim().toLowerCase() === optionalEmail;
                    }
                    return true;
                  });
                  if (matched) foundRow = matched;
                }
              }
            }
          }
        }
      }

      if (!foundRow) {
        return {
          success: false,
          error: 'No account found with this 10-digit Phone Number. Please create a new account.',
        };
      }

      if (foundRow.account_status === 'inactive') {
        return {
          success: false,
          error: 'This account has been deactivated. Please contact Sri Sathya Sai Mess.',
        };
      }

      const nowIso = new Date().toISOString();
      const mapped = mapRowToCustomerProfile({
        ...foundRow,
        last_login: nowIso,
        last_login_at: nowIso,
      });

      // Ensure Supabase (customer_profiles + last_login) AND server/AdminDashboard receive complete login details
      if (!foundFromServer) {
        try {
          const supabase = await getCustomerSupabaseClient();
          if (supabase) {
            await syncCustomerProfileMirrorInSupabase(supabase, {
              id: mapped.id,
              auth_user_id: mapped.auth_user_id,
              full_name: mapped.full_name,
              email: mapped.email,
              phone: phoneCheck.value,
              date_of_birth: mapped.date_of_birth,
              avatar_url: mapped.avatar_url,
              registration_date: mapped.registration_date,
              last_login: nowIso,
            });
          }
        } catch {}

        try {
          const syncRes = await fetch('/api/customer/google/quick-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: mapped.id,
              full_name: mapped.full_name,
              date_of_birth: mapped.date_of_birth || '',
              whatsapp_number: phoneCheck.value,
              ...(mapped.email ? { email: mapped.email } : {}),
            }),
          });
          if (syncRes.ok) {
            const syncData = await syncRes.json().catch(() => null);
            if (syncData?.token) {
              serverToken = syncData.token;
            }
          }
        } catch {}
      }

      const sessionToken = serverToken || `sb_cust_${mapped.id}`;

      manualLogoutRef.current = false;
      tokenRef.current = sessionToken;
      setToken(sessionToken);
      setCustomer(mapped);
      try {
        localStorage.setItem('sai_mess_customer_token', sessionToken);
      } catch {}
      persistCustomerLocally(mapped);
      setIsBirthdayBannerDismissed(false);
      refreshBirthdayOffer(mapped);
      hasShownSessionWelcomeRef.current = true;
      setIsAuthModalOpen(false);
      setIsDobModalOpen(false);
      showWelcomeBackToast(mapped.full_name);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unable to sign in right now.' };
    } finally {
      setIsLoading(false);
    }
  };

  // Update Customer Profile in Supabase
  const updateCustomerProfile = async (payload: {
    phone?: string;
    full_name?: string;
    date_of_birth?: string;
    avatar_url?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    if (!customer) {
      return { success: false, error: 'Please sign in first.' };
    }

    const nextName = payload.full_name !== undefined ? payload.full_name : customer.full_name;
    const nameCheck = validateFirstName(nextName);
    if (!nameCheck.valid) return { success: false, error: nameCheck.error };

    const nextDob = payload.date_of_birth !== undefined ? payload.date_of_birth : (customer.date_of_birth || '');
    if (nextDob) {
      const dobCheck = validateDateOfBirth(nextDob);
      if (!dobCheck.valid) return { success: false, error: dobCheck.error };
    }

    const nextPhone = payload.phone !== undefined ? payload.phone : (customer.phone || customer.whatsapp_number || '');
    if (nextPhone) {
      const phoneCheck = validatePhone10Digits(nextPhone);
      if (!phoneCheck.valid) return { success: false, error: phoneCheck.error };
    }

    const cleanPhone10 = normalizePhone10(nextPhone);
    const res = await persistCustomerInSupabase({
      firstName: nameCheck.value,
      dateOfBirth: nextDob || '2000-01-01',
      phone: cleanPhone10,
      email: customer.email || makePhonePlaceholderEmail(cleanPhone10),
      avatarUrl: payload.avatar_url || customer.avatar_url,
    });

    if (!res.success) {
      return { success: false, error: res.error };
    }

    fetch('/api/customer/google/direct-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: nameCheck.value,
        date_of_birth: nextDob || '2000-01-01',
        whatsapp_number: cleanPhone10,
        email: customer.email || makePhonePlaceholderEmail(cleanPhone10),
        avatar_url: payload.avatar_url || customer.avatar_url,
      }),
    }).catch(() => {});

    return { success: true };
  };

  const logout = async (): Promise<void> => {
    manualLogoutRef.current = true;
    try {
      const supabase = await getCustomerSupabaseClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
    } catch {
      // ignore
    } finally {
      lastSyncedUserIdRef.current = null;
      hasShownSessionWelcomeRef.current = false;
      dismissWelcomeBack();
      supabaseAccessTokenRef.current = null;
      tokenRef.current = null;
      setSupabaseAccessToken(null);
      setToken(null);
      setCustomer(null);
      setBirthdayOffer(null);
      setCoinsSummary(null);
      setLastCoinFeedback(null);
      setIsAccountModalOpen(false);
      setIsDobModalOpen(false);
      localStorage.removeItem('sai_mess_customer_token');
      localStorage.removeItem('sai_mess_customer_profile');
      localStorage.removeItem('sai_mess_customer_name');
      localStorage.removeItem('sai_mess_customer_phone');
      localStorage.removeItem('sai_mess_customer_email');
      localStorage.removeItem('sai_mess_oauth_callback_payload');
    }
  };

  return (
    <CustomerAuthContext.Provider
      value={{
        customer,
        token,
        supabaseAccessToken,
        isAuthenticated: !!customer,
        isProfileComplete,
        needsRegistration,
        isLoading,
        welcomeBackMessage,
        dismissWelcomeBack,
        birthdayOffer,
        isBirthdayBannerDismissed,
        dismissBirthdayBanner,
        isAuthModalOpen,
        authModalTab,
        authModalStep,
        isAccountModalOpen,
        accountModalTab,
        openAuthModal,
        openRegistrationModal,
        closeAuthModal,
        openAccountModal,
        closeAccountModal,
        isDobModalOpen,
        openDobModal,
        closeDobModal,
        saveCustomerDob,
        sendOtp,
        verifyOtp,
        completeSignup,
        login,
        register,
        startGoogleOAuthLogin,
        signInWithGoogle,
        checkGoogleLogin,
        registerWithGoogle,
        quickSignInWithDetails,
        updateCustomerProfile,
        logout,
        refreshBirthdayOffer: () => refreshBirthdayOffer(customer),
        coinsSummary,
        lastCoinFeedback,
        clearLastCoinFeedback,
        refreshCoinsSummary: () => refreshCoinsSummary(customer),
        awardCoinsForOrder,
        redeemCoinsForOrder,
        refreshCustomerProfile,
        getCustomerAuthHeaders,
      }}
    >
      {children}
    </CustomerAuthContext.Provider>
  );
};

export const useCustomerAuth = () => {
  const context = useContext(CustomerAuthContext);
  if (!context) {
    throw new Error('useCustomerAuth must be used within a CustomerAuthProvider');
  }
  return context;
};
