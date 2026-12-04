/** /study-rooms/*  Contract: docs/study-with-me.md (student side of Study With Me). */
import { Router } from "express";
import { requireAuth, requireStudent, requireVerified } from "../auth/middleware.js";

export const studyRoomsRouter = Router();

// Every Study With Me route is for signed-in, approved students (rule 7):
//  - no or invalid token            -> 401 UNAUTHENTICATED       (requireAuth)
//  - suspended / banned account     -> 403 ACCOUNT_SUSPENDED | ACCOUNT_BANNED (requireAuth)
//  - admin                          -> 403 FORBIDDEN             (requireStudent: admins use /admin/study-rooms)
//  - pending / rejected student     -> 403 VERIFICATION_PENDING | VERIFICATION_REJECTED (requireVerified)
studyRoomsRouter.use(requireAuth, requireStudent, requireVerified);
