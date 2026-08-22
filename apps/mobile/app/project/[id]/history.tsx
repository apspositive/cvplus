import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { AuditEntry, DocVersionSummary } from "@cvgood/shared";
import * as api from "../../../lib/api";
import { Button, Card, ConfirmModal, EmptyState, Spinner } from "../../../lib/ui";
import { colors, spacing } from "../../../lib/theme";

export default function HistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [versions, setVersions] = useState<DocVersionSummary[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [restoreTarget, setRestoreTarget] = useState<DocVersionSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const [{ versions }, { entries }] = await Promise.all([api.getHistory(id), api.getAudit(id)]);
      setVersions(versions);
      setAudit(entries);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async () => {
    if (!restoreTarget) return;
    await api.restoreVersion(id, restoreTarget.id);
    setRestoreTarget(null);
    void load();
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.page}>
      <View style={styles.head}>
        <Text style={styles.hint}>Every save is a version. Restoring appends a new version — history is never overwritten.</Text>
        <Button title={showAudit ? "Hide audit" : "Audit log"} onPress={() => setShowAudit((v) => !v)} />
      </View>

      {showAudit ? (
        <FlatList
          data={audit}
          keyExtractor={(e) => e.id}
          ListEmptyComponent={<EmptyState text="No audit entries." />}
          renderItem={({ item }) => (
            <Card>
              <Text style={styles.name}>{item.action}</Text>
              <Text style={styles.meta}>{item.actorId.slice(0, 8)} · {new Date(item.createdAt).toLocaleString()}</Text>
              {item.detail ? <Text style={styles.meta}>{item.detail}</Text> : null}
            </Card>
          )}
        />
      ) : (
        <FlatList
          data={versions}
          keyExtractor={(v) => v.id}
          ListEmptyComponent={<EmptyState text="No versions yet." />}
          renderItem={({ item }) => (
            <Card>
              <Text style={styles.name}>{item.message}</Text>
              <Text style={styles.meta}>
                {item.filePath} · {item.authorId.slice(0, 8)} · {new Date(item.createdAt).toLocaleString()}
              </Text>
              <View style={styles.actions}>
                <Button title="Restore" variant="primary" onPress={() => setRestoreTarget(item)} />
              </View>
            </Card>
          )}
        />
      )}

      {restoreTarget && (
        <ConfirmModal
          title="Restore version"
          message={`Restore "${restoreTarget.message}"? A new version will be created.`}
          confirmLabel="Restore"
          onConfirm={() => void restore()}
          onCancel={() => setRestoreTarget(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.m, gap: spacing.s },
  hint: { color: colors.muted, fontSize: 11, flex: 1, lineHeight: 16 },
  name: { color: colors.text, fontWeight: "700", fontSize: 14 },
  meta: { color: colors.muted, fontSize: 12, marginTop: spacing.xs },
  actions: { flexDirection: "row", marginTop: spacing.m },
});
