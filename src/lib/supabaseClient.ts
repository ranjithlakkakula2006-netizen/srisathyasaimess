import { createClient, SupabaseClient } from '@supabase/supabase-js';

const envUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const envAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

let cachedCustomerClient: SupabaseClient | null = null;
let cachedOwnerClient: SupabaseClient | null = null;
let clientInitError = '';

function isValidHttpUrl(value: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPlaceholderConfig(url: string, key: string): boolean {
  const lowerUrl = url.toLowerCase();
  const lowerKey = key.toLowerCase();
  return (
    lowerUrl.includes('your-project') ||
    lowerUrl.includes('your_project') ||
    lowerUrl === 'vite_supabase_url' ||
    lowerKey.includes('your-anon-key') ||
    lowerKey.includes('your_supabase_anon') ||
    lowerKey === 'vite_supabase_anon_key'
  );
}

function isSecretSupabaseKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('sb_secret_')) return true;
  if (key.split('.').length === 3) {
    try {
      const payloadB64 = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      if (typeof atob === 'function') {
        const payload = JSON.parse(atob(payloadB64));
        if (payload?.role === 'service_role') return true;
      }
    } catch {
      // Ignore malformed JWT payloads
    }
  }
  return false;
}

export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    envUrl &&
      envAnonKey &&
      !isPlaceholderConfig(envUrl, envAnonKey) &&
      isValidHttpUrl(envUrl) &&
      !isSecretSupabaseKey(envAnonKey)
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
  if (isPlaceholderConfig(envUrl, envAnonKey)) {
    return 'Supabase environment variables still contain placeholder values.';
  }
  if (!isValidHttpUrl(envUrl)) {
    return 'Invalid VITE_SUPABASE_URL: must be a valid https:// Supabase project URL.';
  }
  if (isSecretSupabaseKey(envAnonKey)) {
    return 'Invalid VITE_SUPABASE_ANON_KEY: secret/service_role keys must never be used in frontend VITE_* variables.';
  }
  return clientInitError;
};

function isAdminRecoveryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = window.location.pathname || '';
  const search = window.location.search || '';
  const hash = window.location.hash || '';
  return (
    pathname === '/reset-password' ||
    pathname.startsWith('/reset-password/') ||
    search.includes('reset_token=') ||
    search.includes('type=recovery') ||
    hash.includes('type=recovery')
  );
}

function createCustomerClient(url: string, key: string): SupabaseClient | null {
  try {
    return createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !isAdminRecoveryUrl(),
        storageKey: 'sai_mess_customer_auth',
      },
    });
  } catch (err: any) {
    clientInitError = err?.message || 'Failed to initialize customer Supabase client.';
    console.warn('[Supabase] Customer client skipped:', clientInitError);
    return null;
  }
}

function createOwnerClient(url: string, key: string): SupabaseClient | null {
  try {
    return createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: isAdminRecoveryUrl(),
        storageKey: 'sai_mess_owner_auth',
      },
    });
  } catch (err: any) {
    clientInitError = err?.message || 'Failed to initialize owner Supabase client.';
    console.warn('[Supabase] Owner client skipped:', clientInitError);
    return null;
  }
}

if (isSupabaseConfigured()) {
  cachedCustomerClient = createCustomerClient(envUrl, envAnonKey);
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
