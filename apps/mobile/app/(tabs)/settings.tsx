import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as api from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, Field, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

/** Settings: API base URL (emulator/device), profile, sign out. */
export default function SettingsScreen() {
  const router = useRouter();
  const { user, logout, refreshUser } = useSession();
  const [url, setUrl] = useState(api.getBaseUrl());
  const [headline, setHeadline] = useState(user?.profile.headline ?? "");
  const [location, setLocation] = useState(user?.profile.location ?? "");
  const [skills, setSkills] = useState(user?.profile.skills.join(", ") ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setUrl(api.getBaseUrl());
    setHeadline(user?.profile.headline ?? "");
    setLocation(user?.profile.location ?? "");
    setSkills(user?.profile.skills.join(", ") ?? "");
  }, [user]);

  const saveUrl = async () => {
    await api.setBaseUrl(url);
  };

  const saveProfile = async () => {
    setSaving(true);
    await api.updateProfile({
      headline,
      location,
      skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
    });
    await refreshUser();
    setSaving(false);
  };

  if (!user) return <Spinner />;

  return (
    <ScrollView style={styles.page} contentContainerStyle={{ paddingBottom: spacing.xl }}>
      <Text style={styles.title}>Settings</Text>

      <Text style={styles.section}>Connection</Text>
      <Field
        label="API URL"
        value={url}
        onChangeText={setUrl}
        placeholder="http://192.168.x.x:4000/api"
        autoCapitalize="none"
      />
      <Button title="Save API URL" onPress={() => void saveUrl()} />
      <Text style={styles.hint}>
        On a physical device use your machine's LAN IP (e.g. http://192.168.1.10:4000/api). The API must bind
        0.0.0.0 (scripts/dev.sh binds 127.0.0.1 — use docker or set --host).
      </Text>

      <Text style={styles.section}>Profile</Text>
      <Field label="Name" value={user.name} editable={false} />
      <Field label="Headline" value={headline} onChangeText={setHeadline} placeholder="e.g. Full-stack engineer" />
      <Field label="Location" value={location} onChangeText={setLocation} />
      <Field label="Skills (comma separated)" value={skills} onChangeText={setSkills} />
      <Button title={saving ? "Saving…" : "Save profile"} variant="primary" onPress={() => void saveProfile()} disabled={saving} />

      <Text style={styles.section}>Account</Text>
      <Text style={styles.hint}>
        Signed in as {user.email} ({user.role}).
      </Text>
      <Button
        title="Sign out"
        variant="danger"
        onPress={() => {
          void logout().then(() => router.replace("/login"));
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  title: { color: colors.text, fontSize: 22, fontWeight: "800", marginBottom: spacing.m },
  section: { color: colors.accent, fontWeight: "700", marginTop: spacing.l, marginBottom: spacing.s },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: spacing.xs },
});
