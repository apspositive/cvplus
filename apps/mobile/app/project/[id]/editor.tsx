import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import * as api from "../../../lib/api";
import { Button, Spinner } from "../../../lib/ui";
import { colors, spacing } from "../../../lib/theme";

/** Simple full-document editor with explicit save (monospace multiline input). */
export default function EditorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [path, setPath] = useState("");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "error">("saved");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const detail = await api.getProject(id);
        const mainFile = detail.meta.mainFile;
        const file = await api.getFile(id, mainFile);
        setPath(mainFile);
        setContent(file.content);
      } catch {
        // leave empty
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  const save = async () => {
    setSaving(true);
    try {
      await api.saveFile(id, path, content);
      setStatus("saved");
      setDirty(false);
    } catch {
      setStatus("error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.page}>
      <View style={styles.toolbar}>
        <Text style={styles.path}>{path}</Text>
        <Text style={styles.status}>{saving ? "Saving…" : dirty ? "Unsaved" : status === "error" ? "Save error" : "Saved"}</Text>
      </View>
      <TextInput
        style={styles.editor}
        value={content}
        onChangeText={(v) => {
          setContent(v);
          setDirty(true);
        }}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        textAlignVertical="top"
        placeholder="Start writing…"
        placeholderTextColor={colors.muted}
      />
      <View style={styles.footer}>
        <Button title={saving ? "Saving…" : "Save"} variant="primary" onPress={() => void save()} disabled={saving || !dirty} />
        <Text style={styles.hint}>Saves create a new version in the history.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  toolbar: { flexDirection: "row", justifyContent: "space-between", padding: spacing.m },
  path: { color: colors.muted, fontSize: 12 },
  status: { color: colors.muted, fontSize: 12 },
  editor: {
    flex: 1,
    backgroundColor: colors.panel,
    color: colors.text,
    fontFamily: Platform.select({ ios: "Menlo", android: "monospace" }),
    fontSize: 14,
    lineHeight: 22,
    padding: spacing.m,
    textAlignVertical: "top",
  },
  footer: { padding: spacing.m, gap: spacing.s },
  hint: { color: colors.muted, fontSize: 11 },
});
