import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { ConversationSummary } from "@cvgood/shared";
import * as api from "../../lib/api";
import { Card, EmptyState, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

export default function MessagesScreen() {
  const router = useRouter();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      api
        .getConversations()
        .then(({ conversations }) => setConversations(conversations))
        .catch(() => setConversations([]))
        .finally(() => setLoading(false));
    }, []),
  );

  if (loading) return <Spinner />;

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Messages</Text>
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        ListEmptyComponent={<EmptyState text="No conversations yet. HRs can message you once you publish a CV." />}
        renderItem={({ item }) => {
          const other = item.participants[0];
          return (
            <Pressable onPress={() => router.push(`/conversation/${item.id}`)}>
              <Card>
                <View style={styles.row}>
                  <Text style={styles.name}>{other?.name ?? "Unknown"}</Text>
                  {item.unread > 0 && <Text style={styles.unread}>{item.unread} new</Text>}
                </View>
                {item.lastMessage && <Text style={styles.snippet} numberOfLines={2}>{item.lastMessage.text}</Text>}
                <Text style={styles.meta}>{item.lastMessage ? new Date(item.lastMessage.createdAt).toLocaleString() : ""}</Text>
              </Card>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  title: { color: colors.text, fontSize: 22, fontWeight: "800", marginBottom: spacing.m },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { color: colors.text, fontSize: 16, fontWeight: "700" },
  unread: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  snippet: { color: colors.muted, fontSize: 13, marginTop: spacing.xs },
  meta: { color: colors.muted, fontSize: 11, marginTop: spacing.xs },
});
