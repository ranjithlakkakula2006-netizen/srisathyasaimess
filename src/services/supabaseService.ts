import { supabase } from '../supabaseClient';
import { getCustomerSupabaseClient, getOwnerSupabaseClient } from '../lib/supabaseClient';
import { INITIAL_FOOD_ITEMS } from '../data/initialData';
import { FoodCategory, FoodItem, Order, OrderItem, OrderReview, OrderStatus } from '../types/restaurant';
import { resolveFoodImageUrl } from '../utils/imageUrl';

// =============================================================================
// SRI SATHYA SAI MESS - SUPABASE DATABASE SERVICE
// Direct client-side Supabase CRUD operations (no Express/Node backend needed)
// =============================================================================

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateUniqueOrderNumber(): string {
  const tsPart = String(Date.now()).slice(-4);
  let randNum = Math.floor(100 + Math.random() * 900);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    randNum = 100 + (buf[0] % 900);
  }
  return `SSM-${tsPart}${randNum}`;
}

let cachedFoodItemsResult: { data: FoodItem[]; expiresAt: number } | null = null;
let inFlightFoodItemsPromise: Promise<FoodItem[]> | null = null;
let cachedCategoriesResult: { data: FoodCategory[]; expiresAt: number } | null = null;
let inFlightCategoriesPromise: Promise<FoodCategory[]> | null = null;
const cachedReviewsByScope = new Map<string, { data: OrderReview[]; expiresAt: number }>();
const inFlightReviewsByScope = new Map<string, Promise<OrderReview[]>>();

export function invalidateClientMenuCache(): void {
  cachedFoodItemsResult = null;
  cachedCategoriesResult = null;
}

export function invalidateClientReviewsCache(): void {
  cachedReviewsByScope.clear();
}

const FOOD_ITEM_NAME_MAP = new Map<string, string>(
  INITIAL_FOOD_ITEMS.map((item) => [item.id, item.name])
);

export function normalizeOrderItems(items: any[] | undefined | null): OrderItem[] {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const foodId = String(item?.food_item_id || '');
    const resolvedName =
      (item?.item_name && String(item.item_name).trim()) ||
      FOOD_ITEM_NAME_MAP.get(foodId) ||
      (item?.category_name && String(item.category_name).trim()) ||
      'Mess Special Item';
    return {
      ...item,
      food_item_id: foodId,
      item_name: resolvedName,
      category_name: item?.category_name || 'Main Menu',
      quantity: Number(item?.quantity || 1),
      unit_price: Number(item?.unit_price || 0),
      total_price: Number(item?.total_price ?? Number(item?.unit_price || 0) * Number(item?.quantity || 1)),
    };
  });
}

export function normalizeOrderRecord(order: any): Order {
  return {
    ...order,
    subtotal: Number(order?.subtotal || 0),
    delivery_fee: Number(order?.delivery_fee || 0),
    final_total: Number(order?.final_total || 0),
    items: normalizeOrderItems(order?.items),
  } as Order;
}

function extractMissingColumn(error: { code?: string; message?: string; details?: string } | null): string | null {
  if (!error) return null;
  const msg = `${error.message || ''} ${error.details || ''}`;
  const isMissingCol =
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    /could not find the '([^']+)' column/i.test(msg) ||
    /column "([^"]+)"/i.test(msg);
  if (!isMissingCol) return null;

  const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1];

  const pgMatch = msg.match(/column "([^"]+)"/i);
  if (pgMatch?.[1]) return pgMatch[1];

  return '__UNKNOWN__';
}

export async function getCurrentUserId(): Promise<string | null> {
  try {
    const custClient = await getCustomerSupabaseClient();
    if (custClient) {
      const {
        data: { session },
      } = await custClient.auth.getSession();
      if (session?.user?.id) return session.user.id;
    }
    const ownerClient = await getOwnerSupabaseClient();
    if (ownerClient) {
      const {
        data: { session },
      } = await ownerClient.auth.getSession();
      if (session?.user?.id) return session.user.id;
    }
    return null;
  } catch {
    return null;
  }
}

async function getWriteSupabaseClient() {
  const owner = await getOwnerSupabaseClient();
  if (owner) {
    const {
      data: { session },
    } = await owner.auth.getSession();
    if (session) return owner;
  }
  const cust = await getCustomerSupabaseClient();
  return cust || owner || supabase;
}

// -----------------------------------------------------------------------------
// 1. FOOD MENU ITEMS (CRUD)
// -----------------------------------------------------------------------------

