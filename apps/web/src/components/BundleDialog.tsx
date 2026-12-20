import { useEffect, useRef, useState } from "react";
import type { BundleImportResult } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

/** A cloud object is a migration bundle when its key/name marks one. */
function isBundleItem(key: string, name: string): boolean {
  return /(^|-)cvplus-bundle/i.test(key) || /cvplus-bundle/i.test(name);
}

interface Props {
  onClose: () => void;
  /** Open Settings directly on the Cloud tab (when cloud is not configured). */
  onOpenCloudSettings?: () => void;
}

/**
 * Backup & migrate dialog:
 *  - create a portable migration bundle of ALL documents (download, share the file);
 *  - import a bundle (restores copies; never overwrites existing documents);
 *  - back up the whole workspace to cloud storage and restore it on another
 *    device (local folder, S3-compatible or WebDAV provider).
 */
export default function BundleDialog({ onClose, onOpenCloudSettings }: Props) {
  const exportBundle = useStore((s) => s.exportBundle);
  const importBundle = useStore((s) => s.importBundle);
  const cloudPushBundle = useStore((s) => s.cloudPushBundle);
  const cloudPullBundle = useStore((s) => s.cloudPullBundle);
  const cloudStatus = useStore((s) => s.cloudStatus);
  const loadCloudStatus = useStore((s) => s.loadCloudStatus);
  const openSettings = useStore((s) => s.openSettings);
  const { t } = useI18n();

  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [result, setResult] = useState<BundleImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadCloudStatus();
  }, [loadCloudStatus]);

  const onExport = async () => {
    setExporting(true);
    try {
      await exportBundle();
    } finally {
      setExporting(false);
    }
  };

  const onPickFile = async (file: File) => {
    setImporting(true);
    setResult(null);
    try {
      const res = await importBundle(file, file.name);
      if (res) setResult(res);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const onCloudBackup = async () => {
    setBackingUp(true);
    try {
      await cloudPushBundle();
    } finally {
      setBackingUp(false);
    }
  };

  const onCloudRestore = async (key: string) => {
    setRestoringKey(key);
    setResult(null);
    try {
      const res = await cloudPullBundle(key);
      if (res) setResult(res);
    } finally {
      setRestoringKey(null);
    }
  };

  const bundles = (cloudStatus?.items ?? []).filter((item) => isBundleItem(item.key, item.name));

  return (
    <Modal title={t("bundle.title")} onClose={onClose} wide>
      <div className="bundle-dialog">
        <p className="muted">{t("bundle.intro")}</p>

        <section className="bundle-section">
          <h3 className="section-title">{t("bundle.export-title")}</h3>
          <p className="muted">{t("bundle.export-desc")}</p>
          <div className="modal-actions bundle-actions">
            <button className="btn btn-primary" onClick={() => void onExport()} disabled={exporting}>
              <Icon name="download" size={14} />
              {exporting ? t("bundle.exporting") : t("bundle.export-btn")}
            </button>
          </div>
        </section>

        <section className="bundle-section">
          <h3 className="section-title">{t("bundle.import-title")}</h3>
          <p className="muted">{t("bundle.import-desc")}</p>
          <div className="modal-actions bundle-actions">
            <button className="btn" onClick={() => fileRef.current?.click()} disabled={importing}>
              <Icon name="file-plus" size={14} />
              {importing ? t("bundle.importing") : t("bundle.import-btn")}
            </button>
            <input
              ref={fileRef}
              type="file"
              hidden
              accept=".zip,.cvplus.zip,application/zip"
              aria-label={t("bundle.import-btn")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onPickFile(file);
              }}
            />
          </div>
        </section>

        <section className="bundle-section">
          <h3 className="section-title">{t("bundle.cloud-title")}</h3>
          <p className="muted">{t("bundle.cloud-desc")}</p>
          {cloudStatus?.configured ? (
            <>
              <p className="muted bundle-cloud-location">
                {t("bundle.cloud-location", { provider: cloudStatus.provider, location: cloudStatus.location })}
              </p>
              <div className="modal-actions bundle-actions">
                <button className="btn" onClick={() => void onCloudBackup()} disabled={backingUp}>
                  <Icon name="cloud" size={14} />
                  {backingUp ? t("bundle.cloud-backing-up") : t("bundle.cloud-backup-btn")}
                </button>
              </div>
              <h4 className="bundle-cloud-subtitle">{t("bundle.cloud-bundles")}</h4>
              {bundles.length === 0 ? (
                <p className="empty-hint">{t("bundle.cloud-empty")}</p>
              ) : (
                <ul className="cloud-list bundle-cloud-list">
                  {bundles.map((item) => (
                    <li key={item.key} className="cloud-item">
                      <div className="cloud-item-info">
                        <span className="cloud-item-name">
                          {item.name}
                          <span className="badge badge-muted bundle-badge">{t("bundle.cloud-is-bundle")}</span>
                        </span>
                        <span className="muted">
                          {(item.size / 1024).toFixed(1)} KB · {new Date(item.updatedAt).toLocaleString()}
                        </span>
                      </div>
                      <button
                        className="btn btn-sm"
                        onClick={() => void onCloudRestore(item.key)}
                        disabled={restoringKey !== null}
                      >
                        {restoringKey === item.key ? t("bundle.cloud-restoring") : t("bundle.cloud-restore-btn")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="muted bundle-cloud-missing">
              {t("bundle.cloud-not-configured")}{" "}
              <button
                className="btn btn-sm"
                onClick={() => {
                  if (onOpenCloudSettings) onOpenCloudSettings();
                  else openSettings("cloud");
                }}
              >
                {t("app.settings")}
              </button>
            </p>
          )}
        </section>

        {result && (
          <section className="bundle-result" role="status">
            <p>
              <Icon name={result.errors.length ? "alert" : "check"} size={15} />{" "}
              {t(result.imported.length === 1 ? "bundle.import-result-one" : "bundle.import-result", {
                count: result.imported.length,
                folders: result.folders.length,
              })}
            </p>
            {result.errors.length > 0 && (
              <>
                <p className="form-error">{t("bundle.import-errors", { failed: result.errors.length })}</p>
                <ul className="bundle-errors">
                  {result.errors.map((e, i) => (
                    <li key={i}>
                      <strong>{e.project}</strong>: {e.error}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <section className="bundle-section">
          <h3 className="section-title">{t("bundle.share-title")}</h3>
          <p className="muted">{t("bundle.share-desc")}</p>
        </section>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            {t("bundle.close")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
