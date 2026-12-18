import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GENERIC_SUCCESS_MESSAGE = 'If this is the admin email, a reset link has been sent.';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Per-isolate sliding window rate limits (protects against repeated spam requests)
const COOLDOWN_MS = 60 * 1000; // 60 seconds minimum between requests
const WINDOW_MS = 15 * 60 * 1000; // 15-minute window
const MAX_REQUESTS_PER_WINDOW = 5;

const ipLastRequestMap = new Map<string, number>();
const ipWindowMap = new Map<string, number[]>();
const emailLastRequestMap = new Map<string, number>();

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function isDisallowedLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();
  return (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  );
}

function resolveLiveRedirectTo(req: Request, bodySiteUrl?: unknown): string | null {
  const candidates: string[] = [];

  const envExplicitRedirect = Deno.env.get('ADMIN_RESET_REDIRECT_URL')?.trim();
  if (envExplicitRedirect) candidates.push(envExplicitRedirect);

  const envPublicSite =
    Deno.env.get('PUBLIC_SITE_URL')?.trim() ||
    Deno.env.get('SITE_URL')?.trim() ||
    Deno.env.get('LIVE_APP_URL')?.trim();
  if (envPublicSite) candidates.push(envPublicSite);

  if (typeof bodySiteUrl === 'string' && bodySiteUrl.trim()) {
    candidates.push(bodySiteUrl.trim());
  }

  const reqOrigin = req.headers.get('origin')?.trim();
  if (reqOrigin) {
    candidates.push(reqOrigin);
  }

  for (const rawCandidate of candidates) {
    try {
      const parsed = new URL(rawCandidate);
      if (parsed.protocol !== 'https:') continue;
      if (isDisallowedLocalHost(parsed.hostname)) continue;
      return `${parsed.origin}/reset-password`;
    } catch {
      // Try next candidate
    }
  }

  return null;
}

