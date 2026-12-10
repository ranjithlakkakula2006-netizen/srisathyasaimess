import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { OwnerProfile } from '../types/restaurant';
import { getOwnerSupabaseClient, getSupabaseConfigError, isSupabaseConfigured } from '../lib/supabaseClient';

export interface AuthActionResult {
  success: boolean;
  error?: string;
  message?: string;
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
  checkSlotStatus: () => Promise<{ is_claimed: boolean; claimed_email?: string | null }>;
  registerSingleAdmin: (
    email: string,
    password: string,
    confirmPassword: string
  ) => Promise<AuthActionResult>;
  login: (email: string, password: string) => Promise<AuthActionResult>;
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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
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
  const [isSlotClaimed, setIsSlotClaimed] = useState(false);
  const [claimedAdminEmail, setClaimedAdminEmail] = useState<string | null>(null);
  const claimedAdminEmailRef = useRef<string | null>(null);
  const [isPasswordRecoveryMode, setIsPasswordRecoveryMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.search.includes('reset_token=') ||
      window.location.hash.includes('type=recovery')
    );
  });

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

  const checkSlotStatus = async (): Promise<{
    is_claimed: boolean;
    claimed_email?: string | null;
  }> => {
    try {
      const supabase = await getOwnerSupabaseClient();
      if (!supabase) return { is_claimed: false, claimed_email: null };

      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_admin_slot_status');
      if (!rpcErr && rpcData) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        const isClaimed = Boolean(row?.is_claimed);
        const claimedEmail = row?.claimed_email || null;
        claimedAdminEmailRef.current = claimedEmail;
        setIsSlotClaimed(isClaimed);
        setClaimedAdminEmail(claimedEmail);
        return { is_claimed: isClaimed, claimed_email: claimedEmail };
      }

      const { data: tableData, error: tableErr } = await supabase
        .from('admin_config')
        .select('admin_email')
        .limit(1)
        .maybeSingle();

      if (!tableErr && tableData?.admin_email) {
        claimedAdminEmailRef.current = tableData.admin_email;
        setIsSlotClaimed(true);
        setClaimedAdminEmail(tableData.admin_email);
        return { is_claimed: true, claimed_email: tableData.admin_email };
      }
    } catch (e) {
      console.warn('Could not check admin slot status:', e);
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
          claimedAdminEmailRef.current = cleanEmail;
          setIsSlotClaimed(true);
          setClaimedAdminEmail(cleanEmail);
          return true;
        }
      }

      const { error: rpcErr } = await supabase.rpc('claim_single_admin_slot', {
        p_email: cleanEmail,
        p_auth_user_id: authUserId,
      });
      if (!rpcErr) {
        claimedAdminEmailRef.current = cleanEmail;
        setIsSlotClaimed(true);
        setClaimedAdminEmail(cleanEmail);
        return true;
      }

      const { error: upsertErr } = await supabase
        .from('admin_config')
        .upsert([{ id: 'singleton', admin_email: cleanEmail, auth_user_id: authUserId }], {
          onConflict: 'id',
        });
      if (!upsertErr) {
        claimedAdminEmailRef.current = cleanEmail;
        setIsSlotClaimed(true);
        setClaimedAdminEmail(cleanEmail);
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

          if (session?.user && isOwnerUser(session.user)) {
            const ownerUser: OwnerProfile = {
              id: session.user.id,
              email: session.user.email || claimedAdminEmailRef.current || '',
              full_name: session.user.user_metadata?.full_name || 'Restaurant Owner',
              role: 'owner',
              is_active: true,
            };
            if (isMounted) {
              persistOwnerSession(session.access_token, ownerUser);
            }
          } else if (isMounted) {
            clearOwnerSession();
          }

          const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
            if (!isMounted) return;
            if (event === 'PASSWORD_RECOVERY') {
              if (newSession?.user && isOwnerUser(newSession.user)) {
                setIsPasswordRecoveryMode(true);
              } else {
                setIsPasswordRecoveryMode(false);
                clearOwnerSession();
                return;
              }
            }
            if (newSession?.user && isOwnerUser(newSession.user)) {
              const ownerUser: OwnerProfile = {
                id: newSession.user.id,
                email: newSession.user.email || claimedAdminEmailRef.current || '',
                full_name: newSession.user.user_metadata?.full_name || 'Restaurant Owner',
                role: 'owner',
                is_active: true,
              };
              persistOwnerSession(newSession.access_token, ownerUser);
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

      const slot = await checkSlotStatus();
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
        .select('id')
        .ilike('email', cleanEmail)
        .maybeSingle();
      if (custMatch) {
        return {
          success: false,
          error: 'Access denied. Customer Gmail accounts cannot be registered as Admin.',
        };
      }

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

      if (error) {
        const msg = error.message || 'Failed to create admin account.';
        if (/already registered/i.test(msg)) {
          return {
            success: false,
            error:
              'This Gmail is already registered in Supabase. Use Sign In, Forgot Password, or enter a different new Gmail address.',
          };
        }
        return { success: false, error: msg };
      }

      // Supabase returns empty identities array if email already exists and confirm email is on
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return {
          success: false,
          error:
            'This Gmail already exists in Supabase. Please Sign In, use Forgot Password to reset it, or try a new Gmail address.',
        };
      }

      // Best-effort save to admin_config (does not fail if admin_config SQL table isn't created yet)
      await syncAdminConfigBestEffort(supabase, cleanEmail, data.user?.id || null, false);

      if (!data.session?.access_token) {
        return {
          success: true,
          requiresEmailVerification: true,
          message:
            'New Admin Gmail and password created! Check your Gmail inbox for the verification link (or turn off "Confirm email" in Supabase Auth), then sign in.',
        };
      }

      const ownerUser: OwnerProfile = {
        id: data.user?.id || 'owner-admin-1',
        email: cleanEmail,
        full_name: 'Sri Sathya Sai Mess Admin',
        role: 'owner',
        is_active: true,
      };

      persistOwnerSession(data.session.access_token, ownerUser);

      return {
        success: true,
        message: 'New Admin Gmail and password created! Opening Admin Dashboard...',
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

      const { data, error: supaErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (supaErr || !data?.session?.user) {
        return {
          success: false,
          error: supaErr?.message || 'Incorrect admin email or password.',
        };
      }

      const slot = await checkSlotStatus();
      if (
        slot.is_claimed &&
        slot.claimed_email &&
        slot.claimed_email.toLowerCase().trim() !== cleanEmail
      ) {
        await supabase.auth.signOut();
        return {
          success: false,
          error: 'Access denied. Only the registered admin account can log in.',
        };
      }

      if (!slot.is_claimed) {
        const isExplicitOwner = data.session.user.user_metadata?.role === 'owner';
        if (!isExplicitOwner) {
          const { data: custMatch } = await supabase
            .from('customers')
            .select('id')
            .ilike('email', cleanEmail)
            .maybeSingle();
          if (custMatch) {
            await supabase.auth.signOut();
            return {
              success: false,
              error: 'Access denied. Customer accounts cannot log in as Admin.',
            };
          }
        }

        await syncAdminConfigBestEffort(supabase, cleanEmail, data.session.user.id, false);
      }

      const ownerUser: OwnerProfile = {
        id: data.session.user.id,
        email: data.session.user.email || cleanEmail,
        full_name: data.session.user.user_metadata?.full_name || 'Restaurant Owner',
        role: 'owner',
        is_active: true,
      };
      persistOwnerSession(data.session.access_token, ownerUser);

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Login connection failed.' };
    }
  };

  const sendAdminPasswordReset = async (email: string): Promise<AuthActionResult> => {
    try {
      if (!isSupabaseConfigured()) {
        return { success: false, error: getSupabaseConfigError() };
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return { success: false, error: 'Please enter a valid Admin Gmail address.' };
      }

      const slot = await checkSlotStatus();
      if (
        slot.is_claimed &&
        slot.claimed_email &&
        slot.claimed_email.toLowerCase().trim() !== cleanEmail
      ) {
        return {
          success: false,
          error: 'This email does not match the registered Admin Gmail in the database.',
        };
      }

      const supabase = await getOwnerSupabaseClient();
      if (!supabase) {
        return { success: false, error: 'Supabase client is unavailable.' };
      }

      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/?reset_token=1` : undefined;

      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
      if (error) {
        return { success: false, error: error.message || 'Could not send reset email.' };
      }

      return {
        success: true,
        message: `Password reset link sent to ${cleanEmail}. Check your Gmail inbox and click the link to set a new password.`,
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
      if (!newPassword || newPassword.length < 6) {
        return { success: false, error: 'New password must be at least 6 characters long.' };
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
          error: 'Your reset link has expired or is invalid. Please request a new reset email.',
        };
      }

      const { data, error } = await supabase.auth.updateUser({
        password: newPassword,
        data: {
          role: 'owner',
          full_name: 'Sri Sathya Sai Mess Admin',
        },
      });

      if (error) {
        return { success: false, error: error.message || 'Failed to update admin password.' };
      }

      const { data: freshSession } = await supabase.auth.getSession();
      const updatedUserEmail = (data.user?.email || freshSession.session?.user?.email || '').toLowerCase();

      if (freshSession.session && updatedUserEmail) {
        const ownerUser: OwnerProfile = {
          id: freshSession.session.user.id,
          email: updatedUserEmail,
          full_name: freshSession.session.user.user_metadata?.full_name || 'Restaurant Owner',
          role: 'owner',
          is_active: true,
        };
        persistOwnerSession(freshSession.session.access_token, ownerUser);
        await syncAdminConfigBestEffort(supabase, updatedUserEmail, freshSession.session.user.id, false);
      }

      clearPasswordRecoveryMode();
      return {
        success: true,
        message: 'Admin password updated! Opening Admin Dashboard...',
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

      const cleanCurrentEmail = (input.currentEmail || user?.email || '').trim().toLowerCase();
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

      if (wantsEmailChange) {
        // Best-effort update admin_config to the new target email when authorized
        await syncAdminConfigBestEffort(
          supabase,
          cleanNewEmail,
          updatedData.user?.id || signInData.session.user.id,
          true
        );
      }

      const activeSession = freshSession.session || signInData.session;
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
