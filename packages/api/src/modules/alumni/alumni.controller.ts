// ═══════════════════════════════════════════════
// Alumni Controller — thin HTTP layer
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor } from "../academic-common/access";
import * as S from "./alumni.service";

const actorOf = (req: Request) => getActor(req) as unknown as S.AActor;
const meta = (r: { page: number; limit: number; total: number }) => ({ page: r.page, limit: r.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / r.limit)) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const q = (req: Request) => req.query as any;
const paged = (fn: (a: S.AActor, query: never) => Promise<{ items: unknown[]; page: number; limit: number; total: number }>, message: string) =>
  asyncHandler(async (req: Request, res: Response) => {
    const r = await fn(actorOf(req), q(req) as never);
    return ApiResponse.success(res, r.items, message, 200, meta(r));
  });

export const graduate = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.graduateStudents(actorOf(req), req.body), "Students moved to the alumni network"));
export const revert = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.revertAlumnus(actorOf(req), req.params.id), "Account is a student again"));
export const members = paged(S.members, "Alumni");
export const directory = paged(S.directory, "Alumni directory");
export const mentors = paged(S.mentors, "Mentors");
export const batches = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.batches(actorOf(req)), "Batches"));

export const getMe = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getMyProfile(actorOf(req)), "Alumni profile"));
export const updateMe = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateMyProfile(actorOf(req), req.body), "Profile saved"));

export const listPosts = paged(S.listPosts, "Posts");
export const getPost = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getPost(actorOf(req), req.params.id), "Post"));
export const createPost = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.createPost(actorOf(req), req.body);
  return ApiResponse.success(res, data, data.status === "PENDING" ? "Sent to the school for review" : "Posted", 201);
});
export const updatePost = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updatePost(actorOf(req), req.params.id, req.body), "Post updated"));
export const deletePost = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.deletePost(actorOf(req), req.params.id), "Post removed"));
export const moderatePost = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.moderatePost(actorOf(req), req.params.id, req.body), "Post reviewed"));
export const addComment = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.addComment(actorOf(req), req.params.id, req.body.content), "Comment added", 201));
export const deleteComment = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.deleteComment(actorOf(req), req.params.id), "Comment removed"));
export const rsvp = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.rsvp(actorOf(req), req.params.id, req.body.status), "RSVP saved"));
export const listRsvps = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.listRsvps(actorOf(req), req.params.id), "RSVPs"));

export const listRequests = paged(S.listMentorshipRequests, "Mentorship requests");
export const createRequest = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createMentorshipRequest(actorOf(req), req.body), "Request sent to the school for approval", 201));
export const decideRequest = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.decideMentorshipRequest(actorOf(req), req.params.id, req.body), "Request reviewed"));
export const respondRequest = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.respondMentorshipRequest(actorOf(req), req.params.id, req.body), "Answer sent"));
export const cancelRequest = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.cancelMentorshipRequest(actorOf(req), req.params.id), "Request cancelled"));
