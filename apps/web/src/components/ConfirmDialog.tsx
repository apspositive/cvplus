import Modal from "./Modal";
import { useStore } from "../store/useStore";

/** Confirmation dialog built on Modal — red-tinted confirm button. */
export default function ConfirmDialog() {
  const confirm = useStore((s) => s.confirm);
  const cancelConfirm = useStore((s) => s.cancelConfirm);

  if (!confirm) return null;

  const handleConfirm = () => {
    cancelConfirm();
    confirm.onConfirm();
  };

  return (
    <Modal title="Confirm" onClose={cancelConfirm}>
      <p className="confirm-message">{confirm.message}</p>
      <div className="modal-actions">
        <button className="btn" onClick={cancelConfirm}>
          Cancel
        </button>
        <button className="btn btn-danger" onClick={handleConfirm}>
          Confirm
        </button>
      </div>
    </Modal>
  );
}