export async function loadFoodItems(options?: { forceRefresh?: boolean }): Promise<FoodItem[]> {
  if (!supabase) return [];

  if (!options?.forceRefresh && cachedFoodItemsResult && cachedFoodItemsResult.expiresAt > Date.now()) {
    return cachedFoodItemsResult.data;
  }
  if (inFlightFoodItemsPromise) {
    return inFlightFoodItemsPromise;
  }

  inFlightFoodItemsPromise = (async () => {
    const itemMap = new Map<string, FoodItem>();
    try {
      const { data: foodData, error: foodErr } = await supabase
        .from('food_items')
        .select('*')
        .order('display_order', { ascending: true });

      if (!foodErr && Array.isArray(foodData)) {
        for (const row of foodData as FoodItem[]) {
          itemMap.set(row.id, {
            ...row,
            image_url: resolveFoodImageUrl(row.image_url, row.name, row.category_name),
            price: Number(row.price),
            is_available: row.is_available !== false,
            is_veg: Boolean(row.is_veg),
          });
        }
      }
    } catch (err) {
      console.warn('[Supabase] Could not load food_items:', err);
    }

    try {
      const { data: menuData, error: menuErr } = await supabase
        .from('menu_items')
        .select('*')
        .order('created_at', { ascending: true });

      if (!menuErr && Array.isArray(menuData)) {
        for (const row of menuData as any[]) {
          const existing = itemMap.get(row.id);
          if (existing) {
            const miUpdated = Date.parse(row.updated_at || '') || 0;
            const fiUpdated = Date.parse(existing.updated_at || '') || 0;
            if (miUpdated > fiUpdated) {
              itemMap.set(row.id, {
                ...existing,
                name: row.name || existing.name,
                description: row.description ?? existing.description,
                price: parseFloat(row.price) || existing.price,
                image_url: resolveFoodImageUrl(
                  row.image_url || existing.image_url,
                  row.name || existing.name,
                  row.category || existing.category_name
                ),
                category_name: row.category || existing.category_name,
                is_available:
                  row.available !== undefined ? Boolean(row.available) : existing.is_available,
                updated_at: row.updated_at,
              });
            }
          } else {
            itemMap.set(row.id, {
              id: row.id,
              name: row.name,
              description: row.description || '',
              price: parseFloat(row.price),
              image_url: resolveFoodImageUrl(row.image_url, row.name, row.category),
              category_name: row.category || 'Curry',
              category_id: row.category || 'Curry',
              is_available: row.available !== undefined ? Boolean(row.available) : true,
              is_veg: Boolean(row.is_veg),
              display_order: itemMap.size + 1,
              created_at: row.created_at,
              updated_at: row.updated_at,
            });
          }
        }
      }
    } catch {
      // Ignore secondary table read failure
    }

    const result = Array.from(itemMap.values());
    if (result.length > 0) {
      cachedFoodItemsResult = { data: result, expiresAt: Date.now() + 5000 };
    }
    return result;
  })().finally(() => {
    inFlightFoodItemsPromise = null;
  });

  return inFlightFoodItemsPromise;
}

export async function createFoodItem(
  item: Partial<FoodItem> & {
    name: string;
    price: number;
    category_id: string;
    category_name: string;
  },
  _adminToken?: string
): Promise<FoodItem> {
  const client = await getWriteSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }

  const itemId =
    item.id ||
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `item-${Date.now()}`);
  const now = new Date().toISOString();

  const foodRow = {
    id: itemId,
    category_id: item.category_id,
    category_name: item.category_name,
    name: item.name,
    description: item.description || '',
    price: Number(item.price),
    image_url: resolveFoodImageUrl(item.image_url, item.name, item.category_name),
    is_available: item.is_available !== undefined ? Boolean(item.is_available) : true,
    is_veg: Boolean(item.is_veg),
    display_order: Number(item.display_order) || 0,
    created_at: now,
    updated_at: now,
  };

  const [{ data: foodData, error: foodErr }, { error: menuErr }] = await Promise.all([
    client.from('food_items').upsert([foodRow], { onConflict: 'id' }).select().single(),
    client.from('menu_items').upsert(
      [
        {
          id: itemId,
          name: item.name,
          description: item.description || '',
          price: Number(item.price),
          image_url: foodRow.image_url,
          category: item.category_name,
          available: foodRow.is_available,
          created_at: now,
          updated_at: now,
        },
      ],
      { onConflict: 'id' }
    ),
  ]);

  if (foodErr && menuErr) {
    throw new Error(foodErr.message || menuErr.message || 'Failed to save food item.');
  }

  const savedItem = (foodData as FoodItem) || (foodRow as FoodItem);
  invalidateClientMenuCache();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_menu_updated', {
        detail: { action: 'created', item: savedItem },
      })
    );
  }

  return savedItem;
}

