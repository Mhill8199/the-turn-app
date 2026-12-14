import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { locationHasPasswordRecovery, passwordRecoveryOnLoad, supabase } from '../lib/supabase';
import SetNewPasswordModal from '../components/SetNewPasswordModal';

const PASSWORD_RESET_REDIRECT = 'https://the-turn-app-sn.netlify.app';
import { mergeProfileSources, readCachedProfile, saveUserProfile } from '../utils/userProfile';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(passwordRecoveryOnLoad);
  const explicitSignOut = useRef(false);
  const bootReady = useRef(false);

  const pullProfile = useCallback(async (userId) => {
    const cached = readCachedProfile(userId);
    if (cached) {
      setProfile((current) => mergeProfileSources(userId, { ...(cached || {}), ...(current?.id === userId ? current : {}) }));
    }
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      if (error || !data) {
        const local = mergeProfileSources(userId, cached);
        if (local) setProfile(local);
        return;
      }
      setProfile(mergeProfileSources(userId, data));
    } catch {
      const local = mergeProfileSources(userId, cached);
      if (local) setProfile(local);
    }
  }, []);

  const adoptSession = useCallback((sessionUser) => {
    if (!sessionUser?.id) return;
    setUser(sessionUser);
    const cached = readCachedProfile(sessionUser.id);
    if (cached) setProfile(mergeProfileSources(sessionUser.id, cached));
    pullProfile(sessionUser.id);
  }, [pullProfile]);

  useEffect(() => {
    let alive = true;

    supabase.auth.getSession()
      .then(({ data }) => {
        if (!alive) return;
        bootReady.current = true;
        const sessionUser = data?.session?.user ?? null;
        setUser(sessionUser);
        if (sessionUser?.id) {
          const cached = readCachedProfile(sessionUser.id);
          if (cached) setProfile(mergeProfileSources(sessionUser.id, cached));
          pullProfile(sessionUser.id);
        }
        if (locationHasPasswordRecovery()) setPasswordRecovery(true);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        bootReady.current = true;
        setLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!alive) return;
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
        if (session?.user) adoptSession(session.user);
        return;
      }
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
        if (session?.user) adoptSession(session.user);
        if (locationHasPasswordRecovery()) setPasswordRecovery(true);
        return;
      }
      if (event === 'SIGNED_OUT') {
        if (!explicitSignOut.current) return;
        explicitSignOut.current = false;
        setUser(null);
        setProfile(null);
        return;
      }
      if (session?.user) adoptSession(session.user);
    });

    const onRecoveryUrl = () => {
      if (locationHasPasswordRecovery()) setPasswordRecovery(true);
    };
    window.addEventListener('hashchange', onRecoveryUrl);
    window.addEventListener('popstate', onRecoveryUrl);

    return () => {
      alive = false;
      subscription.unsubscribe();
      window.removeEventListener('hashchange', onRecoveryUrl);
      window.removeEventListener('popstate', onRecoveryUrl);
    };
  }, [adoptSession, pullProfile]);

  const signInWithEmail = (email, password) =>
    supabase.auth.signInWithPassword({ email, password });

  const signUpWithEmail = (email, password, displayName) =>
    supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });

  const signOut = () => {
    explicitSignOut.current = true;
    return supabase.auth.signOut();
  };

  const requestPasswordReset = (email) =>
    supabase.auth.resetPasswordForEmail(String(email || '').trim(), {
      redirectTo: PASSWORD_RESET_REDIRECT,
    });

  const clearRecoveryParams = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.hash = '';
    ['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type', 'code', 'error', 'error_code', 'error_description'].forEach((key) => {
      url.searchParams.delete(key);
    });
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  };

  const updatePassword = async (newPassword) => {
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { data, error };
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session?.user) {
      adoptSession(sessionData.session.user);
    } else if (data?.user?.email) {
      const signedIn = await supabase.auth.signInWithPassword({
        email: data.user.email,
        password: newPassword,
      });
      if (signedIn.error) return { data, error: signedIn.error };
      if (signedIn.data?.user) adoptSession(signedIn.data.user);
    }
    setPasswordRecovery(false);
    clearRecoveryParams();
    return { data, error: null };
  };

  const patchProfile = useCallback((partial) => {
    if (!partial || typeof partial !== 'object') return;
    setProfile((current) => ({ ...(current || {}), ...partial }));
  }, []);

  const saveProfile = useCallback(async (partial) => {
    const userId = user?.id;
    if (!userId) return null;
    const saved = await saveUserProfile(userId, partial);
    if (saved) setProfile(saved);
    return saved;
  }, [user?.id]);

  return (
    <AuthContext.Provider value={{
      user,
      profile,
      loading,
      signInWithEmail,
      signUpWithEmail,
      signOut,
      requestPasswordReset,
      updatePassword,
      passwordRecovery,
      refreshProfile: () => user?.id && pullProfile(user.id),
      patchProfile,
      saveProfile,
    }}>
      {children}
      {passwordRecovery ? <SetNewPasswordModal onSubmit={updatePassword} /> : null}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
