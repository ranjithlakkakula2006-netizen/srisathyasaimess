import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { RestaurantClosureStatus } from '../types/restaurant';
import { getSyncCustomerSupabaseClient, getOwnerSupabaseClient } from '../lib/supabaseClient';

interface RestaurantStatusContextType {
  isClosedToday: boolean;
  statusData: RestaurantClosureStatus | null;
  isLoading: boolean;
  refreshStatus: () => Promise<void>;
  closeRestaurantToday: () => Promise<{ success: boolean; error?: string }>;
  reopenRestaurantToday: () => Promise<{ success: boolean; error?: string }>;
}

function getTodayIstDate(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date());
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  return `${year}-${month}-${day}`;
}

const RestaurantStatusContext = createContext<RestaurantStatusContextType | undefined>(undefined);

export const RestaurantStatusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [statusData, setStatusData] = useState<RestaurantClosureStatus | null>({
    is_closed_today: false,
    closed_date: null,
    today_ist: getTodayIstDate(),
    closed_at: null,
    updated_at: null,
  });
  const [isLoading, setIsLoading] = useState(true);

  const fetchStatus = useCallback(async () => {
    const todayIst = getTodayIstDate();
    try {
      const supabase = getSyncCustomerSupabaseClient();
      if (!supabase) {
        setStatusData({
          is_closed_today: false,
          closed_date: null,
          today_ist: todayIst,
          closed_at: null,
          updated_at: null,
        });
        return;
      }

      const { data, error } = await supabase
        .from('restaurants')
        .select('id, is_closed_today, closed_date, closed_at, updated_at')
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        const closedForToday = Boolean(data.is_closed_today) && data.closed_date === todayIst;
        setStatusData({
          is_closed_today: closedForToday,
          closed_date: closedForToday ? data.closed_date : null,
          today_ist: todayIst,
          closed_at: closedForToday ? data.closed_at : null,
          updated_at: data.updated_at || null,
        });
      }
    } catch (err) {
      console.warn('Failed to fetch restaurant status from Supabase:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();

    const interval = setInterval(fetchStatus, 15000);

    const supabase = getSyncCustomerSupabaseClient();
    let channel: any = null;
    if (supabase) {
      try {
        channel = supabase
          .channel('realtime:restaurant_status')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'restaurants' },
            () => {
              fetchStatus();
            }
          )
          .subscribe();
      } catch {
        // Non-fatal
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (supabase && channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [fetchStatus]);

  const closeRestaurantToday = async (): Promise<{ success: boolean; error?: string }> => {
    const todayIst = getTodayIstDate();
    const now = new Date().toISOString();
    try {
      const client = (await getOwnerSupabaseClient()) || getSyncCustomerSupabaseClient();
      if (!client) {
        return { success: false, error: 'Supabase is not configured.' };
      }

      const { data: existing } = await client
        .from('restaurants')
        .select('id')
        .limit(1)
        .maybeSingle();

      const targetId = existing?.id || 'sri-sathya-sai-mess';
      const { error } = await client
        .from('restaurants')
        .update({
          is_closed_today: true,
          closed_date: todayIst,
          closed_at: now,
          updated_at: now,
        })
        .eq('id', targetId);

      if (error) {
        return { success: false, error: error.message || 'Failed to update restaurant status.' };
      }

      setStatusData({
        is_closed_today: true,
        closed_date: todayIst,
        today_ist: todayIst,
        closed_at: now,
        updated_at: now,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error closing restaurant' };
    }
  };

  const reopenRestaurantToday = async (): Promise<{ success: boolean; error?: string }> => {
    const todayIst = getTodayIstDate();
    const now = new Date().toISOString();
    try {
      const client = (await getOwnerSupabaseClient()) || getSyncCustomerSupabaseClient();
      if (!client) {
        return { success: false, error: 'Supabase is not configured.' };
      }

      const { data: existing } = await client
        .from('restaurants')
        .select('id')
        .limit(1)
        .maybeSingle();

      const targetId = existing?.id || 'sri-sathya-sai-mess';
      const { error } = await client
        .from('restaurants')
        .update({
          is_closed_today: false,
          closed_date: null,
          closed_at: null,
          updated_at: now,
        })
        .eq('id', targetId);

      if (error) {
        return { success: false, error: error.message || 'Failed to reopen restaurant.' };
      }

      setStatusData({
        is_closed_today: false,
        closed_date: null,
        today_ist: todayIst,
        closed_at: null,
        updated_at: now,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error reopening restaurant' };
    }
  };

  const isClosedToday = Boolean(statusData?.is_closed_today);

  return (
    <RestaurantStatusContext.Provider
      value={{
        isClosedToday,
        statusData,
        isLoading,
        refreshStatus: fetchStatus,
        closeRestaurantToday,
        reopenRestaurantToday,
      }}
    >
      {children}
    </RestaurantStatusContext.Provider>
  );
};

export const useRestaurantStatus = (): RestaurantStatusContextType => {
  const context = useContext(RestaurantStatusContext);
  if (!context) {
    throw new Error('useRestaurantStatus must be used within a RestaurantStatusProvider');
  }
  return context;
};