function extractFoodImagesStoragePath(url?: string | null): string | null {
  if (!url) return null;
  const match = String(url).match(/\/storage\/v1\/object\/public\/food-images\/([^?#]+)/i);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export async function updateFoodItem(
  id: string,
  updates: Partial<FoodItem>,
  _adminToken?: string
): Promise<FoodItem> {
  const client = await getWriteSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }

  let previousImageUrl: string | null = null;
  let existingName = updates.name;
  let existingCategory = updates.category_name;
  if (updates.image_url !== undefined) {
    try {
      const { data: existingRow } = await client
        .from('food_items')
        .select('name, category_name, image_url')
        .eq('id', id)
        .maybeSingle();
      if (existingRow) {
        previousImageUrl = existingRow.image_url || null;
        existingName = existingName ?? existingRow.name;
        existingCategory = existingCategory ?? existingRow.category_name;
      }
    } catch {}
  }

  const normalizedImageUrl =
    updates.image_url !== undefined
      ? resolveFoodImageUrl(updates.image_url, existingName, existingCategory)
      : undefined;

  const now = new Date().toISOString();
  const foodUpdates: Record<string, any> = { updated_at: now };
  if (updates.name !== undefined) foodUpdates.name = updates.name;
  if (updates.description !== undefined) foodUpdates.description = updates.description;
  if (updates.price !== undefined) foodUpdates.price = updates.price;
  if (normalizedImageUrl !== undefined) foodUpdates.image_url = normalizedImageUrl;
  if (updates.category_id !== undefined) foodUpdates.category_id = updates.category_id;
  if (updates.category_name !== undefined) foodUpdates.category_name = updates.category_name;
  if (updates.is_available !== undefined) foodUpdates.is_available = updates.is_available;
  if (updates.is_veg !== undefined) foodUpdates.is_veg = updates.is_veg;
  if (updates.display_order !== undefined) foodUpdates.display_order = updates.display_order;

  const menuUpdates: Record<string, any> = { updated_at: now };
  if (updates.name !== undefined) menuUpdates.name = updates.name;
  if (updates.description !== undefined) menuUpdates.description = updates.description;
  if (updates.price !== undefined) menuUpdates.price = updates.price;
  if (normalizedImageUrl !== undefined) menuUpdates.image_url = normalizedImageUrl;
  if (updates.category_name !== undefined) menuUpdates.category = updates.category_name;
  if (updates.is_available !== undefined) menuUpdates.available = updates.is_available;

  const [{ data: foodData, error: foodErr }] = await Promise.all([
    client.from('food_items').update(foodUpdates).eq('id', id).select().maybeSingle(),
    client.from('menu_items').update(menuUpdates).eq('id', id),
  ]);

  if (foodErr || !foodData) {
    throw new Error(foodErr?.message || 'Failed to update food item in Supabase.');
  }

  if (previousImageUrl && normalizedImageUrl && previousImageUrl !== normalizedImageUrl) {
    const oldPath = extractFoodImagesStoragePath(previousImageUrl);
    const newPath = extractFoodImagesStoragePath(normalizedImageUrl);
    if (oldPath && oldPath !== newPath) {
      client.storage.from('food-images').remove([oldPath]).catch(() => {});
    }
  }

  const updatedItem = foodData as FoodItem;
  invalidateClientMenuCache();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_menu_updated', {
        detail: { action: 'updated', id, item: updatedItem, updates: foodUpdates },
      })
    );
  }

  return updatedItem;
}

export async function deleteFoodItem(id: string, _adminToken?: string): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }

  let oldStoragePath: string | null = null;
  try {
    const { data: existingRow } = await client
      .from('food_items')
      .select('image_url')
      .eq('id', id)
      .maybeSingle();
    oldStoragePath = extractFoodImagesStoragePath(existingRow?.image_url);
  } catch {}

  const [{ error: foodErr }, { error: menuErr }] = await Promise.all([
    client.from('food_items').delete().eq('id', id),
    client.from('menu_items').delete().eq('id', id),
  ]);

  if (foodErr && menuErr) {
    throw new Error(foodErr.message || menuErr.message || 'Failed to delete food item.');
  }

  if (oldStoragePath) {
    client.storage.from('food-images').remove([oldStoragePath]).catch(() => {});
  }

  invalidateClientMenuCache();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_menu_updated', { detail: { action: 'deleted', id } })
    );
  }

  return true;
}

// -----------------------------------------------------------------------------
// 2. FOOD CATEGORIES (CRUD)
// -----------------------------------------------------------------------------

export async function loadFoodCategories(options?: { forceRefresh?: boolean }): Promise<FoodCategory[]> {
  if (!supabase) return [];

  if (!options?.forceRefresh && cachedCategoriesResult && cachedCategoriesResult.expiresAt > Date.now()) {
    return cachedCategoriesResult.data;
  }
  if (inFlightCategoriesPromise) {
    return inFlightCategoriesPromise;
  }

  inFlightCategoriesPromise = (async () => {
    try {
      const { data, error } = await supabase
        .from('food_categories')
        .select('*')
        .order('display_order', { ascending: true });

      if (!error && Array.isArray(data)) {
        const list = data as FoodCategory[];
        if (list.length > 0) {
          cachedCategoriesResult = { data: list, expiresAt: Date.now() + 5000 };
        }
        return list;
      }
    } catch (err) {
      console.warn('[Supabase] Could not load food categories:', err);
    }

    return [];
  })().finally(() => {
    inFlightCategoriesPromise = null;
  });

  return inFlightCategoriesPromise;
}

export async function createFoodCategory(
  category: Omit<FoodCategory, 'id'>
): Promise<FoodCategory> {
  const client = await getWriteSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured.');
  }

  const userId = await getCurrentUserId();
  const id = `cat-${Date.now()}`;
  const newCat = {
    id,
    ...category,
    user_id: userId,
    created_at: new Date().toISOString(),
  };

  const { data, error } = await client
    .from('food_categories')
    .insert([newCat])
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to create food category.');
  }

  invalidateClientMenuCache();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sai_mess_menu_updated', { detail: { action: 'category_created' } }));
  }

  return data as FoodCategory;
}

// -----------------------------------------------------------------------------
// 3. ORDERS & ORDER ITEMS (CRUD)
// -----------------------------------------------------------------------------

export interface ServerOrderStatusOverride {
  id: string;
  order_number?: string;
  order_status?: OrderStatus;
  payment_status?: 'pending' | 'paid' | 'failed' | 'refunded';
  payment_verified_at?: string;
  updated_at: string;
}

