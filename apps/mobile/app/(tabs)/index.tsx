import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { ProjectMeta } from "@cvgood/shared";
import * as api from "../../lib/api";
import { Button, Card, ConfirmModal, EmptyState, PromptModal, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

export default function CatalogueScreen() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ProjectMeta | null>(null);

  const load = useCallback(async () => {
    try {
      const active = await api.listProjects(false);
      const archived = await api.listProjects(true);
      setProjects(showArchived ? archived : active);
    } catch {
      setProjects([]);
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
    }, [load]),
  );

  const toggleArchive = async (p: ProjectMeta) => {
    await api.archiveProject(p.id, !p.archived);
    void load();
  };

  const create = async (name: string) => {
    setCreateOpen(false);
    const meta = await api.createProject(name);
    router.push(`/project/${meta.id}`);
  };

  const remove = async () => {
    if (!confirmDelete) return;
    await api.deleteProject(confirmDelete.id);
    setConfirmDelete(null);
    void load();
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.page}>
      <View style={styles.head}>
        <Text style={styles.title}>Catalogue</Text>
        <View style={styles.headActions}>
          <Button title={showArchived ? "Active" : "Archived"} onPress={() => setShowArchived((v) => !v)} />
          <Button title="+ New" variant="primary" onPress={() => setCreateOpen(true)} />
        </View>
      </View>

      <FlatList
        data={projects}
        keyExtractor={(p) => p.id}
        ListEmptyComponent={<EmptyState text={showArchived ? "No archived projects." : "No projects yet — create one."} />}
        renderItem={({ item }) => (
          <Card>
            <Pressable onPress={() => router.push(`/project/${item.id}`)}>
              <Text style={styles.name}>{item.name}</Text>
              <Text style={styles.meta}>
                {item.format} · {item.stats?.words ?? 0} words
                {item.published ? " · published" : ""}
              </Text>
            </Pressable>
            <View style={styles.row}>
              <Button title={item.archived ? "Restore" : "Archive"} onPress={() => void toggleArchive(item)} />
              <Button title="Delete" variant="danger" onPress={() => setConfirmDelete(item)} />
            </View>
          </Card>
        )}
      />

      {createOpen && <PromptModal title="New project" placeholder="Project name" onCancel={() => setCreateOpen(false)} onSubmit={(v) => void create(v)} />}
      {confirmDelete && (
        <ConfirmModal
          title="Delete project"
          message={`Delete "${confirmDelete.name}" and all its files and history? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.m },
  title: { color: colors.text, fontSize: 22, fontWeight: "800" },
  headActions: { flexDirection: "row", gap: spacing.s },
  name: { color: colors.text, fontSize: 16, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 12, marginTop: spacing.xs },
  row: { flexDirection: "row", gap: spacing.s, marginTop: spacing.m },
});
