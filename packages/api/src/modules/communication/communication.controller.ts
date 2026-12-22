// ─────────────────────────────────────────────
// Communication controller
// ─────────────────────────────────────────────

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, pageMeta, pageOf } from "./access";
import * as svc from "./communication.service";

// ── Messaging ──────────────────────────────────

export async function contacts(req: Request, res: Response) {
  const actor = actorOf(req);
  const page = pageOf(req.query, 50);
  const { items, total } = await svc.listContacts(
    actor,
    { search: req.query.search as string | undefined, role: req.query.role as any },
    page
  );
  return ApiResponse.success(res, items, "Contacts", 200, pageMeta(page, total));
}

export async function conversations(req: Request, res: Response) {
  const actor = actorOf(req);
  const page = pageOf(req.query);
  const { items, total } = await svc.listConversations(actor, { search: req.query.search as string | undefined }, page);
  return ApiResponse.success(res, items, "Conversations", 200, pageMeta(page, total));
}

export async function startConversation(req: Request, res: Response) {
  const actor = actorOf(req);
  const { id, created } = await svc.getOrCreateDirect(actor, req.body.participantId);
  const conversation = await svc.getConversation(actor, id);
  return ApiResponse.success(res, conversation, created ? "Conversation started" : "Conversation", created ? 201 : 200);
}

export async function conversation(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.getConversation(actorOf(req), req.params.id));
}

export async function history(req: Request, res: Response) {
  const actor = actorOf(req);
  const page = pageOf(req.query, 30);
  const before = req.query.before ? new Date(req.query.before as any) : undefined;
  const { items, total } = await svc.getHistory(actor, req.params.id, page, before);
  return ApiResponse.success(res, items, "Messages", 200, pageMeta(page, total));
}

export async function sendInConversation(req: Request, res: Response) {
  const message = await svc.sendMessage(actorOf(req), req.params.id, req.body);
  return ApiResponse.success(res, message, "Message sent", 201);
}

export async function sendDirect(req: Request, res: Response) {
  const result = await svc.sendDirect(actorOf(req), req.body);
  return ApiResponse.success(res, result, "Message sent", 201);
}

export async function markConversationRead(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.markConversationRead(actorOf(req), req.params.id), "Marked as read");
}

export async function markMessageRead(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.markMessageRead(actorOf(req), req.params.id), "Marked as read");
}

export async function deleteMessage(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.deleteMessage(actorOf(req), req.params.id), "Message deleted");
}

export async function unreadCount(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.unreadCounts(actorOf(req)));
}

// ── Announcements ──────────────────────────────

export async function announcements(req: Request, res: Response) {
  const actor = actorOf(req);
  const page = pageOf(req.query);
  const q = req.query as Record<string, string | undefined>;
  const { items, total } = await svc.listAnnouncements(
    actor,
    {
      archived: q.archived === "true",
      pinned: q.pinned === undefined ? undefined : q.pinned === "true",
      search: q.search,
      studentId: q.studentId,
      priority: q.priority,
      category: q.category,
    },
    page
  );
  return ApiResponse.success(res, items, "Announcements", 200, pageMeta(page, total));
}

export async function announcement(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.getAnnouncement(actorOf(req), req.params.id));
}

export async function createAnnouncement(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.createAnnouncement(actorOf(req), req.body), "Announcement posted", 201);
}

export async function updateAnnouncement(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.updateAnnouncement(actorOf(req), req.params.id, req.body), "Announcement updated");
}

export async function pinAnnouncement(req: Request, res: Response) {
  const a = await svc.pinAnnouncement(actorOf(req), req.params.id, req.body.isPinned);
  return ApiResponse.success(res, a, a.isPinned ? "Announcement pinned" : "Announcement unpinned");
}

export async function deleteAnnouncement(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.deleteAnnouncement(actorOf(req), req.params.id), "Announcement deleted");
}

// ── Broadcast ──────────────────────────────────

export async function notify(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.broadcast(actorOf(req), req.body), "Notification sent", 201);
}