function normalizeOrderNumKey(num?: string | null): string {
  return String(num || '').trim().replace(/^#/, '').toUpperCase();
}

export async function fetchServerOrderStatusOverrides(
  orders?: Array<Pick<Order, 'id' | 'order_number'>>
): Promise<ServerOrderStatusOverride[]> {
  if (typeof window === 'undefined') return [];
  try {
    const params = new URLSearchParams();
    if (Array.isArray(orders) && orders.length > 0) {
      const ids = Array.from(new Set(orders.map((o) => String(o.id || '').trim()).filter(Boolean)));
      const nums = Array.from(
        new Set(orders.map((o) => normalizeOrderNumKey(o.order_number)).filter(Boolean))
      );
      if (ids.length > 0) params.set('ids', ids.slice(0, 100).join(','));
      if (nums.length > 0) params.set('orderNumbers', nums.slice(0, 100).join(','));
    }
    const qs = params.toString();
    const url = `/api/orders/live-status${qs ? `?${qs}` : ''}`;
    const resp = await fetch(url, { cache: 'no-store' });
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) return [];
    const json = await resp.json().catch(() => null);
    return Array.isArray(json?.overrides) ? (json.overrides as ServerOrderStatusOverride[]) : [];
  } catch {
    return [];
  }
}

export async function applyServerOrderStatusOverrides(orders: Order[]): Promise<Order[]> {
  if (!Array.isArray(orders) || orders.length === 0) return orders;
  const overrides = await fetchServerOrderStatusOverrides(orders);
  if (overrides.length === 0) return orders;

  const byId = new Map<string, ServerOrderStatusOverride>();
  const byNumber = new Map<string, ServerOrderStatusOverride>();
  for (const ov of overrides) {
    if (ov.id) byId.set(String(ov.id).trim(), ov);
    const numKey = normalizeOrderNumKey(ov.order_number);
    if (numKey) byNumber.set(numKey, ov);
  }

  return orders.map((order) => {
    const ov = byId.get(String(order.id || '').trim()) || byNumber.get(normalizeOrderNumKey(order.order_number));
    if (!ov) return order;
    const orderTs = Date.parse(order.updated_at || order.created_at || '') || 0;
    const ovTs = Date.parse(ov.updated_at || '') || 0;
    if (ovTs < orderTs) return order;
    return {
      ...order,
      order_status: ov.order_status || order.order_status,
      payment_status: ov.payment_status || order.payment_status,
      ...(ov.payment_verified_at ? { payment_verified_at: ov.payment_verified_at } : {}),
      updated_at: ov.updated_at || order.updated_at,
    };
  });
}

export async function applyServerOrderStatusOverride(order: Order | null): Promise<Order | null> {
  if (!order) return null;
  const [merged] = await applyServerOrderStatusOverrides([order]);
  return merged || order;
}

export async function loadOrders(): Promise<Order[]> {
  const client = await getWriteSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('orders')
      .select('*, items:order_items(*)')
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      const normalized = data.map(normalizeOrderRecord);
      return await applyServerOrderStatusOverrides(normalized);
    }
  } catch (err) {
    console.warn('[Supabase] Could not load orders:', err);
  }

  return [];
}

const OPTIONAL_ORDER_COLUMNS = [
  'user_id',
  'auth_user_id',
  'customer_id',
  'location_id',
  'gps_accuracy',
  'distance_km',
  'delivery_tier_label',
  'location_share_consent',
  'discount_amount',
  'coupon_code',
  'idempotency_key',
  'payment_verified_at',
];

const OPTIONAL_ORDER_ITEM_COLUMNS = ['user_id', 'item_name'];

