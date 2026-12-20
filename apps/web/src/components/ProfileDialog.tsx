import { useState } from "react";
import type { User } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

function parseList(value: string): string[] {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

function formatList(items: string[]): string {
  return items.join(", ");
}

/** Edit the signed-in user's display name and candidate profile. */
export default function ProfileDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const updateProfile = useStore((s) => s.updateProfile);
  const { t } = useI18n();
  const [name, setName] = useState(user.name);
  const [headline, setHeadline] = useState(user.profile.headline);
  const [skills, setSkills] = useState(formatList(user.profile.skills));
  const [location, setLocation] = useState(user.profile.location);
  const [tags, setTags] = useState(formatList(user.profile.tags));
  const [bio, setBio] = useState(user.profile.bio);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const ok = await updateProfile({
      name,
      headline,
      skills: parseList(skills),
      location,
      tags: parseList(tags),
      bio,
    });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal title={t("profile.title")} onClose={onClose}>
      <div className="profile-form">
        <p className="muted">
          {t("profile.desc")}
        </p>
        <label className="field">
          <span>{t("profile.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("profile.headline")}</span>
          <input value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder={t("profile.headline-placeholder")} />
        </label>
        <label className="field">
          <span>{t("profile.skills")}</span>
          <input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder={t("profile.skills-placeholder")} />
        </label>
        <label className="field">
          <span>{t("profile.location")}</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("profile.location-placeholder")} />
        </label>
        <label className="field">
          <span>{t("profile.tags")}</span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("profile.tags-placeholder")} />
        </label>
        <label className="field">
          <span>{t("profile.bio")}</span>
          <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
