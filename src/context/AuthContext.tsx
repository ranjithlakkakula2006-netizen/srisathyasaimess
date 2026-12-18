import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { OwnerProfile } from '../types/restaurant';
import { getOwnerSupabaseClient, getSupabaseConfigError, isSupabaseConfigured } from '../lib/supabaseClient';

export interface AuthActionResult {
  success: boolean;
  error?: string;
  message?: string;
  retryAfterSeconds?: number;
  requiresEmailVerification?: boolean;
  emailChangePending?: boolean;
}

export interface ChangeAdminCredentialsInput {
  currentEmail?: string;
  currentPassword: string;
  newEmail?: string;
  newPassword?: string;
  confirmPassword?: string;
}

interface AuthContextType {
  token: string | null;
  user: OwnerProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isSlotClaimed: boolean;
  claimedAdminEmail: string | null;
  isPasswordRecoveryMode: boolean;
  clearPasswordRecoveryMode: () => void;
  checkSlotStatus: (options?: {
    checkServerFallback?: boolean;
  }) => Promise<{ is_claimed: boolean; claimed_email?: string | null }>;
  registerSingleAdmin: (
    email: string,
    password: string,
    confirmPassword: string
  ) => Promise<AuthActionResult>;
  login: (email: string, password: string) => Promise<AuthActionResult>;
  resendAdminConfirmationEmail: (email: string) => Promise<AuthActionResult>;
  sendAdminPasswordReset: (email: string) => Promise<AuthActionResult>;
  completeAdminPasswordRecovery: (
    newPassword: string,
    confirmPassword: string
  ) => Promise<AuthActionResult>;
  changeAdminCredentials: (input: ChangeAdminCredentialsInput) => Promise<AuthActionResult>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_COOLDOWN_KEY = 'sai_mess_admin_reset_cooldown_until';
const CLAIMED_SLOT_STORAGE_KEY = 'sai_mess_admin_slot_claimed_email';
const RESET_COOLDOWN_SECONDS = 60;
const GENERIC_RESET_MESSAGE = 'If this is the admin email, a reset link has been sent.';

function readLocalClaimedEmail(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = localStorage.getItem(CLAIMED_SLOT_STORAGE_KEY);
    return val && val.trim() ? val.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

function saveLocalClaimedEmail(email: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (email && email.trim()) {
      localStorage.setItem(CLAIMED_SLOT_STORAGE_KEY, email.trim().toLowerCase());
    } else {
      localStorage.removeItem(CLAIMED_SLOT_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function getLiveHttpsSiteUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const parsed = new URL(window.location.origin);
    const host = parsed.hostname.toLowerCase();
    const isLocal =
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local');
    if (parsed.protocol === 'https:' && !isLocal) {
      return parsed.origin;
    }
  } catch {
    // ignore
  }
  return undefined;
}

function getRemainingResetCooldownSeconds(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = sessionStorage.getItem(RESET_COOLDOWN_KEY);
    const until = raw ? Number(raw) : 0;
    if (Number.isFinite(until) && until > Date.now()) {
      return Math.ceil((until - Date.now()) / 1000);
    }
  } catch {
    // ignore
  }
  return 0;
}

function setResetCooldownSeconds(seconds: number): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(RESET_COOLDOWN_KEY, String(Date.now() + Math.max(1, seconds) * 1000));
  } catch {
    // ignore
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialLocalClaimedEmail = readLocalClaimedEmail();
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sai_mess_admin_token');
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<OwnerProfile | null>(() => {
    try {
      const savedUser = localStorage.getItem('sai_mess_admin_user');
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSlotClaimed, setIsSlotClaimed] = useState(() => Boolean(initialLocalClaimedEmail));
  const [claimedAdminEmail, setClaimedAdminEmail] = useState<string | null>(initialLocalClaimedEmail);
  const claimedAdminEmailRef = useRef<string | null>(initialLocalClaimedEmail);
  const pendingAdminEmailRef = useRef<string | null>(null);
  const [isPasswordRecoveryMode, setIsPasswordRecoveryMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.search.includes('reset_token=') ||
      window.location.hash.includes('type=recovery')
    );
  });

  const markSlotClaimedState = (claimed: boolean, emailValue: string | null) => {
    const clean = emailValue && emailValue.trim() ? emailValue.trim().toLowerCase() : null;
    claimedAdminEmailRef.current = claimed ? clean : null;
    setIsSlotClaimed(claimed);
    setClaimedAdminEmail(claimed ? clean : null);
    if (claimed && clean) {
      saveLocalClaimedEmail(clean);
    } else if (!claimed) {
      saveLocalClaimedEmail(null);
    }
  };

  const persistOwnerSession = (accessToken: string, ownerUser: OwnerProfile) => {
    setToken(accessToken);
    setUser(ownerUser);
    try {
      localStorage.setItem('sai_mess_admin_token', accessToken);
      localStorage.setItem('sai_mess_admin_user', JSON.stringify(ownerUser));
    } catch {}
  };

  const clearOwnerSession = () => {
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem('sai_mess_admin_token');
      localStorage.removeItem('sai_mess_admin_user');
    } catch {}
  };

