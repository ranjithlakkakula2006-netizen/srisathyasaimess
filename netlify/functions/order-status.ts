import { createClient } from '@supabase/supabase-js';

const VALID_ORDER_STATUSES = [
  'new',
  'confirmed',
  'preparing',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

const VALID_PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];

export const handler = async (event: any) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, PATCH, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (event.httpMethod !== 'POST' && event.httpMethod !== 'PATCH') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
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

  const authHeader = event.headers?.authorization || event.headers?.Authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!bearerToken) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Owner authentication token required.' }),
    };
  }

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

  const readClient = createClient(supabaseUrl, serviceRoleKey || supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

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
    } else if (authUser?.user_metadata?.role === 'owner') {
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

  const orderId = String(body.order_id || body.id || '').trim();
  const orderStatus = body.order_status ? String(body.order_status).trim() : undefined;
  const paymentStatus = body.payment_status ? String(body.payment_status).trim() : undefined;

  if (!orderId) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Order ID is required.' }) };
  }
  if (orderStatus && !VALID_ORDER_STATUSES.includes(orderStatus)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid order status.' }) };
  }
  if (paymentStatus && !VALID_PAYMENT_STATUSES.includes(paymentStatus)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid payment status.' }) };
  }
  if (!orderStatus && !paymentStatus) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Order status or payment status is required.' }),
    };
  }

  const writeClient = serviceRoleKey
    ? readClient
    : createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const nowIso = new Date().toISOString();
  const payload: Record<string, any> = { updated_at: nowIso };
  if (orderStatus) payload.order_status = orderStatus;
  if (paymentStatus) {
    payload.payment_status = paymentStatus;
    if (paymentStatus === 'paid') payload.payment_verified_at = nowIso;
  }

  let { data, error } = await writeClient
    .from('orders')
    .update(payload)
    .eq('id', orderId)
    .select('id, order_number, order_status, payment_status, updated_at')
    .maybeSingle();

  if (error && /updated_at|payment_verified_at/i.test(String(error.message || ''))) {
    const minimalPayload: Record<string, any> = {};
    if (orderStatus) minimalPayload.order_status = orderStatus;
    if (paymentStatus) minimalPayload.payment_status = paymentStatus;
    const retry = await writeClient
      .from('orders')
      .update(minimalPayload)
      .eq('id', orderId)
      .select('id, order_number, order_status, payment_status')
      .maybeSingle();
    data = retry.data as any;
    error = retry.error;
  }

  if (error || !data) {
    return {
      statusCode: 403,
      headers,
      body: JSON.stringify({
        error:
          error?.message ||
          'Supabase permission required. Please run supabase/migrations/20261211_complete_customers_and_orders_fix.sql in Supabase SQL Editor.',
      }),
    };
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true,
      order: data,
    }),
  };
};