export async function createOrder(
  orderPayload: Omit<Order, 'id' | 'items' | 'created_at' | 'updated_at'>,
  items: OrderItem[]
): Promise<Order> {
  const client = (await getCustomerSupabaseClient()) || supabase;
  if (!client) {
    throw new Error('Supabase is not configured. Please check your environment variables.');
  }

  const {
    data: { session },
  } = await client.auth.getSession();
  const authUserId = session?.user?.id || null;
  const orderId = generateUuid();
  const orderNumber =
    (orderPayload as any).order_number || generateUniqueOrderNumber();
  const now = new Date().toISOString();

  const distanceNote =
    orderPayload.distance_km !== undefined && orderPayload.distance_km !== null
      ? `Distance: ${orderPayload.distance_km} KM${
          orderPayload.delivery_tier_label ? ` (${orderPayload.delivery_tier_label})` : ''
        }`
      : '';
  const combinedNotes =
    [orderPayload.notes, distanceNote]
      .filter((part, idx, arr) => Boolean(part) && (idx === 0 || !String(arr[0] || '').includes(String(part))))
      .join(' | ') || null;

  const insertOrderRow: Record<string, any> = {
    id: orderId,
    user_id: authUserId,
    auth_user_id: authUserId,
    order_number: orderNumber,
    customer_id: orderPayload.customer_id || null,
    customer_name: orderPayload.customer_name,
    customer_phone: orderPayload.customer_phone,
    customer_email: orderPayload.customer_email || null,
    delivery_address: orderPayload.delivery_address,
    location_id: (orderPayload as any).location_id || null,
    customer_latitude: orderPayload.customer_latitude ?? null,
    customer_longitude: orderPayload.customer_longitude ?? null,
    gps_accuracy: orderPayload.gps_accuracy ?? null,
    google_maps_url:
      orderPayload.google_maps_url ||
      (orderPayload.customer_latitude && orderPayload.customer_longitude
        ? `https://www.google.com/maps?q=${orderPayload.customer_latitude},${orderPayload.customer_longitude}`
        : null),
    distance_km: orderPayload.distance_km ?? null,
    delivery_tier_label: orderPayload.delivery_tier_label || null,
    location_share_consent: orderPayload.location_share_consent !== false,
    subtotal: Number(orderPayload.subtotal),
    delivery_fee: Number(orderPayload.delivery_fee || 0),
    discount_amount: Number((orderPayload as any).discount_amount || 0),
    coupon_code: (orderPayload as any).coupon_code || null,
    idempotency_key: (orderPayload as any).idempotency_key || null,
    final_total: Number(orderPayload.final_total),
    payment_method: orderPayload.payment_method,
    payment_status: orderPayload.payment_status,
    order_status: orderPayload.order_status || 'new',
    notes: combinedNotes,
    created_at: now,
    updated_at: now,
  };

  let payloadToInsert: Record<string, any> = { ...insertOrderRow };
  let orderErr: any = null;
  let insertedOrderRow: Record<string, any> | null = null;
  let transientRetries = 0;

  for (let attempt = 0; attempt < 15; attempt++) {
    const res = authUserId
      ? await client.from('orders').insert([payloadToInsert]).select('*').maybeSingle()
      : await client.from('orders').insert([payloadToInsert]);
    orderErr = res.error;
    if (!orderErr) {
      insertedOrderRow = (res.data as Record<string, any> | null) || null;
      break;
    }

    if (authUserId && (orderErr.code === '42501' || /row-level security/i.test(String(orderErr.message || '')))) {
      const plainRes = await client.from('orders').insert([payloadToInsert]);
      orderErr = plainRes.error;
      if (!orderErr) break;
    }

    const errMsg = String(orderErr.message || '');
    // Handle unique constraint collisions (23505): return existing order on idempotency_key hit, or regenerate order_number
    if (orderErr.code === '23505' || /duplicate key|unique constraint/i.test(errMsg)) {
      const idempKeyVal = payloadToInsert.idempotency_key;
      if (idempKeyVal && /idempotency/i.test(errMsg)) {
        try {
          const { data: existingDup } = await client
            .from('orders')
            .select('*, items:order_items(*)')
            .eq('idempotency_key', idempKeyVal)
            .maybeSingle();
          if (existingDup) {
            return normalizeOrderRecord(existingDup);
          }
        } catch {}
      }
      payloadToInsert.order_number = generateUniqueOrderNumber();
      continue;
    }

    const missingCol = extractMissingColumn(orderErr);
    if (missingCol) {
      if (missingCol !== '__UNKNOWN__' && missingCol in payloadToInsert) {
        delete payloadToInsert[missingCol];
        continue;
      }
      let strippedAny = false;
      for (const col of OPTIONAL_ORDER_COLUMNS) {
        if (col in payloadToInsert) {
          delete payloadToInsert[col];
          strippedAny = true;
        }
      }
      if (strippedAny) continue;
    }

    // Retry transient network/throttle/5xx spikes with jittered backoff
    const isTransient =
      transientRetries < 2 &&
      /network|timeout|fetch|rate|429|502|503|504|temporar|connection/i.test(errMsg);
    if (isTransient) {
      transientRetries++;
      const backoffMs = 250 * transientRetries + Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, backoffMs));
      continue;
    }

    break;
  }

  if (orderErr) {
    throw new Error(orderErr.message || 'Failed to save order to database.');
  }

  const fullOrderItems = items.map((i) => ({
    id: generateUuid(),
    user_id: authUserId,
    order_id: orderId,
    food_item_id: String(i.food_item_id || ''),
    item_name: i.item_name,
    category_name: i.category_name || 'Main Menu',
    quantity: i.quantity,
    unit_price: Number(i.unit_price),
    total_price: Number(i.total_price || i.unit_price * i.quantity),
    created_at: now,
  }));

  if (fullOrderItems.length > 0) {
    let itemsToInsert: Record<string, any>[] = fullOrderItems.map((row) => ({ ...row }));
    let itemsErr: any = null;

    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await client.from('order_items').insert(itemsToInsert);
      itemsErr = res.error;
      if (!itemsErr) break;

      const missingCol = extractMissingColumn(itemsErr);
      if (missingCol) {
        if (missingCol !== '__UNKNOWN__' && missingCol in itemsToInsert[0]) {
          itemsToInsert = itemsToInsert.map((row) => {
            const copy = { ...row };
            delete copy[missingCol];
            return copy;
          });
          continue;
        }
        let strippedAny = false;
        for (const col of OPTIONAL_ORDER_ITEM_COLUMNS) {
          if (col in itemsToInsert[0]) {
            itemsToInsert = itemsToInsert.map((row) => {
              const copy = { ...row };
              delete copy[col];
              return copy;
            });
            strippedAny = true;
          }
        }
        if (strippedAny) continue;
      }

      break;
    }

    if (itemsErr) {
      console.warn('[Supabase] Order saved but order_items insert failed:', itemsErr.message);
      throw new Error(itemsErr.message || 'Order saved, but failed to store ordered items.');
    }
  }

  return normalizeOrderRecord({
    ...insertOrderRow,
    ...(insertedOrderRow || {}),
    order_status: insertedOrderRow?.order_status || payloadToInsert.order_status || 'new',
    items: fullOrderItems,
  });
}

async function getOwnerAccessToken(): Promise<string | null> {
  try {
    const owner = await getOwnerSupabaseClient();
    if (owner) {
      const {
        data: { session },
      } = await owner.auth.getSession();
      if (session?.access_token) return session.access_token;
    }
  } catch {
    // ignore
  }
  try {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('sai_mess_admin_token');
    }
  } catch {
    // ignore
  }
  return null;
}

