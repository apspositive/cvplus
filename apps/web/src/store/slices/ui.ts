/**
 * UI slice — settings modal, the confirm dialog and the toast stack.
 * Toasts auto-dismiss after 4s (the timeout lives here, module-local).
 */
import type { ConfirmState, StoreSlice, ToastItem } from "./types";

interface UiSlice {
  settingsOpen: boolean;
  confirm: ConfirmState | null;
  toasts: ToastItem[];
  openSettings: () => void;
  closeSettings: () => void;
  requestConfirm: (message: string, onConfirm: () => void) => void;
  cancelConfirm: () => void;
  addToast: (kind: ToastItem["kind"], text: string) => void;
  removeToast: (id: number) => void;
}

let toastId = 0;

export const uiSlice: StoreSlice<UiSlice> = (set, get) => ({
  settingsOpen: false,
  confirm: null,
  toasts: [],
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  requestConfirm: (message, onConfirm) => set({ confirm: { message, onConfirm } }),
  cancelConfirm: () => set({ confirm: null }),
  addToast: (kind, text) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => get().removeToast(id), 4000);
  },
  removeToast: (id) => {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
});
