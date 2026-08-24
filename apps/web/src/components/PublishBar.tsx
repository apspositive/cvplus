import { useEffect, useState } from "react";
import type { ProjectMeta, SalaryExpectation, SalaryRate, User } from "@cvgood/shared";
import { CURRENCIES, SALARY_RATES, costRating, formatSalary } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { t } from "../i18n";
import Modal from "./Modal";

/**
 * Publish / unpublish control. Publishing is the candidate's explicit consent
 * to be found by HRs; it freezes the current main file into a searchable
 * snapshot and attaches the candidate's **salary expectations** (mandatory —
 * they are converted into an internal cost rating HRs see). Unpublishing
 * withdraws consent immediately.
 *
 * `variant="panel"` renders the full-width row used inside the History panel;
 * the default `topbar` variant is the compact header badge + button.
 */
export default function PublishBar({
  project,
  user,
  variant = "topbar",
}: {
  project: ProjectMeta;
  user: User;
  variant?: "topbar" | "panel";
}) {
  const publishStatus = useStore((s) => s.publishStatus);
  const loadPublishStatus = useStore((s) => s.loadPublishStatus);
  const publishProject = useStore((s) => s.publishProject);
  const unpublishProject = useStore((s) => s.unpublishProject);
  const requestConfirm = useStore((s) => s.requestConfirm);

  const [salaryOpen, setSalaryOpen] = useState(false);

  const isOwner = project.ownerId === user.id;
  const published = publishStatus?.published === true;

  useEffect(() => {
    if (isOwner) void loadPublishStatus(project.id);
  }, [isOwner, project.id, loadPublishStatus]);

  if (!isOwner) return null;

  /** First collect the mandatory salary expectations, then ask for consent. */
  const onPublish = () => setSalaryOpen(true);

  const confirmPublish = (salary: SalaryExpectation) => {
    setSalaryOpen(false);
    requestConfirm(
      t(
        "Publishing makes your CV searchable by HRs and freezes the current version as a public snapshot. Your salary expectations (and the derived internal cost rating) and document tags are shown to HRs. Your contact stays private — HRs can only message you in-app. Continue?",
      ),
      () => void publishProject(project.id, salary),
    );
  };

  const onUnpublish = () => {
    requestConfirm(
      t("Unpublishing immediately removes your CV from HR search. Your documents and history stay untouched. Continue?"),
      () => void unpublishProject(project.id),
    );
  };

  return (
    <div className={variant === "panel" ? "publish-bar publish-bar-panel" : "publish-bar"}>
      {published ? (
        <>
          <span className="badge badge-published">{t("Published")}</span>
          {variant === "panel" && publishStatus?.salary && (
            <span
              className="muted publish-salary"
              title="Salary expectations attached at publish time — HRs see the internal cost rating"
            >
              {formatSalary(publishStatus.salary)} · {t("cost {level}/5", { level: publishStatus.costRating?.level ?? "?" })}
            </span>
          )}
          {variant === "panel" && publishStatus?.tags && publishStatus.tags.length > 0 && (
            <span className="muted publish-tags" title="Document tags frozen in the published snapshot">
              🏷 {publishStatus.tags.slice(0, 5).join(", ")}
              {publishStatus.tags.length > 5 ? ` +${publishStatus.tags.length - 5}` : ""}
            </span>
          )}
          {variant === "panel" && publishStatus?.publishedAt && (
            <span className="muted" title={new Date(publishStatus.publishedAt).toLocaleString()}>
              {new Date(publishStatus.publishedAt).toLocaleDateString()}
            </span>
          )}
          <span className="row-spacer" aria-hidden="true" />
          <button className="btn btn-sm" onClick={onUnpublish} title="Withdraw consent — remove from HR search">
            {t("Unpublish")}
          </button>
        </>
      ) : (
        <>
          <span className="badge badge-muted">{t("Private")}</span>
          <span className="row-spacer" aria-hidden="true" />
          <button
            className="btn btn-sm btn-primary"
            onClick={onPublish}
            title="Publish — make searchable by HRs (salary expectations are required)"
          >
            {t("Publish")}
          </button>
        </>
      )}
      {salaryOpen && (
        <SalaryExpectationModal defaults={user.lastSalary} onClose={() => setSalaryOpen(false)} onSubmit={confirmPublish} />
      )}
    </div>
  );
}

/**
 * Mandatory salary expectations form shown before publishing. The amount is
 * annualized live and mapped to the internal 1..5 cost rating, so the
 * candidate sees exactly what HRs will see. When the user has published
 * before, their last entered values are prefilled (`defaults`).
 */
export function SalaryExpectationModal({
  onClose,
  onSubmit,
  defaults = null,
}: {
  onClose: () => void;
  onSubmit: (salary: SalaryExpectation) => void;
  /** Last entered values — used as the initial form state when present. */
  defaults?: SalaryExpectation | null;
}) {
  const defaultCurrency = (defaults?.currency ?? "USD").toUpperCase();
  // A currency saved outside the preset list still renders (free-form is allowed).
  const currencies = CURRENCIES.includes(defaultCurrency) ? CURRENCIES : [defaultCurrency, ...CURRENCIES];
  const [amount, setAmount] = useState(defaults ? String(defaults.amount) : "");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [rate, setRate] = useState<SalaryRate>(defaults?.rate ?? "month");

  const numeric = Number(amount);
  const valid = Number.isFinite(numeric) && numeric > 0;
  const preview = valid ? costRating({ amount: numeric, currency, rate }) : null;

  const submit = () => {
    if (!valid) return;
    onSubmit({ amount: numeric, currency: currency.trim().toUpperCase() || "USD", rate });
  };

  return (
    <Modal title={t("Salary expectations")} onClose={onClose}>
      <p className="muted">
        HRs must know your salary expectations — publishing without them is not allowed. We convert this into an
        internal cost rating (1 = low … 5 = high) that HRs use to compare candidates; the exact amount stays visible to
        HRs too.
      </p>
      <div className="salary-form">
        <label className="field">
          <span>{t("Amount")}</span>
          <input
            type="number"
            min="0.01"
            step="any"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 4000"
            aria-label={t("Salary amount")}
            autoFocus
          />
        </label>
        <label className="field">
          <span>{t("Currency")}</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={t("Salary currency")}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t("Rate")}</span>
          <select value={rate} onChange={(e) => setRate(e.target.value as SalaryRate)} aria-label={t("Salary rate")}>
            {SALARY_RATES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>
      {preview ? (
        <p className="sc-hint salary-preview">
          ≈ {formatSalary({ amount: preview.annualized, currency, rate: "year" })} · cost rating{" "}
          <strong>
            {preview.level}/5
          </strong>
        </p>
      ) : (
        <p className="sc-hint">{t("Enter a positive amount to see the annualized cost and rating.")}</p>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          {t("Cancel")}
        </button>
        <button className="btn btn-primary" disabled={!valid} onClick={submit}>
          {t("Publish")}
        </button>
      </div>
    </Modal>
  );
}
