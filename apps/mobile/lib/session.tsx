import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@cvgood/shared";
import * as api from "./api";

type Status = "loading" | "authed" | "guest";

interface SessionValue {
  user: User | null;
  status: Status;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, name?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const SessionContext = createContext<SessionValue>({
  user: null,
  status: "loading",
  login: async () => false,
  register: async () => false,
  logout: async () => {},
  refreshUser: async () => {},
});

/** Restore token + user on boot; wire the global 401 → logout handler. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    void (async () => {
      await api.initApi();
      try {
        const { user } = await api.getMe();
        setUser(user);
        setStatus("authed");
      } catch {
        await api.clearToken();
        setUser(null);
        setStatus("guest");
      }
    })();
    api.setOnSessionExpired(() => {
      setUser(null);
      setStatus("guest");
    });
    return () => api.setOnSessionExpired(null);
  }, []);

  const login = async (email: string, password: string) => {
    try {
      const { user, token } = await api.loginToken(email, password);
      await api.setToken(token);
      setUser(user);
      setStatus("authed");
      return true;
    } catch {
      return false;
    }
  };

  const register = async (email: string, password: string, name?: string) => {
    try {
      const { user, token } = await api.registerToken(email, password, name);
      await api.setToken(token);
      setUser(user);
      setStatus("authed");
      return true;
    } catch {
      return false;
    }
  };

  const logout = async () => {
    await api.clearToken();
    setUser(null);
    setStatus("guest");
  };

  const refreshUser = async () => {
    try {
      const { user } = await api.getMe();
      setUser(user);
    } catch {
      // ignore — session handler will kick in on 401
    }
  };

  return (
    <SessionContext.Provider value={{ user, status, login, register, logout, refreshUser }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  return useContext(SessionContext);
}
