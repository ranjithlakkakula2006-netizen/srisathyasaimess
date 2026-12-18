import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function respond(statusCode: number, body: Record<string, unknown>) {
  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}

async function findOwnerOrMatchingAuthUser(
  supabaseAdmin: SupabaseClient<any>,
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

export const handler = async (event: any) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return respond(405, { error: 'Method Not Allowed' });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return respond(503, {
      error: 'Server-side Supabase service role key is not configured on Netlify.',
    });
  }

  let body: Record<string, unknown> = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return respond(400, { error: 'Invalid JSON request body.' });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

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
      return respond(200, {
        is_claimed: true,
        claimed_email: String(cfgRow.admin_email).trim().toLowerCase(),
      });
    }
    const { existingOwner } = await findOwnerOrMatchingAuthUser(supabaseAdmin, '');
    if (existingOwner) {
      if (adminConfigTableAvailable) {
        try {
          await supabaseAdmin.from('admin_config').upsert(
            [{ id: 'singleton', admin_email: existingOwner.email, auth_user_id: existingOwner.id }],
            { onConflict: 'id' }
          );
        } catch {
          // ignore
        }
      }
      return respond(200, {
        is_claimed: true,
        claimed_email: existingOwner.email,
      });
    }
    return respond(200, { is_claimed: false, claimed_email: null });
  }

  const cleanEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
    return respond(400, { error: 'Please enter a valid Admin Gmail / email address.' });
  }
  if (!password || password.length < 6 || password.length > 128) {
    return respond(400, { error: 'Password must be between 6 and 128 characters.' });
  }

  if (cfgRow?.admin_email) {
    return respond(409, {
      error:
        'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
      is_claimed: true,
      claimed_email: String(cfgRow.admin_email).trim().toLowerCase(),
    });
  }

  const { data: custMatch } = await supabaseAdmin
    .from('customers')
    .select('id, auth_user_id')
    .ilike('email', cleanEmail)
    .maybeSingle();
  if (custMatch?.auth_user_id) {
    return respond(403, {
      error: 'Access denied. Customer Gmail accounts cannot be registered as Admin.',
    });
  }

  const { existingOwner, matchingUser } = await findOwnerOrMatchingAuthUser(supabaseAdmin, cleanEmail);

  if (existingOwner && existingOwner.email !== cleanEmail) {
    if (adminConfigTableAvailable) {
      try {
        await supabaseAdmin.from('admin_config').upsert(
          [{ id: 'singleton', admin_email: existingOwner.email, auth_user_id: existingOwner.id }],
          { onConflict: 'id' }
        );
      } catch {
        // ignore
      }
    }
    return respond(409, {
      error:
        'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
      is_claimed: true,
      claimed_email: existingOwner.email,
    });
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
      return respond(409, {
        error: 'An Admin account is already registered. Please sign in with your password.',
        is_claimed: true,
        claimed_email: cleanEmail,
      });
    }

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
      return respond(400, {
        error: updateErr?.message || 'Could not finalize admin password in Supabase.',
      });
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
      return respond(400, {
        error: createErr?.message || 'Failed to create admin account in Supabase.',
      });
    }
    finalUserId = created.user.id;
  }

  if (adminConfigTableAvailable && finalUserId) {
    try {
      await supabaseAdmin.from('admin_config').upsert(
        [{ id: 'singleton', admin_email: cleanEmail, auth_user_id: finalUserId }],
        { onConflict: 'id' }
      );
    } catch {
      // ignore
    }
  }

  return respond(200, {
    success: true,
    is_claimed: true,
    claimed_email: cleanEmail,
    message: 'New Admin Gmail and password created in Supabase!',
  });
};