export async function updateOrderStatusDetailed(
  orderId: string,
  status: OrderStatus,
  orderNumber?: string
): Promise<{ ok: boolean; error?: string; order_status?: OrderStatus }> {
  const now = new Date().toISOString();
  let supabaseOk = false;
  let supabaseErrorMsg = '';

  const client = await getWriteSupabaseClient();
  if (client) {
    try {
      let { data, error } = await client
        .from('orders')
        .update({ order_status: status, updated_at: now })
        .eq('id', orderId)
        .select('id, order_status')
        .maybeSingle();

      if (error && /updated_at/i.test(String(error.message || ''))) {
        const retry = await client
          .from('orders')
          .update({ order_status: status })
          .eq('id', orderId)
          .select('id, order_status')
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        supabaseErrorMsg = error.message || '';
      } else if (data) {
        supabaseOk = true;
      }
    } catch (err: any) {
      supabaseErrorMsg = err?.message || '';
    }
  }

  let backendOk = false;
  let backendErrorMsg = '';
  const ownerToken = await getOwnerAccessToken();

  if (ownerToken) {
    try {
      const resp = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          order_status: status,
          ...(orderNumber ? { order_number: orderNumber } : {}),
        }),
      });
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        backendOk = true;
      } else if (ct.includes('application/json')) {
        const errJson = await resp.json().catch(() => null);
        if (errJson?.error) backendErrorMsg = errJson.error;
      }
    } catch {
      // ignore if Express backend unavailable
    }

    if (!supabaseOk && !backendOk) {
      try {
        const fnResp = await fetch('/.netlify/functions/order-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            order_id: orderId,
            order_status: status,
            ...(orderNumber ? { order_number: orderNumber } : {}),
          }),
        });
        const ct = fnResp.headers.get('content-type') || '';
        if (fnResp.ok && ct.includes('application/json')) {
          backendOk = true;
        } else if (ct.includes('application/json')) {
          const errJson = await fnResp.json().catch(() => null);
          if (errJson?.error) backendErrorMsg = errJson.error;
        }
      } catch {
        // ignore if Netlify function unavailable
      }
    }
  }

  if (!supabaseOk && !backendOk) {
    return {
      ok: false,
      error:
        backendErrorMsg ||
        supabaseErrorMsg ||
        'Order status update was blocked or order was not found. Please ensure you are signed in as the owner.',
    };
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_order_status_updated', {
        detail: {
          id: orderId,
          order_number: orderNumber,
          order_status: status,
          updated_at: now,
        },
      })
    );
  }

  return { ok: true, order_status: status };
}

export async function updateOrderPaymentStatusDetailed(
  orderId: string,
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded',
  orderNumber?: string
): Promise<{ ok: boolean; error?: string; payment_status?: string }> {
  const now = new Date().toISOString();
  const verifiedAt = paymentStatus === 'paid' ? now : undefined;
  let supabaseOk = false;
  let supabaseErrorMsg = '';

  const client = await getWriteSupabaseClient();
  if (client) {
    try {
      const updatePayload: Record<string, any> = {
        payment_status: paymentStatus,
        updated_at: now,
        ...(verifiedAt ? { payment_verified_at: verifiedAt } : {}),
      };

      let { data, error } = await client
        .from('orders')
        .update(updatePayload)
        .eq('id', orderId)
        .select('id, payment_status')
        .maybeSingle();

      if (error && /updated_at|payment_verified_at/i.test(String(error.message || ''))) {
        const retry = await client
          .from('orders')
          .update({ payment_status: paymentStatus })
          .eq('id', orderId)
          .select('id, payment_status')
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) supabaseErrorMsg = error.message || '';
      else if (data) supabaseOk = true;
    } catch (err: any) {
      supabaseErrorMsg = err?.message || '';
    }
  }

  let backendOk = false;
  let backendErrorMsg = '';
  const ownerToken = await getOwnerAccessToken();

  if (ownerToken) {
    try {
      const resp = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          payment_status: paymentStatus,
          ...(orderNumber ? { order_number: orderNumber } : {}),
        }),
      });
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        backendOk = true;
      } else if (ct.includes('application/json')) {
        const errJson = await resp.json().catch(() => null);
        if (errJson?.error) backendErrorMsg = errJson.error;
      }
    } catch {
      // ignore
    }

    if (!supabaseOk && !backendOk) {
      try {
        const fnResp = await fetch('/.netlify/functions/order-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            order_id: orderId,
            payment_status: paymentStatus,
            ...(orderNumber ? { order_number: orderNumber } : {}),
          }),
        });
        if (fnResp.ok) backendOk = true;
      } catch {
        // ignore
      }
    }
  }

  if (!supabaseOk && !backendOk) {
    return {
      ok: false,
      error: backendErrorMsg || supabaseErrorMsg || 'Could not update payment status.',
    };
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_order_status_updated', {
        detail: {
          id: orderId,
          order_number: orderNumber,
          payment_status: paymentStatus,
          updated_at: now,
        },
      })
    );
  }

  return { ok: true, payment_status: paymentStatus };
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<boolean> {
  const res = await updateOrderStatusDetailed(orderId, status);
  return res.ok;
}

