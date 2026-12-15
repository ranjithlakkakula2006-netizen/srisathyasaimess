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

  const inFlightStatusPromiseRef = React.useRef<Promise<void> | null>(null);
  const netlifyStatusSupportedRef = React.useRef<boolean | null>(null);
  const lastFetchedAtRef = React.useRef<number>(0);

  const fetchStatus = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastFetchedAtRef.current < 4000) {
      return;
    }
    if (inFlightStatusPromiseRef.current) {
      return inFlightStatusPromiseRef.current;
    }

    const run = (async () => {
      lastFetchedAtRef.current = Date.now();
      const todayIst = getTodayIstDate();
      try {
        let supaState: RestaurantClosureStatus | null = null;
        let apiState: RestaurantClosureStatus | null = null;

        const supabase = getSyncCustomerSupabaseClient();
        if (supabase) {
          const { data, error } = await supabase
            .from('restaurants')
            .select('id, is_closed_today, closed_date, closed_at, updated_at')
            .limit(1)
            .maybeSingle();

          if (!error && data) {
            const isClosed = Boolean(data.is_closed_today);
            supaState = {
              is_closed_today: isClosed,
              closed_date: isClosed ? data.closed_date || todayIst : null,
              today_ist: todayIst,
              closed_at: isClosed ? data.closed_at : null,
              updated_at: data.updated_at || null,
            };
          }
        }

        const tryEndpoints =
          netlifyStatusSupportedRef.current === false
            ? ['/api/restaurant/status']
            : ['/api/restaurant/status', '/.netlify/functions/restaurant-status'];

        for (const endpoint of tryEndpoints) {
          try {
            const apiRes = await fetch(endpoint);
            const contentType = apiRes.headers.get('content-type') || '';
            if (apiRes.ok && contentType.includes('application/json')) {
              const apiData = await apiRes.json();
              if (endpoint.includes('/.netlify/functions/')) {
                netlifyStatusSupportedRef.current = true;
              }
              const isClosed = Boolean(apiData?.is_closed_today);
              apiState = {
                is_closed_today: isClosed,
                closed_date: isClosed ? apiData.closed_date || todayIst : null,
                today_ist: apiData.today_ist || todayIst,
                closed_at: isClosed ? apiData.closed_at : null,
                updated_at: apiData.status_updated_at || null,
              };
              break;
            } else if (endpoint.includes('/.netlify/functions/')) {
              netlifyStatusSupportedRef.current = false;
            }
          } catch {
            if (endpoint.includes('/.netlify/functions/')) {
              netlifyStatusSupportedRef.current = false;
            }
          }
        }

        if (supaState && apiState) {
          const supaTs = supaState.updated_at ? Date.parse(supaState.updated_at) : 0;
          const apiTs = apiState.updated_at ? Date.parse(apiState.updated_at) : 0;
          setStatusData(apiTs > supaTs ? apiState : supaState);
        } else if (supaState) {
          setStatusData(supaState);
        } else if (apiState) {
          setStatusData(apiState);
        }
      } catch (err) {
        console.warn('Failed to fetch restaurant status:', err);
      } finally {
        setIsLoading(false);
        inFlightStatusPromiseRef.current = null;
      }
    })();

    inFlightStatusPromiseRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    fetchStatus(true);

    const jitteredIntervalMs = 60000 + Math.floor(Math.random() * 15000);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchStatus(false);
    }, jitteredIntervalMs);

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
              fetchStatus(true);
            }
          )
          .subscribe();
      } catch {
        // Non-fatal
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchStatus(false);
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

  const updateRestaurantClosure = async (
    shouldClose: boolean
  ): Promise<{ success: boolean; error?: string }> => {
    const todayIst = getTodayIstDate();
    const now = new Date().toISOString();

    const ownerClient = await getOwnerSupabaseClient();
    let freshOwnerToken =
      typeof window !== 'undefined' ? localStorage.getItem('sai_mess_admin_token') : null;
    if (ownerClient) {
      try {
        const { data: sessionData } = await ownerClient.auth.getSession();
        if (sessionData?.session?.access_token) {
          freshOwnerToken = sessionData.session.access_token;
        }
      } catch {
        // ignore
      }
    }

    let supabasePersisted = false;
    let backendPersisted = false;
    let lastError = '';

    // 1. Try SECURITY DEFINER RPC first (works even if admin_config hasn't been claimed yet)
    if (ownerClient) {
      try {
        const { data: rpcData, error: rpcErr } = await ownerClient.rpc('set_restaurant_closed_today', {
          p_is_closed: shouldClose,
        });
        if (!rpcErr && rpcData) {
          supabasePersisted = true;
        }
      } catch {
        // Fall through to direct table update if RPC isn't deployed yet
      }
    }

    // 2. Direct Supabase `restaurants` table update (verifying a row actually updated)
    if (!supabasePersisted) {
      try {
        const customerClient = getSyncCustomerSupabaseClient();
        const clients = [ownerClient, customerClient].filter(
          (c, idx, arr): c is NonNullable<typeof c> => Boolean(c) && arr.indexOf(c) === idx
        );

        for (const client of clients) {
          const { data: existing, error: selErr } = await client
            .from('restaurants')
            .select('id')
            .limit(1)
            .maybeSingle();

          if (selErr) {
            lastError = selErr.message;
            continue;
          }

          const payload = {
            is_closed_today: shouldClose,
            closed_date: shouldClose ? todayIst : null,
            closed_at: shouldClose ? now : null,
            updated_at: now,
          };

          if (existing?.id) {
            const { data: updatedRows, error: updErr } = await client
              .from('restaurants')
              .update(payload)
              .eq('id', existing.id)
              .select('id, is_closed_today');

            if (!updErr && Array.isArray(updatedRows) && updatedRows.length > 0) {
              supabasePersisted = true;
              break;
            }
            if (updErr) lastError = updErr.message;
          } else {
            const { data: insertedRows, error: insErr } = await client
              .from('restaurants')
              .upsert({
                id: 'sri-sathya-sai-mess',
                name: 'Sri Sathya Sai Mess (Veg & Non-Veg)',
                latitude: 17.6529488,
                longitude: 79.07283199999999,
                rate_per_km: 7,
                is_active: true,
                ...payload,
              })
              .select('id, is_closed_today');

            if (!insErr && Array.isArray(insertedRows) && insertedRows.length > 0) {
              supabasePersisted = true;
              break;
            }
            if (insErr) lastError = insErr.message;
          }
        }
      } catch (err: any) {
        lastError = err?.message || 'Error updating Supabase restaurant status';
      }
    }

    // 3. Sync via Express backend OR Netlify Function (now accepts Owner Supabase JWT)
    const serverCalls: Array<{ url: string; body?: string }> = [
      {
        url: shouldClose
          ? '/api/admin/restaurant/close-today'
          : '/api/admin/restaurant/reopen-today',
      },
      {
        url: '/.netlify/functions/restaurant-status',
        body: JSON.stringify({ is_closed_today: shouldClose }),
      },
    ];

    for (const call of serverCalls) {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (freshOwnerToken) {
          headers['Authorization'] = `Bearer ${freshOwnerToken}`;
        }
        const apiRes = await fetch(call.url, {
          method: 'POST',
          headers,
          body: call.body,
        });
        const contentType = apiRes.headers.get('content-type') || '';
        if (apiRes.ok && contentType.includes('application/json')) {
          backendPersisted = true;
        }
      } catch {
        // Ignore unavailable endpoint in this environment
      }
    }

    if (!supabasePersisted && !backendPersisted) {
      return {
        success: false,
        error:
          lastError ||
          'Could not save restaurant status. Please run supabase/migrations/20261211_complete_customers_and_orders_fix.sql in Supabase SQL Editor and re-login as Owner.',
      };
    }

    setStatusData({
      is_closed_today: shouldClose,
      closed_date: shouldClose ? todayIst : null,
      today_ist: todayIst,
      closed_at: shouldClose ? now : null,
      updated_at: now,
    });
    return { success: true };
  };

  const closeRestaurantToday = async (): Promise<{ success: boolean; error?: string }> => {
    return updateRestaurantClosure(true);
  };

  const reopenRestaurantToday = async (): Promise<{ success: boolean; error?: string }> => {
    return updateRestaurantClosure(false);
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
