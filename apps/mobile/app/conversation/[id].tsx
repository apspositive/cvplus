import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import type { Message } from "@cvgood/shared";
import * as api from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const listRef = useRef<FlatList<Message>>(null);

  const load = useCallback(async () => {
    try {
      const { messages } = await api.getThread(id);
      setMessages(messages);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async () => {
    if (!draft.trim()) return;
    await api.sendReply(id, draft.trim());
    setDraft("");
    void load();
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.page}>
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ padding: spacing.l, gap: spacing.s }}
        renderItem={({ item }) => {
          const mine = item.senderId === user?.id;
          return (
            <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}>
              <Text style={styles.text}>{item.text}</Text>
              <Text style={styles.time}>
                {new Date(item.createdAt).toLocaleString()}
                {mine && item.readAt ? " · read" : ""}
              </Text>
            </View>
          );
        }}
      />
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Type a message…"
          placeholderTextColor={colors.muted}
          multiline
        />
        <Button title="Send" variant="primary" onPress={() => void send()} disabled={!draft.trim()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  bubble: { maxWidth: "80%", borderRadius: 12, padding: spacing.m },
  bubbleMine: { alignSelf: "flex-end", backgroundColor: colors.accentDim, borderColor: colors.accent, borderWidth: 1 },
  bubbleOther: { alignSelf: "flex-start", backgroundColor: colors.raised, borderColor: colors.border, borderWidth: 1 },
  text: { color: colors.text, fontSize: 14, lineHeight: 20 },
  time: { color: colors.muted, fontSize: 10, marginTop: 4 },
  inputRow: { flexDirection: "row", gap: spacing.s, padding: spacing.m, borderTopColor: colors.border, borderTopWidth: 1 },
  input: { flex: 1, backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: spacing.m, color: colors.text },
});
