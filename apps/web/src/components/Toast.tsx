import { useStore } from "../store/useStore";
import { t } from "../i18n";

/** Renders the global toast stack (bottom-right). Auto-dismiss lives in the store. */
export default function ToastContainer() {
  const toasts = useStore((s) => s.toasts);
  const removeToast = useStore((s) => s.removeToast);

  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind}`}>
          <span className="toast-text">{toast.text}</span>
          <button
            className="toast-close"
            onClick={() => removeToast(toast.id)}
            aria-label={t("Dismiss notification")}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
