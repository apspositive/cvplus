/**
 * Messaging slice — the HR conversation list, the open thread and replies.
 * The auth slice's `logout` clears this state (conversations/thread), which is
 * fine: every slice's `set` is typed against the full store.
 */
import type { ConversationSummary, Message } from "@cvgood/shared";
import * as client from "../../api/client";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface MessagingSlice {
  conversations: ConversationSummary[];
  thread: { conversation: { id: string; participants: string[]; createdAt: string }; messages: Message[] } | null;
  loadConversations: () => Promise<void>;
  openThread: (conversationId: string) => Promise<void>;
  sendReplyMessage: (conversationId: string, text: string) => Promise<boolean>;
  startConversation: (recipientId: string, text: string) => Promise<string | null>;
}

export const messagingSlice: StoreSlice<MessagingSlice> = (set, get) => ({
  conversations: [],
  thread: null,
  loadConversations: async () => {
    try {
      const { conversations } = await client.getConversations();
      set({ conversations });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load conversations"));
    }
  },
  openThread: async (conversationId) => {
    try {
      const thread = await client.getThread(conversationId);
      set({ thread });
      await get().loadConversations();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to open conversation"));
    }
  },
  sendReplyMessage: async (conversationId, text) => {
    try {
      await client.sendReply(conversationId, text);
      await get().openThread(conversationId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to send message"));
      return false;
    }
  },
  startConversation: async (recipientId, text) => {
    try {
      const { conversationId } = await client.startConversation(recipientId, text);
      await get().loadConversations();
      return conversationId;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to start conversation"));
      return null;
    }
  },
});
