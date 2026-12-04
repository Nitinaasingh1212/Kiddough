import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  fetchCurrentAdmin,
  loginAdmin,
  logoutAdmin,
} from '../services/apiClient';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const res = await fetchCurrentAdmin();
      setAdmin(res.admin || null);
      setSession(res.session || null);
      return res.admin || null;
    } catch {
      setAdmin(null);
      setSession(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  async function login(email, password) {
    const res = await loginAdmin({ email, password });
    setAdmin(res.admin);
    await refreshMe();
    return res.admin;
  }

  async function logout() {
    try {
      await logoutAdmin();
    } finally {
      setAdmin(null);
      setSession(null);
    }
  }

  return (
    <AuthContext.Provider value={{ admin, session, loading, login, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
