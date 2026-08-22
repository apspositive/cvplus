import fs from "node:fs";
import path from "node:path";
import type { ConversationSummary, Message, User, UserRole } from "@cvgood/shared";
import { DATA_DIR } from "../config";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";

/**
 * In-app messaging between users (candidate <-> HR).
 *
 * Privacy rules:
 * - Contact never exposes email addresses — communication happens inside the app.
 * - An HR may only *start* a conversation with a candidate who has at least one
 *   published (consented) CV; once a conversation exists, participants can reply.
 * - Messages are visible only to the two participants.
 */

const MESSAGES_DIR = path.join(DATA_DIR, "messages");

export interface Conversation {
  id: string;
  participants: string[]; // [userIdA, userIdB]
  createdAt: string;
}

function conversationFile(id: string): string {
  return path.join(MESSAGES_DIR, `${id}.json`);
}

function threadFile(id: string): string {
  return path.join(MESSAGES_DIR, `${id}.jsonl`);
}

export function getConversation(id: string): Conversation | null {
  try {
    return JSON.parse(fs.readFileSync(conversationFile(id), "utf8")) as Conversation;
  } catch {
    return null;
  }
}

function findConversation(a: string, b: string): Conversation | null {
  if (!fs.existsSync(MESSAGES_DIR)) return null;
  for (const entry of fs.readdirSync(MESSAGES_DIR)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const conv = JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, entry), "utf8")) as Conversation;
      const parts = new Set(conv.participants);
      if (parts.has(a) && parts.has(b)) return conv;
    } catch {
      // skip corrupt files
    }
  }
  return null;
}

function createConversation(a: string, b: string): Conversation {
  const conv: Conversation = { id: newId(), participants: [a, b], createdAt: new Date().toISOString() };
  fs.mkdirSync(MESSAGES_DIR, { recursive: true });
  fs.writeFileSync(conversationFile(conv.id), JSON.stringify(conv, null, 2));
  return conv;
}

export function getOrCreateConversation(a: string, b: string): Conversation {
  return findConversation(a, b) ?? createConversation(a, b);
}

export function appendMessage(conversationId: string, senderId: string, text: string): Message {
  const conv = getConversation(conversationId);
  if (!conv) throw new HttpError(404, "Conversation not found");
  if (!conv.participants.includes(senderId)) throw new HttpError(403, "You are not part of this conversation");
  const clean = (text ?? "").trim();
  if (!clean) throw new HttpError(400, "Message text is required");
  const message: Message = {
    id: newId(),
    conversationId,
    senderId,
    text: clean,
    createdAt: new Date().toISOString(),
    readAt: null,
  };
  fs.mkdirSync(MESSAGES_DIR, { recursive: true });
  fs.appendFileSync(threadFile(conversationId), `${JSON.stringify(message)}\n`);
  return message;
}

export function listMessages(conversationId: string, viewerId: string): Message[] {
  const conv = getConversation(conversationId);
  if (!conv) throw new HttpError(404, "Conversation not found");
  if (!conv.participants.includes(viewerId)) throw new HttpError(403, "You are not part of this conversation");
  const file = threadFile(conversationId);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as Message;
      } catch {
        return null;
      }
    })
    .filter((m): m is Message => m !== null);
}

/** Mark all messages from the other participant as read. */
export function markRead(conversationId: string, viewerId: string): void {
  const conv = getConversation(conversationId);
  if (!conv || !conv.participants.includes(viewerId)) return;
  const file = threadFile(conversationId);
  if (!fs.existsSync(file)) return;
  const messages = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as Message;
      } catch {
        return null;
      }
    })
    .filter((m): m is Message => m !== null);
  let changed = false;
  for (const m of messages) {
    if (m.senderId !== viewerId && m.readAt === null) {
      m.readAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) fs.writeFileSync(file, `${messages.map((m) => JSON.stringify(m)).join("\n")}\n`);
}

/** Conversations the user participates in, with summary + unread counts. */
export function listConversationsFor(userId: string, users: Map<string, User>): ConversationSummary[] {
  if (!fs.existsSync(MESSAGES_DIR)) return [];
  const out: ConversationSummary[] = [];
  for (const entry of fs.readdirSync(MESSAGES_DIR)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const conv = JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, entry), "utf8")) as Conversation;
      if (!conv.participants.includes(userId)) continue;
      const messages = listMessages(conv.id, userId);
      const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
      const unread = messages.filter((m) => m.senderId !== userId && m.readAt === null).length;
      const participants = conv.participants
        .map((id) => {
          const u = users.get(id);
          return u ? { id: u.id, name: u.name, role: u.role as UserRole } : null;
        })
        .filter((p): p is { id: string; name: string; role: UserRole } => p !== null);
      out.push({ id: conv.id, participants, lastMessage, unread, createdAt: conv.createdAt });
    } catch {
      // skip corrupt files
    }
  }
  out.sort((a, b) => Date.parse((b.lastMessage?.createdAt ?? b.createdAt)) - Date.parse((a.lastMessage?.createdAt ?? a.createdAt)));
  return out;
}
