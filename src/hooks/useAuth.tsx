import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Profile } from '../types/database';
import { dataClient } from '../services/dataClient';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { listOutboxLeads } from '../lib/offlineDb';

interface AuthContextValue {
  profile: Profile | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  requestSignOut: () => Promise<{ needsConfirm: boolean; unsyncedCount: number }>;
  confirmSignOut: (clearOutboxToo: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    try {
      const p = await dataClient.getCurrentSessionProfile();
      setProfile(p);
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
    if (isSupabaseConfigured && supabase) {
      const { data: sub } = supabase.auth.onAuthStateChange(() => {
        void refreshProfile();
      });
      return () => sub.subscription.unsubscribe();
    }
  }, [refreshProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    const p = await dataClient.signIn(email, password);
    setProfile(p);
  }, []);

  const requestSignOut = useCallback(async () => {
    if (!profile) return { needsConfirm: false, unsyncedCount: 0 };
    const outbox = await listOutboxLeads(profile.id);
    if (outbox.length > 0) {
      return { needsConfirm: true, unsyncedCount: outbox.length };
    }
    await dataClient.signOut(false);
    setProfile(null);
    return { needsConfirm: false, unsyncedCount: 0 };
  }, [profile]);

  const confirmSignOut = useCallback(async (clearOutboxToo: boolean) => {
    await dataClient.signOut(clearOutboxToo);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider value={{ profile, loading, signIn, requestSignOut, confirmSignOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