export async function fetchLiveOrderByNumberOrId(
  orderNumber: string,
  orderId?: string
): Promise<Order | null> {
  const client = await getCustomerSupabaseClient();
  const cleanNum = String(orderNumber || '').trim().replace(/^#/, '');

  if (client) {
    if (cleanNum) {
      try {
        const { data: rpcData, error: rpcErr } = await client.rpc('lookup_orders_by_query', {
          p_query: cleanNum,
        });
        if (!rpcErr && Array.isArray(rpcData)) {
          const matched = rpcData.find(
            (o: any) =>
              (orderId && o.id === orderId) ||
              String(o.order_number || '').toUpperCase() === cleanNum.toUpperCase()
          );
          if (matched) {
            return await applyServerOrderStatusOverride(normalizeOrderRecord(matched));
          }
        }
      } catch {
        // Fall back to direct select
      }
    }

    try {
      let query = client.from('orders').select('*, items:order_items(*)');
      if (orderId) {
        query = query.eq('id', orderId);
      } else if (cleanNum) {
        query = query.eq('order_number', cleanNum);
      } else {
        query = null as any;
      }
      if (query) {
        const { data, error } = await query.maybeSingle();
        if (!error && data) {
          return await applyServerOrderStatusOverride(normalizeOrderRecord(data));
        }
      }
    } catch {
      // Non-fatal
    }
  }

  try {
    const lookupKey = orderId || cleanNum;
    if (lookupKey) {
      const resp = await fetch(`/api/orders/${encodeURIComponent(lookupKey)}`, { cache: 'no-store' });
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        const data = await resp.json().catch(() => null);
        if (data?.id) {
          return await applyServerOrderStatusOverride(normalizeOrderRecord(data));
        }
      }
    }
  } catch {
    // Non-fatal
  }

  return null;
}

export async function fetchLatestActiveOrderForCustomer(params: {
  customerId?: string;
  authUserId?: string;
  phone?: string;
  email?: string;
}): Promise<Order | null> {
  const client = await getCustomerSupabaseClient();
  if (!client) return null;

  const cleanPhone = String(params.phone || '').replace(/\D/g, '').slice(-10);
  const activeStatuses: OrderStatus[] = ['new', 'confirmed', 'preparing', 'out_for_delivery'];
  const cutoffMs = Date.now() - 12 * 60 * 60 * 1000;

  const pickNewestActive = async (rows: any[]): Promise<Order | null> => {
    const normalized = await applyServerOrderStatusOverrides((rows || []).map(normalizeOrderRecord));
    const matches = normalized
      .filter((o) => {
        if (!activeStatuses.includes(o.order_status)) return false;
        const ts = Date.parse(o.updated_at || o.created_at || '');
        return !Number.isFinite(ts) || ts >= cutoffMs;
      })
      .sort(
        (a, b) =>
          (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      );
    return matches[0] || null;
  };

  if (cleanPhone.length === 10) {
    try {
      const { data: rpcData, error: rpcErr } = await client.rpc('lookup_orders_by_query', {
        p_query: cleanPhone,
      });
      if (!rpcErr && Array.isArray(rpcData)) {
        const found = await pickNewestActive(rpcData);
        if (found) return found;
      }
    } catch {
      // Fall back to direct query
    }
  }

  try {
    const filters: string[] = [];
    if (params.authUserId) {
      filters.push(`user_id.eq.${params.authUserId}`);
      filters.push(`auth_user_id.eq.${params.authUserId}`);
    }
    if (params.customerId) filters.push(`customer_id.eq.${params.customerId}`);
    if (params.email?.trim()) filters.push(`customer_email.ilike.${params.email.trim().toLowerCase()}`);
    if (cleanPhone.length === 10) filters.push(`customer_phone.ilike.%${cleanPhone}%`);

    if (filters.length === 0) return null;

    const { data, error } = await client
      .from('orders')
      .select('*, items:order_items(*)')
      .or(filters.join(','))
      .order('created_at', { ascending: false })
      .limit(10);

    if (!error && Array.isArray(data)) {
      return await pickNewestActive(data);
    }
  } catch {
    // Non-fatal
  }

  return null;
}

export async function deleteOrder(orderId: string): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const { error } = await client.from('orders').delete().eq('id', orderId);
  return !error;
}

// -----------------------------------------------------------------------------
// 4. CUSTOMER REVIEWS (CRUD)
// -----------------------------------------------------------------------------

const LOCAL_REVIEWS_KEY = 'sai_mess_customer_reviews';
const LEGACY_REVIEWS_RESET_KEY = 'sai_mess_reviews_cleared_v1';
const LEGACY_DEMO_REVIEW_IDS = new Set(['rev-1', 'rev-2', 'rev-3']);

function ensureLegacyReviewsCleared(): void {
  try {
    if (typeof window === 'undefined') return;
    if (window.localStorage.getItem(LEGACY_REVIEWS_RESET_KEY) !== '1') {
      window.localStorage.removeItem(LOCAL_REVIEWS_KEY);
      window.localStorage.setItem(LEGACY_REVIEWS_RESET_KEY, '1');
    }
  } catch {
    // ignore storage access issues
  }
}

function readLocalReviews(): OrderReview[] {
  try {
    if (typeof window === 'undefined') return [];
    ensureLegacyReviewsCleared();
    const raw = window.localStorage.getItem(LOCAL_REVIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as OrderReview[]).filter((r) => r && r.id && !LEGACY_DEMO_REVIEW_IDS.has(r.id));
  } catch {
    return [];
  }
}

