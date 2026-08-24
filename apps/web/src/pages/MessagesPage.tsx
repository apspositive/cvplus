import { useEffect, useRef, useState } from "react";
import { ResizeHandle } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { t } from "../i18n";
import { useResizableColumn } from "../columns";

/** In-app messaging between users (candidates and HRs). */
export default function MessagesPage() {
  const conversations = useStore((s) => s.conversations);
  const thread = useStore((s) => s.thread);
  const user = useStore((s) => s.user);
  const loadConversations = useStore((s) => s.loadConversations);
  const openThread = useStore((s) => s.openThread);
  const sendReplyMessage = useStore((s) => s.sendReplyMessage);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  /* Draggable conversation-list width (persisted in localStorage). */
  const list = useResizableColumn("convList", "right");

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  /* Open the first conversation on load. */
  useEffect(() => {
    if (!activeId && conversations.length > 0) {
      const first = conversations[0].id;
      setActiveId(first);
      void openThread(first);
    }
  }, [conversations, activeId, openThread]);

  /* Auto-scroll to the newest message. */
  useEffect(() => {
    const el = endRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth" });
    }
  }, [thread?.messages.length]);

  const select = async (id: string) => {
    setActiveId(id);
    await openThread(id);
  };

  const send = async () => {
    if (!activeId || !draft.trim() || busy) return;
    setBusy(true);
    const ok = await sendReplyMessage(activeId, draft.trim());
    setBusy(false);
    if (ok) setDraft("");
  };

  const otherParticipant = (convId: string) => {
    const conv = conversations.find((c) => c.id === convId);
    if (!conv || !user) return { name: t("Unknown"), role: "" };
    return conv.participants.find((p) => p.id !== user.id) ?? { name: t("Unknown"), role: "" };
  };

  const currentOther = activeId ? otherParticipant(activeId) : null;
  const active = conversations.find((c) => c.id === activeId);

  return (
    <div className="messages-page">
      <aside className="conv-list" style={list.width != null ? { width: list.width } : undefined}>
        <header className="page-header">
          <h1 className="page-title">{t("Messages")}</h1>
        </header>
        {conversations.length === 0 && (
          <p className="empty-hint">
            {t("No conversations yet. HRs can message you from their search once you publish a CV.")}
          </p>
        )}
        {conversations.map((conv) => {
          const other = otherParticipant(conv.id);
          return (
            <button
              key={conv.id}
              className={`conv-row ${activeId === conv.id ? "conv-row-active" : ""}`}
              onClick={() => void select(conv.id)}
            >
              <span className="conv-name">
                {other.name}
                {other.role && <span className={`badge badge-role role-${other.role}`}>{other.role}</span>}
              </span>
              {conv.lastMessage && <span className="conv-snippet">{conv.lastMessage.text}</span>}
              <span className="conv-meta">
                {conv.lastMessage && new Date(conv.lastMessage.createdAt).toLocaleString()}
                {conv.unread > 0 && <span className="badge badge-unread">{conv.unread}</span>}
              </span>
            </button>
          );
        })}
      </aside>

      <ResizeHandle {...list.handleProps} />

      <section className="thread">
        {!active ? (
          <div className="pane-empty">
            <p>{t("Select a conversation.")}</p>
          </div>
        ) : (
          <>
            <header className="thread-head">
              <span className="thread-title">{currentOther?.name ?? t("Conversation")}</span>
              {active.unread > 0 && <span className="badge badge-unread">{t("{count} unread", { count: active.unread })}</span>}
            </header>
            <div className="thread-messages">
              {thread?.messages.map((m) => {
                const mine = m.senderId === user?.id;
                return (
                  <div key={m.id} className={`msg ${mine ? "msg-user" : "msg-assistant"}`}>
                    <pre className="msg-text">{m.text}</pre>
                    <span className="muted msg-time">
                      {new Date(m.createdAt).toLocaleString()}
                      {mine && m.readAt && ` · ${t("read")}`}
                    </span>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>
            <footer className="thread-input">
              <textarea
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("Type a message… (Enter to send)")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <button className="btn btn-primary" disabled={busy || !draft.trim()} onClick={() => void send()}>
                {t("Send")}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
