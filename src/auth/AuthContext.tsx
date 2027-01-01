import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  clearToken,
  getMe,
  getMeFromCookie,
  getToken,
  invalidateSessionRequests,
  logout as apiLogout,
  mintAccessToken,
} from '../lib/api';
import type { UserInfo } from '../types';

interface AuthContextValue {
  user: UserInfo | null;
  isLoading: boolean;
  loginModalOpen: boolean;
  openLogin: () => void;
  closeLogin: () => void;
  signOut: () => Promise<void>;
  /** Re-fetch the current user (called by the login modal after a successful login). */
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const AUTH_CHANNEL = 'neospark-auth';
const TOKEN_KEY = 'neospark_access_token';

function isUnauthorizedError(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.status === 401 || e?.response?.status === 401;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const lastSyncRef = useRef(0);
  const trailingTimerRef = useRef<number | null>(null);
  const syncSeqRef = useRef(0);
  const userRef = useRef<UserInfo | null>(null);

  // The shared session cookie on the API origin is the source of truth for who
  // is signed in. The bearer token lives in localStorage per-subdomain and can
  // outlive a logout or account switch made on another subdomain, so we never
  // fall back to a cached bearer when there is no cookie session.
  const commitUser = useCallback((next: UserInfo | null) => {
    const prev = userRef.current;
    if (prev?.id !== next?.id) {
      invalidateSessionRequests();
    }
    userRef.current = next;
    setUser(next);
  }, []);

  const syncUser = useCallback(
    async (opts?: { force?: boolean; broadcast?: boolean }) => {
      const now = Date.now();
      if (!opts?.force && now - lastSyncRef.current < 1500) {
        // 节流窗口内不直接丢弃同步：安排尾沿补跑，确保本次切回页面的检查一定执行。
        if (trailingTimerRef.current !== null) window.clearTimeout(trailingTimerRef.current);
        trailingTimerRef.current = window.setTimeout(() => {
          trailingTimerRef.current = null;
          void syncUser({ force: true });
        }, 1500 - (now - lastSyncRef.current));
        return;
      }
      if (trailingTimerRef.current !== null) {
        window.clearTimeout(trailingTimerRef.current);
        trailingTimerRef.current = null;
      }
      lastSyncRef.current = now;
      const seq = ++syncSeqRef.current;
      try {
        const cookieUser = await getMeFromCookie();
        if (seq !== syncSeqRef.current) return;
        if (cookieUser === null) {
          // Cookie 已退出（可能是在 SkillHub 或另一个标签退出的）：清掉本地残留 Bearer，直接视为未登录。
          clearToken();
          commitUser(null);
        } else {
          let needsNewToken = !getToken();
          if (!needsNewToken) {
            try {
              const tokenUser = await getMe();
              if (tokenUser.id !== cookieUser.id) needsNewToken = true;
            } catch (err) {
              if (isUnauthorizedError(err)) needsNewToken = true;
              else throw err;
            }
          }
          if (seq !== syncSeqRef.current) return;
          if (needsNewToken) {
            clearToken();
            await mintAccessToken();
          }
          if (seq !== syncSeqRef.current) return;
          commitUser(cookieUser);
        }
        if (opts?.broadcast) channelRef.current?.postMessage({ type: 'auth-changed' });
      } catch (err) {
        if (seq !== syncSeqRef.current) return;
        if (isUnauthorizedError(err)) {
          clearToken();
          commitUser(null);
        }
      } finally {
        if (seq === syncSeqRef.current) setIsLoading(false);
      }
    },
    [commitUser],
  );

  useEffect(() => {
    void syncUser({ force: true });

    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(AUTH_CHANNEL);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string } | null;
        if (data?.type === 'auth-changed') void syncUser({ force: true });
      };
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_KEY) void syncUser({ force: true });
    };
    const onFocus = () => void syncUser();
    const onPageShow = (event: PageTransitionEvent) => void syncUser({ force: event.persisted });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncUser();
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      channelRef.current?.close();
      channelRef.current = null;
      if (trailingTimerRef.current !== null) window.clearTimeout(trailingTimerRef.current);
      syncSeqRef.current += 1;
    };
  }, [syncUser]);

  const refresh = useCallback(async () => {
    await syncUser({ force: true, broadcast: true });
  }, [syncUser]);

  useEffect(() => {
    if (user) setLoginModalOpen(false);
  }, [user]);

  const openLogin = useCallback(() => setLoginModalOpen(true), []);
  const closeLogin = useCallback(() => setLoginModalOpen(false), []);

  const signOut = useCallback(async () => {
    await apiLogout();
    syncSeqRef.current += 1;
    commitUser(null);
    channelRef.current?.postMessage({ type: 'auth-changed' });
  }, [commitUser]);

  return (
    <AuthContext.Provider
      value={{ user, isLoading, loginModalOpen, openLogin, closeLogin, signOut, refresh }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
