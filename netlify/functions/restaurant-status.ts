import { createClient } from '@supabase/supabase-js';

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

export const handler = async (event: any) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!supabaseUrl || (!serviceRoleKey && !supabaseAnonKey)) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Supabase environment variables are not configured on Netlify.' }),
    };
  }

  const readClient = createClient(supabaseUrl, serviceRoleKey || supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (event.httpMethod === 'GET') {
    const todayIst = getTodayIstDate();
    const { data, error } = await readClient
      .from('restaurants')
      .select('id, is_closed_today, closed_date, closed_at, updated_at')
      .limit(1)
      .maybeSingle();

    if (error) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: error.message }) };
    }

    const isClosed = Boolean(data?.is_closed_today);
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        is_closed_today: isClosed,
        today_ist: todayIst,
        closed_date: isClosed ? data?.closed_date || todayIst : null,
        closed_at: isClosed ? data?.closed_at : null,
        status_updated_at: data?.updated_at || null,
      }),
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const authHeader = event.headers?.authorization || event.headers?.Authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!bearerToken) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Owner authentication token required.' }),
    };
  }

  // Verify the caller's Supabase Auth JWT
  const userResp = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      apikey: supabaseAnonKey || serviceRoleKey,
    },
  });

  if (!userResp.ok) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Invalid or expired owner session.' }),
    };
  }

  const authUser: any = await userResp.json().catch(() => null);
  const callerEmail = String(authUser?.email || '').trim().toLowerCase();
  if (!authUser?.id || !callerEmail) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Could not verify owner email from session.' }),
    };
  }

  // Verify owner authorization against admin_config or configured owner email
  let isAuthorizedOwner = false;
  const configuredOwnerEmail = String(process.env.OWNER_ADMIN_EMAIL || '')
    .trim()
    .toLowerCase();
  if (configuredOwnerEmail && callerEmail === configuredOwnerEmail) {
    isAuthorizedOwner = true;
  }

  if (!isAuthorizedOwner) {
    const { data: adminCfg, error: cfgErr } = await readClient
      .from('admin_config')
      .select('admin_email, auth_user_id')
      .limit(1)
      .maybeSingle();

    if (!cfgErr && adminCfg) {
      isAuthorizedOwner =
        adminCfg.auth_user_id === authUser.id ||
        String(adminCfg.admin_email || '').trim().toLowerCase() === callerEmail;
    } else {
      const provider = String(authUser?.app_metadata?.provider || '').toLowerCase();
      const meta = authUser?.user_metadata || {};
      const hasCustomerMeta = Boolean(meta.date_of_birth || meta.phone || meta.whatsapp_number);
      const { data: custMatch } = await readClient
        .from('customers')
        .select('id, auth_user_id')
        .ilike('email', callerEmail)
        .maybeSingle();
      const isGenuineCustomer = Boolean(
        custMatch &&
          (provider !== 'email' || hasCustomerMeta || custMatch.auth_user_id === authUser.id)
      );
      if (!isGenuineCustomer) {
        isAuthorizedOwner = true;
      }
    }
  }

  if (!isAuthorizedOwner) {
    return {
      statusCode: 403,
      headers,
      body: JSON.stringify({ error: 'Forbidden: Owner privileges required.' }),
    };
  }

  let body: any = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    body = {};
  }

  const shouldClose = Boolean(body.is_closed_today);
  const todayIst = getTodayIstDate();
  const nowIso = new Date().toISOString();

  const writeClient = serviceRoleKey
    ? readClient
    : createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });

  if (!serviceRoleKey) {
    try {
      const { data: rpcData, error: rpcErr } = await writeClient.rpc(
        'set_restaurant_closed_today',
        { p_is_closed: shouldClose }
      );
      if (!rpcErr && rpcData) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            status: {
              is_closed_today: shouldClose,
              today_ist: todayIst,
              closed_date: shouldClose ? todayIst : null,
              closed_at: shouldClose ? nowIso : null,
              status_updated_at: nowIso,
            },
          }),
        };
      }
    } catch {
      // Fall through to direct table update
    }
  }

  const { data: existing } = await writeClient
    .from('restaurants')
    .select('id')
    .limit(1)
    .maybeSingle();

  const payload = {
    is_closed_today: shouldClose,
    closed_date: shouldClose ? todayIst : null,
    closed_at: shouldClose ? nowIso : null,
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { data: updated, error: updErr } = await writeClient
      .from('restaurants')
      .update(payload)
      .eq('id', existing.id)
      .select('id, is_closed_today')
      .maybeSingle();

    if (updErr || !updated) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          error: updErr?.message || 'Supabase permission required to update restaurants table.',
        }),
      };
    }
  } else {
    const { data: inserted, error: insErr } = await writeClient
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
      .select('id, is_closed_today')
      .maybeSingle();

    if (insErr || !inserted) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          error: insErr?.message || 'Could not save restaurant closure status.',
        }),
      };
    }
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true,
      status: {
        is_closed_today: shouldClose,
        today_ist: todayIst,
        closed_date: shouldClose ? todayIst : null,
        closed_at: shouldClose ? nowIso : null,
        status_updated_at: nowIso,
      },
    }),
  };
};
