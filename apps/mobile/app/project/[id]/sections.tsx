import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { SectionNode } from "@cvgood/shared";
import * as api from "../../../lib/api";
import { Button, ConfirmModal, EmptyState, PromptModal, Spinner } from "../../../lib/ui";
import { colors, spacing } from "../../../lib/theme";

interface FlatNode {
  node: SectionNode;
  depth: number;
}

/** The parsed section outline with create/rename/delete — the files/folders view. */
export default function SectionsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [root, setRoot] = useState<SectionNode | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<null | { mode: "add" | "rename"; node: SectionNode }>(null);
  const [confirmDelete, setConfirmDelete] = useState<SectionNode | null>(null);

  const load = useCallback(async () => {
    try {
      const structure = await api.getStructure(id);
      const rootNode = structure.nodes.find((n) => n.kind === "root") ?? structure.nodes[0];
      setRoot(rootNode ?? null);
    } catch {
      setRoot(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (nodeId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const submit = async (title: string) => {
    if (!dialog) return;
    if (dialog.mode === "add") await api.applySections(id, [{ op: "insert", title, parentId: dialog.node.id }]);
    else await api.applySections(id, [{ op: "rename", id: dialog.node.id, title }]);
    setDialog(null);
    void load();
  };

  const remove = async () => {
    if (!confirmDelete) return;
    await api.applySections(id, [{ op: "delete", id: confirmDelete.id }]);
    setConfirmDelete(null);
    void load();
  };

  if (loading) return <Spinner />;
  if (!root) return <EmptyState text="No sections yet — add headings to your main file." />;

  const flatten = (node: SectionNode, depth: number): FlatNode[] => {
    const items: FlatNode[] = [{ node, depth }];
    if (!collapsed.has(node.id)) {
      for (const child of node.children) items.push(...flatten(child, depth + 1));
    }
    return items;
  };

  const rows = root.children.flatMap((c) => flatten(c, 0));

  return (
    <View style={styles.page}>
      <Text style={styles.hint}>Sections of the main document. Create, rename and delete without touching the source.</Text>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.node.id}
        ListEmptyComponent={<EmptyState text="No sections yet." />}
        renderItem={({ item }) => {
          const { node, depth } = item;
          const hasChildren = node.children.length > 0;
          return (
            <View style={[styles.row, { paddingLeft: spacing.m + depth * 16 }]}>
              <Pressable onPress={() => hasChildren && toggle(node.id)} style={styles.rowMain}>
                <Text style={styles.chevron}>{hasChildren ? (collapsed.has(node.id) ? "▸" : "▾") : "•"}</Text>
                <Text style={styles.title} numberOfLines={1}>
                  {node.title}
                </Text>
              </Pressable>
              <View style={styles.actions}>
                <Button title="+" onPress={() => setDialog({ mode: "add", node })} />
                <Button title="✎" onPress={() => setDialog({ mode: "rename", node })} />
                <Button title="🗑" variant="danger" onPress={() => setConfirmDelete(node)} />
              </View>
            </View>
          );
        }}
      />

      {dialog && (
        <PromptModal
          title={dialog.mode === "add" ? "New section" : "Rename section"}
          initial={dialog.mode === "rename" ? dialog.node.title : ""}
          placeholder="Section title"
          onCancel={() => setDialog(null)}
          onSubmit={(v) => void submit(v)}
        />
      )}
      {confirmDelete && (
        <ConfirmModal
          title="Delete section"
          message={`Delete "${confirmDelete.title}" and its content?`}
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
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.s },
  hint: { color: colors.muted, fontSize: 11, paddingHorizontal: spacing.m, paddingTop: spacing.m },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: spacing.s, paddingRight: spacing.s },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.s },
  chevron: { color: colors.muted, width: 16 },
  title: { color: colors.text, fontSize: 14 },
  actions: { flexDirection: "row", gap: spacing.xs },
});
