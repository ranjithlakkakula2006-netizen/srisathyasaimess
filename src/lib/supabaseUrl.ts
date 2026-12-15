/**
 * Normalizes a configured Supabase URL so the app never crashes on startup.
 *
 * Accepts:
 *  - a full URL: "https://abcd.supabase.co" (returned as-is, trailing slash removed)
 *  - a host without protocol: "abcd.supabase.co" -> "https://abcd.supabase.co"
 *  - a bare project ref: "abcdefghijklmnopqrst" -> "https://abcdefghijklmnopqrst.supabase.co"
 *
 * Returns an empty string when the value cannot be turned into a valid http(s) URL.
 */
export function normalizeSupabaseUrl(raw: unknown): string {
  let value = String(raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!value) return '';

  if (/^[a-z0-9]{15,40}$/i.test(value)) {
    value = `https://${value.toLowerCase()}.supabase.co`;
  } else if (!/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin;
  } catch {
    return '';
  }
}
