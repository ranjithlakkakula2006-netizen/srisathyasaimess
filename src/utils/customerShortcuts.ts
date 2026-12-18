import { Order, OrderItem } from '../types/restaurant';

export type SavedAddressLabel = 'Home' | 'Work' | 'Other';

export interface SavedCustomerAddress {
  id: string;
  label: SavedAddressLabel | string;
  address: string;
  latitude?: number;
  longitude?: number;
  city?: string;
  pincode?: string;
  isDefault?: boolean;
  updatedAt: string;
}

export interface LastOrderShortcutItem {
  food_item_id: string;
  item_name: string;
  category_name?: string;
  unit_price: number;
  quantity: number;
}

export interface LastOrderSummary {
  order_number: string;
  created_at: string;
  final_total: number;
  delivery_address?: string;
  items: LastOrderShortcutItem[];
}

const SAVED_ADDRESSES_PREFIX = 'sai_mess_saved_addresses_v1_';
const LAST_ORDER_PREFIX = 'sai_mess_last_order_v1_';
const MAX_SAVED_ADDRESSES = 6;

function normalizeScopeKey(scopeKey?: string | null): string {
  const clean = String(scopeKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return clean || 'guest';
}

function getAddressStorageKey(scopeKey?: string | null): string {
  return `${SAVED_ADDRESSES_PREFIX}${normalizeScopeKey(scopeKey)}`;
}

function getLastOrderStorageKey(scopeKey?: string | null): string {
  return `${LAST_ORDER_PREFIX}${normalizeScopeKey(scopeKey)}`;
}

function parseSavedAddressesRaw(raw: string | null): SavedCustomerAddress[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is SavedCustomerAddress =>
        Boolean(entry && typeof entry.id === 'string' && typeof entry.address === 'string' && entry.address.trim())
    );
  } catch {
    return [];
  }
}

export function loadSavedAddresses(scopeKey?: string | null): SavedCustomerAddress[] {
  if (typeof window === 'undefined') return [];
  try {
    const scoped = parseSavedAddressesRaw(localStorage.getItem(getAddressStorageKey(scopeKey)));
    if (scoped.length > 0 || normalizeScopeKey(scopeKey) === 'guest') {
      return scoped;
    }
    return parseSavedAddressesRaw(localStorage.getItem(getAddressStorageKey('guest')));
  } catch {
    return [];
  }
}

function writeSavedAddresses(list: SavedCustomerAddress[], scopeKey?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getAddressStorageKey(scopeKey);
    localStorage.setItem(key, JSON.stringify(list));
    if (normalizeScopeKey(scopeKey) !== 'guest') {
      localStorage.setItem(getAddressStorageKey('guest'), JSON.stringify(list));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function saveCustomerAddress(
  entry: {
    id?: string;
    label?: SavedAddressLabel | string;
    address: string;
    latitude?: number;
    longitude?: number;
    city?: string;
    pincode?: string;
    isDefault?: boolean;
  },
  scopeKey?: string | null
): SavedCustomerAddress[] {
  const cleanAddress = String(entry.address || '').trim();
  if (cleanAddress.length < 3) {
    return loadSavedAddresses(scopeKey);
  }

  const current = loadSavedAddresses(scopeKey);
  const normAddr = cleanAddress.toLowerCase().replace(/\s+/g, ' ');
  const existingIdx = current.findIndex(
    (item) =>
      (entry.id && item.id === entry.id) ||
      item.address.toLowerCase().replace(/\s+/g, ' ') === normAddr
  );

  const nowIso = new Date().toISOString();
  const nextLabel = entry.label?.trim() || (existingIdx >= 0 ? current[existingIdx].label : 'Home');
  const shouldBeDefault =
    entry.isDefault ?? (existingIdx >= 0 ? Boolean(current[existingIdx].isDefault) : current.length === 0);

  const nextEntry: SavedCustomerAddress = {
    id:
      (existingIdx >= 0 ? current[existingIdx].id : entry.id) ||
      `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label: nextLabel,
    address: cleanAddress,
    latitude: typeof entry.latitude === 'number' && Number.isFinite(entry.latitude) ? entry.latitude : existingIdx >= 0 ? current[existingIdx].latitude : undefined,
    longitude: typeof entry.longitude === 'number' && Number.isFinite(entry.longitude) ? entry.longitude : existingIdx >= 0 ? current[existingIdx].longitude : undefined,
    city: entry.city || (existingIdx >= 0 ? current[existingIdx].city : undefined),
    pincode: entry.pincode || (existingIdx >= 0 ? current[existingIdx].pincode : undefined),
    isDefault: shouldBeDefault,
    updatedAt: nowIso,
  };

  let filtered = current.filter((_, idx) => idx !== existingIdx);
  if (shouldBeDefault) {
    filtered = filtered.map((item) => ({ ...item, isDefault: false }));
  }

  const nextList = [nextEntry, ...filtered].slice(0, MAX_SAVED_ADDRESSES);
  writeSavedAddresses(nextList, scopeKey);
  return nextList;
}

export function setDefaultSavedAddress(id: string, scopeKey?: string | null): SavedCustomerAddress[] {
  const current = loadSavedAddresses(scopeKey);
  const nextList = current
    .map((item) => ({ ...item, isDefault: item.id === id }))
    .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  writeSavedAddresses(nextList, scopeKey);
  return nextList;
}

export function deleteSavedAddress(id: string, scopeKey?: string | null): SavedCustomerAddress[] {
  const current = loadSavedAddresses(scopeKey);
  const filtered = current.filter((item) => item.id !== id);
  if (filtered.length > 0 && !filtered.some((item) => item.isDefault)) {
    filtered[0] = { ...filtered[0], isDefault: true };
  }
  writeSavedAddresses(filtered, scopeKey);
  return filtered;
}

export function getDefaultSavedAddress(scopeKey?: string | null): SavedCustomerAddress | null {
  const list = loadSavedAddresses(scopeKey);
  return list.find((item) => item.isDefault) || list[0] || null;
}

export function saveLastOrderSummary(order: Order | null | undefined, scopeKey?: string | null): LastOrderSummary | null {
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return null;
  if (order.order_status === 'cancelled') return null;

  const summary: LastOrderSummary = {
    order_number: order.order_number,
    created_at: order.created_at || new Date().toISOString(),
    final_total: Number(order.final_total || 0),
    delivery_address: order.delivery_address,
    items: order.items.map((it: OrderItem) => ({
      food_item_id: String(it.food_item_id || it.item_name),
      item_name: String(it.item_name || 'Mess Dish'),
      category_name: it.category_name,
      unit_price: Number(it.unit_price || 0),
      quantity: Math.max(1, Number(it.quantity || 1)),
    })),
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getLastOrderStorageKey(scopeKey), JSON.stringify(summary));
      if (normalizeScopeKey(scopeKey) !== 'guest') {
        localStorage.setItem(getLastOrderStorageKey('guest'), JSON.stringify(summary));
      }
    } catch {
      // ignore storage errors
    }
  }

  return summary;
}

export function loadLastOrderSummary(scopeKey?: string | null): LastOrderSummary | null {
  if (typeof window === 'undefined') return null;
  const parse = (raw: string | null): LastOrderSummary | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0 && parsed.order_number) {
        return parsed as LastOrderSummary;
      }
    } catch {}
    return null;
  };

  try {
    const scoped = parse(localStorage.getItem(getLastOrderStorageKey(scopeKey)));
    if (scoped) return scoped;
    if (normalizeScopeKey(scopeKey) !== 'guest') {
      return parse(localStorage.getItem(getLastOrderStorageKey('guest')));
    }
  } catch {}
  return null;
}
