// ─────────────────────────────────────────────
// Communication routes — mounted at /api/v1/communication
//   Messaging (direct conversations, read receipts, realtime),
//   noticeboard announcements and scoped broadcast notifications.
// ─────────────────────────────────────────────

import { Router } from "express";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "./access";
import * as C from "./communication.controller";
import * as V from "./communication.validator";

const router = Router();
const SCHOOL_USERS = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];

router.use(ensureAuth);

// ── Messaging ──────────────────────────────────
router.get("/contacts", authorize(...SCHOOL_USERS), validate(V.contactsQuery, "query"), h(C.contacts));
router.get("/conversations", authorize(...SCHOOL_USERS), validate(V.conversationsQuery, "query"), h(C.conversations));
router.post("/conversations", authorize(...SCHOOL_USERS), validate(V.startConversation), h(C.startConversation));
router.get("/conversations/:id", authorize(...SCHOOL_USERS), validate(V.idParam, "params"), h(C.conversation));
router.get(
  "/conversations/:id/messages",
  authorize(...SCHOOL_USERS),
  validate(V.idParam, "params"),
  validate(V.historyQuery, "query"),
  h(C.history)
);
router.post(
  "/conversations/:id/messages",
  authorize(...SCHOOL_USERS),
  validate(V.idParam, "params"),
  validate(V.sendInConversation),
  h(C.sendInConversation)
);
router.put("/conversations/:id/read", authorize(...SCHOOL_USERS), validate(V.idParam, "params"), h(C.markConversationRead));
router.post("/messages", authorize(...SCHOOL_USERS), validate(V.sendDirect), h(C.sendDirect));
router.get("/messages/unread-count", authorize(...SCHOOL_USERS), h(C.unreadCount));
router.put("/messages/:id/read", authorize(...SCHOOL_USERS), validate(V.idParam, "params"), h(C.markMessageRead));
router.delete("/messages/:id", authorize(...SCHOOL_USERS), validate(V.idParam, "params"), h(C.deleteMessage));

// ── Announcements / noticeboard ───────────────
router.get("/announcements", authorize(...SCHOOL_USERS), validate(V.announcementsQuery, "query"), h(C.announcements));
router.get("/announcements/:id", authorize(...SCHOOL_USERS), validate(V.idParam, "params"), h(C.announcement));
router.post("/announcements", authorize("PRINCIPAL", "ADMIN", "TEACHER"), validate(V.createAnnouncement), h(C.createAnnouncement));
router.put(
  "/announcements/:id",
  authorize("PRINCIPAL", "ADMIN", "TEACHER"),
  validate(V.idParam, "params"),
  validate(V.updateAnnouncement),
  h(C.updateAnnouncement)
);
router.put(
  "/announcements/:id/pin",
  authorize("PRINCIPAL", "ADMIN"),
  validate(V.idParam, "params"),
  validate(V.pinAnnouncement),
  h(C.pinAnnouncement)
);
router.delete("/announcements/:id", authorize("PRINCIPAL", "ADMIN", "TEACHER"), validate(V.idParam, "params"), h(C.deleteAnnouncement));

// ── Broadcast notifications (individual or collective) ──
router.post("/notify", authorize("PRINCIPAL", "ADMIN", "TEACHER"), validate(V.notifySchema), h(C.notify));

export default router;
