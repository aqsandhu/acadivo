// ═══════════════════════════════════════════════
// Alumni Routes — mounted at /api/v1/alumni (free feature)
//
//   Staff (PRINCIPAL, ADMIN, SUPER_ADMIN with ?tenantId=): switch students to alumni, members,
//          institution posts, moderation of alumni job posts, mentorship approval
//   ALUMNI: own profile + privacy, directory, posts / comments / RSVP, job posts, mentor inbox
//   STUDENT: mentors list, own mentorship requests, approved job / internship board
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import * as C from "./alumni.controller";
import * as V from "./alumni.validator";

const router = Router();
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
const COMMUNITY = [...STAFF, "ALUMNI"];

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter) — security review W4-7.
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

// ── Own profile ──
router.get("/me", authorize("ALUMNI"), C.getMe);
router.put("/me", authorize("ALUMNI"), validate(V.profileUpdate), C.updateMe);

// ── Directory ──
router.get("/directory", authorize(...COMMUNITY), validate(V.directoryQuery, "query"), C.directory);
router.get("/batches", authorize(...COMMUNITY), validate(V.tenantQuery, "query"), C.batches);
router.get("/mentors", authorize(...COMMUNITY, "STUDENT"), validate(V.mentorQuery, "query"), C.mentors);

// ── Office ──
router.get("/members", authorize(...STAFF), validate(V.memberQuery, "query"), C.members);
router.post("/graduate", authorize(...STAFF), validate(V.graduateBody), C.graduate);
router.post("/members/:id/revert", authorize(...STAFF), validate(V.idParam, "params"), C.revert);

// ── Posts ──
router.get("/posts", authorize(...COMMUNITY, "STUDENT"), validate(V.postQuery, "query"), C.listPosts);
router.post("/posts", authorize(...COMMUNITY), validate(V.postCreate), C.createPost);
router.get("/posts/:id", authorize(...COMMUNITY, "STUDENT"), validate(V.idParam, "params"), C.getPost);
router.put("/posts/:id", authorize(...COMMUNITY), validate(V.idParam, "params"), validate(V.postUpdate), C.updatePost);
router.delete("/posts/:id", authorize(...COMMUNITY), validate(V.idParam, "params"), C.deletePost);
router.post("/posts/:id/moderate", authorize(...STAFF), validate(V.idParam, "params"), validate(V.moderateBody), C.moderatePost);
router.post("/posts/:id/comments", authorize(...COMMUNITY), validate(V.idParam, "params"), validate(V.commentBody), C.addComment);
router.post("/posts/:id/rsvp", authorize("ALUMNI"), validate(V.idParam, "params"), validate(V.rsvpBody), C.rsvp);
router.get("/posts/:id/rsvps", authorize(...STAFF), validate(V.idParam, "params"), C.listRsvps);
router.delete("/comments/:id", authorize(...COMMUNITY), validate(V.idParam, "params"), C.deleteComment);

// ── Mentorship ──
router.get("/mentorship/requests", authorize(...COMMUNITY, "STUDENT"), validate(V.mentorshipQuery, "query"), C.listRequests);
router.post("/mentorship/requests", authorize("STUDENT"), validate(V.mentorshipCreate), C.createRequest);
router.post("/mentorship/requests/:id/decide", authorize(...STAFF), validate(V.idParam, "params"), validate(V.mentorshipDecide), C.decideRequest);
router.post("/mentorship/requests/:id/respond", authorize("ALUMNI"), validate(V.idParam, "params"), validate(V.mentorshipRespond), C.respondRequest);
router.post("/mentorship/requests/:id/cancel", authorize("STUDENT"), validate(V.idParam, "params"), C.cancelRequest);

export default router;
