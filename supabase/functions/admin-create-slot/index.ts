import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

async function findOwnerOrMatchingAuthUser(
  supabaseAdmin: ReturnType<typeof createClient>,
  targetEmail: string
): Promise<{
  existingOwner: { id: string; email: string } | null;
  matchingUser: { id: string; email: string; user_metadata?: Record<string, unknown> } | null;
}> {
  let page = 1;
  const perPage = 200;
  let explicitOwner: { id: string; email: string } | null = null;
  let inferredDashboardOwner: { id: string; email: string } | null = null;
  let matchingUser: { id: string; email: string; user_metadata?: Record<string, unknown> } | null = null;

  const { data: linkedCustomers } = await supabaseAdmin
    .from('customers')
    .select('auth_user_id')
    .not('auth_user_id', 'is', null);
  const customerAuthIds = new Set(
    (linkedCustomers || []).map((c: any) => String(c.auth_user_id || '')).filter(Boolean)
  );

  while (page <= 20) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error || !data?.users?.length) break;

    for (const u of data.users) {
      const uEmail = String(u.email || '').trim().toLowerCase();
      const meta = (u.user_metadata as Record<string, unknown>) || {};
      const appMeta = (u.app_metadata as Record<string, unknown>) || {};
      const role = String(meta.role || '').trim().toLowerCase();
      const provider = String(appMeta.provider || '').trim().toLowerCase();
      const hasCustomerMeta = Boolean(meta.date_of_birth || meta.phone || meta.whatsapp_number);

      if (role === 'owner' && uEmail && !explicitOwner) {
        explicitOwner = { id: u.id, email: uEmail };
      } else if (
        !inferredDashboardOwner &&
        uEmail &&
        provider === 'email' &&
        !hasCustomerMeta &&
        !customerAuthIds.has(u.id)
      ) {
        inferredDashboardOwner = { id: u.id, email: uEmail };
      }

      if (targetEmail && uEmail === targetEmail && !matchingUser) {
        matchingUser = {
          id: u.id,
          email: uEmail,
          user_metadata: meta,
        };
      }
    }

    if ((explicitOwner && (!targetEmail || matchingUser)) || data.users.length < perPage) {
      break;
    }
    page += 1;
  }

  return { existingOwner: explicitOwner || inferredDashboardOwner, matchingUser };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      { error: 'Supabase service role credentials are not configured on Edge Functions.' },
      500
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Check current admin slot status across admin_config + auth.users
  let cfgRow: { admin_email?: string; auth_user_id?: string } | null = null;
  let adminConfigTableAvailable = true;
  try {
    const { data, error } = await supabaseAdmin
      .from('admin_config')
      .select('admin_email, auth_user_id')
      .limit(1)
      .maybeSingle();
    if (error) {
      adminConfigTableAvailable = false;
    } else if (data?.admin_email) {
      cfgRow = data;
    }
  } catch {
    adminConfigTableAvailable = false;
  }

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'create';

  if (action === 'status') {
    if (cfgRow?.admin_email) {
      return jsonResponse({
        is_claimed: true,
        claimed_email: String(cfgRow.admin_email).trim().toLowerCase(),
      });
    }
    const { existingOwner } = await findOwnerOrMatchingAuthUser(supabaseAdmin, '');
    if (existingOwner) {
      if (adminConfigTableAvailable) {
        try {
          await supabaseAdmin.from('admin_config').upsert(
            [
              {
                id: 'singleton',
                admin_email: existingOwner.email,
                auth_user_id: existingOwner.id,
              },
            ],
            { onConflict: 'id' }
          );
        } catch {
          // ignore
        }
      }
      return jsonResponse({
        is_claimed: true,
        claimed_email: existingOwner.email,
      });
    }
    return jsonResponse({ is_claimed: false, claimed_email: null });
  }

  const cleanEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
    return jsonResponse({ error: 'Please enter a valid Admin Gmail / email address.' }, 400);
  }
  if (!password || password.length < 6 || password.length > 128) {
    return jsonResponse({ error: 'Password must be between 6 and 128 characters.' }, 400);
  }

  if (cfgRow?.admin_email) {
    return jsonResponse(
      {
        error:
          'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
        is_claimed: true,
        claimed_email: String(cfgRow.admin_email).trim().toLowerCase(),
      },
      409
    );
  }

  // Reject genuine authenticated customer accounts
  const { data: custMatch } = await supabaseAdmin
    .from('customers')
    .select('id, auth_user_id')
    .ilike('email', cleanEmail)
    .maybeSingle();
  if (custMatch?.auth_user_id) {
    return jsonResponse(
      { error: 'Access denied. Customer Gmail accounts cannot be registered as Admin.' },
      403
    );
  }

  const { existingOwner, matchingUser } = await findOwnerOrMatchingAuthUser(supabaseAdmin, cleanEmail);

  if (existingOwner && existingOwner.email !== cleanEmail) {
    if (adminConfigTableAvailable) {
      try {
        await supabaseAdmin.from('admin_config').upsert(
          [
            {
              id: 'singleton',
              admin_email: existingOwner.email,
              auth_user_id: existingOwner.id,
            },
          ],
          { onConflict: 'id' }
        );
      } catch {
        // ignore
      }
    }
    return jsonResponse(
      {
        error:
          'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
        is_claimed: true,
        claimed_email: existingOwner.email,
      },
      409
    );
  }

  let finalUserId = '';

  if (matchingUser) {
    if (existingOwner && existingOwner.id === matchingUser.id) {
      if (adminConfigTableAvailable) {
        try {
          await supabaseAdmin.from('admin_config').upsert(
            [{ id: 'singleton', admin_email: cleanEmail, auth_user_id: matchingUser.id }],
            { onConflict: 'id' }
          );
        } catch {
          // ignore
        }
      }
      return jsonResponse(
        {
          error: 'An Admin account is already registered. Please sign in with your password.',
          is_claimed: true,
          claimed_email: cleanEmail,
        },
        409
      );
    }

    // Reclaim/finalize an un-claimed auth user matching this email (e.g. incomplete prior signup)
    const { data: updated, error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(
      matchingUser.id,
      {
        password,
        email_confirm: true,
        user_metadata: {
          ...(matchingUser.user_metadata || {}),
          role: 'owner',
          full_name: 'Sri Sathya Sai Mess Admin',
        },
      }
    );
    if (updateErr || !updated?.user?.id) {
      return jsonResponse(
        { error: updateErr?.message || 'Could not finalize admin password in Supabase.' },
        400
      );
    }
    finalUserId = updated.user.id;
  } else {
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: {
        role: 'owner',
        full_name: 'Sri Sathya Sai Mess Admin',
      },
    });
    if (createErr || !created?.user?.id) {
      return jsonResponse(
        { error: createErr?.message || 'Failed to create admin account in Supabase.' },
        400
      );
    }
    finalUserId = created.user.id;
  }

  if (adminConfigTableAvailable && finalUserId) {
    try {
      await supabaseAdmin.from('admin_config').upsert(
        [
          {
            id: 'singleton',
            admin_email: cleanEmail,
            auth_user_id: finalUserId,
          },
        ],
        { onConflict: 'id' }
      );
    } catch {
      // Best effort if schema is pending
    }
  }

  return jsonResponse({
    success: true,
    is_claimed: true,
    claimed_email: cleanEmail,
    message: 'New Admin Gmail and password created in Supabase!',
  });
});
