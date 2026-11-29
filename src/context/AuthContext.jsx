import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { mergeProfileSources, readCachedProfile, saveUserProfile } from '../utils/userProfile';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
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
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        bootReady.current = true;
        setLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!alive) return;
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
        if (session?.user) adoptSession(session.user);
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

    return () => {
      alive = false;
      subscription.unsubscribe();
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
      refreshProfile: () => user?.id && pullProfile(user.id),
      patchProfile,
      saveProfile,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