function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for') || '';
  const firstIp = xff.split(',')[0]?.trim();
  return (
    firstIp ||
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

function pruneTimestamps(timestamps: number[], now: number): number[] {
  return timestamps.filter((ts) => now - ts < WINDOW_MS);
}

function checkRateLimit(clientIp: string, email: string): { limited: boolean; retryAfterSeconds: number } {
  const now = Date.now();

  // Cleanup stale entries periodically
  if (ipLastRequestMap.size > 500) {
    for (const [k, ts] of ipLastRequestMap.entries()) {
      if (now - ts > WINDOW_MS) ipLastRequestMap.delete(k);
    }
  }
  if (emailLastRequestMap.size > 500) {
    for (const [k, ts] of emailLastRequestMap.entries()) {
      if (now - ts > WINDOW_MS) emailLastRequestMap.delete(k);
    }
  }

  const lastIpTs = ipLastRequestMap.get(clientIp) || 0;
  if (lastIpTs && now - lastIpTs < COOLDOWN_MS) {
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((COOLDOWN_MS - (now - lastIpTs)) / 1000)),
    };
  }

  const lastEmailTs = emailLastRequestMap.get(email) || 0;
  if (lastEmailTs && now - lastEmailTs < COOLDOWN_MS) {
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((COOLDOWN_MS - (now - lastEmailTs)) / 1000)),
    };
  }

  const recentWindow = pruneTimestamps(ipWindowMap.get(clientIp) || [], now);
  if (recentWindow.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = recentWindow[0] || now;
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000)),
    };
  }

  ipLastRequestMap.set(clientIp, now);
  emailLastRequestMap.set(email, now);
  ipWindowMap.set(clientIp, [...recentWindow, now]);

  return { limited: false, retryAfterSeconds: 0 };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_REGEX.test(rawEmail)) {
    return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
  }

  // Enforce rate limit BEFORE comparing against the admin email so non-admin probes
  // cannot distinguish valid vs invalid emails via rate-limit timing or status codes.
  const clientIp = getClientIp(req);
  const rateCheck = checkRateLimit(clientIp, rawEmail);
  if (rateCheck.limited) {
    return jsonResponse(
      {
        error: `Too many password reset requests. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.`,
        retry_after_seconds: rateCheck.retryAfterSeconds,
      },
      429
    );
  }

  const redirectTo = resolveLiveRedirectTo(req, body.site_url);
  if (!redirectTo) {
    return jsonResponse(
      {
        error:
          'A live HTTPS domain is required for password reset links (localhost is not permitted). Set SITE_URL in Supabase Edge Function secrets.',
      },
      400
    );
  }

  const allowedAdminEmail = (Deno.env.get('ADMIN_EMAIL') || '').trim().toLowerCase();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim() || '';

  // Fail safely with the same non-enumerating response when admin email isn't matched
  if (!allowedAdminEmail || !supabaseUrl || !supabaseAnonKey) {
    console.warn('[admin-forgot-password] Missing ADMIN_EMAIL or Supabase environment secret.');
    await new Promise((r) => setTimeout(r, 250));
    return jsonResponse({
      success: true,
      message: GENERIC_SUCCESS_MESSAGE,
    });
  }

  const isAdminMatch = timingSafeEqualStr(rawEmail, allowedAdminEmail);
  if (!isAdminMatch) {
    // Non-admin email: send nothing, match timing, return the exact same message
    await new Promise((r) => setTimeout(r, 250));
    return jsonResponse({
      success: true,
      message: GENERIC_SUCCESS_MESSAGE,
    });
  }

  const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || '';
  const resendApiKey = Deno.env.get('RESEND_API_KEY')?.trim() || '';
  const emailFrom =
    Deno.env.get('RESET_EMAIL_FROM')?.trim() || 'Sri Sathya Sai Mess <onboarding@resend.dev>';

  if (resendApiKey && supabaseServiceRoleKey) {
    try {
      const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: allowedAdminEmail,
        options: { redirectTo },
      });

      const actionLink = linkData?.properties?.action_link;
      if (!linkErr && actionLink) {
        const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;padding:36px 32px;border:1px solid #e5e7eb;">
            <tr>
              <td style="padding-bottom:20px;">
                <span style="font-size:13px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#111827;">
                  SRI SATHYA SAI MESS
                </span>
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:14px;">
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.25;font-weight:700;color:#111827;">
                  Reset your password
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:28px;">
                <p style="margin:0;font-size:16px;line-height:1.6;color:#374151;">
                  We got a request to reset your password. Click the button below to set a new one &ndash; the link expires in 1 hour.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:28px;">
                <a href="${actionLink}" style="display:inline-block;background-color:#18181b;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:12px;">
                  Reset password
                </a>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #e5e7eb;padding-top:20px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">
                  This single-use reset link is only for the owner admin account. If you didn&apos;t request a password reset, you can safely ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

        const mailResp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: emailFrom,
            to: [allowedAdminEmail],
            subject: 'Reset your password — Sri Sathya Sai Mess Admin',
            html,
          }),
        });

        if (mailResp.ok) {
          return jsonResponse({
            success: true,
            message: GENERIC_SUCCESS_MESSAGE,
          });
        }
      }
    } catch (e) {
      console.warn('[admin-forgot-password] Resend fallback to Supabase mailer:', e);
    }
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      flowType: 'implicit',
    },
  });

  const { error } = await supabase.auth.resetPasswordForEmail(allowedAdminEmail, {
    redirectTo,
  });

  if (error) {
    const errMsg = String(error.message || '');
    const errStatus = Number((error as any)?.status || 0);
    if (errStatus === 429 || /rate limit|too many requests|for security purposes/i.test(errMsg)) {
      return jsonResponse(
        {
          error: 'Too many reset requests. Please wait 60 seconds before requesting another email.',
          retry_after_seconds: 60,
        },
        429
      );
    }
    console.warn('[admin-forgot-password] Supabase resetPasswordForEmail error:', errMsg);
  }

  return jsonResponse({
    success: true,
    message: GENERIC_SUCCESS_MESSAGE,
  });
});
