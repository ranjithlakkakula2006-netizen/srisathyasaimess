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

export async function loadFoodItems(): Promise<FoodItem[]> {
  if (!supabase) return [];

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

  return Array.from(itemMap.values());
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

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('sai_mess_menu_updated', {
        detail: { action: 'deleted', id },
      })
    );
  }

  return true;
}

// -----------------------------------------------------------------------------
// 2. FOOD CATEGORIES (CRUD)
// -----------------------------------------------------------------------------

export async function loadFoodCategories(): Promise<FoodCategory[]> {
  if (!supabase) return [];

  try {
    const { data, error } = await supabase
      .from('food_categories')
      .select('*')
      .order('display_order', { ascending: true });

    if (!error && Array.isArray(data)) {
      return data as FoodCategory[];
    }
  } catch (err) {
    console.warn('[Supabase] Could not load food categories:', err);
  }

  return [];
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

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sai_mess_menu_updated', { detail: { action: 'category_created' } }));
  }

  return data as FoodCategory;
}

// -----------------------------------------------------------------------------
// 3. ORDERS & ORDER ITEMS (CRUD)
// -----------------------------------------------------------------------------

export async function loadOrders(): Promise<Order[]> {
  const client = await getWriteSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('orders')
      .select('*, items:order_items(*)')
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      return data.map(normalizeOrderRecord);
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
    (orderPayload as any).order_number ||
    `SSM-${Math.floor(1000 + Math.random() * 9000)}`;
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
    order_status: orderPayload.order_status || 'order_placed',
    notes: combinedNotes,
    created_at: now,
    updated_at: now,
  };

  let payloadToInsert: Record<string, any> = { ...insertOrderRow };
  let orderErr: any = null;

  for (let attempt = 0; attempt < 12; attempt++) {
    const res = await client.from('orders').insert([payloadToInsert]);
    orderErr = res.error;
    if (!orderErr) break;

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

    const msg = String(orderErr.message || '');
    if (
      (orderErr.code === '23514' || /order_status/i.test(msg)) &&
      payloadToInsert.order_status !== 'new'
    ) {
      payloadToInsert.order_status = 'new';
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
    order_status: payloadToInsert.order_status,
    items: fullOrderItems,
  });
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const now = new Date().toISOString();
  const { error } = await client
    .from('orders')
    .update({ order_status: status, updated_at: now })
    .eq('id', orderId);

  if (!error) return true;

  if (error.code === '23514' || /order_status/i.test(error.message || '')) {
    const legacyStatus: OrderStatus | null =
      status === 'order_placed'
        ? 'new'
        : status === 'order_confirmed'
          ? 'confirmed'
          : null;
    if (legacyStatus) {
      const retry = await client
        .from('orders')
        .update({ order_status: legacyStatus, updated_at: now })
        .eq('id', orderId);
      return !retry.error;
    }
  }

  return false;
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

export async function loadReviews(publishedOnly = false): Promise<OrderReview[]> {
  const client = publishedOnly ? supabase : await getWriteSupabaseClient();
  if (!client) return [];

  try {
    let query = client.from('reviews').select('*').order('created_at', { ascending: false });
    if (publishedOnly) {
      query = query.eq('status', 'published');
    }
    const { data, error } = await query;
    if (!error && Array.isArray(data)) {
      return data as OrderReview[];
    }
  } catch (err) {
    console.warn('[Supabase] Could not load reviews:', err);
  }

  return [];
}

export async function createReview(
  review: Omit<OrderReview, 'id' | 'created_at' | 'status'> & { status?: OrderReview['status'] }
): Promise<OrderReview> {
  const client = (await getCustomerSupabaseClient()) || supabase;
  if (!client) {
    throw new Error('Supabase is not configured. Cannot submit review.');
  }

  const userId = await getCurrentUserId();
  const id = `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  const newReview = {
    id,
    ...review,
    status: review.status || 'published',
    user_id: userId,
    created_at: now,
  };

  const { data, error } = await client
    .from('reviews')
    .insert([newReview])
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save your review.');
  }

  return data as OrderReview;
}

export async function updateReview(
  id: string,
  updates: Partial<OrderReview>
): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const { error } = await client.from('reviews').update(updates).eq('id', id);
  return !error;
}

export async function deleteReview(id: string): Promise<boolean> {
  const client = await getWriteSupabaseClient();
  if (!client) return false;

  const { error } = await client.from('reviews').delete().eq('id', id);
  return !error;
}
