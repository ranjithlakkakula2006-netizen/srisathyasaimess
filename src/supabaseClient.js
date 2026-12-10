import { getSyncCustomerSupabaseClient } from './lib/supabaseClient';

// Re-export the single unified persisting Supabase client instance
// (configured strictly from import.meta.env.VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY)
export const supabase = getSyncCustomerSupabaseClient();
