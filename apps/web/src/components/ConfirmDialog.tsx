import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

/** Confirmation dialog built on Modal — red-tinted confirm button. */
export default function ConfirmDialog() {
  const confirm = useStore((s) => s.confirm);
  const cancelConfirm = useStore((s) => s.cancelConfirm);
  const { t } = useI18n();

  if (!confirm) return null;

  const handleConfirm = () => {
    cancelConfirm();
    confirm.onConfirm();
  };

  return (
    <Modal title={t("confirm.title")} onClose={cancelConfirm}>
      <p className="confirm-message">{confirm.message}</p>
      <div className="modal-actions">
        <button className="btn" onClick={cancelConfirm}>
          {t("common.cancel")}
        </button>
        <button className="btn btn-danger" onClick={handleConfirm}>
          {t("common.confirm")}
        </button>
      </div>
    </Modal>
  );
}
