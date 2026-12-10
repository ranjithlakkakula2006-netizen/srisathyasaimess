# Sri Sathya Sai Mess — Debugging, Security & Deployment Walkthrough

# Security Summary

## Key Risks Identified & Remediated

1. **Client-Trusted & Sandbox Payment Bypass (`netlify/functions/create-razorpay-order.ts`, `netlify/functions/verify-razorpay.ts`, `src/components/CheckoutModal.tsx`, `server.ts`)**
   - **Finding**: Previously, when `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` were unset, the app returned synthetic `order_test_*` IDs and allowed `sandbox_mode: true` in `verify-razorpay` to bypass HMAC-SHA256 verification and record orders as `paid`. `server.ts` also contained fallback test keys and a default admin password fallback.
   - **Remediation**: Removed all sandbox/test payment bypasses and hardcoded fallback credentials across `server.ts`, `netlify/functions/create-razorpay-order.ts`, `netlify/functions/verify-razorpay.ts`, and `src/components/CheckoutModal.tsx`. Both payment functions now return HTTP `503` when Razorpay secrets are missing, `verify-razorpay` strictly validates HMAC-SHA256 signatures using `crypto.timingSafeEqual`, rejects duplicate `razorpay_payment_id` replays (`409`), deduplicates `idempotency_key` submissions, and stores `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`, and `payment_verified_at`.
   - **Also Fixed**: Corrected a null-coupon crash in `create-razorpay-order.ts` when evaluating non-existent coupon codes.

2. **Permissive Database RLS Policies & Admin Slot Escalation (`supabase-schema.sql`, `src/context/AuthContext.tsx`, `src/components/AdminDashboard.tsx`)**
   - **Finding**: Earlier RLS policies permitted `OR auth.role() = 'authenticated'` or `WITH CHECK (TRUE)` on admin/menu/order tables and storage objects, and `AuthContext.tsx` used a stale `activeAdminEmail` closure and accepted `PASSWORD_RECOVERY` without checking `isOwnerUser`.
   - **Remediation**: Tightened `supabase-schema.sql` (and the inline SQL script in `AdminDashboard.tsx`) to enforce `public.is_admin_user()`, owner UID/email checks, and COD-only pending client order inserts. Updated `claim_single_admin_slot` to require an authenticated user matching JWT email and reject any email present in `public.customers`. Fixed `AuthContext.tsx` to use `claimedAdminEmailRef`, enforce `isOwnerUser` even on `PASSWORD_RECOVERY`, and reject customer emails in `registerSingleAdmin`.

3. **Delivery Distance & Pricing Consistency Across Client, Netlify Functions & Edge Functions**
   - **Finding**: Frontend, Netlify Functions, and Supabase Edge Functions diverged between unlimited distance, slab tiers, and fixed-radius kilometer caps.
   - **Remediation**: Unified all layers (`src/context/LocationContext.tsx`, `src/services/deliveryDistanceService.ts`, `netlify/functions/delivery-distance.ts`, `netlify/functions/create-razorpay-order.ts`, `netlify/functions/verify-razorpay.ts`, `supabase/functions/calculate-delivery-distance`, `supabase/functions/validate-delivery-radius`, and `AdminDashboard.tsx`) so customers can place orders from any kilometer distance with accurate proportional ₹7/km delivery calculation (`Math.round(distanceKm * 7)`).

4. **Revenue Accounting, Image Fallback & Orphan Storage Cleanup (`src/utils/orderStats.ts`, `src/utils/imageUrl.ts`, `src/services/supabaseService.ts`)**
   - **Finding**: Cancelled, failed/refunded, and unpaid online orders could inflate revenue counters, and updating/deleting menu items left orphaned objects in the `food-images` bucket.
   - **Remediation**: Extracted `computeAdminOrderStats` so revenue totals exclude `cancelled`, `failed`/`refunded`, and unpaid online orders; recorded `payment_verified_at` when COD cash collection is confirmed; normalized image URLs and added automatic `food-images` storage object cleanup on dish image replacement or deletion; kept `/images/*.jpg` + `loading="lazy"` + `onError` placeholder fallback across all views.

5. **Dependency Audit (`package.json` / `bun.lock`)**
   - **Finding**: Initial `bun audit` reported 6 dependency advisories across `body-parser`, `follow-redirects`, `nodemailer`, and `ws`.
   - **Remediation**: Ran `bun audit fix` upgrading `body-parser@1.20.9`, `follow-redirects@1.16.2`, `nodemailer@10.1.4`, and `ws@8.23.0`. Subsequent `bun audit` exited `0` with `No vulnerabilities found (checked 287 packages)`.

6. **Secret Hygiene (`.gitignore`)**
   - Added `.vault-master.key`, `.secure-api-vault.enc`, `.admin-sessions.json`, `.admin-slot.json`, `.owner-password.json`, `.database-*.json`, and `uploads/` to `.gitignore`.

---

## PoC Verification

| Check | Scope & Outcome |
| --- | --- |
| `bun audit` | Passed (`0` vulnerabilities across `287` packages after `bun audit fix`) |
| `tsc --noEmit` (`lint_applet`) | Passed with 0 TypeScript errors |
| `npm run build` (`vite build`) | Passed in `1.69s`; verified `dist/index.html`, `dist/_redirects`, `dist/assets/*`, and all `13` assets in `dist/images/` |
| Automated Node/TSX Verification (`10/10` groups) | Verified: proportional ₹7/km calculation across any distance; HTTP `503` when Razorpay secrets are missing (even with `sandbox_mode: true`); HTTP `400` on invalid HMAC-SHA256 signature; `delivery-distance` & `create-razorpay-order` unlimited-KM eligibility (>8 KM allowed); `computeAdminOrderStats` exclusion of cancelled/failed/unpaid online orders; `resolveFoodImageUrl` rejection of `blob:`/`localhost:`/preview URLs; `validation.ts` rules (min age 10, past DOB, 10-digit phone, email, first name) |

---

## Deployment Checklist (Netlify + Supabase + Google OAuth)

1. **Supabase SQL Migration**: Run the updated `supabase-schema.sql` inside your Supabase Dashboard **SQL Editor** (`sjiasmpxlfxzbpzjakno`). Ensure the `food-images` storage bucket exists and is marked **Public**.
2. **Netlify Environment Variables** (*Site settings > Environment variables*):
   - Frontend (build-time): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY` (optional)
   - Netlify Functions (server-side only, never expose to client): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `GOOGLE_MAPS_API_KEY` (optional)
3. **Google OAuth & Supabase Redirect URLs**:
   - **Google Cloud Console** (*Authorized redirect URIs*): `https://sjiasmpxlfxzbpzjakno.supabase.co/auth/v1/callback`
   - **Supabase Dashboard** (*Authentication > URL Configuration*):
     - Site URL: `https://sri-sathya-sai-mess.netlify.app`
     - Additional Redirect URLs: `https://sri-sathya-sai-mess.netlify.app/**`
4. **Rebuild & Upload**: Run `npm run build` and deploy the `dist/` folder (together with `netlify/functions/` for online Razorpay checkout & server distance calculation).
