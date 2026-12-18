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

function isInlineDataUrl(rawUrl?: string | null): boolean {
  const lower = String(rawUrl || '').trim().toLowerCase();
  return lower.startsWith('data:') || lower.startsWith('javascript:');
}

/**
 * Normalizes legacy asset paths and rejects temporary or unsafe schemes,
 * preserving `/images/*` paths and hosted public HTTPS URLs.
 */
export function resolveFoodImageUrl(
  rawUrl?: string | null,
  itemName?: string,
  categoryName?: string
): string {
  const url = String(rawUrl || '').trim();
  const fallback = getDishFallbackImage(itemName, categoryName);

  if (!url) return fallback;

  const lower = url.toLowerCase();
  if (
    isInlineDataUrl(url) ||
    lower.startsWith('blob:') ||
    lower.includes('localhost:') ||
    lower.includes('127.0.0.1') ||
    lower.includes('.run.app') ||
    lower.includes('aistudio.google.com') ||
    lower.includes('/assets/aistudio/')
  ) {
    for (const [legacyName, cleanPath] of Object.entries(LEGACY_FILENAME_MAP)) {
      if (lower.includes(legacyName)) return cleanPath;
    }
    return fallback;
  }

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

  if (url.startsWith('/images/')) {
    return url;
  }

  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return url;
  }

  return fallback;
}

/**
 * Ensures database records store only hosted HTTPS URLs or clean /images/ paths.
 */
export function sanitizeFoodImageUrlForDb(
  rawUrl?: string | null,
  itemName?: string,
  categoryName?: string
): string {
  if (isInlineDataUrl(rawUrl)) {
    return getDishFallbackImage(itemName, categoryName);
  }
  return resolveFoodImageUrl(rawUrl, itemName, categoryName);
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
