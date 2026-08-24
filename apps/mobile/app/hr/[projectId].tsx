import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { WebView } from "react-native-webview";
import type { HrCandidateDetail, HrNote } from "@cvgood/shared";
import { formatSalary } from "@cvgood/shared";
import * as api from "../../lib/api";
import { Button, Card, ConfirmModal, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

/** Full published CV (rendered from the snapshot) + the HR's private notes. */
export default function CandidateScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const router = useRouter();

  const [detail, setDetail] = useState<HrCandidateDetail | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [notes, setNotes] = useState<HrNote[]>([]);
  const [noteText, setNoteText] = useState("");
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<HrNote | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [messageText, setMessageText] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api.getCandidateDetail(projectId);
      setDetail(d);
      if (d.format === "html") setHtml(d.content);
      else {
        const converted = await api.convertTo({ from: d.format, to: "html", content: d.content });
        setHtml(converted.content ?? "");
      }
      const { notes } = await api.getMyNotes(projectId);
      setNotes(notes);
    } catch {
      // ignore
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const addNote = async () => {
    if (!noteText.trim()) return;
    await api.addNote(projectId, noteText.trim());
    setNoteText("");
    void load();
  };

  const removeNote = async () => {
    if (!confirmDeleteNote) return;
    await api.deleteNote(projectId, confirmDeleteNote.id);
    setConfirmDeleteNote(null);
    void load();
  };

  const sendMessage = async () => {
    if (!detail || !messageText.trim()) return;
    const { conversationId } = await api.startConversation(detail.ownerId, messageText.trim());
    setComposeOpen(false);
    router.push(`/conversation/${conversationId}`);
  };

  if (!detail) return <Spinner />;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={{ padding: spacing.l, paddingBottom: 40 }}>
        <Text style={styles.name}>{detail.ownerName}</Text>
        {detail.headline ? <Text style={styles.headline}>{detail.headline}</Text> : null}
        <View style={styles.chips}>
          {detail.location ? <Text style={styles.chip}>{detail.location}</Text> : null}
          <Text style={styles.chip}>{detail.format}</Text>
          {detail.salary ? <Text style={styles.chip}>{formatSalary(detail.salary)}</Text> : null}
          {detail.costRating ? <Text style={styles.chip}>cost {detail.costRating.level}/5</Text> : null}
          <Text style={styles.chip}>{detail.words} words</Text>
        </View>
        {detail.skills.length > 0 ? <Text style={styles.skills}>{detail.skills.join(" · ")}</Text> : null}

        <Text style={styles.section}>CV</Text>
        {html === null ? (
          <Spinner />
        ) : (
          <View style={styles.webviewWrap}>
            <WebView
              originWhitelist={["*"]}
              source={{
                html: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
                  <style>body{font-family:system-ui;max-width:760px;margin:16px auto;padding:0 16px;line-height:1.6;color:#e6e7ea;background:#1e2026}img{max-width:100%}pre{background:#262932;padding:12px;border-radius:8px;overflow-x:auto;white-space:pre-wrap}blockquote{border-left:3px solid #4f8cff;margin-left:0;padding-left:12px;color:#9aa0ad}a{color:#4f8cff}</style></head>
                <body>${html}</body></html>`,
              }}
            />
          </View>
        )}

        <Text style={styles.section}>Private notes</Text>
        {notes.length === 0 ? <Text style={styles.muted}>No notes yet. Notes are only visible to you.</Text> : null}
        {notes.map((n) => (
          <Card key={n.id}>
            <Text style={styles.noteText}>{n.text}</Text>
            <View style={styles.row}>
              <Text style={styles.muted}>{new Date(n.createdAt).toLocaleString()}</Text>
              <Button title="Delete" variant="danger" onPress={() => setConfirmDeleteNote(n)} />
            </View>
          </Card>
        ))}
        <TextInput style={styles.input} placeholder="Add a private note…" placeholderTextColor={colors.muted} value={noteText} onChangeText={setNoteText} multiline />
        <Button title="Add note" onPress={() => void addNote()} disabled={!noteText.trim()} />
      </ScrollView>

      <View style={styles.footer}>
        <Button title="Message candidate" variant="primary" onPress={() => setComposeOpen(true)} />
      </View>

      {composeOpen && (
        <Card style={styles.compose}>
          <Text style={styles.section}>Message {detail.ownerName}</Text>
          <Text style={styles.muted}>Messages stay inside CVgood — no email addresses are shared.</Text>
          <TextInput style={[styles.input, { minHeight: 80 }]} placeholder="Write your message…" placeholderTextColor={colors.muted} value={messageText} onChangeText={setMessageText} multiline />
          <View style={styles.row}>
            <Button title="Cancel" onPress={() => setComposeOpen(false)} style={{ flex: 1 }} />
            <Button title="Send" variant="primary" onPress={() => void sendMessage()} style={{ flex: 1 }} />
          </View>
        </Card>
      )}

      {confirmDeleteNote && (
        <ConfirmModal
          title="Delete note"
          message="Delete this private note?"
          confirmLabel="Delete"
          danger
          onConfirm={() => void removeNote()}
          onCancel={() => setConfirmDeleteNote(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  name: { color: colors.text, fontSize: 20, fontWeight: "800" },
  headline: { color: colors.muted, fontSize: 14, marginTop: spacing.xs },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.s, marginTop: spacing.s },
  chip: { backgroundColor: colors.raised, borderColor: colors.border, borderWidth: 1, borderRadius: 999, paddingHorizontal: spacing.m, paddingVertical: 4, color: colors.text, fontSize: 12 },
  skills: { color: colors.accent, fontSize: 12, marginTop: spacing.s },
  section: { color: colors.text, fontWeight: "700", marginTop: spacing.l, marginBottom: spacing.s },
  webviewWrap: { height: 420, borderRadius: 8, overflow: "hidden", borderColor: colors.border, borderWidth: 1 },
  muted: { color: colors.muted, fontSize: 12 },
  noteText: { color: colors.text, fontSize: 13, marginBottom: spacing.s },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.s },
  input: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: spacing.m, color: colors.text, marginBottom: spacing.s },
  footer: { padding: spacing.l, borderTopColor: colors.border, borderTopWidth: 1 },
  compose: { position: "absolute", left: spacing.l, right: spacing.l, bottom: 90 },
});
