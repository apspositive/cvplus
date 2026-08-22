import { useState } from "react";
import type { User } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";

function parseList(value: string): string[] {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

function formatList(items: string[]): string {
  return items.join(", ");
}

/** Edit the signed-in user's display name and candidate profile. */
export default function ProfileDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const updateProfile = useStore((s) => s.updateProfile);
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
    <Modal title="Profile" onClose={onClose}>
      <div className="profile-form">
        <p className="muted">
          Your profile is shown to HRs in search results — but only on CVs you explicitly publish.
        </p>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Headline</span>
          <input value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="e.g. Full-stack engineer, 6 years" />
        </label>
        <label className="field">
          <span>Skills (comma separated)</span>
          <input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="TypeScript, React, Python" />
        </label>
        <label className="field">
          <span>Location</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Berlin" />
        </label>
        <label className="field">
          <span>Tags (comma separated)</span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="backend, ai" />
        </label>
        <label className="field">
          <span>Bio</span>
          <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
