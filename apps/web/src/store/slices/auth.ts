/**
 * Auth slice — the signed-in user, session restore and profile editing.
 * `logout` also resets the messaging state (conversations/thread) since those
 * are per-user; the messaging slice owns that state, which is fine because
 * every slice's `set` is typed against the full store.
 */
import type { ProfilePatch, User } from "@cvgood/shared";
import * as client from "../../api/client";
import { logger } from "../../logger";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface AuthSlice {
  user: User | null;
  authLoaded: boolean;
  /** Last failed sign-in/registration message (shown inline on the login page). */
  authError: string | null;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, name?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  loadMe: () => Promise<void>;
  updateProfile: (patch: ProfilePatch) => Promise<boolean>;
}

export const authSlice: StoreSlice<AuthSlice> = (set, get) => ({
  user: null,
  authLoaded: false,
  authError: null,
  login: async (email, password) => {
    set({ authError: null });
    try {
      const { user } = await client.login({ email, password });
      set({ user, authLoaded: true });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Login failed");
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  register: async (email, password, name) => {
    set({ authError: null });
    try {
      const { user } = await client.register({ email, password, name });
      set({ user, authLoaded: true });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Registration failed");
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  logout: async () => {
    try {
      await client.logout();
    } catch (err) {
      // the server session may already be gone — local logout still applies
      logger.debug("server logout failed — continuing with local logout", err);
    }
    set({ user: null, conversations: [], thread: null });
  },
  loadMe: async () => {
    try {
      const { user } = await client.getMe();
      set({ user, authLoaded: true });
    } catch (err) {
      // Any failure (network, expired session, server down) degrades to guest.
      logger.debug("session restore failed — treating as guest", err);
      set({ user: null, authLoaded: true });
    }
  },
  updateProfile: async (patch) => {
    try {
      const { user } = await client.updateProfile(patch);
      set({ user });
      get().addToast("success", "Profile updated");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to update profile"));
      return false;
    }
  },
});