function saveLocalReview(review: OrderReview): void {
  try {
    if (typeof window === 'undefined') return;
    ensureLegacyReviewsCleared();
    const existing = readLocalReviews().filter((r) => r.id !== review.id);
    window.localStorage.setItem(LOCAL_REVIEWS_KEY, JSON.stringify([review, ...existing]));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadReviews(publishedOnly = false): Promise<OrderReview[]> {
  ensureLegacyReviewsCleared();
  const scopeKey = publishedOnly ? 'published' : 'all';
  const cached = cachedReviewsByScope.get(scopeKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const existing = inFlightReviewsByScope.get(scopeKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const client = publishedOnly ? supabase : await getWriteSupabaseClient();
    const readSupabase = async (): Promise<OrderReview[]> => {
      if (!client) return [];
      try {
        let query = client.from('reviews').select('*').order('created_at', { ascending: false });
        if (publishedOnly) {
          query = query.eq('status', 'published');
        }
        const { data, error } = await query;
        if (!error && Array.isArray(data)) {
          return (data as OrderReview[]).filter((r) => r && r.id && !LEGACY_DEMO_REVIEW_IDS.has(r.id));
        }
      } catch (err) {
        console.warn('[Supabase] Could not load reviews:', err);
      }
      return [];
    };

    const readApi = async (): Promise<OrderReview[]> => {
      try {
        const resp = await fetch('/api/reviews');
        const contentType = resp.headers.get('content-type') || '';
        if (resp.ok && contentType.includes('application/json')) {
          const json = await resp.json();
          if (Array.isArray(json?.reviews)) {
            return (json.reviews as OrderReview[]).filter(
              (r) => r && r.id && !LEGACY_DEMO_REVIEW_IDS.has(r.id)
            );
          }
        }
      } catch {
        // ignore if backend unavailable
      }
      return [];
    };

    const [supaReviews, apiReviews] = await Promise.all([readSupabase(), readApi()]);
    const localReviews = readLocalReviews();
    const merged = new Map<string, OrderReview>();
    // Prefer server API reviews so status, replies, and ordered_items stay authoritative across all customers
    for (const r of [...apiReviews, ...supaReviews, ...localReviews]) {
      if (!r || !r.id || LEGACY_DEMO_REVIEW_IDS.has(r.id)) continue;
      if (publishedOnly && r.status !== 'published') continue;
      if (!merged.has(r.id)) merged.set(r.id, r);
    }

    const sorted = Array.from(merged.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    cachedReviewsByScope.set(scopeKey, { data: sorted, expiresAt: Date.now() + 5000 });
    return sorted;
  })().finally(() => {
    inFlightReviewsByScope.delete(scopeKey);
  });

  inFlightReviewsByScope.set(scopeKey, promise);
  return promise;
}

export async function createReview(
  review: Omit<OrderReview, 'id' | 'created_at' | 'status'> & { status?: OrderReview['status'] }
): Promise<OrderReview> {
  ensureLegacyReviewsCleared();
  const client = (await getCustomerSupabaseClient()) || supabase;
  const userId = await getCurrentUserId().catch(() => null);
  const id = `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  const normalizedOrderedItems = Array.isArray(review.ordered_items)
    ? review.ordered_items.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 25)
    : undefined;

  const newReviewPayload = {
    id,
    ...review,
    order_number: review.order_number?.trim() || undefined,
    order_id: review.order_id?.trim() || undefined,
    ordered_items: normalizedOrderedItems && normalizedOrderedItems.length > 0 ? normalizedOrderedItems : undefined,
    status: review.status || 'published',
    ...(userId ? { user_id: userId } : {}),
    created_at: now,
  };

  let savedReview: OrderReview | null = null;

  // 1. Always persist to backend Express store so ALL customers see every review in the Reviews section
  try {
    const resp = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newReviewPayload),
    });
    const contentType = resp.headers.get('content-type') || '';
    if (resp.ok && contentType.includes('application/json')) {
      const json = await resp.json();
      if (json?.review) {
        savedReview = json.review as OrderReview;
      }
    }
  } catch {
    // Fall back gracefully
  }

  // 2. Also sync to Supabase reviews table when available
  if (client) {
    try {
      const supaPayload = { ...(savedReview || newReviewPayload) } as any;
      const { data, error } = await client
        .from('reviews')
        .insert([supaPayload])
        .select()
        .single();

      if (!error && data && !savedReview) {
        savedReview = data as OrderReview;
      }
    } catch {
      // Non-fatal if Supabase reviews table is absent
    }
  }

  const finalReview: OrderReview = savedReview || {
    id,
    order_id: newReviewPayload.order_id,
    order_number: newReviewPayload.order_number,
    ordered_items: newReviewPayload.ordered_items,
    customer_name: newReviewPayload.customer_name,
    rating: newReviewPayload.rating,
    comment: newReviewPayload.comment,
    food_taste_rating: newReviewPayload.food_taste_rating,
    delivery_rating: newReviewPayload.delivery_rating,
    status: newReviewPayload.status,
    created_at: now,
  };

  saveLocalReview(finalReview);
  invalidateClientReviewsCache();
  return finalReview;
}

export async function updateReview(
  id: string,
  updates: Partial<OrderReview>
): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const { error } = await client.from('reviews').update(updates).eq('id', id);
  if (!error) invalidateClientReviewsCache();
  return !error;
}

export async function deleteReview(id: string): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const { error } = await client.from('reviews').delete().eq('id', id);
  if (!error) invalidateClientReviewsCache();
  return !error;
}