  const clearPasswordRecoveryMode = () => {
    setIsPasswordRecoveryMode(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('reset_token') || url.hash.includes('type=recovery')) {
        url.searchParams.delete('reset_token');
        const cleanSearch = url.searchParams.toString();
        const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
        window.history.replaceState(null, '', nextUrl);
      }
    }
  };

  const checkSlotStatus = async (options?: {
    checkServerFallback?: boolean;
  }): Promise<{
    is_claimed: boolean;
    claimed_email?: string | null;
  }> => {
    try {
      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        const localHint = readLocalClaimedEmail();
        return { is_claimed: Boolean(localHint), claimed_email: localHint };
      }

      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_admin_slot_status');
      if (!rpcErr && rpcData) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        const isClaimed = Boolean(row?.is_claimed);
        const claimedEmail = row?.claimed_email ? String(row.claimed_email).trim().toLowerCase() : null;
        if (isClaimed) {
          markSlotClaimedState(true, claimedEmail);
          return { is_claimed: true, claimed_email: claimedEmail };
        }
        // Only clear local cache right away when not doing a server fallback check
        if (!options?.checkServerFallback) {
          markSlotClaimedState(false, null);
          return { is_claimed: false, claimed_email: null };
        }
      }

      const { data: tableData, error: tableErr } = await supabase
        .from('admin_config')
        .select('admin_email')
        .limit(1)
        .maybeSingle();

      if (!tableErr && tableData?.admin_email) {
        const claimedEmail = String(tableData.admin_email).trim().toLowerCase();
        markSlotClaimedState(true, claimedEmail);
        return { is_claimed: true, claimed_email: claimedEmail };
      }

      // When opening the Admin Login portal, optionally verify via server/Edge helper
      if (options?.checkServerFallback) {
        try {
          const { data: edgeData, error: edgeErr } = await supabase.functions.invoke(
            'admin-create-slot',
            { body: { action: 'status' } }
          );
          if (!edgeErr && edgeData && typeof edgeData.is_claimed === 'boolean') {
            if (edgeData.is_claimed) {
              const claimedEmail = edgeData.claimed_email
                ? String(edgeData.claimed_email).trim().toLowerCase()
                : null;
              markSlotClaimedState(true, claimedEmail);
              return { is_claimed: true, claimed_email: claimedEmail };
            }
            markSlotClaimedState(false, null);
            return { is_claimed: false, claimed_email: null };
          }
        } catch {
          // Edge function may not be deployed yet
        }

        try {
          const resp = await fetch('/.netlify/functions/admin-create-slot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status' }),
          });
          const ct = resp.headers.get('content-type') || '';
          if (resp.ok && ct.includes('application/json')) {
            const netlifyData = await resp.json();
            if (typeof netlifyData?.is_claimed === 'boolean') {
              if (netlifyData.is_claimed) {
                const claimedEmail = netlifyData.claimed_email
                  ? String(netlifyData.claimed_email).trim().toLowerCase()
                  : null;
                markSlotClaimedState(true, claimedEmail);
                return { is_claimed: true, claimed_email: claimedEmail };
              }
              markSlotClaimedState(false, null);
              return { is_claimed: false, claimed_email: null };
            }
          }
        } catch {
          // Netlify function may not be deployed
        }

        try {
          const resp = await fetch('/api/auth/admin-create-slot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status' }),
          });
          const ct = resp.headers.get('content-type') || '';
          if (resp.ok && ct.includes('application/json')) {
            const serverData = await resp.json();
            if (typeof serverData?.is_claimed === 'boolean') {
              if (serverData.is_claimed) {
                const claimedEmail = serverData.claimed_email
                  ? String(serverData.claimed_email).trim().toLowerCase()
                  : null;
                markSlotClaimedState(true, claimedEmail);
                return { is_claimed: true, claimed_email: claimedEmail };
              }
              markSlotClaimedState(false, null);
              return { is_claimed: false, claimed_email: null };
            }
          }
        } catch {
          // Express endpoint unavailable on static hosting
        }
      }

      if ((!rpcErr && rpcData && !Boolean((Array.isArray(rpcData) ? rpcData[0] : rpcData)?.is_claimed)) || (!tableErr && !tableData)) {
        markSlotClaimedState(false, null);
        return { is_claimed: false, claimed_email: null };
      }
    } catch (e) {
      console.warn('Could not check admin slot status:', e);
    }

    const localHint = readLocalClaimedEmail();
    if (localHint) {
      markSlotClaimedState(true, localHint);
      return { is_claimed: true, claimed_email: localHint };
    }
    return { is_claimed: false, claimed_email: null };
  };

  const syncAdminConfigBestEffort = async (
    supabase: NonNullable<Awaited<ReturnType<typeof getOwnerSupabaseClient>>>,
    cleanEmail: string,
    authUserId: string | null,
    isUpdate = false
  ): Promise<boolean> => {
    try {
      if (isUpdate) {
        const { error: updateErr } = await supabase
          .from('admin_config')
          .update({ admin_email: cleanEmail, ...(authUserId ? { auth_user_id: authUserId } : {}) })
          .eq('id', 'singleton');
        if (!updateErr) {
          markSlotClaimedState(true, cleanEmail);
          return true;
        }
      }

      const { error: rpcErr } = await supabase.rpc('claim_single_admin_slot', {
        p_email: cleanEmail,
        p_auth_user_id: authUserId,
      });
      if (!rpcErr) {
        markSlotClaimedState(true, cleanEmail);
        return true;
      }

      const { error: upsertErr } = await supabase
        .from('admin_config')
        .upsert([{ id: 'singleton', admin_email: cleanEmail, auth_user_id: authUserId }], {
          onConflict: 'id',
        });
      if (!upsertErr) {
        markSlotClaimedState(true, cleanEmail);
        return true;
      }
    } catch {
      // Best-effort when admin_config table is not yet deployed in Supabase
    }
    return false;
  };

  useEffect(() => {
    let isMounted = true;
    let subscription: { unsubscribe: () => void } | null = null;

    const initAuth = async () => {
      try {
        const slotStatus = await checkSlotStatus();
        if (slotStatus?.claimed_email) {
          claimedAdminEmailRef.current = slotStatus.claimed_email;
        }

        const isOwnerUser = (u: any) => {
          if (!u) return false;
          const uEmail = (u.email || '').toLowerCase().trim();
          const pendingEmail = (pendingAdminEmailRef.current || '').toLowerCase().trim();
          if (pendingEmail && uEmail === pendingEmail) {
            return true;
          }
          const targetEmail = (claimedAdminEmailRef.current || '').toLowerCase().trim();
          if (targetEmail) {
            return uEmail === targetEmail;
          }
          return u.user_metadata?.role === 'owner';
        };

        const supabase = await getOwnerSupabaseClient();
        if (supabase) {
          const {
            data: { session },
          } = await supabase.auth.getSession();

          let activeVerifiedSession = session;
          if (session?.user) {
            // Confirm user still exists in Supabase Auth (in case old admin was deleted in Dashboard)
            const { data: verifiedUserData, error: verifiedUserErr } = await supabase.auth.getUser();
            if (verifiedUserErr || !verifiedUserData?.user) {
              try {
                await supabase.auth.signOut();
              } catch {
                // ignore
              }
              activeVerifiedSession = null;
            }
          }

          if (activeVerifiedSession?.user && isOwnerUser(activeVerifiedSession.user)) {
            const resolvedEmail = (
              activeVerifiedSession.user.email ||
              claimedAdminEmailRef.current ||
              ''
            )
              .trim()
              .toLowerCase();
            const ownerUser: OwnerProfile = {
              id: activeVerifiedSession.user.id,
              email: resolvedEmail,
              full_name: activeVerifiedSession.user.user_metadata?.full_name || 'Restaurant Owner',
              role: 'owner',
              is_active: true,
            };
            if (isMounted) {
              persistOwnerSession(activeVerifiedSession.access_token, ownerUser);
              if (resolvedEmail) {
                markSlotClaimedState(true, resolvedEmail);
                void syncAdminConfigBestEffort(
                  supabase,
                  resolvedEmail,
                  activeVerifiedSession.user.id,
                  false
                );
              }
            }
          } else if (isMounted) {
            clearOwnerSession();
          }

          const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
            if (!isMounted) return;
            if (event === 'PASSWORD_RECOVERY') {
              // Keep recovery session active for updateUser({ password }) without granting dashboard access until sign-in
              setIsPasswordRecoveryMode(Boolean(newSession?.user));
              return;
            }
            if (newSession?.user && isOwnerUser(newSession.user)) {
              const resolvedEmail = (
                newSession.user.email ||
                claimedAdminEmailRef.current ||
                ''
              )
                .trim()
                .toLowerCase();
              const ownerUser: OwnerProfile = {
                id: newSession.user.id,
                email: resolvedEmail,
                full_name: newSession.user.user_metadata?.full_name || 'Restaurant Owner',
                role: 'owner',
                is_active: true,
              };
              persistOwnerSession(newSession.access_token, ownerUser);
              if (resolvedEmail) {
                markSlotClaimedState(true, resolvedEmail);
              }
            } else if (!newSession || !isOwnerUser(newSession.user)) {
              clearOwnerSession();
            }
          });
          subscription = listener?.subscription || null;
        } else if (isMounted) {
          clearOwnerSession();
        }
      } catch (err) {
        console.warn('[AUTH] Session verification note:', err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    initAuth();

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  const tryServerAdminCreateSlot = async (
    supabase: NonNullable<Awaited<ReturnType<typeof getOwnerSupabaseClient>>>,
    cleanEmail: string,
    password: string
  ): Promise<{
    handled: boolean;
    success?: boolean;
    error?: string;
    isClaimed?: boolean;
    claimedEmail?: string | null;
  }> => {
    // 1. Try Supabase Edge Function (`admin-create-slot`)
    try {
      const { data, error } = await supabase.functions.invoke('admin-create-slot', {
        body: { email: cleanEmail, password },
      });

      if (!error && data?.success) {
        return {
          handled: true,
          success: true,
          isClaimed: true,
          claimedEmail: String(data.claimed_email || cleanEmail).trim().toLowerCase(),
        };
      }

      if (error) {
        const ctx: any = (error as any).context;
        const status = typeof ctx?.status === 'number' ? ctx.status : 0;
        let errBody: any = null;
        if (ctx && typeof ctx.text === 'function') {
          try {
            const raw = await ctx.text();
            errBody = raw ? JSON.parse(raw) : null;
          } catch {
            errBody = null;
          }
        }
        // Only treat as handled when the Edge Function actually responded (not 404/network/500 missing secret)
        if (status === 400 || status === 403 || status === 409) {
          return {
            handled: true,
            success: false,
            error: errBody?.error || error.message || 'Could not create admin account.',
            isClaimed: Boolean(errBody?.is_claimed),
            claimedEmail: errBody?.claimed_email
              ? String(errBody.claimed_email).trim().toLowerCase()
              : null,
          };
        }
      }
    } catch {
      // Edge function unavailable; try Netlify function next
    }

    // 2. Try Netlify Function (`/.netlify/functions/admin-create-slot`)
    try {
      const resp = await fetch('/.netlify/functions/admin-create-slot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      const ct = resp.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const payload = await resp.json().catch(() => ({}));
        if (resp.ok && payload?.success) {
          return {
            handled: true,
            success: true,
            isClaimed: true,
            claimedEmail: String(payload.claimed_email || cleanEmail).trim().toLowerCase(),
          };
        }
        if (resp.status === 400 || resp.status === 403 || resp.status === 409) {
          return {
            handled: true,
            success: false,
            error: payload?.error || 'Could not create admin account.',
            isClaimed: Boolean(payload?.is_claimed),
            claimedEmail: payload?.claimed_email
              ? String(payload.claimed_email).trim().toLowerCase()
              : null,
          };
        }
      }
    } catch {
      // Netlify function unavailable; fall back to direct Supabase client signup
    }

    // 3. Try Express server route (`/api/auth/admin-create-slot`) when running with backend server
    try {
      const resp = await fetch('/api/auth/admin-create-slot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      const ct = resp.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const payload = await resp.json().catch(() => ({}));
        if (resp.ok && payload?.success) {
          return {
            handled: true,
            success: true,
            isClaimed: true,
            claimedEmail: String(payload.claimed_email || cleanEmail).trim().toLowerCase(),
          };
        }
        if (resp.status === 400 || resp.status === 403 || resp.status === 409) {
          return {
            handled: true,
            success: false,
            error: payload?.error || 'Could not create admin account.',
            isClaimed: Boolean(payload?.is_claimed),
            claimedEmail: payload?.claimed_email
              ? String(payload.claimed_email).trim().toLowerCase()
              : null,
          };
        }
      }
    } catch {
      // Express endpoint unavailable; fall back to direct Supabase client signup
    }

    return { handled: false };
  };

  const registerSingleAdmin = async (
    email: string,
    password: string,
    confirmPassword: string
  ): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return { success: false, error: 'Please enter a valid Admin Gmail / email address.' };
      }
      if (password !== confirmPassword) {
        return { success: false, error: 'Passwords do not match.' };
      }
      if (password.length < 6) {
        return { success: false, error: 'Password must be at least 6 characters long.' };
      }

      const slot = await checkSlotStatus({ checkServerFallback: true });
      if (slot.is_claimed) {
        return {
          success: false,
          error:
            'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
        };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const { data: custMatch } = await supabase
        .from('customers')
        .select('id, auth_user_id')
        .ilike('email', cleanEmail)
        .maybeSingle();
      if (custMatch?.auth_user_id) {
        return {
          success: false,
          error: 'Access denied. Customer Gmail accounts cannot be registered as Admin.',
        };
      }

      // Prefer server/Edge creation (bypasses email confirmation bottleneck & locks admin_config atomically)
      const serverResult = await tryServerAdminCreateSlot(supabase, cleanEmail, password);
      if (serverResult.handled) {
        if (!serverResult.success) {
          if (serverResult.isClaimed) {
            markSlotClaimedState(true, serverResult.claimedEmail || cleanEmail);
          }
          return {
            success: false,
            error: serverResult.error || 'Failed to create admin account.',
          };
        }

        const effectiveEmail = serverResult.claimedEmail || cleanEmail;
        markSlotClaimedState(true, effectiveEmail);

        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email: effectiveEmail,
          password,
        });

        if (!signInErr && signInData?.session?.user) {
          await syncAdminConfigBestEffort(supabase, effectiveEmail, signInData.session.user.id, false);
          const ownerUser: OwnerProfile = {
            id: signInData.session.user.id,
            email: effectiveEmail,
            full_name: 'Sri Sathya Sai Mess Admin',
            role: 'owner',
            is_active: true,
          };
          persistOwnerSession(signInData.session.access_token, ownerUser);
          return {
            success: true,
            message: 'New Admin Gmail and password created in Supabase! Opening Admin Dashboard...',
          };
        }

        return {
          success: true,
          requiresEmailVerification: true,
          message:
            'New Admin Gmail and password created in Supabase! Please sign in with your new credentials.',
        };
      }

      // Direct Supabase Auth client signup fallback
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
          data: {
            role: 'owner',
            full_name: 'Sri Sathya Sai Mess Admin',
          },
        },
      });

      const userIdentities = data?.user?.identities;
      const emptyIdentities = Array.isArray(userIdentities) && userIdentities.length === 0;

      if (error || emptyIdentities) {
        const msg = error?.message || '';
        if (/already registered/i.test(msg) || emptyIdentities) {
          // If this email already exists in Supabase Auth while slot is unclaimed, try signing in with entered password
          const { data: existingSignIn, error: existingErr } = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password,
          });
          if (!existingErr && existingSignIn?.session?.user) {
            await syncAdminConfigBestEffort(
              supabase,
              cleanEmail,
              existingSignIn.session.user.id,
              false
            );
            markSlotClaimedState(true, cleanEmail);
            const ownerUser: OwnerProfile = {
              id: existingSignIn.session.user.id,
              email: cleanEmail,
              full_name: 'Sri Sathya Sai Mess Admin',
              role: 'owner',
              is_active: true,
            };
            persistOwnerSession(existingSignIn.session.access_token, ownerUser);
            return {
              success: true,
              message: 'Admin Gmail & password verified and saved in Supabase! Opening Admin Dashboard...',
            };
          }

          if (existingErr && /email not confirmed/i.test(existingErr.message || '')) {
            markSlotClaimedState(true, cleanEmail);
            return {
              success: true,
              requiresEmailVerification: true,
              message:
                'This Admin Gmail is already saved in Supabase and waiting for email verification. Click the verification link in your Gmail inbox (or turn off "Confirm email" in Supabase Auth), then Sign In.',
            };
          }

          return {
            success: false,
            error:
              'This Gmail is already registered in Supabase Auth with a different password. Please Sign In with that password or reset it in Supabase Authentication.',
          };
        }

        if (/rate limit|too many requests|for security purposes/i.test(msg)) {
          return {
            success: false,
            error:
              'Supabase email rate limit reached. Wait 1 minute or turn off "Confirm email" in Supabase Dashboard -> Authentication -> Providers -> Email, then try again.',
          };
        }

        return { success: false, error: msg || 'Failed to create admin account.' };
      }

      // If signUp didn't return a session (e.g., auto-confirm check), try immediate sign-in once
      let activeSession = data?.session || null;
      let activeUser = data?.user || null;
      if (!activeSession?.access_token) {
        const { data: immediateLogin } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (immediateLogin?.session?.access_token) {
          activeSession = immediateLogin.session;
          activeUser = immediateLogin.user ?? activeUser;
        }
      }

      const adminConfigSaved = await syncAdminConfigBestEffort(
        supabase,
        cleanEmail,
        activeUser?.id || null,
        false
      );
      markSlotClaimedState(true, cleanEmail);

      if (!activeSession?.access_token) {
        return {
          success: true,
          requiresEmailVerification: true,
          message: adminConfigSaved
            ? 'New Admin Gmail and password stored in Supabase! Check your Gmail inbox for the verification link (or turn off "Confirm email" in Supabase Auth), then sign in.'
            : 'Admin account created in Supabase Auth, waiting for email confirmation. Click the confirmation link in your Gmail inbox (or turn off "Confirm email" in Supabase Auth) and sign in to finish syncing admin_config.',
        };
      }

      const ownerUser: OwnerProfile = {
        id: activeUser?.id || 'owner-admin-1',
        email: cleanEmail,
        full_name: 'Sri Sathya Sai Mess Admin',
        role: 'owner',
        is_active: true,
      };

      persistOwnerSession(activeSession.access_token, ownerUser);

      return {
        success: true,
        message: 'New Admin Gmail and password created in Supabase! Opening Admin Dashboard...',
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error creating admin account.' };
    }
  };

  const login = async (email: string, password: string): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const cleanEmail = email.trim().toLowerCase();
      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      pendingAdminEmailRef.current = cleanEmail;
      const { data, error: supaErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (supaErr || !data?.session?.user) {
        pendingAdminEmailRef.current = null;
        const errMsg = supaErr?.message || 'Incorrect admin email or password.';
        if (/email not confirmed/i.test(errMsg)) {
          return {
            success: false,
            requiresEmailVerification: true,
            error:
              'Email not confirmed yet. Click the confirmation link sent to your Gmail (check Spam/Promotions), or click "Resend Confirmation Email" below. You can also confirm your user directly in Supabase Dashboard -> Authentication -> Users.',
          };
        }
        return {
          success: false,
          error: errMsg,
        };
      }

      const authUser = data.session.user;
      const slot = await checkSlotStatus();
      if (
        slot.is_claimed &&
        slot.claimed_email &&
        slot.claimed_email.toLowerCase().trim() !== cleanEmail
      ) {
        pendingAdminEmailRef.current = null;
        await supabase.auth.signOut();
        return {
          success: false,
          error: 'Access denied. Only the registered admin account can log in.',
        };
      }

      const isExplicitOwner = authUser.user_metadata?.role === 'owner';
      if (!slot.is_claimed && !isExplicitOwner) {
        const meta = authUser.user_metadata || {};
        const appMeta = authUser.app_metadata || {};
        const provider = String(appMeta.provider || '').toLowerCase();
        const providers: string[] = Array.isArray(appMeta.providers)
          ? appMeta.providers.map((p: any) => String(p).toLowerCase())
          : [];
        const isEmailProvider = provider === 'email' || providers.includes('email');
        const hasCustomerMeta = Boolean(meta.date_of_birth || meta.phone || meta.whatsapp_number);

        const { data: custMatch } = await supabase
          .from('customers')
          .select('id, auth_user_id')
          .ilike('email', cleanEmail)
          .maybeSingle();

        const isGenuineCustomer = Boolean(
          !isEmailProvider ||
            hasCustomerMeta ||
            (custMatch?.auth_user_id && custMatch.auth_user_id === authUser.id)
        );

        if (custMatch && isGenuineCustomer) {
          pendingAdminEmailRef.current = null;
          await supabase.auth.signOut();
          return {
            success: false,
            error: 'Access denied. Customer accounts cannot log in as Admin.',
          };
        }

        // Promote a manually created Supabase Dashboard Email+Password admin user
        claimedAdminEmailRef.current = cleanEmail;
        await supabase.auth
          .updateUser({
            data: {
              ...meta,
              role: 'owner',
              full_name: meta.full_name || 'Sri Sathya Sai Mess Admin',
            },
          })
          .catch(() => {});
      }

      claimedAdminEmailRef.current = cleanEmail;
      await syncAdminConfigBestEffort(supabase, cleanEmail, authUser.id, false);
      markSlotClaimedState(true, cleanEmail);
      pendingAdminEmailRef.current = null;

      const ownerUser: OwnerProfile = {
        id: authUser.id,
        email: authUser.email || cleanEmail,
        full_name: authUser.user_metadata?.full_name || 'Restaurant Owner',
        role: 'owner',
        is_active: true,
      };
      persistOwnerSession(data.session.access_token, ownerUser);

      return { success: true };
    } catch (err: any) {
      pendingAdminEmailRef.current = null;
      return { success: false, error: err?.message || 'Login connection failed.' };
    }
  };

  const sendAdminPasswordReset = async (email: string): Promise<AuthActionResult> => {
    try {
      const remaining = getRemainingResetCooldownSeconds();
      if (remaining > 0) {
        return {
          success: false,
          retryAfterSeconds: remaining,
          error: `Please wait ${remaining} seconds before requesting another password reset link.`,
        };
      }

      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return { success: false, error: 'Please enter a valid email address.' };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const liveSiteUrl = getLiveHttpsSiteUrl();
      const { data, error } = await supabase.functions.invoke('admin-forgot-password', {
        body: {
          email: cleanEmail,
          ...(liveSiteUrl ? { site_url: liveSiteUrl } : {}),
        },
      });

      if (error) {
        let status = 500;
        let errMsg = error.message || 'Could not process password reset request.';
        let retryAfter = 0;
        const ctx: any = (error as any).context;
        if (ctx && typeof ctx.status === 'number') {
          status = ctx.status;
          try {
            const text = await ctx.text();
            if (text) {
              const parsed = JSON.parse(text);
              if (parsed?.error) errMsg = String(parsed.error);
              if (typeof parsed?.retry_after_seconds === 'number') {
                retryAfter = parsed.retry_after_seconds;
              }
            }
          } catch {
            // Keep default message
          }
        }
        if (status === 429 || retryAfter > 0) {
          const waitSec = retryAfter > 0 ? retryAfter : RESET_COOLDOWN_SECONDS;
          setResetCooldownSeconds(waitSec);
          return {
            success: false,
            retryAfterSeconds: waitSec,
            error: errMsg,
          };
        }
        return { success: false, error: errMsg };
      }

      setResetCooldownSeconds(RESET_COOLDOWN_SECONDS);
      return {
        success: true,
        retryAfterSeconds: RESET_COOLDOWN_SECONDS,
        message: String(data?.message || GENERIC_RESET_MESSAGE),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to send password reset email.' };
    }
  };

  const completeAdminPasswordRecovery = async (
    newPassword: string,
    confirmPassword: string
  ): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }
      if (!newPassword || newPassword.length < 8) {
        return { success: false, error: 'New password must be at least 8 characters long.' };
      }
      if (newPassword !== confirmPassword) {
        return { success: false, error: 'New passwords do not match.' };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const { data: sessionRes } = await supabase.auth.getSession();
      if (!sessionRes.session) {
        return {
          success: false,
          error: 'Your reset link has expired or has already been used. Please request a new reset email.',
        };
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return { success: false, error: error.message || 'Failed to update admin password.' };
      }

      const recoveryEmail = (sessionRes.session.user?.email || '').trim().toLowerCase();
      if (recoveryEmail) {
        await syncAdminConfigBestEffort(
          supabase,
          recoveryEmail,
          sessionRes.session.user?.id || null,
          false
        );
        markSlotClaimedState(true, recoveryEmail);
      }

      try {
        await supabase.auth.signOut();
      } catch {
        // Ignore transient signOut failure
      }
      clearOwnerSession();
      clearPasswordRecoveryMode();

      return {
        success: true,
        message: 'Password updated! Please sign in with your new password.',
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error resetting password.' };
    }
  };

  const changeAdminCredentials = async (
    input: ChangeAdminCredentialsInput
  ): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const cleanCurrentEmail = (
        input.currentEmail ||
        user?.email ||
        claimedAdminEmail ||
        (await supabase.auth.getUser()).data?.user?.email ||
        ''
      )
        .trim()
        .toLowerCase();
      const cleanNewEmail = (input.newEmail || '').trim().toLowerCase();
      const newPassword = input.newPassword || '';
      const confirmPassword = input.confirmPassword || '';

      if (!cleanCurrentEmail || !EMAIL_REGEX.test(cleanCurrentEmail)) {
        return { success: false, error: 'Please enter your current Admin Gmail address.' };
      }
      if (!input.currentPassword) {
        return { success: false, error: 'Please enter your current password to verify changes.' };
      }

      const wantsEmailChange = Boolean(cleanNewEmail && cleanNewEmail !== cleanCurrentEmail);
      const wantsPasswordChange = Boolean(newPassword);

      if (!wantsEmailChange && !wantsPasswordChange) {
        return {
          success: false,
          error: 'Enter a new Admin Gmail and/or a new Password to update.',
        };
      }

      if (wantsEmailChange && !EMAIL_REGEX.test(cleanNewEmail)) {
        return { success: false, error: 'Please enter a valid new Gmail address.' };
      }

      if (wantsPasswordChange) {
        if (newPassword.length < 6) {
          return { success: false, error: 'New password must be at least 6 characters long.' };
        }
        if (newPassword !== confirmPassword) {
          return { success: false, error: 'New passwords do not match.' };
        }
      }

      // Check claimed slot before attempting credential update
      const slot = await checkSlotStatus();
      if (
        slot.is_claimed &&
        slot.claimed_email &&
        slot.claimed_email.toLowerCase().trim() !== cleanCurrentEmail
      ) {
        return {
          success: false,
          error: 'Current Gmail does not match the registered admin account.',
        };
      }

      // Verify current email + password with Supabase Auth
      const { data: signInData, error: verifyErr } = await supabase.auth.signInWithPassword({
        email: cleanCurrentEmail,
        password: input.currentPassword,
      });

      if (verifyErr || !signInData?.session?.user) {
        return {
          success: false,
          error: verifyErr?.message || 'Current Admin Gmail or password is incorrect.',
        };
      }

      const updatePayload: {
        email?: string;
        password?: string;
        data: { role: string; full_name: string };
      } = {
        data: {
          role: 'owner',
          full_name: 'Sri Sathya Sai Mess Admin',
        },
      };
      if (wantsEmailChange) {
        updatePayload.email = cleanNewEmail;
      }
      if (wantsPasswordChange) {
        updatePayload.password = newPassword;
      }

      const { data: updatedData, error: updateErr } = await supabase.auth.updateUser(
        updatePayload,
        wantsEmailChange && typeof window !== 'undefined'
          ? { emailRedirectTo: window.location.origin }
          : undefined
      );

      if (updateErr) {
        return {
          success: false,
          error: updateErr.message || 'Could not update Admin Gmail / password.',
        };
      }

      const { data: freshSession } = await supabase.auth.getSession();
      const effectiveEmail = (
        updatedData.user?.email ||
        freshSession.session?.user?.email ||
        cleanCurrentEmail
      ).toLowerCase();

      const activeSession = freshSession.session || signInData.session;
      const syncEmail = wantsEmailChange ? cleanNewEmail : effectiveEmail;
      await syncAdminConfigBestEffort(
        supabase,
        syncEmail,
        updatedData.user?.id || activeSession.user.id,
        Boolean(slot.is_claimed)
      );
      markSlotClaimedState(true, effectiveEmail);

      const ownerUser: OwnerProfile = {
        id: activeSession.user.id,
        email: effectiveEmail,
        full_name: 'Sri Sathya Sai Mess Admin',
        role: 'owner',
        is_active: true,
      };
      persistOwnerSession(activeSession.access_token, ownerUser);

      const emailPending = wantsEmailChange && effectiveEmail !== cleanNewEmail;
      if (emailPending && wantsPasswordChange) {
        return {
          success: true,
          emailChangePending: true,
          message: `Password updated immediately! A confirmation link was sent to ${cleanNewEmail} (and your old email if enabled) to finalize the Gmail change.`,
        };
      }
      if (emailPending) {
        return {
          success: true,
          emailChangePending: true,
          message: `Confirmation link sent to ${cleanNewEmail}! Click the link in your new Gmail inbox to complete switching your Admin Gmail.`,
        };
      }

      return {
        success: true,
        emailChangePending: false,
        message: 'Admin Gmail & password updated successfully!',
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error updating admin credentials.' };
    }
  };

  const logout = async () => {
    try {
      const supabase = await getOwnerSupabaseClient();
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch {
      // ignore
    }

    clearOwnerSession();
  };

  const resendAdminConfirmationEmail = async (email: string): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return { success: false, error: 'Please enter a valid Admin Gmail address first.' };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
        },
      });

      if (error) {
        const msg = error.message || 'Could not resend confirmation email.';
        if (/rate limit|too many requests|for security purposes/i.test(msg)) {
          return {
            success: false,
            error:
              'Please wait 60 seconds before resending, or confirm the user directly in Supabase Dashboard -> Authentication -> Users.',
          };
        }
        return { success: false, error: msg };
      }

      return {
        success: true,
        message: `Confirmation email resent to ${cleanEmail}! Check your Inbox/Spam, click the link, then Sign In.`,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to resend confirmation email.' };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        isAuthenticated: Boolean(token),
        isLoading,
        isSlotClaimed,
        claimedAdminEmail,
        isPasswordRecoveryMode,
        clearPasswordRecoveryMode,
        checkSlotStatus,
        registerSingleAdmin,
        login,
        resendAdminConfirmationEmail,
        sendAdminPasswordReset,
        completeAdminPasswordRecovery,
        changeAdminCredentials,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
