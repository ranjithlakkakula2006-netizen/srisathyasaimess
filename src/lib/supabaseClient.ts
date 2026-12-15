import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { normalizeSupabaseUrl } from './supabaseUrl';

const envUrl = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
const envAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

let cachedCustomerClient: SupabaseClient | null = null;
let cachedOwnerClient: SupabaseClient | null = null;

export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    envUrl &&
      envAnonKey &&
      !envUrl.includes('your-project') &&
      !envAnonKey.includes('your-anon-key')
  );
};

export const getSupabaseConfigError = (): string => {
  if (!envUrl && !envAnonKey) {
    return 'Missing VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY environment variables.';
  }
  if (!envUrl) {
    return 'Missing VITE_SUPABASE_URL environment variable.';
  }
  if (!envAnonKey) {
    return 'Missing VITE_SUPABASE_ANON_KEY environment variable.';
  }
  return '';
};

function isAdminRecoveryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const search = window.location.search || '';
  const hash = window.location.hash || '';
  return search.includes('reset_token=') || hash.includes('type=recovery');
}

function createCustomerClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: !isAdminRecoveryUrl(),
      storageKey: 'sai_mess_customer_auth',
    },
  });
}

function createOwnerClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: isAdminRecoveryUrl(),
      storageKey: 'sai_mess_owner_auth',
    },
  });
}

if (isSupabaseConfigured()) {
  try {
    cachedCustomerClient = createCustomerClient(envUrl, envAnonKey);
  } catch (err) {
    console.warn('Supabase client could not be created; continuing without it.', err);
    cachedCustomerClient = null;
  }
}

/**
 * Returns the primary persistent Customer Supabase client instance.
 */
export const getCustomerSupabaseClient = async (): Promise<SupabaseClient | null> => {
  if (cachedCustomerClient) return cachedCustomerClient;
  if (isSupabaseConfigured()) {
    cachedCustomerClient = createCustomerClient(envUrl, envAnonKey);
  }
  return cachedCustomerClient;
};

/**
 * Returns the Owner Supabase client instance (lazy-initialized & isolated under 'sai_mess_owner_auth').
 */
export const getOwnerSupabaseClient = async (): Promise<SupabaseClient | null> => {
  if (cachedOwnerClient) return cachedOwnerClient;
  if (isSupabaseConfigured()) {
    cachedOwnerClient = createOwnerClient(envUrl, envAnonKey);
  }
  return cachedOwnerClient;
};

export const getPublicSupabaseClient = getCustomerSupabaseClient;
export const getSupabaseClient = getOwnerSupabaseClient;

/**
 * Returns the primary customer/app Supabase client synchronously (or null if env vars are not set).
 */
export const getSyncCustomerSupabaseClient = (): SupabaseClient | null => {
  if (!cachedCustomerClient && isSupabaseConfigured()) {
    cachedCustomerClient = createCustomerClient(envUrl, envAnonKey);
  }
  return cachedCustomerClient;
};

export const getSyncSupabaseClient = (): SupabaseClient | null => {
  return cachedOwnerClient || getSyncCustomerSupabaseClient();
};
