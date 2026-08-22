import { useLocalSearchParams, useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { FileInfo, PublishStatus } from "@cvgood/shared";
import * as api from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, Card, ConfirmModal, EmptyState, Spinner } from "../../../lib/ui";
import { colors, spacing } from "../../../lib/theme";

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useSession();

  const [detail, setDetail] = useState<api.ProjectDetail | null>(null);
  const [publish, setPublish] = useState<PublishStatus | null>(null);
  const [confirmPublish, setConfirmPublish] = useState<null | "publish" | "unpublish">(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const d = await api.getProject(id);
      setDetail(d);
      setPublish(await api.getPublishStatus(id));
    } catch {
      // stay on the previous state
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const doPublishAction = async () => {
    if (!publish) return;
    if (confirmPublish === "publish") await api.publishProject(id);
    else await api.unpublishProject(id);
    setConfirmPublish(null);
    void load();
  };

  const importFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "text/markdown", "text/plain", "text/html", "application/x-tex", "text/x-tex"],
      copyToCacheDirectory: true,
    });
    if (result.canceled || !detail) return;
    const file = result.assets[0];
    await api.importFile(id, { uri: file.uri, name: file.name, type: file.mimeType });
    void load();
  };

  if (loading || !detail) return <Spinner />;

  const isOwner = detail.meta.ownerId === user?.id;
  const isHr = user?.role === "hr" || user?.role === "admin";

  return (
    <View style={styles.page}>
      <View style={styles.head}>
        <Text style={styles.title}>{detail.meta.name}</Text>
        <Text style={styles.meta}>
          {detail.meta.format} · {detail.meta.stats?.words ?? 0} words
        </Text>
      </View>

      {isOwner && (
        <Card>
          <View style={styles.row}>
            <Text style={styles.meta}>{publish?.published ? `Published ${publish.publishedAt ? new Date(publish.publishedAt).toLocaleDateString() : ""}` : "Private"}</Text>
            <Button
              title={publish?.published ? "Unpublish" : "Publish"}
              variant={publish?.published ? "default" : "primary"}
              onPress={() => setConfirmPublish(publish?.published ? "unpublish" : "publish")}
            />
          </View>
          <Text style={styles.hint}>
            Publishing makes your CV searchable by HRs. Unpublishing removes it immediately.
          </Text>
        </Card>
      )}

      <View style={styles.actions}>
        <Button title="Edit" variant="primary" onPress={() => router.push(`/project/${id}/editor`)} />
        <Button title="Sections" onPress={() => router.push(`/project/${id}/sections`)} />
        <Button title="History" onPress={() => router.push(`/project/${id}/history`)} />
        {isOwner && <Button title="Import" onPress={() => void importFile()} />}
      </View>

      <Text style={styles.sectionTitle}>Files</Text>
      <FlatList
        data={detail.files}
        keyExtractor={(f) => f.path}
        ListEmptyComponent={<EmptyState text="No files." />}
        renderItem={({ item }) => <FileRow file={item} mainFile={detail.meta.mainFile} />}
      />
      {!isOwner && isHr && (
        <Text style={styles.hint}>This is a candidate's CV — you have read access because it is published.</Text>
      )}

      {confirmPublish && (
        <ConfirmModal
          title={confirmPublish === "publish" ? "Publish CV" : "Unpublish CV"}
          message={
            confirmPublish === "publish"
              ? "Your CV becomes searchable by HRs and the current version is frozen as the public snapshot. Continue?"
              : "Your CV is removed from HR search immediately. Your documents stay untouched."
          }
          confirmLabel={confirmPublish === "publish" ? "Publish" : "Unpublish"}
          danger={confirmPublish === "unpublish"}
          onConfirm={() => void doPublishAction()}
          onCancel={() => setConfirmPublish(null)}
        />
      )}
    </View>
  );
}

function FileRow({ file, mainFile }: { file: FileInfo; mainFile: string }) {
  return (
    <Pressable style={styles.fileRow}>
      <Text style={styles.fileName}>📄 {file.name}</Text>
      {file.path === mainFile && <Text style={styles.badge}>main</Text>}
      <Text style={styles.meta}>{(file.size / 1024).toFixed(1)} KB</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  head: { marginBottom: spacing.m },
  title: { color: colors.text, fontSize: 22, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 12, marginTop: spacing.xs },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: spacing.xs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.s, marginBottom: spacing.l },
  sectionTitle: { color: colors.text, fontWeight: "700", marginBottom: spacing.s },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.s,
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: spacing.m,
    marginBottom: spacing.xs,
  },
  fileName: { color: colors.text, flex: 1 },
  badge: { color: colors.accent, fontSize: 11, fontWeight: "700" },
});
