import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import { publishedCandidates } from "../search";
import {
  appendMessage,
  getConversation,
  getOrCreateConversation,
  listConversationsFor,
  listMessages,
  markRead,
} from "../storage/messages";
import { findUser, listUsers } from "../storage/users";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const startSchema = z.object({ recipientId: z.string().min(1), text: z.string().min(1).max(4000) });
const replySchema = z.object({ text: z.string().min(1).max(4000) });

/**
 * In-app messaging. Privacy rules:
 * - An HR may only open a conversation with a candidate who has at least one
 *   published CV (that is the candidate's consent to be contacted).
 * - Emails are never exposed; all communication happens inside the app.
 * - Only the two participants can read a thread.
 */
router.post(
  "/messages",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string; role: string };
    const parsed = startSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "recipientId and text are required");
    const { recipientId, text } = parsed.data;
    if (recipientId === me.id) throw new HttpError(400, "You cannot message yourself");

    const recipient = findUser(recipientId);
    if (!recipient) throw new HttpError(404, "Recipient not found");

    if (me.role === "hr" && recipient.role === "candidate") {
      const hasPublished = publishedCandidates().some((c) => c.meta.ownerId === recipientId);
      if (!hasPublished) {
        throw new HttpError(403, "This candidate has no published CV and cannot be contacted");
      }
    }

    const conversation = getOrCreateConversation(me.id, recipientId);
    const message = appendMessage(conversation.id, me.id, text);
    res.status(201).json({ conversationId: conversation.id, message });
  }),
);

router.get(
  "/messages/conversations",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const users = new Map(listUsers().map((u) => [u.id, u]));
    res.json({ conversations: listConversationsFor(me.id, users) });
  }),
);

router.get(
  "/messages/:conversationId",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const conversation = getConversation(req.params.conversationId);
    if (!conversation) throw new HttpError(404, "Conversation not found");
    if (!conversation.participants.includes(me.id)) throw new HttpError(403, "You are not part of this conversation");
    const messages = listMessages(conversation.id, me.id);
    markRead(conversation.id, me.id);
    res.json({ conversation, messages });
  }),
);

router.post(
  "/messages/:conversationId",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const parsed = replySchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "text is required");
    const message = appendMessage(req.params.conversationId, me.id, parsed.data.text);
    res.status(201).json({ message });
  }),
);

export default router;
