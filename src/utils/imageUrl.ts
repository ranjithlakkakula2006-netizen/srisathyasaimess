import type React from 'react';

export const PLACEHOLDER_IMAGE = '/images/placeholder.jpg';

const LEGACY_FILENAME_MAP: Record<string, string> = {
  'dish_south_indian_meals_1792160842617.jpg': '/images/south-indian-meals.jpg',
  'dish_chicken_biryani_1792160843306.jpg': '/images/chicken-biryani.jpg',
  'dish_mutton_curry_1792160843975.jpg': '/images/mutton-curry.jpg',
  'dish_boti_curry_1792160844478.jpg': '/images/boti-curry.jpg',
  'dish_chapati_boti_curry.jpg': '/images/chapati-boti-curry.jpg',
  'chapati_boti_curry_1794478355997.jpg': '/images/chapati-boti-curry.jpg',
  'dish_egg_masala_curry.jpg': '/images/egg-masala-curry.jpg',
  'egg_masala_curry_1794478382865.jpg': '/images/egg-masala-curry.jpg',
  'dish_masala_omelette.jpg': '/images/masala-omelette.jpg',
  'masala_omelette_1794478370743.jpg': '/images/masala-omelette.jpg',
  'dish_mineral_water.jpg': '/images/mineral-water.jpg',
  'mineral_water_bottle_1794478406584.jpg': '/images/mineral-water.jpg',
  'dish_cake.jpg': '/images/dish-cake.jpg',
  'dish_cake_special_1794968217012.jpg': '/images/dish-cake.jpg',
  'hero_sri_sathya_sai_mess_1792160841585.jpg': '/images/hero-mess.jpg',
  'mess_dining_hall_background_1792208591922.jpg': '/images/mess-dining-hall.jpg',
};

export function getDishFallbackImage(name?: string, category?: string): string {
  const t = `${name || ''} ${category || ''}`.toLowerCase();
  if (t.includes('cake') || t.includes('pastry') || t.includes('dessert')) {
    return '/images/dish-cake.jpg';
  }
  if (t.includes('chapati') || (t.includes('boti') && t.includes('chapati'))) {
    return '/images/chapati-boti-curry.jpg';
  }
  if (t.includes('boti')) {
    return '/images/boti-curry.jpg';
  }
  if (
    t.includes('water') ||
    t.includes('bottle') ||
    t.includes('cool drink') ||
    t.includes('cooldrink') ||
    t.includes('drink') ||
    t.includes('soda') ||
    t.includes('pepsi') ||
    t.includes('coke') ||
    t.includes('sprite') ||
    t.includes('juice')
  ) {
    return '/images/mineral-water.jpg';
  }
  if (t.includes('omelette')) {
    return '/images/masala-omelette.jpg';
  }
  if (t.includes('egg')) {
    return '/images/egg-masala-curry.jpg';
  }
  if (t.includes('biryani') || t.includes('chicken')) {
    return '/images/chicken-biryani.jpg';
  }
  if (
    t.includes('mutton') ||
    t.includes('sukka') ||
    t.includes('liver') ||
    t.includes('gongura') ||
    t.includes('fish')
  ) {
    return '/images/mutton-curry.jpg';
  }
  if (t.includes('paneer') || t.includes('meal')) {
    return '/images/south-indian-meals.jpg';
  }
  return '/images/south-indian-meals.jpg';
}

/**
 * Normalizes any legacy `/src/assets/images/*`, `/assets/images/*`, `blob:`,
 * `localhost:`, or preview URLs into permanent `/images/*` paths or public HTTPS URLs.
 */
export function resolveFoodImageUrl(
  rawUrl?: string | null,
  itemName?: string,
  categoryName?: string
): string {
  const url = String(rawUrl || '').trim();
  const fallback = getDishFallbackImage(itemName, categoryName);

  if (!url) return fallback;

  // Reject temporary/local-only schemes & preview hostnames
  const lower = url.toLowerCase();
  if (
    lower.startsWith('blob:') ||
    lower.includes('localhost:') ||
    lower.includes('127.0.0.1') ||
    lower.includes('.run.app') ||
    lower.includes('aistudio.google.com') ||
    lower.includes('/assets/aistudio/')
  ) {
    // Check if an identifiable dish filename exists inside the URL first
    for (const [legacyName, cleanPath] of Object.entries(LEGACY_FILENAME_MAP)) {
      if (lower.includes(legacyName)) return cleanPath;
    }
    return fallback;
  }

  // Convert legacy /src/assets/images/... or /assets/images/... paths
  if (
    lower.startsWith('/src/assets/images/') ||
    lower.startsWith('src/assets/images/') ||
    lower.startsWith('/assets/images/') ||
    lower.startsWith('assets/images/')
  ) {
    const fileName = lower.split('/').pop() || '';
    if (LEGACY_FILENAME_MAP[fileName]) {
      return LEGACY_FILENAME_MAP[fileName];
    }
    return fallback;
  }

  // Already clean root /images/ path
  if (url.startsWith('/images/')) {
    return url;
  }

  // Allow permanent public HTTPS/HTTP URLs (e.g. Supabase Storage getPublicUrl / Unsplash) or valid base64 data images
  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('data:image/')) {
    return url;
  }

  return fallback;
}

/**
 * Shared <img onError> handler that switches broken images to /images/placeholder.jpg once.
 */
export function handleImgError(e: React.SyntheticEvent<HTMLImageElement>): void {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = PLACEHOLDER_IMAGE;
}
