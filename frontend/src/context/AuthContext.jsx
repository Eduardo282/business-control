import { createContext, useEffect, useMemo, useState } from 'react';
import { bootstrapSession } from '../services/authTransport';
import { getSessionSnapshot, SESSION_CHANGED, SESSION_ENDED, SESSION_REFRESH } from '../services/session';

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => getSessionSnapshot('admin').user);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let canceled = false;
    const onSessionChange = (event) => {
      if (event.detail.kind === 'admin') setUser(event.detail.user);
    };
    const restore = () => {
      setLoading(true);
      bootstrapSession('admin').catch(() => {
        // Network, CSRF, and rate-limit failures do not revoke a valid session.
      }).finally(() => { if (!canceled) setLoading(false); });
    };
    const onRefresh = (event) => { if (event.detail.kind === 'admin') restore(); };
    window.addEventListener(SESSION_CHANGED, onSessionChange);
    window.addEventListener(SESSION_ENDED, onSessionChange);
    window.addEventListener(SESSION_REFRESH, onRefresh);
    restore();
    return () => {
      canceled = true;
      window.removeEventListener(SESSION_CHANGED, onSessionChange);
      window.removeEventListener(SESSION_ENDED, onSessionChange);
      window.removeEventListener(SESSION_REFRESH, onRefresh);
    };
  }, []);

  const value = useMemo(() => ({ user, setUser, loading }), [user, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
